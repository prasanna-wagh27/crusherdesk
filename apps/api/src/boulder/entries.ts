import { schema, type Tx } from "@crusherdesk/db";
import {
  AppError,
  BoulderBilling,
  businessDateIST,
  can,
  formatChallanNo,
  hasClockDrift,
  netKg,
  newId,
  parseBoulderEntryNo,
  SERVER_SERIES_CODE,
  WEB_SERIES_CODE,
} from "@crusherdesk/shared";
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { plantWorkflows, requireProof } from "../plants/workflows.ts";
import { audit, findRow, type OpCtx, parse, text } from "../sync/common.ts";
import { assertRowEditable } from "../sync/ops.ts";
import {
  activeParty,
  auditNewVehicle,
  ensureBoulderSeries,
  isDayClosed,
  money,
  nextServerNo,
  normalizeReg,
  positive,
} from "../trips/trip-core.ts";
import { type BoulderRow, deriveBoulderPostings } from "./postings.ts";
import { priceBoulder } from "./pricing.ts";

// Fuel & Boulder spec v1.5 §3: one boulder entry = one load. Bulk entry is N rows sharing a batch_id.
// This file is the only writer of boulder_entries: the sync push (device, offline), POST/PATCH
// /v1/boulder-entries (web, online) and the admin workspace all end up in saveBoulderEntry.

const deviceAt = z.iso.datetime({ offset: true });

/**
 * Everything a device or the web sends for one entry. All fields beyond the original ones are
 * optional, so a payload from an older APK stays valid (spec §2 #16).
 */
export const BoulderEntryPayload = z.object({
  plant_id: z.uuid(),
  supplier_id: z.uuid().nullish(), // null = own quarry
  vehicle_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).transform(normalizeReg).nullish(),
  billing: BoulderBilling,
  batch_id: z.uuid().nullish(), // bulk entry: N rows share one batch_id
  tons_milli: positive.nullish(),
  gross_kg: positive.nullish(),
  tare_kg: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullish(),
  rate_paise: money.optional(), // Hide Money devices and devices without a rate send none
  transporter_id: z.uuid().nullish(),
  transport_paise: money.nullish(), // typed on the entry; otherwise looked up
  slip_no: z.string().trim().max(40).nullish(),
  /** From the device's block; null when none was left offline (the server then assigns SRV). */
  entry_no: z.string().trim().max(20).nullish(),
  paid_now_paise: money.optional(), // a copy of the linked payment, for the screen and the slip
  status: z.enum(["active", "cancelled"]).default("active"),
  cancelled_reason: text(200).optional(),
  device_at: deviceAt,
});
export type BoulderEntryPayload = z.infer<typeof BoulderEntryPayload>;

/** Fields that carry money: a Hide Money member never sets them (the server prices). */
const hiddenMoney = (member: Member, p: BoulderEntryPayload) =>
  member.hideMoney && (p.rate_paise !== undefined || (p.transport_paise ?? null) !== null);

export interface SavedBoulder {
  row: BoulderRow;
  created: boolean;
  flags: string[];
  /** The slip number the server issued (SRV / WEB), when the device brought none. */
  assignedEntryNo?: string;
}

/** Re-checks an existing entry the way trips are: closed day, history window, creator or owner/partner. */
async function assertEditable(tx: Tx, member: Member, row: BoulderRow) {
  if (row.deletedAt) throw new AppError("deleted");
  if (row.status === "cancelled") throw new AppError("locked", { reason: "cancelled" });
  await assertRowEditable(tx, member, row);
}

/**
 * The truck: a picked vehicle, or a typed plate. The plate is normalised (`MH 12 AB 1234` and
 * `MH12AB1234` are one truck) and a new one is created by the server as a `hired` vehicle in this same
 * transaction, never by the device (no sync-order problem). An edit never mints masters.
 */
async function resolveVehicle(
  tx: Tx,
  member: Member,
  p: BoulderEntryPayload,
  mint: boolean,
  traceId: string,
) {
  const { accountId } = member;
  const v = schema.vehicles;
  const reg = p.vehicle_reg ? normalizeReg(p.vehicle_reg) : null;
  if (!p.vehicle_id && !reg)
    throw new AppError("validation", { fields: ["payload/vehicle_reg"], keys: ["required"] });
  const [found] = await tx
    .select()
    .from(v)
    .where(
      and(
        eq(v.accountId, accountId),
        isNull(v.deletedAt),
        p.vehicle_id ? eq(v.id, p.vehicle_id) : eq(v.regNo, reg!),
      ),
    );
  if (p.vehicle_id && !found) throw new AppError("not_found", { entity: "vehicle" });
  if (found) return { vehicle: found, reg: found.regNo };
  if (!mint) return { vehicle: undefined, reg: reg! };
  const [created] = await tx
    .insert(v)
    .values({
      id: newId(),
      accountId,
      regNo: reg!,
      ownerType: "hired",
      tareKg: p.tare_kg ?? null,
      createdBy: member.userId,
      updatedBy: member.userId,
    })
    .returning();
  await auditNewVehicle(tx, member, created ?? null, traceId);
  return { vehicle: created, reg: reg! };
}

