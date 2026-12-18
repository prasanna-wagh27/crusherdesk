import { type Db, schema, withTenantWrite } from "@crusherdesk/db";
import { AppError, newId, TripBinReason, TripEditReason, TripRestoreReason } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { applyOp } from "../sync/handlers.ts";
import { presentOne } from "./lifecycle.ts";
import { TripEditChanges } from "./trip-changes.ts";

// REST for web: PATCH /v1/trips/:id, POST /v1/trips/:id/bin, POST /v1/trips/:id/restore. Each is one
// tenant write transaction through the same handlers a device's sync op uses, so web and phones can
// never drift apart; the reason is required here (an older app's sync op may still come without one).

export const EditTripBody = z
  .object({
    base_version: z.number().int().nonnegative(),
    changes: TripEditChanges.omit({ reason: true }),
    reason: TripEditReason,
  })
  .strict();
export const BinTripBody = z.object({ reason: TripBinReason }).strict();
export const RestoreTripBody = z.object({ reason: TripRestoreReason }).strict();

const pgCode = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
};

async function change(
  db: Db,
  member: Member,
  id: string,
  traceId: string,
  op: {
    action: "upsert" | "delete" | "restore";
    payload: Record<string, unknown>;
    base_version: number | null;
  },
) {
  try {
    return await withTenantWrite(db, member.accountId, async (tx) => {
      const ctx = { member, traceId, serverAt: new Date() };
      await applyOp(tx, ctx, { op_id: newId(), entity: "trips", entity_id: id, ...op });
      const [trip] = await tx
        .select()
        .from(schema.trips)
        .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)));
      return presentOne(tx, member, trip!);
    });
  } catch (err) {
    // A restored trip's royalty pass taken by another live trip since (unique index).
    if (pgCode(err) === "23505") throw new AppError("duplicate_key");
    throw err;
  }
}

export const editTrip = (
  db: Db,
  member: Member,
  id: string,
  body: z.infer<typeof EditTripBody>,
  traceId: string,
) =>
  change(db, member, id, traceId, {
    action: "upsert",
    payload: { web_edit: { ...body.changes, reason: body.reason } },
    base_version: body.base_version,
  });

export const binTrip = (
  db: Db,
  member: Member,
  id: string,
  body: z.infer<typeof BinTripBody>,
  traceId: string,
) =>
  change(db, member, id, traceId, { action: "delete", payload: { reason: body.reason }, base_version: null });

export const restoreTrip = (
  db: Db,
  member: Member,
  id: string,
  body: z.infer<typeof RestoreTripBody>,
  traceId: string,
) =>
  change(db, member, id, traceId, {
    action: "restore",
    payload: { reason: body.reason },
    base_version: null,
  });
