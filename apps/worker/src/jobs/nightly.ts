import { type Db, schema, type Tx, withTenantWrite } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

/** A vehicle document is flagged this many days before it expires (and stays flagged when past). */
export const DOC_WARN_DAYS = 15;
export const SYNC_OPS_KEEP_DAYS = 30;
/** A dry-run import keeps its normalized rows (names, phones) for this long. */
export const IMPORT_PREVIEW_HOURS = 24;

const DOC_COLUMNS = {
  puc: schema.vehicles.pucUntil,
  tax: schema.vehicles.taxUntil,
  insurance: schema.vehicles.insuranceUntil,
  fitness: schema.vehicles.fitnessUntil,
  gps: schema.vehicles.gpsUntil,
} as const;

interface Wanted {
  plantId: string | null;
  entity: string;
  entityId: string;
  detail: string;
}

/**
 * Makes the open flags of one code equal to `wanted`: new causes are raised, causes that are gone
 * are cleared (kept as history with cleared_on). Re-running the same night changes nothing.
 */
async function syncFlags(tx: Tx, accountId: string, code: string, wanted: Wanted[], today: string) {
  const f = schema.nightlyFlags;
  const open = await tx
    .select()
    .from(f)
    .where(and(eq(f.accountId, accountId), eq(f.code, code), isNull(f.clearedOn)));
  const key = (x: { entityId: string; detail: string }) => `${x.entityId}|${x.detail}`;
  const want = new Map(wanted.map((w) => [key(w), w]));
  const have = new Map(open.map((o) => [key(o), o]));
  const fresh = wanted.filter((w) => !have.has(key(w)));
  if (fresh.length > 0)
    await tx
      .insert(f)
      .values(fresh.map((w) => ({ id: newId(), accountId, code, raisedOn: today, ...w })))
      .onConflictDoNothing();
  const gone = open.filter((o) => !want.has(key(o))).map((o) => o.id);
  if (gone.length > 0) await tx.update(f).set({ clearedOn: today }).where(inArray(f.id, gone));
  return { raised: fresh.length, cleared: gone.length, open: wanted.length };
}

async function vehicleDocs(tx: Tx, accountId: string, today: string): Promise<Wanted[]> {
  const v = schema.vehicles;
  const limit = addDays(today, DOC_WARN_DAYS);
  const rows = await tx
    .select()
    .from(v)
    .where(
      and(
        eq(v.accountId, accountId),
        isNull(v.deletedAt),
        inArray(v.ownerType, ["own", "hired"]),
        or(...Object.values(DOC_COLUMNS).map((c) => and(isNotNull(c), lte(c, limit)))),
      ),
    );
  return rows.flatMap((r) =>
    (Object.keys(DOC_COLUMNS) as (keyof typeof DOC_COLUMNS)[])
      .filter((d) => {
        const until = r[`${d}Until` as const];
        return until !== null && until <= limit;
      })
      .map((d) => ({ plantId: null, entity: "vehicles", entityId: r.id, detail: d })),
  );
}

async function lowRoyalty(tx: Tx, accountId: string): Promise<Wanted[]> {
  const s = schema.plantSettings;
  const plants = await tx
    .select({ plantId: s.plantId, threshold: s.lowRoyaltyAlertMilli })
    .from(s)
    .innerJoin(schema.plants, and(eq(schema.plants.id, s.plantId), isNull(schema.plants.deletedAt)))
    .where(and(eq(s.accountId, accountId), isNotNull(s.lowRoyaltyAlertMilli)));
  if (plants.length === 0) return [];
  const ids = plants.map((p) => p.plantId);
  const sum = (col: unknown) => sql<string>`coalesce(sum(${col}), 0)`;
  const bought = await tx
    .select({ plantId: schema.royaltyPurchases.plantId, n: sum(schema.royaltyPurchases.brassMilli) })
    .from(schema.royaltyPurchases)
    .where(
      and(
        eq(schema.royaltyPurchases.accountId, accountId),
        inArray(schema.royaltyPurchases.plantId, ids),
        isNull(schema.royaltyPurchases.deletedAt),
      ),
    )
    .groupBy(schema.royaltyPurchases.plantId);
  const used = await tx
    .select({ plantId: schema.royaltyPasses.plantId, n: sum(schema.royaltyPasses.brassMilli) })
    .from(schema.royaltyPasses)
    .where(
      and(
        eq(schema.royaltyPasses.accountId, accountId),
        inArray(schema.royaltyPasses.plantId, ids),
        isNull(schema.royaltyPasses.deletedAt),
      ),
    )
    .groupBy(schema.royaltyPasses.plantId);
  const n = (rows: { plantId: string; n: string }[], id: string) =>
    Number(rows.find((r) => r.plantId === id)?.n ?? 0);
  return plants
    .filter((p) => n(bought, p.plantId) - n(used, p.plantId) < p.threshold!)
    .map((p) => ({ plantId: p.plantId, entity: "plants", entityId: p.plantId, detail: "" }));
}

