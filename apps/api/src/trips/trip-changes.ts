import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import {
  AppError,
  can,
  type DiffGate,
  type FieldChange,
  newId,
  PayMode,
  REASON_NOT_GIVEN,
  TRIP_AUDIT,
  TripBinReason,
  TripEditReason,
  type TripReason,
  TripRestoreReason,
  tripDiff,
} from "@crusherdesk/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import { assertDashboardViewer } from "../reports/access.ts";
import { audit, type OpCtx, parse } from "../sync/common.ts";
import {
  derivePaymentPostings,
  deriveTripPostings,
  invalid,
  money,
  positive,
  refreshCreditState,
  tripItems,
} from "./trip-core.ts";

// Trip edit, Bin and restore (docs/spec/logging-security.md §19 "Trip edit and Bin", calc-posting.md
// "Edits"). Every change runs in the caller's tenant write transaction (account lock held), moves the
// trip, its items, postings, linked gate payment and credit state together, and writes one append-only
// audit row with the reason and the exact before/after diff.

type TripRow = typeof schema.trips.$inferSelect;
type ItemRow = typeof schema.tripItems.$inferSelect;
type PaymentRow = typeof schema.payments.$inferSelect;

/** The changes a web or cabin edit may make; omitted fields keep their saved value. */
export const TripEditChanges = z
  .object({
    /** Every line the trip keeps: an `id` of a saved line, or a new line (no id) with its material. */
    items: z
      .array(
        z.object({
          id: z.uuid().optional(),
          material_id: z.uuid().optional(),
          qty_milli: positive,
          rate_paise: money.optional(),
        }),
      )
      .min(1)
      .max(10),
    gross_kg: positive.optional(),
    tare_kg: positive.optional(),
    discount_paise: money.optional(),
    vehicle_id: z.uuid().nullish(),
    vehicle_reg: z.string().trim().min(1).max(20).nullish(),
    customer_vehicle: z.boolean().optional(),
    party_id: z.uuid().optional(),
    site_id: z.uuid().nullish(),
    pay_mode: PayMode.optional(),
    /** Gate cash or UPI taken with the trip; capped at the new total. */
    gate_payment: z
      .object({ method: z.enum(["cash", "upi"]).optional(), amount_paise: money })
      .strict()
      .optional(),
    note: z.string().trim().max(300).nullish(),
    /** Required on REST; an older app's edit without one is saved as `not_given` and flagged. */
    reason: TripEditReason.optional(),
  })
  .strict();
export type TripEditChanges = z.infer<typeof TripEditChanges>;

export interface PreparedEdit {
  /** Full SyncTripPayload body for the shared upsert path. */
  body: Record<string, unknown>;
  changes: TripEditChanges;
  reason: TripReason;
  flags: string[];
}