/** A number the device took from its own block must be one of that device's blocks (like trips). */
async function useBoulderBlockNumber(
  tx: Tx,
  member: Member,
  plant: { id: string; code: string },
  entryNo: string,
) {
  const parsed = parseBoulderEntryNo(entryNo);
  const bad = new AppError("validation", { fields: ["payload/entry_no"], keys: ["entry_not_in_block"] });
  if (
    !parsed ||
    parsed.plantCode !== plant.code ||
    parsed.deviceCode !== member.deviceCode ||
    !member.deviceId
  )
    throw bad;
  const blocks = schema.deviceNumberBlocks;
  const series = schema.challanSeries;
  const [block] = await tx
    .select({ id: blocks.id, seriesId: blocks.seriesId })
    .from(blocks)
    .innerJoin(series, eq(series.id, blocks.seriesId))
    .where(
      and(
        eq(blocks.accountId, member.accountId),
        eq(blocks.deviceId, member.deviceId),
        eq(series.plantId, plant.id),
        eq(series.kind, "boulder_in"),
        eq(series.prefix, parsed.prefix),
        lte(blocks.startNo, parsed.seq),
        gte(blocks.endNo, parsed.seq),
      ),
    );
  if (!block) throw bad;
  await tx
    .update(blocks)
    .set({
      nextNo: sql`greatest(${blocks.nextNo}, ${parsed.seq + 1})`,
      exhaustedAt: sql`case when ${parsed.seq} >= ${blocks.endNo} then coalesce(${blocks.exhaustedAt}, now()) else ${blocks.exhaustedAt} end`,
      updatedBy: member.userId,
    })
    .where(and(eq(blocks.accountId, member.accountId), eq(blocks.id, block.id)));
  return block.seriesId;
}

/**
 * Slip number of a new entry, only when the plant prints boulder slips. A coded device brings its
 * own from its block; with none left (or online) the plant's SRV / WEB series issues the next one.
 */
async function numberEntry(
  tx: Tx,
  member: Member,
  plant: { id: string; code: string },
  slipPrint: boolean,
  entryNo: string | null | undefined,
): Promise<{ seriesId: string; entryNo: string; assigned: boolean } | null> {
  if (entryNo)
    return { seriesId: await useBoulderBlockNumber(tx, member, plant, entryNo), entryNo, assigned: false };
  if (!slipPrint) return null;
  const series = await ensureBoulderSeries(tx, member.accountId, plant, member.userId);
  const code = member.deviceCode ? SERVER_SERIES_CODE : WEB_SERIES_CODE;
  const no = formatChallanNo(series.prefix, code, await nextServerNo(tx, member.accountId, series.id, code));
  return { seriesId: series.id, entryNo: no, assigned: true };
}

/**
 * Creates or edits one boulder entry (spec §3). Validates, resolves the truck, weighs, prices,
 * numbers, writes and re-derives the postings. Never rejects for a missing rate.
 *
 * `online` is the web / console path: the entry takes the device of the calling web session and a
 * WEB slip number; devices take theirs from their own block.
 */
