import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, can, newId, TripRestoreReason } from "@crusherdesk/shared";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Member } from "../member.ts";
import { applyOp } from "../sync/handlers.ts";
import { actorNames, assertRestorer } from "../trips/trip-changes.ts";

// Recycle Bin: list, restore and the owner's purge (docs/spec/logging-security.md §19).

export const IdsBody = z.object({ ids: z.array(z.uuid()).min(1).max(500) });
/** A restore that brings back a trip needs a reason (trip.restored); other records do not. */
export const RestoreBody = IdsBody.extend({ reason: TripRestoreReason.optional() });
export const BinQuery = z.object({
  plant: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

type Cols = Record<string, AnyPgColumn>;
interface BinSpec {
  entity: string;
  table: PgTable;
  /** `plant_id` column present: rows of other plants are not the member's to see. */
  plant: boolean;
  /** Column shown as the record's human reference. */
  ref?: string;
  /** Money column, hidden from members who may not see money. */
  amount?: string;
  /** Hard-deletable by the owner's purge; masters and invoices are not. */
  purgeable: boolean;
}

const SPECS: BinSpec[] = [
  {
    entity: "trips",
    table: schema.trips,
    plant: true,
    ref: "challanNo",
    amount: "totalPaise",
    purgeable: false, // trip audit history is permanent (§19): restore only
  },
  { entity: "payments", table: schema.payments, plant: true, amount: "amountPaise", purgeable: true },
  {
    entity: "expenses",
    table: schema.expenses,
    plant: true,
    ref: "category",
    amount: "amountPaise",
    purgeable: true,
  },
  {
    entity: "cash_transfers",
    table: schema.cashTransfers,
    plant: true,
    ref: "kind",
    amount: "amountPaise",
    purgeable: true,
  },
  {
    entity: "boulder_entries",
    table: schema.boulderEntries,
    plant: true,
    ref: "vehicleReg",
    purgeable: true,
  },
  {
    entity: "fuel_entries",
    table: schema.fuelEntries,
    plant: true,
    ref: "vehicleReg",
    amount: "amountPaise",
    purgeable: true,
  },
  { entity: "stock_adjustments", table: schema.stockAdjustments, plant: true, purgeable: true },
  {
    entity: "royalty_purchases",
    table: schema.royaltyPurchases,
    plant: true,
    amount: "amountPaise",
    purgeable: true,
  },
  { entity: "royalty_passes", table: schema.royaltyPasses, plant: true, ref: "passNo", purgeable: true },
  { entity: "vehicles", table: schema.vehicles, plant: false, ref: "regNo", purgeable: false },
  { entity: "parties", table: schema.parties, plant: false, ref: "name", purgeable: false },
  { entity: "materials", table: schema.materials, plant: false, ref: "nameMr", purgeable: false },
  { entity: "party_sites", table: schema.partySites, plant: false, ref: "name", purgeable: false },
  { entity: "rates", table: schema.rates, plant: false, purgeable: false },
  { entity: "freight_rates", table: schema.freightRates, plant: false, purgeable: false },
  { entity: "machinery", table: schema.machinery, plant: false, ref: "name", purgeable: false },
];

const cols = (s: BinSpec) => s.table as unknown as Cols;

function assertBinMember(member: Member, action: "record.restore" | "record.purge") {
  // Deleted records carry amounts and postings: a Hide Money member has no business in the bin.
  if (action === "record.restore") return assertRestorer(member);
  if (!can(member, action) || member.hideMoney) throw new AppError("forbidden");
}

/** Who binned a trip and why, with what it was: shown on its Bin row. */
interface TripBinDetail {
  businessDate: string;
  partyName: string;
  vehicleReg: string | null;
  reasonCode: string | null;
  reasonNote: string | null;
}

async function tripDetails(tx: Tx, member: Member, ids: string[]) {
  if (ids.length === 0) return new Map<string, TripBinDetail>();
  const t = schema.trips;
  const rows = await tx
    .select({
      id: t.id,
      businessDate: t.businessDate,
      partyName: t.partyName,
      vehicleReg: t.vehicleReg,
      reasonCode: t.binReason,
      reasonNote: t.binNote,
    })
    .from(t)
    .where(and(eq(t.accountId, member.accountId), inArray(t.id, ids)));
  return new Map(rows.map(({ id, ...r }) => [id, r]));
}

export interface BinItem {
  entity: string;
  id: string;
  plantId: string | null;
  deletedAt: Date;
  deletedBy: string | null;
  ref: string | null;
  amountPaise: number | null;
  purgeable: boolean;
  billed: boolean;
}

/** Deleted rows of the account, optionally narrowed to ids; plant rows only for the member's plants. */
async function binItems(tx: Tx, member: Member, opts: { ids?: string[]; plant?: string; limit?: number }) {
  const out: BinItem[] = [];
  for (const spec of SPECS) {
    const c = cols(spec);
    const rows = (await tx
      .select({
        id: c.id!,
        plantId: spec.plant ? c.plantId! : sql<null>`null`,
        deletedAt: c.deletedAt!,
        deletedBy: c.deletedBy!,
        ref: spec.ref ? c[spec.ref]! : sql<null>`null`,
        amount: spec.amount ? c[spec.amount]! : sql<null>`null`,
        billed:
          spec.entity === "trips"
            ? sql<boolean>`(${c.invoiceId!} is not null or exists (
          select 1 from invoice_lines il join invoices inv on inv.id = il.invoice_id
          where il.account_id = ${member.accountId} and il.trip_id = "trips"."id"
            and il.deleted_at is null and inv.status = 'issued' and inv.deleted_at is null
        ))`
            : sql<boolean>`false`,
      })
      .from(spec.table)
      .where(
        and(
          eq(c.accountId!, member.accountId),
          isNotNull(c.deletedAt!),
          opts.ids ? inArray(c.id!, opts.ids) : undefined,
          spec.plant ? inArray(c.plantId!, opts.plant ? [opts.plant] : member.plantIds) : undefined,
        ),
      )
      .orderBy(desc(c.deletedAt!))
      .limit(opts.limit ?? 500)) as {
      id: string;
      plantId: string | null;
      deletedAt: Date;
      deletedBy: string | null;
      ref: unknown;
      amount: unknown;
      billed: boolean;
    }[];
    for (const r of rows)
      out.push({
        entity: spec.entity,
        id: r.id,
        plantId: r.plantId,
        deletedAt: r.deletedAt,
        deletedBy: r.deletedBy,
        ref: r.ref === null ? null : String(r.ref),
        amountPaise: r.amount === null ? null : Number(r.amount),
        purgeable: spec.purgeable,
        billed: r.billed,
      });
  }
  return out.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

/** The ids must all be in the bin of this account (and the member's plants); else 404 and nothing happens. */
async function binOf(tx: Tx, member: Member, ids: string[]) {
  const unique = [...new Set(ids)];
  const items = await binItems(tx, member, { ids: unique });
  if (items.length !== unique.length) throw new AppError("not_found", { entity: "record" });
  return items;
}

/** GET /v1/recycle-bin. */
export async function listBin(db: Db, member: Member, q: z.infer<typeof BinQuery>) {
  assertBinMember(member, "record.restore");
  if (q.plant && !member.plantIds.includes(q.plant)) throw new AppError("forbidden");
  return withTenant(db, member.accountId, async (tx) => {
    const items = (
      await binItems(tx, member, {
        limit: q.limit,
        ...(q.plant ? { plant: q.plant } : {}),
      })
    ).slice(0, q.limit);
    const trips = await tripDetails(
      tx,
      member,
      items.filter((i) => i.entity === "trips").map((i) => i.id),
    );
    const people = await actorNames(tx, member.accountId, [
      ...new Set(items.map((i) => i.deletedBy).filter((x): x is string => Boolean(x))),
    ]);
    return {
      items: items.map((i) => ({
        entity: i.entity,
        id: i.id,
        plant_id: i.plantId,
        deleted_at: i.deletedAt,
        deleted_by: i.deletedBy,
        deleted_by_name: i.deletedBy ? (people.get(i.deletedBy)?.name ?? null) : null,
        trip: trips.get(i.id)
          ? {
              business_date: trips.get(i.id)!.businessDate,
              party_name: trips.get(i.id)!.partyName,
              vehicle_reg: trips.get(i.id)!.vehicleReg,
              reason_code: trips.get(i.id)!.reasonCode,
              reason_note: trips.get(i.id)!.reasonNote,
            }
          : null,
        ref: i.ref,
        amount_paise: i.amountPaise,
        purgeable: i.purgeable && !i.billed,
        billed: i.billed,
      })),
    };
  });
}

const uuidArray = (ids: string[]) =>
  sql`ARRAY[${sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  )}]::uuid[]`;

const pgError = (err: unknown) => {
  const e = err as { code?: string; detail?: string; cause?: { code?: string; detail?: string } };
  return { code: e?.cause?.code ?? e?.code, detail: e?.cause?.detail ?? e?.detail };
};

/**
 * POST /v1/recycle-bin/restore: deleted_at cleared and postings derived again, in one transaction
 * for the whole selection. A counted day never locks: the restore lands and Needs Attention marks
 * the count if its cash moved (56). A natural key that is taken again is `duplicate_key`.
 */
export async function restoreFromBin(
  db: Db,
  member: Member,
  ids: string[],
  traceId: string,
  reason?: z.infer<typeof TripRestoreReason>,
) {
  assertBinMember(member, "record.restore");
  try {
    return await withTenantWrite(db, member.accountId, async (tx) => {
      const items = await binOf(tx, member, ids);
      if (!reason && items.some((i) => i.entity === "trips"))
        throw new AppError("validation", { fields: ["body/reason"], keys: ["reason_required"] });
      const serverAt = new Date();
      // Trips first: a gate payment binned with its trip comes back with it, never on its own.
      items.sort((a, b) => Number(b.entity === "trips") - Number(a.entity === "trips"));
      for (const i of items) {
        await applyOp(
          tx,
          { member, traceId, serverAt },
          {
            op_id: newId(),
            entity: i.entity,
            entity_id: i.id,
            action: "restore",
            payload: i.entity === "trips" ? { reason } : {},
            base_version: null,
          },
        );
      }
      return { restored: items.length };
    });
  } catch (err) {
    if (pgError(err).code === "23505") throw new AppError("duplicate_key");
    throw err;
  }
}

export interface PurgeResult {
  purged: number;
  byEntity: Record<string, number>;
  /**
   * Files and support folders still to remove: purge_records() wrote them to the purge_cleanup
   * outbox in this transaction, so the worker drains them even if the queue is down right now.
   */
  pendingCleanup: number;
}

/**
 * POST /v1/recycle-bin/purge (the route has already required a fresh 2FA code). Owner only, up to
 * 500 records, one transaction. purge_records() is SECURITY DEFINER and re-checks everything; one
 * billed trip anywhere in the selection refuses the whole request `locked` with the offending
 * ids, and nothing is purged (55).
 */
export async function purgeFromBin(db: Db, member: Member, ids: string[]): Promise<PurgeResult> {
  assertBinMember(member, "record.purge");
  try {
    return await withTenantWrite(db, member.accountId, async (tx) => {
      const items = await binOf(tx, member, ids);
      const blocked = items.filter((i) => !i.purgeable);
      if (blocked.length > 0)
        throw new AppError("validation", { fields: ["body/ids"], keys: ["entity_not_purgeable"] });

      const byEntity: Record<string, number> = {};
      for (const entity of [...new Set(items.map((i) => i.entity))]) {
        const batch = items.filter((i) => i.entity === entity).map((i) => i.id);
        const res = await tx.execute<{ n: number }>(
          sql`select purge_records(${member.accountId}::uuid, ${entity}, ${uuidArray(batch)}, ${member.userId}::uuid) as n`,
        );
        byEntity[entity] = Number(res.rows[0]!.n);
      }
      const pc = schema.purgeCleanup;
      const [pending] = await tx
        .select({ n: sql<string>`count(*)` })
        .from(pc)
        .where(and(eq(pc.accountId, member.accountId), isNull(pc.doneAt)));
      return {
        purged: Object.values(byEntity).reduce((n, v) => n + v, 0),
        byEntity,
        pendingCleanup: Number(pending!.n),
      };
    });
  } catch (err) {
    const { code, detail } = pgError(err);
    if (code === "CD001") throw new AppError("locked", { reason: "billed", ids: detail?.split(",") ?? [] });
    if (code === "CD003") throw new AppError("forbidden");
    if (code === "CD004") throw new AppError("not_found", { entity: "record" });
    if (code === "CD002") throw new AppError("validation", { keys: [detail ?? "invalid"] });
    throw err;
  }
}