/** Turns an edit into the trip's full payload; unchanged lines keep their pricing snapshot. */
export async function prepareEdit(
  tx: Tx,
  member: Member,
  trip: TripRow,
  raw: unknown,
): Promise<PreparedEdit> {
  const edit = parse(TripEditChanges, raw);
  if (
    member.hideMoney &&
    (edit.discount_paise !== undefined || edit.items.some((i) => i.rate_paise !== undefined))
  )
    throw new AppError("forbidden", { reason: "hide_money" });
  const lines = (await tripItems(tx, member.accountId, trip.id)).filter((i) => !i.deletedAt);
  const byId = new Map(lines.map((i) => [i.id, i]));
  const seen = new Set<string>();
  const items = edit.items.map((it, k) => {
    const saved = it.id ? byId.get(it.id) : undefined;
    if (it.id && (!saved || seen.has(it.id))) throw new AppError("stale_preview");
    if (it.id) seen.add(it.id);
    const material = it.material_id ?? saved?.materialId;
    if (!material) throw invalid(`items/${k}/material_id`, "required");
    return {
      id: it.id ?? newId(),
      material_id: material,
      qty_milli: it.qty_milli,
      // A kept material keeps its unit; a new or changed one is entered in its sell unit.
      ...(saved && saved.materialId === material ? { unit: saved.unit } : {}),
      ...(it.rate_paise === undefined ? {} : { rate_paise: it.rate_paise }),
    };
  });
  const vehicleChanged =
    edit.vehicle_id !== undefined || edit.vehicle_reg !== undefined || edit.customer_vehicle !== undefined;
  const partyId = edit.party_id ?? trip.partyId;
  const siteId = edit.site_id !== undefined ? edit.site_id : partyId === trip.partyId ? trip.siteId : null;
  const body = {
    plant_id: trip.plantId,
    vehicle_id: (vehicleChanged ? edit.vehicle_id : trip.vehicleId) ?? undefined,
    vehicle_reg: (vehicleChanged ? edit.vehicle_reg : trip.vehicleReg) ?? undefined,
    customer_vehicle: vehicleChanged
      ? edit.customer_vehicle || undefined
      : !trip.vehicleId && !trip.vehicleReg
        ? true
        : undefined,
    party_id: partyId,
    site_id: siteId ?? undefined,
    gross_kg: edit.gross_kg ?? trip.grossKg ?? undefined,
    tare_kg: edit.tare_kg ?? trip.tareKg ?? undefined,
    items,
    discount_paise: edit.discount_paise ?? trip.discountPaise,
    freight: {
      basis: trip.freightBasis,
      payee: trip.freightPayee ?? undefined,
      transporter_id: trip.transporterId ?? undefined,
      unit: trip.freightUnit ?? undefined,
      km_x10: trip.freightKmX10 ?? undefined,
      rate_paise: trip.freightRatePaise ?? undefined,
      amount_paise: trip.freightBasis === "fixed" ? trip.freightAmountPaise : undefined,
      billed: trip.freightBilled,
    },
    pay_mode: edit.pay_mode ?? trip.payMode,
    paid_now_paise: trip.paidNowPaise,
    royalty_pass_id: trip.royaltyPassId,
    device_at: trip.deviceAt.toISOString(),
    challan_no: trip.challanNo,
    status: trip.status,
    reprint_count: trip.reprintCount,
    note: edit.note === undefined ? trip.note : edit.note || null,
  };
  return {
    body,
    changes: edit,
    reason: edit.reason ?? { code: REASON_NOT_GIVEN },
    flags: edit.reason ? [] : ["reason_not_given"],
  };
}

/** Live gate payments of a trip (money in, linked by trip_id), oldest first. */
export async function liveGatePayments(tx: Tx, accountId: string, tripId: string): Promise<PaymentRow[]> {
  const p = schema.payments;
  return tx
    .select()
    .from(p)
    .where(and(eq(p.accountId, accountId), eq(p.tripId, tripId), eq(p.direction, "in"), isNull(p.deletedAt)))
    .orderBy(asc(p.createdAt), asc(p.id));
}

const gateOf = (rows: PaymentRow[]): DiffGate | null =>
  rows.length === 0
    ? null
    : { method: rows[0]!.method, amountPaise: rows.reduce((n, r) => n + r.amountPaise, 0) };

async function retirePayment(tx: Tx, member: Member, p: PaymentRow, at: Date) {
  const [row] = await tx
    .update(schema.payments)
    .set({ deletedAt: at, deletedBy: member.userId, updatedBy: member.userId })
    .where(and(eq(schema.payments.accountId, member.accountId), eq(schema.payments.id, p.id)))
    .returning();
  await derivePaymentPostings(tx, row!);
}

/**
 * The gate payment follows the edited trip (decision 9): credit removes it; cash or UPI pays the new
 * total (or the typed amount); partial keeps or takes the typed amount. Never more than the new total:
 * a typed amount over it is refused, a kept one is lowered to it. A cash or UPI trip without a linked
 * payment gets one only when the pay mode or the amount is changed here (an offline gate payment may
 * still be on its way). Returns the trip with `paid_now_paise` in step and the before/after gate.
 */
