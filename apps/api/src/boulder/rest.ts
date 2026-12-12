import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, BoulderBilling, can, HIDE_MONEY_FIELDS, newId, stripFields } from "@crusherdesk/shared";
import { and, desc, eq, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import type { OpCtx } from "../sync/common.ts";
import { applyOp } from "../sync/handlers.ts";
import { money, positive } from "../trips/trip-core.ts";
import { cancelBoulderEntry, entryAsPayload, saveBoulderEntry } from "./entries.ts";
import type { BoulderRow } from "./postings.ts";

// Online (web and admin workspace) side of boulder intake: /v1/boulder-entries and /v1/boulder-rates
// (Fuel & Boulder spec §7). Devices use the sync push; both end in saveBoulderEntry / applyOp.

const MAX_BULK = 200;

/** What Hide Money members get back: no rates, amounts or transport; only their own paid-now. */
export function visibleBoulder(row: BoulderRow, member: Member): Partial<BoulderRow> {
  if (!member.hideMoney) return row;
  const out = stripFields(row, HIDE_MONEY_FIELDS.boulder_entries!);
  if (row.createdBy !== member.userId) delete out.paidNowPaise;
  return out;
}

const plantScope = (member: Member, plant: string | undefined) => {
  if (plant && !member.plantIds.includes(plant)) throw new AppError("forbidden");
  return plant ? [plant] : member.plantIds;
};

export const ListBoulderQuery = z.object({
  plant: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  supplier: z.uuid().optional(),
  status: z.enum(["active", "cancelled"]).optional(),
  batch_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export async function listBoulderEntries(db: Db, member: Member, q: z.infer<typeof ListBoulderQuery>) {
  const e = schema.boulderEntries;
  const floor = [q.from, historyStart(member)]
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1);
  const filters: (SQL | undefined)[] = [
    eq(e.accountId, member.accountId),
    inArray(e.plantId, plantScope(member, q.plant)),
    isNull(e.deletedAt),
    floor ? gte(e.businessDate, floor) : undefined,
    q.to ? lte(e.businessDate, q.to) : undefined,
    q.supplier ? eq(e.supplierId, q.supplier) : undefined,
    q.status ? eq(e.status, q.status) : undefined,
    q.batch_id ? eq(e.batchId, q.batch_id) : undefined,
  ];
  return withTenant(db, member.accountId, async (tx) => {
    const rows = await tx
      .select()
      .from(e)
      .where(and(...filters))
      .orderBy(desc(e.businessDate), desc(e.deviceAt), desc(e.id))
      .limit(q.limit + 1)
      .offset(q.offset);
    return {
      entries: rows.slice(0, q.limit).map((r) => visibleBoulder(r, member)),
      has_more: rows.length > q.limit,
    };
  });
}

const PaidNow = z.object({
  id: z.uuid().optional(),
  method: z.enum(["cash", "upi"]),
  amount_paise: positive,
});

const EntryFields = {
  plant_id: z.uuid(),
  supplier_id: z.uuid().nullish(),
  vehicle_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).nullish(),
  billing: BoulderBilling,
  tons_milli: positive.nullish(),
  gross_kg: positive.nullish(),
  tare_kg: z.number().int().min(0).nullish(),
  rate_paise: money.optional(),
  transporter_id: z.uuid().nullish(),
  transport_paise: money.nullish(),
  slip_no: z.string().trim().max(40).nullish(),
};

export const CreateBoulderBody = z
  .object({
    id: z.uuid().optional(),
    ...EntryFields,
    /** Bulk entry: this many identical trips (one batch, one payment, spec §3.2). */
    trips: z.number().int().min(1).max(MAX_BULK).default(1),
    paid_now: PaidNow.optional(),
    device_at: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type CreateBoulderBody = z.infer<typeof CreateBoulderBody>;

export const PatchBoulderBody = z
  .object({
    supplier_id: EntryFields.supplier_id,
    vehicle_id: EntryFields.vehicle_id,
    vehicle_reg: EntryFields.vehicle_reg,
    billing: BoulderBilling.optional(),
    tons_milli: EntryFields.tons_milli,
    gross_kg: EntryFields.gross_kg,
    tare_kg: EntryFields.tare_kg,
    rate_paise: EntryFields.rate_paise,
    transporter_id: EntryFields.transporter_id,
    transport_paise: EntryFields.transport_paise,
    slip_no: EntryFields.slip_no,
    paid_now: PaidNow.optional(),
    base_version: z.number().int().positive().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "base_version"), { message: "empty" });
export type PatchBoulderBody = z.infer<typeof PatchBoulderBody>;

const ctxOf = (member: Member, traceId: string): OpCtx => ({ member, traceId, serverAt: new Date() });

/** The paid-now payment of an entry, written through the payments handler so every rule applies. */
async function writePaid(
  tx: Tx,
  ctx: OpCtx,
  entry: BoulderRow,
  paid: z.infer<typeof PaidNow>,
  deviceAt: string,
): Promise<string> {
  if (!entry.supplierId)
    throw new AppError("validation", { fields: ["body/paid_now"], keys: ["own_quarry_no_payment"] });
  const p = schema.payments;
  const [existing] = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.accountId, entry.accountId), eq(p.boulderEntryId, entry.id), isNull(p.deletedAt)));
  const id = existing?.id ?? paid.id ?? newId();
  const out = await applyOp(tx, ctx, {
    op_id: newId(),
    entity: "payments",
    entity_id: id,
    action: "upsert",
    base_version: null,
    payload: {
      plant_id: entry.plantId,
      party_id: entry.supplierId,
      direction: "out",
      method: paid.method,
      amount_paise: paid.amount_paise,
      boulder_entry_id: entry.id,
      device_at: deviceAt,
    },
  });
  if (out.status === "rejected") throw new AppError("duplicate_key");
  return id;
}

