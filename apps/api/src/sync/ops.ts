import { schema, type Tx } from "@crusherdesk/db";
import {
  type Action,
  AppError,
  BoulderBilling,
  boulderAmountPaise,
  businessDateIST,
  CashTransferKind,
  can,
  newId,
  PayMethod,
  producedBrassMilli,
} from "@crusherdesk/shared";
import { and, asc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import { plantWorkflows, requireProof } from "../plants/workflows.ts";
import {
  activeParty,
  isDayClosed,
  money,
  normalizeReg,
  positive,
  retirePostings,
} from "../trips/trip-core.ts";
import {
  assertLive,
  audit,
  concurrent,
  findRow,
  type Op,
  type OpCtx,
  type Outcome,
  parse,
  type StdTable,
  text,
} from "./common.ts";

// Cash, boulder, stock and royalty records (docs/spec/schema.md §8–§9, calc-posting.md "Posting
// rules"). All are dated, plant-scoped, create-only for their typist and editable by owner/partner.

const deviceAt = z.iso.datetime({ offset: true });
const note = z.string().trim().max(300).nullish();

type ExpenseRow = typeof schema.expenses.$inferSelect;
type TransferRow = typeof schema.cashTransfers.$inferSelect;
type BoulderRow = typeof schema.boulderEntries.$inferSelect;
type AdjustmentRow = typeof schema.stockAdjustments.$inferSelect;
type DatedRow = {
  id: string;
  plantId: string;
  businessDate: string;
  deletedAt: Date | null;
  version: number;
};

const ExpensePayload = z.object({
  plant_id: z.uuid(),
  category: text(60),
  method: PayMethod,
  amount_paise: positive,
  vehicle_id: z.uuid().nullish(),
  note,
  device_at: deviceAt,
});

const TransferPayload = z.object({
  plant_id: z.uuid(),
  kind: CashTransferKind,
  amount_paise: positive,
  to_user_id: z.uuid().nullish(),
  note,
  device_at: deviceAt,
});

const BoulderPayload = z.object({
  plant_id: z.uuid(),
  supplier_id: z.uuid().nullish(), // null = own quarry
  vehicle_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).transform(normalizeReg).nullish(),
  billing: BoulderBilling,
  batch_id: z.uuid().nullish(), // bulk entry: N rows share one batch_id (44)
  tons_milli: positive.nullish(),
  rate_paise: money.optional(), // Hide Money devices send none
  slip_no: z.string().trim().max(40).nullish(),
  device_at: deviceAt,
});

const AdjustmentPayload = z.object({
  plant_id: z.uuid(),
  material_id: z.uuid(),
  delta_brass_milli: z
    .number()
    .int()
    .refine((n) => n !== 0 && Number.isSafeInteger(n)),
  reason: text(200),
  device_at: deviceAt,
});

const RoyaltyPurchasePayload = z.object({
  plant_id: z.uuid(),
  material_id: z.uuid().nullish(),
  brass_milli: positive,
  amount_paise: money,
  reference: z.string().trim().max(60).nullish(),
  device_at: deviceAt,
});

// ---------------------------------------------------------------- postings

async function replaceCashPosting(
  tx: Tx,
  e: ExpenseRow | TransferRow,
  type: "expense" | "transfer",
  amount: number,
) {
  const cp = schema.cashPostings;
  await retirePostings(
    tx,
    cp,
    and(eq(cp.accountId, e.accountId), eq(cp.sourceType, type), eq(cp.sourceId, e.id))!,
  );
  if (e.deletedAt || amount === 0) return;
  await tx.insert(cp).values({
    id: newId(),
    accountId: e.accountId,
    plantId: e.plantId,
    sourceType: type,
    sourceId: e.id,
    businessDate: e.businessDate,
    amountPaise: amount,
  });
}

/** Cash expenses leave the drawer; UPI/bank/cheque expenses do not (31). */
export const deriveExpensePostings = (tx: Tx, e: ExpenseRow) =>
  replaceCashPosting(tx, e, "expense", e.method === "cash" ? -e.amountPaise : 0);

/** Handover and deposit leave the drawer; float_in adds to it (32). */
export const deriveTransferPostings = (tx: Tx, t: TransferRow) =>
  replaceCashPosting(tx, t, "transfer", t.kind === "float_in" ? t.amountPaise : -t.amountPaise);

/**
 * Supplier is credited the amount (we owe); every active material with a yield gets a
 * produced estimate. Unknown tons skip the estimate (45); no yield, no estimate (46).
 */