export async function syncGatePayment(
  tx: Tx,
  ctx: OpCtx,
  before: TripRow,
  trip: TripRow,
  edit: Pick<TripEditChanges, "gate_payment">,
): Promise<{ trip: TripRow; before: DiffGate | null; after: DiffGate | null }> {
  const { member, serverAt } = ctx;
  const live = await liveGatePayments(tx, member.accountId, trip.id);
  const was = gateOf(live);
  const [first, ...rest] = live;
  const modeChanged = before.payMode !== trip.payMode;
  let target: { method: PaymentRow["method"]; amountPaise: number } | null = null;
  if (trip.payMode !== "credit") {
    if (!first && !modeChanged && !edit.gate_payment) return { trip, before: was, after: was };
    const method =
      trip.payMode === "partial"
        ? (edit.gate_payment?.method ?? first?.method ?? "cash")
        : (trip.payMode as "cash" | "upi");
    let amount: number;
    if (edit.gate_payment) {
      amount = edit.gate_payment.amount_paise;
      if (amount > trip.totalPaise) throw invalid("gate_payment/amount_paise", "gate_exceeds_total");
    } else if (trip.payMode === "partial") {
      if (!first) throw invalid("gate_payment/amount_paise", "required");
      amount = Math.min(was!.amountPaise, trip.totalPaise);
    } else {
      // Paid in full stays paid in full; an earlier part payment is kept (never over the new total).
      amount =
        !first || modeChanged || was!.amountPaise === before.totalPaise
          ? trip.totalPaise
          : Math.min(was!.amountPaise, trip.totalPaise);
    }
    if (amount > 0) target = { method, amountPaise: amount };
  }
  const same =
    target !== null &&
    first !== undefined &&
    rest.length === 0 &&
    first.method === target.method &&
    first.amountPaise === target.amountPaise &&
    first.partyId === trip.partyId;
  if (!same && (target !== null || live.length > 0)) {
    if (!can(member, "payment.in.gate", trip.plantId)) throw new AppError("forbidden");
    if (!target) {
      for (const p of live) await retirePayment(tx, member, p, serverAt);
    } else if (first) {
      const [row] = await tx
        .update(schema.payments)
        .set({
          method: target.method,
          amountPaise: target.amountPaise,
          partyId: trip.partyId,
          updatedBy: member.userId,
        })
        .where(and(eq(schema.payments.accountId, member.accountId), eq(schema.payments.id, first.id)))
        .returning();
      await derivePaymentPostings(tx, row!);
      for (const p of rest) await retirePayment(tx, member, p, serverAt);
    } else {
      const [row] = await tx
        .insert(schema.payments)
        .values({
          id: newId(),
          accountId: member.accountId,
          plantId: trip.plantId,
          businessDate: trip.businessDate,
          partyId: trip.partyId,
          direction: "in",
          method: target.method,
          amountPaise: target.amountPaise,
          tripId: trip.id,
          deviceAt: serverAt,
          serverAt,
          createdBy: member.userId,
          updatedBy: member.userId,
        })
        .returning();
      await derivePaymentPostings(tx, row!);
    }
    if (first && first.partyId !== trip.partyId)
      await refreshCreditState(tx, member.accountId, first.partyId, member.userId);
  }
  const paidNow = target?.amountPaise ?? 0;
  let row = trip;
  if (trip.paidNowPaise !== paidNow) {
    [row] = (await tx
      .update(schema.trips)
      .set({ paidNowPaise: paidNow, updatedBy: member.userId })
      .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, trip.id)))
      .returning()) as [TripRow];
  }
  return { trip: row, before: was, after: target };
}

const diffLines = (items: ItemRow[]) =>
  items
    .filter((i) => !i.deletedAt)
    .map((i) => ({
      id: i.id,
      materialName: i.materialName,
      qtyMilli: i.qtyMilli,
      unit: i.unit,
      ratePaise: i.ratePaise,
    }));

/** Before/after of an edit: header fields, lines (by id) and the gate payment. */
export function editDiff(
  before: { trip: TripRow; items: ItemRow[]; gate: DiffGate | null },
  after: { trip: TripRow; items: ItemRow[]; gate: DiffGate | null },
): FieldChange[] {
  return tripDiff(
    { trip: before.trip, items: diffLines(before.items), gate: before.gate },
    { trip: after.trip, items: diffLines(after.items), gate: after.gate },
  );
}

/** What every trip change audit row carries besides its own details. */
export const changeMeta = (member: Member, trip: TripRow, reason: TripReason) => ({
  reason_code: reason.code,
  reason_note: reason.note ?? null,
  plant_id: trip.plantId,
  challan_no: trip.challanNo,
  actor_role: member.role,
});