export async function saveBoulderEntry(
  tx: Tx,
  ctx: OpCtx,
  args: { entityId: string; payload: unknown; baseVersion?: number | null; mint?: boolean },
): Promise<SavedBoulder> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(BoulderEntryPayload, args.payload);
  if (!can(member, "boulder.create", p.plant_id) || !member.plantIds.includes(p.plant_id))
    throw new AppError("forbidden");
  if (hiddenMoney(member, p)) throw new AppError("forbidden", { reason: "hide_money" });
  if ((p.paid_now_paise ?? 0) > 0 && !p.supplier_id)
    throw new AppError("validation", { fields: ["payload/paid_now_paise"], keys: ["own_quarry_no_payment"] });
  if (p.status === "cancelled" && !p.cancelled_reason)
    throw new AppError("validation", { keys: ["reason_required"] });

  const existing = (await findRow(tx, schema.boulderEntries as never, accountId, args.entityId)) as
    | BoulderRow
    | undefined;
  const stamp = new Date(p.device_at);
  const businessDate = existing?.businessDate ?? businessDateIST(stamp);
  if (existing) {
    if (existing.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/plant_id"], keys: ["immutable"] });
    await assertEditable(tx, member, existing);
  } else if (await isDayClosed(tx, accountId, p.plant_id, businessDate)) {
    throw new AppError("day_closed"); // the owner reopens the day first
  }

  const settings = await plantWorkflows(tx, member, p.plant_id);
  if (!settings.boulderIntake) throw new AppError("forbidden");
  if (!existing)
    await requireProof(
      tx,
      member,
      p.plant_id,
      settings.photoRequired,
      "boulder",
      p.batch_id ?? args.entityId,
    );

  const flags: string[] = [];
  if (p.supplier_id) await activeParty(tx, accountId, p.supplier_id, "supplier");
  if (p.transporter_id) await activeParty(tx, accountId, p.transporter_id, "transporter");

  const { vehicle, reg } = await resolveVehicle(tx, member, p, !existing && args.mint !== false, ctx.traceId);

  // Quantity: weighed (net kg = tons in milli, exact), else typed, else the truck's usual load.
  let grossKg: number | null = null;
  let tareKg: number | null = null;
  let net: number | null = null;
  if (p.gross_kg) {
    tareKg = p.tare_kg ?? vehicle?.tareKg ?? null;
    if (tareKg === null)
      throw new AppError("validation", { fields: ["payload/tare_kg"], keys: ["required"] });
    grossKg = p.gross_kg;
    net = netKg(grossKg, tareKg);
  } else if (p.tare_kg != null) {
    throw new AppError("validation", { fields: ["payload/gross_kg"], keys: ["required"] });
  }
  const tonsMilli = net ?? p.tons_milli ?? vehicle?.boulderTonsPerTripMilli ?? null;
  if (tonsMilli === null) flags.push("tons_unknown"); // a weighed entry never gets here

  const priced = await priceBoulder(tx, {
    accountId,
    plantId: p.plant_id,
    supplierId: p.supplier_id ?? null,
    transporterId: p.transporter_id ?? null,
    billing: p.billing,
    tonsMilli,
    businessDate,
    typedRatePaise: p.rate_paise,
    typedTransportPaise: p.transport_paise ?? undefined,
    hideMoney: member.hideMoney,
  });
  if (priced.pricingSource === "rate_missing") flags.push("rate_missing");

  const cancelled = p.status === "cancelled";
  let number: Awaited<ReturnType<typeof numberEntry>> = null;
  if (!existing) {
    const [plant] = await tx
      .select({ id: schema.plants.id, code: schema.plants.code })
      .from(schema.plants)
      .where(and(eq(schema.plants.accountId, accountId), eq(schema.plants.id, p.plant_id)));
    if (!plant) throw new AppError("not_found", { entity: "plant" });
    number = await numberEntry(tx, member, plant, settings.boulderSlipPrint, p.entry_no);
  }

  const cols = {
    plantId: p.plant_id,
    supplierId: p.supplier_id ?? null,
    transporterId: p.transporter_id ?? null,
    vehicleId: vehicle?.id ?? null,
    vehicleReg: reg,
    billing: p.billing,
    batchId: p.batch_id ?? null,
    tonsMilli,
    grossKg,
    tareKg,
    netKg: net,
    ratePaise: priced.ratePaise,
    rateId: priced.rateId,
    transportPaise: priced.transportPaise,
    amountPaise: priced.amountPaise,
    pricingSource: priced.pricingSource,
    paidNowPaise: p.paid_now_paise ?? existing?.paidNowPaise ?? 0,
    slipNo: p.slip_no ?? null,
    status: cancelled ? "cancelled" : "active",
    cancelledReason: cancelled ? p.cancelled_reason! : null,
    cancelledAt: cancelled ? (existing?.cancelledAt ?? serverAt) : null,
    updatedBy: userId,
  };
  const t = schema.boulderEntries;
  let row: BoulderRow;
  if (existing) {
    [row] = (await tx
      .update(t)
      .set(cols)
      .where(and(eq(t.accountId, accountId), eq(t.id, existing.id)))
      .returning()) as [BoulderRow];
  } else {
    [row] = (await tx
      .insert(t)
      .values({
        ...cols,
        id: args.entityId,
        accountId,
        createdBy: userId,
        businessDate,
        deviceAt: stamp,
        serverAt,
        clockDrift: hasClockDrift(stamp, serverAt),
        deviceId: member.deviceId,
        seriesId: number?.seriesId ?? null,
        entryNo: number?.entryNo ?? null,
      })
      .returning()) as [BoulderRow];
    if (row.clockDrift) flags.push("clock_drift");
  }
  await deriveBoulderPostings(tx, row);
  if (cancelled) flags.push("cancelled");
  await audit(tx, ctx, {
    entity: "boulder_entries",
    entityId: row.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? row : undefined,
    flags: [
      ...flags,
      ...(existing && args.baseVersion !== undefined && args.baseVersion !== existing.version
        ? ["concurrent_edit"]
        : []),
    ],
  });
  return {
    row,
    created: !existing,
    flags,
    ...(number?.assigned ? { assignedEntryNo: number.entryNo } : {}),
  };
}