export async function deriveBoulderPostings(tx: Tx, e: BoulderRow): Promise<void> {
  const pp = schema.partyPostings;
  const sp = schema.stockPostings;
  await retirePostings(
    tx,
    pp,
    and(eq(pp.accountId, e.accountId), eq(pp.sourceType, "boulder"), eq(pp.sourceId, e.id))!,
  );
  await retirePostings(
    tx,
    sp,
    and(eq(sp.accountId, e.accountId), eq(sp.sourceType, "produced_est"), eq(sp.sourceId, e.id))!,
  );
  if (e.deletedAt) return;
  const posting = { accountId: e.accountId, plantId: e.plantId, businessDate: e.businessDate };
  if (e.supplierId && e.amountPaise > 0) {
    await tx.insert(pp).values({
      id: newId(),
      ...posting,
      partyId: e.supplierId,
      sourceType: "boulder",
      sourceId: e.id,
      creditPaise: e.amountPaise,
    });
  }
  if (!e.tonsMilli) return;
  const m = schema.materials;
  const materials = await tx
    .select()
    .from(m)
    .where(
      and(
        eq(m.accountId, e.accountId),
        isNull(m.deletedAt),
        eq(m.active, true),
        isNotNull(m.yieldBp),
        or(isNull(m.plantId), eq(m.plantId, e.plantId)),
      ),
    );
  const rows = materials
    .map((x) => ({
      materialId: x.id,
      delta: producedBrassMilli(e.tonsMilli!, x.yieldBp!, x.tonsPerBrassMilli),
    }))
    .filter((x) => x.delta > 0)
    .map((x) => ({
      id: newId(),
      ...posting,
      materialId: x.materialId,
      sourceType: "produced_est",
      sourceId: e.id,
      deltaBrassMilli: x.delta,
    }));
  if (rows.length > 0) await tx.insert(sp).values(rows);
}

export async function deriveAdjustmentPostings(tx: Tx, a: AdjustmentRow): Promise<void> {
  const sp = schema.stockPostings;
  await retirePostings(
    tx,
    sp,
    and(eq(sp.accountId, a.accountId), eq(sp.sourceType, "adjustment"), eq(sp.sourceId, a.id))!,
  );
  if (a.deletedAt) return;
  await tx.insert(sp).values({
    id: newId(),
    accountId: a.accountId,
    plantId: a.plantId,
    materialId: a.materialId,
    sourceType: "adjustment",
    sourceId: a.id,
    businessDate: a.businessDate,
    deltaBrassMilli: a.deltaBrassMilli,
  });
}

/**
 * `opening` stock posting from materials.opening_stock_milli (46), re-derived on every edit,
 * delete and restore. stock_postings are per plant: a plant-bound material posts there; an
 * account-wide one posts once, to the account's first plant, so the figure is never doubled.
 * Dated on the day the material was created.
 */
export async function deriveOpeningStock(tx: Tx, m: typeof schema.materials.$inferSelect): Promise<void> {
  const sp = schema.stockPostings;
  await retirePostings(
    tx,
    sp,
    and(eq(sp.accountId, m.accountId), eq(sp.sourceType, "opening"), eq(sp.sourceId, m.id))!,
  );
  if (m.deletedAt || m.openingStockMilli === 0) return;
  let plantId = m.plantId;
  if (!plantId) {
    const [first] = await tx
      .select({ id: schema.plants.id })
      .from(schema.plants)
      .where(and(eq(schema.plants.accountId, m.accountId), isNull(schema.plants.deletedAt)))
      .orderBy(asc(schema.plants.createdAt), asc(schema.plants.id))
      .limit(1);
    plantId = first?.id ?? null;
  }
  if (!plantId) return;
  await tx.insert(sp).values({
    id: newId(),
    accountId: m.accountId,
    plantId,
    materialId: m.id,
    sourceType: "opening",
    sourceId: m.id,
    businessDate: businessDateIST(m.createdAt),
    deltaBrassMilli: m.openingStockMilli,
  });
}

/** Postings of a dated record, re-derived after create, edit, delete or restore. */
export const DERIVE: Record<string, (tx: Tx, row: never) => Promise<void>> = {
  expenses: deriveExpensePostings as never,
  cash_transfers: deriveTransferPostings as never,
  boulder_entries: deriveBoulderPostings as never,
  stock_adjustments: deriveAdjustmentPostings as never,
  materials: deriveOpeningStock as never,
};

// ---------------------------------------------------------------- upsert

interface Built {
  /** Columns beyond plant, audit and date stamps. */
  cols: Record<string, unknown>;
  flags?: string[];
}