/** The reason of a sync delete/restore op: the app's preset, or `not_given` from an older app. */
export function opReason(
  payload: Record<string, unknown>,
  kind: "bin" | "restore",
): { reason: TripReason; flags: string[] } {
  if (payload.reason === undefined)
    return { reason: { code: REASON_NOT_GIVEN }, flags: ["reason_not_given"] };
  return { reason: parse(kind === "bin" ? TripBinReason : TripRestoreReason, payload.reason), flags: [] };
}

async function storedTrip(tx: Tx, member: Member, id: string) {
  const [trip] = await tx
    .select()
    .from(schema.trips)
    .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)));
  if (!trip) throw new AppError("not_found", { entity: "trip" });
  // The stored row's plant decides, whatever the payload says (finding 5).
  if (!member.plantIds.includes(trip.plantId)) throw new AppError("forbidden");
  return trip;
}

/**
 * Move a trip to the Bin: never erased. Allowed for `trip.bin` at the trip's plant, inside the member's
 * history window, on an unbilled trip (owners and partners without a window: any age). The postings
 * and every live gate payment are reversed in the same transaction; the slip number stays used.
 */
export async function binTripTx(tx: Tx, ctx: OpCtx, id: string, reason: TripReason, flags: string[] = []) {
  const { member, serverAt } = ctx;
  const trip = await storedTrip(tx, member, id);
  if (trip.deletedAt) return trip;
  if (!can(member, "trip.bin", trip.plantId)) throw new AppError("forbidden");
  if (trip.invoiceId || trip.status === "billed") throw new AppError("locked", { reason: "already_billed" });
  const start = historyStart(member);
  if (start && trip.businessDate < start) throw new AppError("locked", { reason: "history_window" });
  const items = await tripItems(tx, member.accountId, id);
  const [binned] = (await tx
    .update(schema.trips)
    .set({
      deletedAt: serverAt,
      deletedBy: member.userId,
      binReason: reason.code,
      binNote: reason.note ?? null,
      updatedBy: member.userId,
    })
    .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)))
    .returning()) as [TripRow];
  await deriveTripPostings(tx, binned, items);
  const gate = await liveGatePayments(tx, member.accountId, id);
  for (const p of gate) {
    await retirePayment(tx, member, p, serverAt);
    await audit(tx, ctx, {
      entity: "payments",
      entityId: p.id,
      action: TRIP_AUDIT.binned,
      old: p,
      new: { trip_id: id },
    });
  }
  await refreshCreditState(tx, member.accountId, trip.partyId, member.userId);
  await audit(tx, ctx, {
    entity: "trips",
    entityId: id,
    action: TRIP_AUDIT.binned,
    old: trip,
    new: {
      ...changeMeta(member, trip, reason),
      snapshot: { trip, items: items.filter((i) => !i.deletedAt) },
      gate_payment_ids: gate.map((p) => p.id),
    },
    flags,
  });
  return binned;
}

/** Bin viewing and restoring: owner, partner (unless switched off); never Hide Money. */
export function assertRestorer(member: Member) {
  if (!can(member, "record.restore") || member.hideMoney) throw new AppError("forbidden");
}

/**
 * Bring a binned trip back: postings derived again and exactly the gate payments binned with it
 * restored (ids from its last `trip.binned` row). A pass now used by another trip is `duplicate_key`.
 */