/** pg unique violations on rates are a business answer (a rate for that day already exists). */
function uniqueAsDuplicate(err: unknown): never {
  const pg = err as { cause?: { code?: string }; code?: string };
  if ((pg.cause?.code ?? pg.code) === "23505") throw new AppError("duplicate_key");
  throw err;
}

/**
 * POST /v1/boulder-entries: one entry, or `trips` of them as one bulk batch. A payment made at the
 * gate is ONE row for the whole batch, linked to the first entry; only that entry carries
 * `paid_now_paise` (the other rows say 0), so nothing is counted twice.
 */
export async function createBoulderEntries(
  deps: { db: Db },
  member: Member,
  body: CreateBoulderBody,
  traceId: string,
) {
  if (!can(member, "boulder.create", body.plant_id) || !member.plantIds.includes(body.plant_id))
    throw new AppError("forbidden");
  if (body.paid_now && !body.supplier_id)
    throw new AppError("validation", { fields: ["body/paid_now"], keys: ["own_quarry_no_payment"] });
  const deviceAt = body.device_at ?? new Date().toISOString();
  const { paid_now: paid, trips, id: firstId = newId(), device_at: _d, ...fields } = body;
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const ctx = ctxOf(member, traceId);
    const [firstRow] = await tx
      .select({ id: schema.boulderEntries.id })
      .from(schema.boulderEntries)
      .where(
        and(eq(schema.boulderEntries.accountId, member.accountId), eq(schema.boulderEntries.id, firstId)),
      );
    if (firstRow) throw new AppError("duplicate_key", { entity: "boulder_entry" });
    const batchId = trips > 1 ? firstId : null;
    const entries: BoulderRow[] = [];
    const flags = new Set<string>();
    for (let i = 0; i < trips; i++) {
      const saved = await saveBoulderEntry(tx, ctxOf(member, traceId), {
        entityId: i === 0 ? firstId : newId(),
        payload: {
          ...fields,
          batch_id: batchId,
          paid_now_paise: i === 0 ? (paid?.amount_paise ?? 0) : 0,
          device_at: deviceAt,
        },
      });
      entries.push(saved.row);
      for (const f of saved.flags) flags.add(f);
    }
    const paymentId = paid ? await writePaid(tx, ctx, entries[0]!, paid, deviceAt) : null;
    return {
      entries: entries.map((r) => visibleBoulder(r, member)),
      payment_id: paymentId,
      flags: [...flags],
    };
  });
}

/** PATCH /v1/boulder-entries/:id: the changed fields merged onto the stored entry, then saved again. */
export async function patchBoulderEntry(
  deps: { db: Db },
  member: Member,
  id: string,
  body: PatchBoulderBody,
  traceId: string,
) {
  const { paid_now: paid, base_version: baseVersion, ...changes } = body;
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const e = schema.boulderEntries;
    const [existing] = await tx
      .select()
      .from(e)
      .where(and(eq(e.accountId, member.accountId), eq(e.id, id), isNull(e.deletedAt)));
    if (!existing || !member.plantIds.includes(existing.plantId))
      throw new AppError("not_found", { entity: "boulder_entry" });
    const base = entryAsPayload(existing, member);
    const merged: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(changes)) if (v !== undefined) merged[k] = v;
    // A typed weight replaces tons and the other way round; a new truck or supplier is its own id.
    if (changes.gross_kg !== undefined) delete merged.tons_milli;
    if (changes.tons_milli !== undefined && changes.gross_kg === undefined) {
      merged.gross_kg = null;
      merged.tare_kg = null;
    }
    if (changes.vehicle_reg !== undefined && changes.vehicle_id === undefined) merged.vehicle_id = null;
    if (paid && !(merged.supplier_id as string | null))
      throw new AppError("validation", { fields: ["body/paid_now"], keys: ["own_quarry_no_payment"] });
    if (paid) merged.paid_now_paise = paid.amount_paise;
    if (!merged.supplier_id) merged.paid_now_paise = 0;
    const ctx = ctxOf(member, traceId);
    const saved = await saveBoulderEntry(tx, ctx, {
      entityId: id,
      payload: merged,
      ...(baseVersion !== undefined ? { baseVersion } : {}),
    });
    const paymentId = paid ? await writePaid(tx, ctx, saved.row, paid, merged.device_at as string) : null;
    return { entry: visibleBoulder(saved.row, member), payment_id: paymentId, flags: saved.flags };
  });
}

