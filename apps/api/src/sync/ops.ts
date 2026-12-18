import { schema, type Tx } from "@crusherdesk/db";
import {
  type Action,
  AppError,
  businessDateIST,
  CashTransferKind,
  can,
  newId,
  PayMethod,
} from "@crusherdesk/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { deriveBoulderPostings } from "../boulder/postings.ts";
import { deriveFuelPostings } from "../fuel/postings.ts";
import { historyStart, type Member } from "../member.ts";
import { plantWorkflows, requireProof } from "../plants/workflows.ts";
import { money, positive, retirePostings } from "../trips/trip-core.ts";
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
  /** Storage on the phone paused photos, so a required photo was waived (flagged for the owner). */
  photo_skipped: z.literal(true).optional(),
});

const TransferPayload = z.object({
  plant_id: z.uuid(),
  kind: CashTransferKind,
  amount_paise: positive,
  to_user_id: z.uuid().nullish(),
  note,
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
  fuel_entries: deriveFuelPostings as never,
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

/** Edit rules for rows after creation: history window, creator or owner/partner. A counted day never locks. */
export async function assertRowEditable(
  _tx: Tx,
  member: Member,
  row: DatedRow & { createdBy: string | null },
) {
  const start = historyStart(member);
  if (start && row.businessDate < start) throw new AppError("locked", { reason: "history_window" });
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
  }

  let proofFlags: string[] = [];
  if (op.entity === "expenses" && !existing) {
    const settings = await plantWorkflows(tx, member, p.plant_id);
    proofFlags = await requireProof(
      tx,
      member,
      p.plant_id,
      settings.photoRequired,
      "expense",
      op.entity_id,
      (p as { photo_skipped?: true }).photo_skipped === true,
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
    flags: [...proofFlags, ...(built.flags ?? []), ...(existing ? concurrent(op, existing.version) : [])],
  });
  return { status: "applied", version: row.version };
}
