import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, businessDateIST, newId, OcrKind, QUEUES } from "@crusherdesk/shared";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import type { Redis } from "ioredis";
import { z } from "zod";
import { assertReadable, ownAttachment } from "../files/attachments.ts";
import type { Jobs } from "../jobs.ts";
import type { Member } from "../member.ts";

/** Calls one account may start per business day (docs/spec/ux-print.md §17). */
export const OCR_DAILY_BUDGET = 300;

export const OcrBody = z.object({
  attachment_id: z.uuid(),
  kind: z.union([OcrKind, z.literal("digitp")]).transform((value) => (value === "digitp" ? "pass" : value)),
  /** The trip the photo belongs to; its typed weights are compared with the scan, never changed. */
  trip_id: z.uuid().optional(),
});

export interface OcrDeps {
  db: Db;
  redis: Redis;
  jobs: Jobs;
}

/** Photos the reader may be pointed at: slips, passes and trips (never invoices, exports, receipts). */
const OCR_OWNERS = new Set(["trip", "slip", "pass"]);

const budgetKey = (accountId: string) => `crusherdesk:ocr:budget:${accountId}:${businessDateIST(new Date())}`;

function present(r: typeof schema.ocrResults.$inferSelect) {
  return {
    id: r.id,
    attachment_id: r.attachmentId,
    kind: r.kind,
    trip_id: r.tripId,
    status: r.status,
    fields: r.fields,
    reasons: r.reasons ?? [],
    differences: r.differences ?? [],
  };
}

async function readablePhoto(tx: Tx, member: Member, id: string) {
  const photo = await ownAttachment(tx, member, id);
  if (!photo.plantId || !member.plantIds.includes(photo.plantId) || photo.status !== "uploaded")
    throw new AppError("not_found", { entity: "attachment" });
  if (!OCR_OWNERS.has(photo.ownerType))
    throw new AppError("validation", { fields: ["attachment_id"], keys: ["not_a_slip_photo"] });
  await assertReadable(tx, member, photo);
  return photo;
}

async function linkedTrip(tx: Tx, photo: Awaited<ReturnType<typeof readablePhoto>>, requested?: string) {
  const tripId = photo.ownerType === "pass" ? requested : photo.ownerId;
  if (!tripId) return null; // A pass can be scanned independently before a trip exists.
  const [trip] = await tx
    .select({ id: schema.trips.id })
    .from(schema.trips)
    .where(
      and(
        eq(schema.trips.accountId, photo.accountId),
        eq(schema.trips.id, tripId),
        eq(schema.trips.plantId, photo.plantId!),
        photo.ownerType === "pass" ? eq(schema.trips.royaltyPassId, photo.ownerId) : undefined,
        isNull(schema.trips.deletedAt),
        notInArray(schema.trips.status, ["cancelled", "rejected"]),
      ),
    );
  if (!trip || (requested && requested !== trip.id)) throw new AppError("not_found", { entity: "trip" });
  return trip.id;
}

async function enqueueQueued(jobs: Jobs, row: typeof schema.ocrResults.$inferSelect, traceId: string | null) {
  if (row.status !== "queued") return;
  // A second request for this generation is deduplicated by BullMQ. Resetting a failed row
  // stamps a new server sequence, so the old failed job cannot suppress a new attempt.
  await jobs.enqueue(
    QUEUES.ocr,
    "ocr",
    { ocr_id: row.id, account_id: row.accountId, generation: row.serverSeq, trace_id: traceId },
    { jobId: `ocr-${row.id}-${row.serverSeq}`, removeOnFail: true },
  );
}

/**
 * POST /v1/ocr: queue a read of an uploaded photo. Never blocks the gate (§25 rule 4): the client
 * polls `GET /v1/ocr/:id`. Asking again for the same photo and kind returns the same result.
 */
export async function requestOcr(
  deps: OcrDeps,
  member: Member,
  b: z.infer<typeof OcrBody>,
  traceId: string | null,
) {
  const result = await withTenantWrite(deps.db, member.accountId, async (tx) => {
    const att = await readablePhoto(tx, member, b.attachment_id);
    const tripId = await linkedTrip(tx, att, b.trip_id);

    const [existing] = await tx
      .select()
      .from(schema.ocrResults)
      .where(
        and(
          eq(schema.ocrResults.accountId, member.accountId),
          eq(schema.ocrResults.attachmentId, att.id),
          eq(schema.ocrResults.kind, b.kind),
        ),
      );
    if (existing && existing.status !== "failed") {
      if (existing.tripId !== tripId) throw new AppError("not_found", { entity: "ocr" });
      return existing;
    }

    // The budget is spent only by a new read; a retry of the same request costs nothing.
    const key = budgetKey(member.accountId);
    const used = await deps.redis.incr(key);
    if (used === 1) await deps.redis.expire(key, 2 * 86_400);
    if (used > OCR_DAILY_BUDGET) throw new AppError("rate_limited", { reason: "ocr_budget" });

    if (existing) {
      const [row] = await tx
        .update(schema.ocrResults)
        .set({ status: "queued", reasons: null, differences: null, fields: null, tripId })
        .where(eq(schema.ocrResults.id, existing.id))
        .returning();
      return row!;
    }
    const [row] = await tx
      .insert(schema.ocrResults)
      .values({
        id: newId(),
        accountId: member.accountId,
        attachmentId: att.id,
        kind: b.kind,
        status: "queued",
        tripId,
      })
      .returning();
    return row!;
  });

  await enqueueQueued(deps.jobs, result, traceId);
  return present(result);
}

/** GET /v1/ocr/:id: status and, once read, the suggested values with the reasons they are doubtful. */
export async function getOcr(
  deps: Pick<OcrDeps, "db" | "jobs">,
  member: Member,
  id: string,
  traceId: string,
) {
  const result = await withTenant(deps.db, member.accountId, async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.ocrResults)
      .where(and(eq(schema.ocrResults.accountId, member.accountId), eq(schema.ocrResults.id, id)));
    if (!row) throw new AppError("not_found", { entity: "ocr" });
    const photo = await readablePhoto(tx, member, row.attachmentId);
    if ((await linkedTrip(tx, photo, row.tripId ?? undefined)) !== row.tripId)
      throw new AppError("not_found", { entity: "ocr" });
    return row;
  });
  await enqueueQueued(deps.jobs, result, traceId);
  return present(result);
}
