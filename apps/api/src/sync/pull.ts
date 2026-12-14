import { type Db, schema, withTenant } from "@crusherdesk/db";
import {
  addDays,
  businessDateIST,
  can,
  HIDE_MONEY_EXCLUDED,
  HIDE_MONEY_FIELDS,
  stripFields,
} from "@crusherdesk/shared";
import { and, asc, eq, getTableColumns, gt, gte, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Logger } from "pino";
import { z } from "zod";
import { logEvent } from "../logger.ts";
import { historyStart, type Member } from "../member.ts";

export const PullQuery = z.object({
  cursor: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
});
export type PullQuery = z.infer<typeof PullQuery>;

/**
 * Members without a history window keep a rolling 90 days of transactional rows on the device
 * (first sync and after); older records are online-only. Rolling rather than first-page-only,
 * so every page of a first sync applies the same floor and the cursor stays exact.
 */
const DEVICE_DAYS = 90;

type Cols = Record<string, AnyPgColumn>;
interface Scope {
  member: Member;
  /** business_date floor for dated entities, or null. */
  since: string | null;
}

interface PullSpec {
  entity: string;
  table: PgTable;
  /** plant_id must be one of the member's plants; "nullable" also lets account-wide rows through. */
  plant?: "required" | "nullable";
  /** Has business_date: the history window applies. */
  dated?: boolean;
  /** Extra scope beyond account + plant + window. */
  where?: (s: Scope, c: Cols) => SQL | undefined;
  /** Role gate. */
  when?: (m: Member) => boolean;
  /**
   * Derived postings: a retired row (deleted_at set) is sent on incremental pulls so the device
   * drops its copy; a first sync (cursor 0) has nothing to drop and never receives one.
   */
  posting?: boolean;
}

const billingPlants = (m: Member) => m.plantIds.filter((id) => can(m, "invoice.create", id));
const own = (s: Scope, c: Cols) => (s.member.hideMoney ? eq(c.createdBy!, s.member.userId) : undefined);
const tripScope = (s: Scope) => {
  const t = schema.trips;
  return and(
    eq(t.accountId, s.member.accountId),
    inArray(t.plantId, s.member.plantIds),
    s.since ? gte(t.businessDate, s.since) : undefined,
  );
};

/**
 * What a device pulls (sync-numbering.md "Pull", logging-security.md §14). Masters are
 * account-wide; plant rows are limited to the member's plants; transactional rows to the
 * history window. Hide Money: HIDE_MONEY_EXCLUDED never leave, HIDE_MONEY_FIELDS are stripped.
 */