interface DatedSpec<P extends { plant_id: string; device_at: string }> {
  table: StdTable;
  payload: z.ZodType<P>;
  /** Hide Money members may not touch the entity (its pull side is excluded too). */
  money?: boolean;
  /** Only tables with device_at / server_at columns get them stamped. */
  stamps: boolean;
  perm: (p: P) => Action;
  build: (tx: Tx, member: Member, p: P) => Promise<Built>;
}

/** Edit rules for rows after creation: history window, closed day, creator or owner/partner. */
export async function assertRowEditable(
  tx: Tx,
  member: Member,
  row: DatedRow & { createdBy: string | null },
) {
  const start = historyStart(member);
  if (start && row.businessDate < start) throw new AppError("locked", { reason: "history_window" });
  if (await isDayClosed(tx, member.accountId, row.plantId, row.businessDate))
    throw new AppError("locked", { reason: "day_closed" });
  if (!can(member, "trip.edit.any", row.plantId) && row.createdBy !== member.userId)
    throw new AppError("forbidden");
}

const SPECS: Record<string, DatedSpec<never>> = {
  expenses: {
    table: schema.expenses as unknown as StdTable,
    payload: ExpensePayload as never,
    stamps: true,
    perm: () => "expense.create",
    build: async (tx, member, p: z.infer<typeof ExpensePayload>) => {
      if (p.vehicle_id) await assertLive(tx, schema.vehicles, member.accountId, p.vehicle_id, "vehicle");
      return {
        cols: {
          category: p.category,
          method: p.method,
          amountPaise: p.amount_paise,
          vehicleId: p.vehicle_id ?? null,
          note: p.note ?? null,
        },
      };
    },
  } as DatedSpec<never>,
  cash_transfers: {
    table: schema.cashTransfers as unknown as StdTable,
    payload: TransferPayload as never,
    money: true,
    stamps: true,
    perm: (p: z.infer<typeof TransferPayload>) =>
      p.kind === "handover" ? "transfer.handover" : "transfer.create",
    build: async (tx, member, p: z.infer<typeof TransferPayload>) => {
      if (p.kind === "handover" && !p.to_user_id)
        throw new AppError("validation", { fields: ["payload/to_user_id"], keys: ["recipient_required"] });
      if (p.to_user_id) {
        const [m] = await tx
          .select({ id: schema.memberships.id })
          .from(schema.memberships)
          .where(
            and(
              eq(schema.memberships.accountId, member.accountId),
              eq(schema.memberships.userId, p.to_user_id),
              eq(schema.memberships.active, true),
              sql`${p.plant_id}::uuid = any(${schema.memberships.plantIds})`,
            ),
          );
        if (!m) throw new AppError("not_found", { entity: "member" });
      }
      return {
        cols: {
          kind: p.kind,
          amountPaise: p.amount_paise,
          toUserId: p.to_user_id ?? null,
          note: p.note ?? null,
        },
      };
    },
  } as DatedSpec<never>,
  boulder_entries: {
    table: schema.boulderEntries as unknown as StdTable,
    payload: BoulderPayload as never,
    stamps: true,
    perm: () => "boulder.create",
    build: async (tx, member, p: z.infer<typeof BoulderPayload>) => {
      const { accountId } = member;
      // Hide Money devices push quantities only; there is no supplier rate to look up, so they
      // are paid nothing here and the owner prices the load later.
      if (member.hideMoney && p.rate_paise !== undefined)
        throw new AppError("forbidden", { reason: "hide_money" });
      if (p.supplier_id) await activeParty(tx, accountId, p.supplier_id, "supplier");
      let vehicle: typeof schema.vehicles.$inferSelect | undefined;
      if (p.vehicle_id) {
        [vehicle] = await tx
          .select()
          .from(schema.vehicles)
          .where(
            and(
              eq(schema.vehicles.accountId, accountId),
              eq(schema.vehicles.id, p.vehicle_id),
              isNull(schema.vehicles.deletedAt),
            ),
          );
        if (!vehicle) throw new AppError("not_found", { entity: "vehicle" });
      }
      const reg = vehicle?.regNo ?? p.vehicle_reg;
      if (!reg) throw new AppError("validation", { fields: ["payload/vehicle_reg"], keys: ["required"] });
      const flags: string[] = [];
      // Weighed tons, else the vehicle's usual tons per trip (45): unknown means no estimate.
      const tonsMilli = p.tons_milli ?? vehicle?.boulderTonsPerTripMilli ?? null;
      if (tonsMilli === null) flags.push("tons_unknown");
      const rate = p.rate_paise ?? 0;
      return {
        cols: {
          supplierId: p.supplier_id ?? null,
          vehicleId: vehicle?.id ?? null,
          vehicleReg: reg,
          billing: p.billing,
          batchId: p.batch_id ?? null,
          tonsMilli,
          ratePaise: rate,
          amountPaise: boulderAmountPaise(p.billing, tonsMilli, rate),
          slipNo: p.slip_no ?? null,
        },
        flags,
      };
    },
  } as DatedSpec<never>,
  stock_adjustments: {
    table: schema.stockAdjustments as unknown as StdTable,
    payload: AdjustmentPayload as never,
    stamps: false,
    perm: () => "trip.edit.any", // owner/partner; every adjustment is audited
    build: async (tx, member, p: z.infer<typeof AdjustmentPayload>) => {
      await assertLive(tx, schema.materials, member.accountId, p.material_id, "material");
      return { cols: { materialId: p.material_id, deltaBrassMilli: p.delta_brass_milli, reason: p.reason } };
    },
  } as DatedSpec<never>,
  royalty_purchases: {
    table: schema.royaltyPurchases as unknown as StdTable,
    payload: RoyaltyPurchasePayload as never,
    money: true,
    stamps: false,
    perm: () => "payment.out.create",
    build: async (tx, member, p: z.infer<typeof RoyaltyPurchasePayload>) => {
      if (p.material_id) await assertLive(tx, schema.materials, member.accountId, p.material_id, "material");
      return {
        cols: {
          materialId: p.material_id ?? null,
          brassMilli: p.brass_milli,
          amountPaise: p.amount_paise,
          reference: p.reference ?? null,
        },
      };
    },
  } as DatedSpec<never>,
};