export async function restoreTripTx(
  tx: Tx,
  ctx: OpCtx,
  id: string,
  reason: TripReason,
  flags: string[] = [],
) {
  const { member } = ctx;
  assertRestorer(member);
  const trip = await storedTrip(tx, member, id);
  if (!trip.deletedAt) return trip;
  const a = schema.auditLog;
  const [binRow] = await tx
    .select({ new: a.new })
    .from(a)
    .where(
      and(
        eq(a.accountId, member.accountId),
        eq(a.entity, "trips"),
        eq(a.entityId, id),
        eq(a.action, TRIP_AUDIT.binned),
      ),
    )
    .orderBy(desc(a.at))
    .limit(1);
  const binnedIds = ((binRow?.new as { gate_payment_ids?: string[] } | null)?.gate_payment_ids ?? []).filter(
    (x): x is string => typeof x === "string",
  );
  const [restored] = (await tx
    .update(schema.trips)
    .set({ deletedAt: null, deletedBy: null, binReason: null, binNote: null, updatedBy: member.userId })
    .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)))
    .returning()) as [TripRow];
  await deriveTripPostings(tx, restored, await tripItems(tx, member.accountId, id));
  const back: string[] = [];
  if (binnedIds.length > 0) {
    const p = schema.payments;
    const rows = await tx
      .update(p)
      .set({ deletedAt: null, deletedBy: null, updatedBy: member.userId })
      .where(
        and(
          eq(p.accountId, member.accountId),
          eq(p.tripId, id),
          inArray(p.id, binnedIds),
          isNotNull(p.deletedAt),
        ),
      )
      .returning();
    for (const row of rows) {
      await derivePaymentPostings(tx, row);
      back.push(row.id);
      await audit(tx, ctx, {
        entity: "payments",
        entityId: row.id,
        action: TRIP_AUDIT.restored,
        new: { trip_id: id },
      });
    }
  }
  await refreshCreditState(tx, member.accountId, restored.partyId, member.userId);
  await audit(tx, ctx, {
    entity: "trips",
    entityId: id,
    action: TRIP_AUDIT.restored,
    new: { ...changeMeta(member, restored, reason), gate_payment_ids: back },
    flags,
  });
  return restored;
}

const TRIP_ACTIONS: Record<string, string> = {
  update: TRIP_AUDIT.edited,
  delete: TRIP_AUDIT.binned,
  restore: TRIP_AUDIT.restored,
};

/**
 * GET /v1/trips/:id/history: every audit row of the trip, oldest first, with who (name, role), when,
 * why and the exact before/after. Owner and partner only (money is in the diff); binned trips too.
 */
export async function tripHistory(db: Db, member: Member, id: string) {
  assertDashboardViewer(member);
  return withTenant(db, member.accountId, async (tx) => {
    const trip = await storedTrip(tx, member, id);
    const a = schema.auditLog;
    const rows = await tx
      .select()
      .from(a)
      .where(and(eq(a.accountId, member.accountId), eq(a.entity, "trips"), eq(a.entityId, id)))
      .orderBy(asc(a.at), asc(a.id));
    const actors = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => Boolean(x)))];
    const people = await actorNames(tx, member.accountId, actors);
    return {
      trip_id: trip.id,
      challan_no: trip.challanNo,
      deleted_at: trip.deletedAt,
      entries: rows.map((r) => {
        const extra = (r.new ?? {}) as Record<string, unknown>;
        const legacyDiff =
          r.action === "update" && r.old && r.new
            ? tripDiff({ trip: r.old as TripRow }, { trip: r.new as TripRow })
            : [];
        return {
          id: r.id,
          action: TRIP_ACTIONS[r.action] ?? r.action,
          at: r.at,
          actor_user_id: r.actorUserId,
          actor_name: r.actorUserId ? (people.get(r.actorUserId)?.name ?? null) : null,
          actor_role:
            (typeof extra.actor_role === "string" ? extra.actor_role : null) ??
            (r.actorUserId ? (people.get(r.actorUserId)?.role ?? null) : null),
          reason_code: typeof extra.reason_code === "string" ? extra.reason_code : null,
          reason_note: typeof extra.reason_note === "string" ? extra.reason_note : null,
          flags: r.flags ?? [],
          changes: Array.isArray(extra.diff) ? (extra.diff as FieldChange[]) : legacyDiff,
        };
      }),
    };
  });
}

/** Names and roles of account members, for audit and Bin rows. */
export async function actorNames(tx: Tx, accountId: string, userIds: string[]) {
  if (userIds.length === 0) return new Map<string, { name: string; role: string }>();
  const rows = await tx
    .select({ id: schema.users.id, name: schema.users.name, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.accountId, accountId), inArray(schema.memberships.userId, userIds)));
  return new Map(rows.map((r) => [r.id, { name: r.name, role: r.role }]));
}
