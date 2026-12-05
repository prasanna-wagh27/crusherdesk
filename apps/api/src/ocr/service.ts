import { type Db, schema, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, businessDateIST, newId, OcrKind, QUEUES } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Jobs } from "../jobs.ts";
import type { Member } from "../member.ts";

/** Calls one account may start per business day (docs/spec/ux-print.md §17). */
export const OCR_DAILY_BUDGET = 300;

export const OcrBody = z.object({
  attachment_id: z.uuid(),
  kind: OcrKind,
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
  const created = await withTenantWrite(deps.db, member.accountId, async (tx) => {
    const [att] = await tx
      .select()
      .from(schema.attachments)
      .where(
        and(
          eq(schema.attachments.accountId, member.accountId),
          eq(schema.attachments.id, b.attachment_id),
          isNull(schema.attachments.deletedAt),
        ),
      );
    if (att?.status !== "uploaded" || !att.plantId || !member.plantIds.includes(att.plantId))
      throw new AppError("not_found", { entity: "attachment" });
    if (!OCR_OWNERS.has(att.ownerType))
      throw new AppError("validation", { fields: ["attachment_id"], keys: ["not_a_slip_photo"] });

    const tripId = b.trip_id ?? (att.ownerType === "trip" || att.ownerType === "slip" ? att.ownerId : null);
    if (b.trip_id) {
      const [trip] = await tx
        .select({ plantId: schema.trips.plantId })
        .from(schema.trips)
        .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, b.trip_id)));
      if (!trip || !member.plantIds.includes(trip.plantId))
        throw new AppError("not_found", { entity: "trip" });
    }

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
    if (existing && existing.status !== "failed") return { row: existing, fresh: false };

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
      return { row: row!, fresh: true };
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
    return { row: row!, fresh: true };
  });

  if (created.fresh)
    await deps.jobs.enqueue(
      QUEUES.ocr,
      "ocr",
      { ocr_id: created.row.id, account_id: member.accountId, trace_id: traceId },
      { jobId: `${created.row.id}:${Date.now()}` },
    );
  return present(created.row);
}

/** GET /v1/ocr/:id: status and, once read, the suggested values with the reasons they are doubtful. */
export async function getOcr(deps: Pick<OcrDeps, "db">, member: Member, id: string) {
  return withTenant(deps.db, member.accountId, async (tx) => {
    const [row] = await tx
      .select({ r: schema.ocrResults, plantId: schema.attachments.plantId })
      .from(schema.ocrResults)
      .innerJoin(schema.attachments, eq(schema.attachments.id, schema.ocrResults.attachmentId))
      .where(and(eq(schema.ocrResults.accountId, member.accountId), eq(schema.ocrResults.id, id)));
    if (!row?.plantId || !member.plantIds.includes(row.plantId))
      throw new AppError("not_found", { entity: "ocr" });
    return present(row.r);
  });
}