export const isDatedOp = (entity: string) => entity in SPECS;
export const DATED_TABLES: Record<string, StdTable> = Object.fromEntries(
  Object.entries(SPECS).map(([k, v]) => [k, v.table]),
);

export async function upsertDated(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const spec = SPECS[op.entity] as unknown as DatedSpec<{ plant_id: string; device_at: string }>;
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(spec.payload, op.payload);
  if (!can(member, spec.perm(p), p.plant_id) || !member.plantIds.includes(p.plant_id))
    throw new AppError("forbidden");
  if (spec.money && member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });

  const t = spec.table as unknown as typeof schema.expenses; // dated columns are common to all
  const existing = (await findRow(tx, spec.table, accountId, op.entity_id)) as
    | (DatedRow & { createdBy: string | null })
    | undefined;
  const stamp = new Date(p.device_at);
  const businessDate = existing?.businessDate ?? businessDateIST(stamp);

  if (existing) {
    if (existing.deletedAt) throw new AppError("deleted");
    if (existing.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/plant_id"], keys: ["immutable"] });
    await assertRowEditable(tx, member, existing);
  } else if (await isDayClosed(tx, accountId, p.plant_id, businessDate)) {
    throw new AppError("day_closed"); // 34: the owner reopens the day first
  }

  const proofType =
    op.entity === "boulder_entries" ? "boulder" : op.entity === "expenses" ? "expense" : undefined;
  if (proofType) {
    const settings = await plantWorkflows(tx, member, p.plant_id);
    if (proofType === "boulder" && !settings.boulderIntake) throw new AppError("forbidden");
    if (!existing)
      await requireProof(
        tx,
        member,
        p.plant_id,
        settings.photoRequired,
        proofType,
        proofType === "boulder"
          ? ((p as unknown as z.infer<typeof BoulderPayload>).batch_id ?? op.entity_id)
          : op.entity_id,
      );
  }
  const built = await spec.build(tx, member, p as never);
  const common = { plantId: p.plant_id, updatedBy: userId, ...built.cols };
  let row: DatedRow;
  if (existing) {
    [row] = (await tx
      .update(t)
      .set(common as never)
      .where(and(eq(t.accountId, accountId), eq(t.id, existing.id)))
      .returning()) as unknown as [DatedRow];
  } else {
    [row] = (await tx
      .insert(t)
      .values({
        ...common,
        id: op.entity_id,
        accountId,
        createdBy: userId,
        businessDate,
        ...(spec.stamps ? { deviceAt: stamp, serverAt } : {}),
      } as never)
      .returning()) as unknown as [DatedRow];
  }
  await DERIVE[op.entity]?.(tx, row as never);
  await audit(tx, ctx, {
    entity: op.entity,
    entityId: row.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? row : undefined,
    flags: [...(built.flags ?? []), ...(existing ? concurrent(op, existing.version) : [])],
  });
  return { status: "applied", version: row.version };
}