export async function cancelEntry(
  deps: { db: Db },
  member: Member,
  id: string,
  reason: string,
  traceId: string,
) {
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const saved = await cancelBoulderEntry(tx, ctxOf(member, traceId), id, reason);
    return { entry: visibleBoulder(saved.row, member) };
  });
}

// ---------------------------------------------------------------- rates

const RateFields = {
  plant_id: z.uuid().nullish(),
  supplier_id: z.uuid(),
  billing: BoulderBilling,
  rate_paise: money,
  transport_paise: money.default(0),
  effective_from: z.iso.date(),
};
export const CreateRateBody = z.object({ id: z.uuid().optional(), ...RateFields }).strict();
export const PatchRateBody = z
  .object({ ...z.object(RateFields).partial().shape, base_version: z.number().int().positive().optional() })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "base_version"), { message: "empty" });

const assertRatesAllowed = (member: Member) => {
  if (member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });
  if (!can(member, "boulder.rates")) throw new AppError("forbidden");
};

export const ListRatesQuery = z.object({
  supplier: z.uuid().optional(),
  plant: z.uuid().optional(),
});

export async function listBoulderRates(db: Db, member: Member, q: z.infer<typeof ListRatesQuery>) {
  assertRatesAllowed(member);
  const r = schema.boulderRates;
  return withTenant(db, member.accountId, async (tx) => ({
    rates: await tx
      .select()
      .from(r)
      .where(
        and(
          eq(r.accountId, member.accountId),
          isNull(r.deletedAt),
          q.supplier ? eq(r.supplierId, q.supplier) : undefined,
          // all-plant rates plus the member's own plants; another plant's rate card is not theirs (53)
          or(isNull(r.plantId), inArray(r.plantId, plantScope(member, q.plant))),
        ),
      )
      .orderBy(desc(r.effectiveFrom), desc(r.id)),
  }));
}

/** Creating or editing a rate re-prices the supplier's `rate_missing` entries (done in the master handler). */
export async function createBoulderRate(
  deps: { db: Db },
  member: Member,
  body: z.infer<typeof CreateRateBody>,
  traceId: string,
) {
  assertRatesAllowed(member);
  const { id = newId(), ...payload } = body;
  try {
    return await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const out = await applyOp(tx, ctxOf(member, traceId), {
        op_id: newId(),
        entity: "boulder_rates",
        entity_id: id,
        action: "upsert",
        base_version: null,
        payload,
      });
      if (out.status === "rejected") throw new AppError("duplicate_key");
      return rateById(tx, member, id);
    });
  } catch (err) {
    return uniqueAsDuplicate(err);
  }
}

export async function patchBoulderRate(
  deps: { db: Db },
  member: Member,
  id: string,
  body: z.infer<typeof PatchRateBody>,
  traceId: string,
) {
  assertRatesAllowed(member);
  const { base_version: baseVersion, ...changes } = body;
  try {
    return await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const current = await rateById(tx, member, id);
      const merged = {
        plant_id: current.plantId,
        supplier_id: current.supplierId,
        billing: current.billing,
        rate_paise: current.ratePaise,
        transport_paise: current.transportPaise,
        effective_from: current.effectiveFrom,
        ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      };
      const out = await applyOp(tx, ctxOf(member, traceId), {
        op_id: newId(),
        entity: "boulder_rates",
        entity_id: id,
        action: "upsert",
        base_version: baseVersion ?? current.version,
        payload: merged,
      });
      if (out.status === "rejected") throw new AppError("duplicate_key");
      return rateById(tx, member, id);
    });
  } catch (err) {
    return uniqueAsDuplicate(err);
  }
}

async function rateById(tx: Tx, member: Member, id: string) {
  const r = schema.boulderRates;
  const [row] = await tx
    .select()
    .from(r)
    .where(and(eq(r.accountId, member.accountId), eq(r.id, id), isNull(r.deletedAt)));
  if (!row) throw new AppError("not_found", { entity: "boulder_rate" });
  return row;
}