async function lowStock(tx: Tx, accountId: string): Promise<Wanted[]> {
  const m = schema.materials;
  const sp = schema.stockPostings;
  const rows = await tx
    .select({
      plantId: sp.plantId,
      materialId: sp.materialId,
      low: m.lowStockMilli,
      closing: sql<string>`sum(${sp.deltaBrassMilli})`,
    })
    .from(sp)
    .innerJoin(m, and(eq(m.id, sp.materialId), isNull(m.deletedAt), isNotNull(m.lowStockMilli)))
    .where(and(eq(sp.accountId, accountId), isNull(sp.deletedAt)))
    .groupBy(sp.plantId, sp.materialId, m.lowStockMilli);
  return rows
    .filter((r) => Number(r.closing) < r.low!)
    .map((r) => ({ plantId: r.plantId, entity: "materials", entityId: r.materialId, detail: r.plantId }));
}

/**
 * The totals that must always agree (docs/spec/calc-posting.md): per issued invoice, the live
 * lines add up to the invoice total and to the totals of its trips; per live payment, its posting
 * is exactly its amount on the right side. Nothing is repaired here, only flagged.
 */
async function totalsMismatches(tx: Tx, accountId: string): Promise<Wanted[]> {
  const bad = await tx.execute<{ id: string; plant_id: string }>(sql`
    select i.id, i.plant_id from invoices i
    where i.account_id = ${accountId} and i.deleted_at is null and i.status = 'issued'
      and (
        i.total_paise <> coalesce((select sum(l.taxable_paise + l.cgst_paise + l.sgst_paise + l.igst_paise)
            from invoice_lines l where l.invoice_id = i.id and l.deleted_at is null), 0)
        or i.total_paise <> coalesce((select sum(t.total_paise)
            from trips t where t.invoice_id = i.id and t.deleted_at is null), 0)
      )`);
  const pay = await tx.execute<{ id: string; plant_id: string }>(sql`
    select p.id, p.plant_id from payments p
    where p.account_id = ${accountId} and p.deleted_at is null
      and p.amount_paise <> coalesce((select sum(case when p.direction = 'in' then pp.credit_paise else pp.debit_paise end)
            from party_postings pp
            where pp.account_id = p.account_id and pp.source_type = 'payment' and pp.source_id = p.id
              and pp.deleted_at is null), 0)`);
  return [
    ...bad.rows.map((r) => ({
      plantId: r.plant_id,
      entity: "invoices",
      entityId: r.id,
      detail: "invoice_lines",
    })),
    ...pay.rows.map((r) => ({
      plantId: r.plant_id,
      entity: "payments",
      entityId: r.id,
      detail: "payment_posting",
    })),
  ];
}

export interface NightlyAccountResult {
  flags: number;
  prunedOps: number;
  mismatches: number;
}

/** One account, one transaction: either all its flags and pruning are applied or none. */
export async function runNightlyForAccount(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<NightlyAccountResult> {
  const today = businessDateIST(now);
  return withTenantWrite(db, accountId, async (tx) => {
    const docs = await syncFlags(
      tx,
      accountId,
      "vehicle_doc_expiry",
      await vehicleDocs(tx, accountId, today),
      today,
    );
    const royalty = await syncFlags(tx, accountId, "low_royalty", await lowRoyalty(tx, accountId), today);
    const stock = await syncFlags(tx, accountId, "low_stock", await lowStock(tx, accountId), today);
    const totals = await syncFlags(
      tx,
      accountId,
      "totals_mismatch",
      await totalsMismatches(tx, accountId),
      today,
    );

    const cutoff = new Date(now.getTime() - SYNC_OPS_KEEP_DAYS * 86_400_000);
    const pruned = await tx
      .delete(schema.syncOps)
      .where(and(eq(schema.syncOps.accountId, accountId), lt(schema.syncOps.receivedAt, cutoff)));
    // Dry-run previews hold names and phones: not kept past their 24 hours.
    await tx
      .update(schema.importJobs)
      .set({ rows: [] })
      .where(
        and(
          eq(schema.importJobs.accountId, accountId),
          eq(schema.importJobs.status, "dry_run"),
          lt(schema.importJobs.createdAt, new Date(now.getTime() - IMPORT_PREVIEW_HOURS * 3_600_000)),
          sql`${schema.importJobs.rows} <> '[]'::jsonb`,
        ),
      );
    return {
      flags: docs.open + royalty.open + stock.open + totals.open,
      prunedOps: pruned.rowCount ?? 0,
      mismatches: totals.open,
    };
  });
}

export interface NightlyResult extends NightlyAccountResult {
  accounts: number;
  failed: number;
}

/**
 * `nightly` queue, 02:30 IST (Tech Doc §20): for every open account the vehicle-document, royalty
 * and stock flags, the 30-day `sync_ops` prune and the postings totals check. One account failing
 * does not stop the others; the job fails at the end so it is retried and alerted.
 */
export async function runNightly(db: Db, now = new Date()): Promise<NightlyResult> {
  const ids = await db.execute<{ id: string }>(sql`select job_account_ids() as id`);
  const total: NightlyResult = { accounts: 0, flags: 0, prunedOps: 0, mismatches: 0, failed: 0 };
  let firstError: unknown;
  for (const { id } of ids.rows) {
    try {
      const r = await runNightlyForAccount(db, id, now);
      total.accounts++;
      total.flags += r.flags;
      total.prunedOps += r.prunedOps;
      total.mismatches += r.mismatches;
    } catch (err) {
      total.failed++;
      firstError ??= err;
    }
  }
  if (firstError)
    throw Object.assign(new Error("nightly_failed_for_some_accounts"), { cause: firstError, result: total });
  return total;
}
