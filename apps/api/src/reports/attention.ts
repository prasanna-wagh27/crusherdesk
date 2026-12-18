import { type Db, fuelAttention, schema, type Tx, withTenant } from "@crusherdesk/db";
import { addDays, businessDateIST, istDayStart, TRIP_AUDIT } from "@crusherdesk/shared";
import { and, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { cashInHand } from "../cash/cashbook.ts";
import type { Member } from "../member.ts";
import { assertDashboardViewer } from "./access.ts";

/** How far back the feed looks for counted days whose cash changed after the count. */
const COUNT_CHANGE_DAYS = 30;

export const AttentionQuery = z.object({ date: z.iso.date().optional() });

/** Audit flags → the Needs Attention category an owner reads them under. */
const FLAG_CATEGORY: Record<string, string> = {
  edited_after_print: "edit",
  concurrent_edit: "edit",
  rate_override: "override",
  credit_override: "override",
  capacity_edited: "override",
  credit_breach_offline: "offline_breach",
  oversell_offline: "offline_breach",
  clock_drift: "clock_drift",
  pass_short: "pass_short",
  tons_unknown: "tons_unknown",
  ocr_weight_difference: "ocr_difference",
  photo_skipped: "photo_skipped",
  reason_not_given: "edit", // an older app edited or binned a trip without a reason
};

/** Audit actions read as a delete: the older `delete` and a trip moved to the Bin. */
const isDelete = (r: { entity: string; action: string }) =>
  r.action === "delete" || (r.action === TRIP_AUDIT.binned && r.entity === "trips");

/** Open rows of `nightly_flags` → the category an owner reads them under. */
const NIGHTLY_CATEGORY: Record<string, string> = {
  vehicle_doc_expiry: "vehicle_doc",
  low_royalty: "low_royalty",
  low_stock: "low_stock",
  totals_mismatch: "totals_mismatch",
};

type Cols = Record<string, AnyPgColumn>;
/** Entities whose audit rows can be tied to a plant (their table has plant_id). */
const PLANT_TABLES: Record<string, PgTable> = {
  trips: schema.trips,
  payments: schema.payments,
  expenses: schema.expenses,
  cash_transfers: schema.cashTransfers,
  boulder_entries: schema.boulderEntries,
  fuel_entries: schema.fuelEntries,
  stock_adjustments: schema.stockAdjustments,
  royalty_purchases: schema.royaltyPurchases,
};

export interface AttentionItem {
  category: string;
  code: string;
  entity: string;
  entity_id: string;
  plant_id: string | null;
  at: Date | null;
  ref?: string | null;
  difference_paise?: number;
}

/**
 * Everything an owner should look at for a business date, newest first within a category:
 * edits, overrides, deletes, unsigned slips, drawer differences, clock drift, short passes,
 * unknown tons, offline breaches and rejected sync ops. Items come from the audit log, the trips
 * and the day closings; nothing here repeats a value, only ids, flags and references.
 */
export async function attentionItems(
  tx: Tx,
  member: Member,
  plants: string[],
  date: string,
): Promise<AttentionItem[]> {
  const items: AttentionItem[] = [];
  const from = istDayStart(date);
  const to = istDayStart(addDays(date, 1));
  const a = schema.auditLog;

  // 1. flagged or deleted records, by the audit rows of the day
  const rows = await tx
    .select({ entity: a.entity, entityId: a.entityId, action: a.action, flags: a.flags, at: a.at })
    .from(a)
    .where(
      and(
        eq(a.accountId, member.accountId),
        gte(a.at, from),
        lt(a.at, to),
        or(inArray(a.action, ["delete", TRIP_AUDIT.binned]), sql`${a.flags} is not null`),
      ),
    )
    .orderBy(sql`${a.at} desc`);
  const plantOf = new Map<string, string>();
  for (const [entity, table] of Object.entries(PLANT_TABLES)) {
    const ids = [...new Set(rows.filter((r) => r.entity === entity).map((r) => r.entityId))];
    if (ids.length === 0) continue;
    const c = table as unknown as Cols;
    const found = (await tx
      .select({ id: c.id!, plantId: c.plantId! })
      .from(table)
      .where(and(eq(c.accountId!, member.accountId), inArray(c.id!, ids)))) as {
      id: string;
      plantId: string;
    }[];
    for (const f of found) plantOf.set(f.id, f.plantId);
  }
  for (const r of rows) {
    const plant = plantOf.get(r.entityId) ?? null;
    // a plant record outside the member's plants is not theirs to see (53)
    if (r.entity in PLANT_TABLES && (plant === null || !plants.includes(plant))) continue;
    const base = { entity: r.entity, entity_id: r.entityId, plant_id: plant, at: r.at };
    if (isDelete(r)) items.push({ category: "delete", code: "delete", ...base });
    for (const flag of r.flags ?? []) {
      const category = FLAG_CATEGORY[flag];
      if (category) items.push({ category, code: flag, ...base });
    }
  }

  // 1b. boulder loads saved without a supplier rate: priced at ₹0 and posting nothing until a rate
  // exists (spec §3.3). Shown every day until a rate is added, then re-pricing clears them.
  const be = schema.boulderEntries;
  const unpriced = await tx
    .select({ id: be.id, plantId: be.plantId, slipNo: be.slipNo, entryNo: be.entryNo, at: be.deviceAt })
    .from(be)
    .where(
      and(
        eq(be.accountId, member.accountId),
        inArray(be.plantId, plants),
        isNull(be.deletedAt),
        eq(be.status, "active"),
        eq(be.pricingSource, "rate_missing"),
        lte(be.businessDate, date),
      ),
    )
    .orderBy(be.businessDate, be.id);
  for (const u of unpriced)
    items.push({
      category: "rate_missing",
      code: "rate_missing",
      entity: "boulder_entries",
      entity_id: u.id,
      plant_id: u.plantId,
      at: u.at,
      ref: u.entryNo ?? u.slipNo,
    });

  // 1c. diesel (spec §6): an interval of a truck below 0.75 × its 30-day km/L, of a machine above
  // 1.25 × its L/hr, and a meter that went down without "meter changed". Worked out over each truck's
  // and machine's whole history in (business_date, device_at, id) order, so a late-syncing offline
  // entry never causes a false rollback; shown on the day of the entry, or the day it reached us.
  const alerts = await fuelAttention(tx, { accountId: member.accountId, plantIds: plants, to: date });
  if (alerts.length > 0) {
    const fe = schema.fuelEntries;
    const at = new Map(
      (
        await tx
          .select({ id: fe.id, serverAt: fe.serverAt, deviceAt: fe.deviceAt, reg: fe.vehicleReg })
          .from(fe)
          .where(
            and(
              eq(fe.accountId, member.accountId),
              inArray(
                fe.id,
                alerts.map((a) => a.entryId),
              ),
            ),
          )
      ).map((r) => [r.id, r]),
    );
    for (const a of alerts) {
      const e = at.get(a.entryId);
      const received = e?.serverAt ?? null;
      const today = a.businessDate === date || (received !== null && received >= from && received < to);
      if (!today) continue;
      items.push({
        category: a.code === "meter_rollback" ? "meter_rollback" : "diesel_efficiency",
        code: a.code,
        entity: "fuel_entries",
        entity_id: a.entryId,
        plant_id: a.plantId,
        at: e?.deviceAt ?? received,
        ref: e?.reg ?? null,
      });
    }
  }

  // 2. slips nobody signed yet, on plants that track them
  const t = schema.trips;
  const unsigned = await tx
    .select({ id: t.id, plantId: t.plantId, challanNo: t.challanNo, at: t.deviceAt })
    .from(t)
    .innerJoin(schema.plantSettings, eq(schema.plantSettings.plantId, t.plantId))
    .where(
      and(
        eq(t.accountId, member.accountId),
        inArray(t.plantId, plants),
        isNull(t.deletedAt),
        isNull(t.signedAt),
        inArray(t.status, ["printed", "billed"]),
        lte(t.businessDate, date),
        eq(schema.plantSettings.signedSlipTracking, true),
      ),
    )
    .orderBy(t.businessDate, t.challanNo);
  for (const u of unsigned)
    items.push({
      category: "unsigned",
      code: "unsigned_slip",
      entity: "trips",
      entity_id: u.id,
      plant_id: u.plantId,
      at: u.at,
      ref: u.challanNo,
    });

  // 3. drawer differences at closing
  const dc = schema.dayClosings;
  const diffs = await tx
    .select()
    .from(dc)
    .where(
      and(
        eq(dc.accountId, member.accountId),
        inArray(dc.plantId, plants),
        eq(dc.businessDate, date),
        ne(dc.differencePaise, 0),
        isNull(dc.reopenedAt),
      ),
    );
  for (const d of diffs)
    items.push({
      category: "drawer_difference",
      code: "drawer_difference",
      entity: "day_closings",
      entity_id: d.id,
      plant_id: d.plantId,
      at: d.closedServerAt,
      difference_paise: d.differencePaise,
    });

  // 3b. counted days whose cash changed after the count. A counted day never locks, so a late
  // entry, edit or delete still lands; the count is marked instead. A count covers the days since
  // the plant's previous count, so a change on any of those days (written after the count, by
  // server_seq) marks it. The amount is how far that day's Cash in Hand has moved since the count.
  const cp = schema.cashPostings;
  const windowStart = addDays(date, -COUNT_CHANGE_DAYS);
  for (const plantId of plants) {
    const counts = await tx
      .select()
      .from(dc)
      .where(
        and(
          eq(dc.accountId, member.accountId),
          eq(dc.plantId, plantId),
          lte(dc.businessDate, date),
          isNull(dc.reopenedAt),
        ),
      )
      .orderBy(dc.businessDate);
    let prev: string | null = null;
    for (const c of counts) {
      const since = prev;
      prev = c.businessDate;
      if (c.businessDate < windowStart) continue;
      const [changed] = await tx
        .select({ id: cp.id })
        .from(cp)
        .where(
          and(
            eq(cp.accountId, member.accountId),
            eq(cp.plantId, plantId),
            lte(cp.businessDate, c.businessDate),
            since ? sql`${cp.businessDate} > ${since}` : undefined,
            sql`${cp.serverSeq} > ${c.serverSeq}`,
          ),
        )
        .limit(1);
      if (!changed) continue;
      items.push({
        category: "count_changed",
        code: "count_changed",
        entity: "day_closings",
        entity_id: c.id,
        plant_id: plantId,
        at: c.closedServerAt,
        ref: c.businessDate,
        difference_paise:
          (await cashInHand(tx, member.accountId, plantId, c.businessDate)) - c.expectedCashPaise,
      });
    }
  }

  // 4. ops the server turned down. Account-level (no plant), so owners only.
  if (member.role === "owner") {
    const s = schema.syncOps;
    const rejected = await tx
      .select({ entity: s.entity, entityId: s.entityId, code: s.rejectCode, at: s.receivedAt })
      .from(s)
      .where(
        and(
          eq(s.accountId, member.accountId),
          eq(s.result, "rejected"),
          gte(s.receivedAt, from),
          lt(s.receivedAt, to),
          notInArray(s.rejectCode, ["duplicate_key"]),
        ),
      )
      .orderBy(sql`${s.receivedAt} desc`);
    for (const r of rejected)
      items.push({
        category: "sync_rejected",
        code: r.code ?? "rejected",
        entity: r.entity,
        entity_id: r.entityId,
        plant_id: null,
        at: r.at,
      });
  }

  // 5. causes the nightly job found and has not seen clear yet; plant-less ones (vehicle papers) are for everyone
  const nf = schema.nightlyFlags;
  const raised = await tx
    .select()
    .from(nf)
    .where(
      and(
        eq(nf.accountId, member.accountId),
        isNull(nf.clearedOn),
        or(isNull(nf.plantId), inArray(nf.plantId, plants)),
      ),
    )
    .orderBy(nf.raisedOn, nf.id);
  for (const r of raised)
    items.push({
      category: NIGHTLY_CATEGORY[r.code] ?? r.code,
      code: r.code,
      entity: r.entity,
      entity_id: r.entityId,
      plant_id: r.plantId,
      at: istDayStart(r.raisedOn),
      ref: r.detail || null,
    });
  return items;
}

export const attentionCount = async (tx: Tx, member: Member, plants: string[], date: string) =>
  (await attentionItems(tx, member, plants, date)).length;

/** GET /v1/attention?date= (owner, partner). */
export async function attention(db: Db, member: Member, q: z.infer<typeof AttentionQuery>) {
  assertDashboardViewer(member);
  const date = q.date ?? businessDateIST(new Date());
  return withTenant(db, member.accountId, async (tx) => {
    const items = await attentionItems(tx, member, member.plantIds, date);
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.category] = (counts[i.category] ?? 0) + 1;
    return { date, counts, items };
  });
}