/** Owner / partner / the entry's own typist cancel it; the reason is kept, the postings go, the payment stays. */
export async function cancelBoulderEntry(
  tx: Tx,
  ctx: OpCtx,
  id: string,
  reason: string,
): Promise<SavedBoulder> {
  const existing = (await findRow(tx, schema.boulderEntries as never, ctx.member.accountId, id)) as
    | BoulderRow
    | undefined;
  if (!existing || !ctx.member.plantIds.includes(existing.plantId))
    throw new AppError("not_found", { entity: "boulder_entry" });
  if (existing.deletedAt) throw new AppError("deleted");
  if (existing.status === "cancelled") return { row: existing, created: false, flags: [] };
  return saveBoulderEntry(tx, ctx, {
    entityId: id,
    payload: entryAsPayload(existing, ctx.member, { status: "cancelled", cancelled_reason: reason }),
  });
}

/** An existing row as the full payload a device would push, so edits and cancels share one code path. */
export function entryAsPayload(
  row: BoulderRow,
  member: Pick<Member, "hideMoney">,
  changes: Record<string, unknown> = {},
): Record<string, unknown> {
  const typed = row.pricingSource === "device" && !member.hideMoney;
  return {
    plant_id: row.plantId,
    supplier_id: row.supplierId,
    vehicle_id: row.vehicleId,
    vehicle_reg: row.vehicleReg,
    billing: row.billing,
    batch_id: row.batchId,
    tons_milli: row.grossKg ? undefined : row.tonsMilli,
    gross_kg: row.grossKg,
    tare_kg: row.tareKg,
    rate_paise: typed ? row.ratePaise : undefined,
    transporter_id: row.transporterId,
    transport_paise: typed ? row.transportPaise : undefined,
    slip_no: row.slipNo,
    paid_now_paise: row.paidNowPaise,
    device_at: (row.deviceAt ?? row.createdAt).toISOString(),
    ...changes,
  };
}

/**
 * Re-prices entries saved without a rate (spec §3.3): only active, live rows still
 * `rate_missing`, of the rate's supplier, together with their postings. Priced and cancelled or
 * deleted entries are never touched.
 */
export async function repriceMissingRates(tx: Tx, ctx: OpCtx, supplierId: string): Promise<string[]> {
  const t = schema.boulderEntries;
  const { accountId, userId } = ctx.member;
  const rows = await tx
    .select()
    .from(t)
    .where(
      and(
        eq(t.accountId, accountId),
        eq(t.supplierId, supplierId),
        eq(t.pricingSource, "rate_missing"),
        eq(t.status, "active"),
        isNull(t.deletedAt),
      ),
    );
  const fixed: string[] = [];
  for (const e of rows) {
    const priced = await priceBoulder(tx, {
      accountId,
      plantId: e.plantId,
      supplierId: e.supplierId,
      transporterId: e.transporterId,
      billing: e.billing as "per_ton" | "per_trip",
      tonsMilli: e.tonsMilli,
      businessDate: e.businessDate,
      hideMoney: true, // server prices: nothing typed survives on a rate_missing row
    });
    if (priced.pricingSource === "rate_missing") continue;
    const [row] = await tx
      .update(t)
      .set({
        ratePaise: priced.ratePaise,
        rateId: priced.rateId,
        transportPaise: priced.transportPaise,
        amountPaise: priced.amountPaise,
        pricingSource: "server",
        updatedBy: userId,
      })
      .where(and(eq(t.accountId, accountId), eq(t.id, e.id)))
      .returning();
    await deriveBoulderPostings(tx, row!);
    await audit(tx, ctx, {
      entity: "boulder_entries",
      entityId: e.id,
      action: "update",
      old: e,
      new: row,
      flags: ["repriced"],
    });
    fixed.push(e.id);
  }
  return fixed;
}