const SPECS: PullSpec[] = [
  { entity: "plants", table: schema.plants, where: (s, c) => inArray(c.id!, s.member.plantIds) },
  { entity: "plant_settings", table: schema.plantSettings, plant: "required" },
  { entity: "memberships", table: schema.memberships, where: (s, c) => eq(c.userId!, s.member.userId) },
  { entity: "materials", table: schema.materials, plant: "nullable" },
  { entity: "parties", table: schema.parties },
  { entity: "party_sites", table: schema.partySites },
  { entity: "party_opening_dues", table: schema.partyOpeningDues, plant: "nullable" },
  { entity: "rates", table: schema.rates, plant: "nullable" },
  { entity: "freight_rates", table: schema.freightRates },
  { entity: "boulder_rates", table: schema.boulderRates, plant: "nullable" },
  { entity: "machinery", table: schema.machinery, plant: "nullable" },
  { entity: "vehicles", table: schema.vehicles },
  { entity: "royalty_passes", table: schema.royaltyPasses, plant: "required" },
  { entity: "challan_series", table: schema.challanSeries, plant: "required" },
  {
    entity: "device_number_blocks",
    table: schema.deviceNumberBlocks,
    where: (s, c) => eq(c.deviceId!, s.member.deviceId ?? sql`null`),
  },
  { entity: "trips", table: schema.trips, plant: "required", dated: true },
  {
    entity: "trip_items",
    table: schema.tripItems,
    where: (s, c) =>
      inArray(c.tripId!, sql`(select ${schema.trips.id} from ${schema.trips} where ${tripScope(s)})`),
  },
  {
    entity: "payments",
    table: schema.payments,
    plant: "required",
    dated: true,
    where: (s, c) => {
      if (!s.member.hideMoney) return undefined;
      const t = schema.trips;
      return and(
        own(s, c),
        eq(c.direction!, "in"),
        sql`exists (select 1 from ${t} where ${and(
          eq(t.id, c.tripId!),
          eq(t.accountId, s.member.accountId),
          eq(t.plantId, c.plantId!),
          eq(t.createdBy, s.member.userId),
          isNull(t.deletedAt),
        )})`,
      );
    },
  },
  { entity: "expenses", table: schema.expenses, plant: "required", dated: true, where: own },
  { entity: "cash_transfers", table: schema.cashTransfers, plant: "required", dated: true },
  { entity: "day_closings", table: schema.dayClosings, plant: "required", dated: true },
  { entity: "boulder_entries", table: schema.boulderEntries, plant: "required", dated: true },
  { entity: "fuel_entries", table: schema.fuelEntries, plant: "required", dated: true },
  { entity: "royalty_purchases", table: schema.royaltyPurchases, plant: "required", dated: true },
  { entity: "stock_adjustments", table: schema.stockAdjustments, plant: "required", dated: true },
  // Postings in full (balances need every row); never to Hide Money members.
  // A posting with deleted_at set is a removal: the device deletes its row (sync-numbering.md "Pull").
  { entity: "party_postings", table: schema.partyPostings, plant: "nullable", posting: true },
  { entity: "cash_postings", table: schema.cashPostings, plant: "required", posting: true },
  { entity: "stock_postings", table: schema.stockPostings, plant: "required", posting: true },
  {
    entity: "invoices",
    table: schema.invoices,
    plant: "required",
    when: (m) => billingPlants(m).length > 0,
    where: (s, c) => inArray(c.plantId!, billingPlants(s.member)),
  },
  {
    entity: "invoice_lines",
    table: schema.invoiceLines,
    when: (m) => billingPlants(m).length > 0,
    where: (s, c) =>
      inArray(
        c.invoiceId!,
        sql`(select ${schema.invoices.id} from ${schema.invoices} where ${and(
          eq(schema.invoices.accountId, s.member.accountId),
          inArray(schema.invoices.plantId, billingPlants(s.member)),
        )})`,
      ),
  },
  {
    entity: "attachments",
    table: schema.attachments,
    where: (s, c) => or(isNull(c.plantId!), inArray(c.plantId!, s.member.plantIds)),
  },
];

export type Row = Record<string, unknown> & { serverSeq: number };

export function redact(entity: string, row: Row, member: Member): Record<string, unknown> {
  if (!member.hideMoney) return row;
  const fields = HIDE_MONEY_FIELDS[entity];
  const out = fields ? stripFields(row, fields) : row;
  // The gate cash an operator typed is the one amount that comes back to them (§14).
  if (entity === "trips" && row.createdBy === member.userId) out.paidNowPaise = row.paidNowPaise;
  // Likewise what he paid a supplier at the gate: his own entries only (spec §3.2).
  if (entity === "boulder_entries" && row.createdBy !== member.userId) delete out.paidNowPaise;
  return out;
}

/**
 * GET /v1/sync/pull. All tables are read in one REPEATABLE READ snapshot. Every writer takes
 * the account lock before its rows get a server_seq, so within an account server_seq order is
 * commit order and no row with a lower seq can commit after this snapshot (scenario 61).
 */
