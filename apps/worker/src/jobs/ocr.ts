import { readFile } from "node:fs/promises";
import type { OcrExtractor } from "@crusherdesk/adapters/ai";
import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { newId, validatePass, validateSlip, weightDifferences } from "@crusherdesk/shared";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { insideRoot } from "./purge-files.ts";

export interface OcrJobData {
  ocr_id: string;
  account_id: string;
  trace_id?: string | null;
  generation?: number;
}

/**
 * `ocr` queue: reads one slip or pass photo with the vision adapter and records what it saw.
 * Validation decides `done` or `low_confidence` (with reason codes). A trip's typed weights are
 * never written here: differences are stored on the result and raised once in the attention feed
 * (docs/spec/ux-print.md §17, QA 60). `final` marks the last retry, where a provider error ends
 * as `failed` instead of staying queued.
 */
export async function runOcr(
  db: Db,
  deps: { filesRoot: string; extractor: OcrExtractor },
  data: OcrJobData,
  opts: { final: boolean },
) {
  const accountId = data.account_id;
  const currentJob = and(
    eq(schema.ocrResults.accountId, accountId),
    eq(schema.ocrResults.id, data.ocr_id),
    data.generation === undefined ? undefined : eq(schema.ocrResults.serverSeq, data.generation),
  );
  async function load(tx: Tx) {
    const [r] = await tx
      .select({ result: schema.ocrResults, att: schema.attachments })
      .from(schema.ocrResults)
      .innerJoin(schema.attachments, eq(schema.attachments.id, schema.ocrResults.attachmentId))
      .where(
        and(
          eq(schema.ocrResults.accountId, accountId),
          eq(schema.ocrResults.id, data.ocr_id),
          isNull(schema.attachments.deletedAt),
        ),
      );
    if (r?.att.status !== "uploaded" || !r.att.plantId) return null;
    if (
      r.att.ownerType !== "pass" &&
      (!(r.att.ownerType === "trip" || r.att.ownerType === "slip") || r.att.ownerId !== r.result.tripId)
    )
      return null;
    const [trip] = r.result.tripId
      ? await tx
          .select({
            vehicleReg: schema.trips.vehicleReg,
            grossKg: schema.trips.grossKg,
            tareKg: schema.trips.tareKg,
            netKg: schema.trips.netKg,
          })
          .from(schema.trips)
          .where(
            and(
              eq(schema.trips.accountId, accountId),
              eq(schema.trips.id, r.result.tripId),
              eq(schema.trips.plantId, r.att.plantId),
              r.att.ownerType === "pass" ? eq(schema.trips.royaltyPassId, r.att.ownerId) : undefined,
              isNull(schema.trips.deletedAt),
              notInArray(schema.trips.status, ["cancelled", "rejected"]),
            ),
          )
      : [];
    if (r.result.tripId && !trip) return null;
    return { ...r, trip };
  }
  const found = await withTenant(db, accountId, load);
  if (!found) throw new Error("ocr_result_missing");
  if (
    found.result.status !== "queued" ||
    (data.generation !== undefined && data.generation !== found.result.serverSeq)
  )
    return found.result.status;

  const started = Date.now();
  try {
    const path = insideRoot(deps.filesRoot, found.att.storageKey);
    if (path === null) throw new Error("storage_key_outside_root");
    const image = new Uint8Array(await readFile(path));
    const out = await deps.extractor.extract({
      kind: found.result.kind as "slip" | "pass",
      image,
      mime: found.att.mime ?? "image/jpeg",
    });

    const ctx = { vehicleReg: found.trip?.vehicleReg ?? null };
    const reasons = out.kind === "slip" ? validateSlip(out.fields, ctx) : validatePass(out.fields, ctx);
    const differences =
      out.kind === "slip" && found.trip
        ? weightDifferences(
            { gross_kg: found.trip.grossKg, tare_kg: found.trip.tareKg, net_kg: found.trip.netKg },
            out.fields,
          )
        : [];
    const status = reasons.length === 0 ? "done" : "low_confidence";

    await withTenantWrite(db, accountId, async (tx) => {
      const live = await load(tx);
      if (live?.result.status !== "queued" || live.result.serverSeq !== found.result.serverSeq) return;
      await tx
        .update(schema.ocrResults)
        .set({
          status,
          fields: out.fields,
          reasons,
          differences,
          model: out.model,
          costMicroUsd: out.costMicroUsd,
          latencyMs: Date.now() - started,
        })
        .where(currentJob);
      if (differences.length > 0 && found.result.tripId) {
        await tx.insert(schema.auditLog).values({
          id: newId(),
          accountId,
          entity: "trips",
          entityId: found.result.tripId,
          action: "ocr_difference",
          traceId: data.trace_id ?? null,
          // Only which weights differ, never the numbers: the result row holds those.
          new: { ocr_id: found.result.id, fields: differences.map((d) => d.field) },
          flags: ["ocr_weight_difference"],
        });
      }
    });
    return status;
  } catch (err) {
    if (opts.final)
      await withTenantWrite(db, accountId, (tx) =>
        tx
          .update(schema.ocrResults)
          .set({ status: "failed", latencyMs: Date.now() - started })
          .where(and(currentJob, eq(schema.ocrResults.status, "queued"))),
      );
    throw err;
  }
}