export async function pullRows(deps: { db: Db; log: Logger }, member: Member, q: PullQuery) {
  const started = Date.now();
  const { accountId } = member;
  const since = historyStart(member) ?? addDays(businessDateIST(new Date()), -(DEVICE_DAYS - 1));
  const scope: Scope = { member, since };
  const specs = SPECS.filter(
    (s) => (s.when?.(member) ?? true) && !(member.hideMoney && HIDE_MONEY_EXCLUDED.includes(s.entity)),
  );

  const { found, tombstones } = await withTenant(
    deps.db,
    accountId,
    async (tx) => {
      const found: { entity: string; row: Row }[] = [];
      for (const spec of specs) {
        const c = getTableColumns(spec.table) as Cols;
        const plant =
          spec.plant === "required"
            ? inArray(c.plantId!, member.plantIds)
            : spec.plant === "nullable"
              ? or(isNull(c.plantId!), inArray(c.plantId!, member.plantIds))
              : undefined;
        const rows = (await tx
          .select()
          .from(spec.table)
          .where(
            and(
              eq(c.accountId!, accountId),
              gt(c.serverSeq!, q.cursor),
              plant,
              spec.dated && since ? gte(c.businessDate!, since) : undefined,
              spec.where?.(scope, c),
              spec.posting && q.cursor === 0 ? isNull(c.deletedAt!) : undefined,
            ),
          )
          .orderBy(asc(c.serverSeq!))
          .limit(q.limit + 1)) as Row[];
        for (const row of rows) found.push({ entity: spec.entity, row });
      }
      const tombstones = await tx
        .select({
          entity: schema.tombstones.entity,
          entity_id: schema.tombstones.entityId,
          server_seq: schema.tombstones.serverSeq,
        })
        .from(schema.tombstones)
        .where(and(eq(schema.tombstones.accountId, accountId), gt(schema.tombstones.serverSeq, q.cursor)))
        .orderBy(asc(schema.tombstones.serverSeq))
        .limit(q.limit + 1);
      return { found, tombstones };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  // Merge by server_seq and cut at `limit`. Each table returned up to limit+1 rows, so every
  // row at or below the cut is here: nothing is skipped when the next page starts after it.
  const seqs = [...found.map((f) => f.row.serverSeq), ...tombstones.map((t) => t.server_seq)].sort(
    (a, b) => a - b,
  );
  const hasMore = seqs.length > q.limit;
  const cut = hasMore ? seqs[q.limit - 1]! : (seqs.at(-1) ?? q.cursor);

  const rows: Record<string, Record<string, unknown>[]> = {};
  let sent = 0;
  for (const { entity, row } of found) {
    if (row.serverSeq > cut) continue;
    const list = rows[entity] ?? [];
    list.push(redact(entity, row, member));
    rows[entity] = list;
    sent++;
  }
  const graves = tombstones.filter((t) => t.server_seq <= cut);

  if (!hasMore && member.deviceId) {
    // Best effort and never waiting: a pull must not queue behind a long write for this.
    await withTenant(deps.db, accountId, async (tx) => {
      const got = await tx.execute<{ ok: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${accountId}::text, 0)) as ok`,
      );
      if (got.rows[0]?.ok)
        await tx
          .update(schema.devices)
          .set({ lastSyncAt: new Date(), lastSeenAt: new Date() })
          .where(and(eq(schema.devices.accountId, accountId), eq(schema.devices.id, member.deviceId!)));
    });
  }

  logEvent(
    deps.log,
    "info",
    "sync.pull",
    {
      cursor: q.cursor,
      rows: sent,
      tombstones: graves.length,
      has_more: hasMore,
      dur_ms: Date.now() - started,
    },
    { account_id: accountId, device_id: member.deviceId ?? undefined },
  );
  return {
    rows,
    tombstones: graves,
    next_cursor: Math.max(cut, q.cursor),
    has_more: hasMore,
    // The phone dates its offline entries from this, not from its own clock (third pass #4).
    server_at: new Date().toISOString(),
  };
}
