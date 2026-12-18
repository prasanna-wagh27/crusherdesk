import { schema, type Tx } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  can,
  FuelPayMethod,
  hasClockDrift,
  normalizeReg,
} from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { plantWorkflows, requireProof } from "../plants/workflows.ts";
import { audit, findRow, type OpCtx, parse, text } from "../sync/common.ts";
import { assertRowEditable } from "../sync/ops.ts";
import { activeParty, positive, resolveTruck } from "../trips/trip-core.ts";
import { deriveFuelPostings, type FuelRow } from "./postings.ts";

// Fuel & Boulder spec v1.5 §4: one diesel entry = diesel poured into one truck or one machine. This
// file is the only writer of fuel_entries: the sync push (device, offline), POST/PATCH
// /v1/fuel/entries (web, online) and the admin workspace all end up in saveFuelEntry.

const deviceAt = z.iso.datetime({ offset: true });
const meter = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * Everything a device or the web sends for one entry. A truck is a picked vehicle or a typed plate
 * (the server mints a hired vehicle for a new plate); a machine is a machinery id. Money is the
 * amount the operator read off the pump slip together with how it was paid: both or neither.
 */
export const FuelEntryPayload = z.object({
  plant_id: z.uuid(),
  vehicle_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).transform(normalizeReg).nullish(),
  machinery_id: z.uuid().nullish(),
  driver_name: z.string().trim().max(80).nullish(),
  litres_milli: positive,
  amount_paise: positive.nullish(),
  pay_method: FuelPayMethod.nullish(),
  supplier_id: z.uuid().nullish(), // the pump; required for credit
  odometer_km: meter.nullish(),
  hour_meter_tenth: meter.nullish(),
  meter_changed: z.boolean().default(false),
  pump_slip_no: z.string().trim().max(40).nullish(),
  status: z.enum(["active", "cancelled"]).default("active"),
  cancelled_reason: text(200).optional(),
  device_at: deviceAt,
  /** Storage on the phone paused photos, so a required photo was waived (flagged for the owner). */
  photo_skipped: z.literal(true).optional(),
});
export type FuelEntryPayload = z.infer<typeof FuelEntryPayload>;

export interface SavedFuel {
  row: FuelRow;
  created: boolean;
  flags: string[];
}

const bad = (field: string, key: string) =>
  new AppError("validation", { fields: [`payload/${field}`], keys: [key] });

/** Rules the database also enforces (CHECK), answered as a validation error with the field named. */
function assertConsistent(p: FuelEntryPayload) {
  const truck = Boolean(p.vehicle_id || p.vehicle_reg);
  const machine = Boolean(p.machinery_id);
  if (truck === machine)
    throw bad(machine ? "machinery_id" : "vehicle_reg", machine ? "one_target" : "required");
  if (p.odometer_km != null && !truck) throw bad("odometer_km", "truck_only");
  if (p.hour_meter_tenth != null && !machine) throw bad("hour_meter_tenth", "machine_only");
  if ((p.amount_paise == null) !== (p.pay_method == null))
    throw bad(p.amount_paise == null ? "amount_paise" : "pay_method", "paid_how_with_amount");
  if (p.pay_method === "credit" && !p.supplier_id) throw bad("supplier_id", "pump_required");
  if (p.status === "cancelled" && !p.cancelled_reason)
    throw new AppError("validation", { keys: ["reason_required"] });
}

/** Re-checks an existing entry the way boulder entries are: closed day, history window, creator or owner/partner. */
async function assertEditable(tx: Tx, member: Member, row: FuelRow) {
  if (row.deletedAt) throw new AppError("deleted");
  if (row.status === "cancelled") throw new AppError("locked", { reason: "cancelled" });
  await assertRowEditable(tx, member, row);
}

/** A live machine of this account that can be used on the plant (its own, or an all-plants one). */
async function usableMachine(tx: Tx, accountId: string, id: string, plantId: string, mustBeActive: boolean) {
  const m = schema.machinery;
  const [row] = await tx
    .select()
    .from(m)
    .where(and(eq(m.accountId, accountId), eq(m.id, id), isNull(m.deletedAt)));
  if (!row || (row.plantId !== null && row.plantId !== plantId))
    throw new AppError("not_found", { entity: "machinery" });
  if (mustBeActive && !row.active)
    throw new AppError("validation", { fields: ["payload/machinery_id"], keys: ["archived"] });
  return row;
}

/**
 * Creates or edits one diesel entry (spec §4). Validates, resolves the truck or machine, writes and
 * re-derives the postings. The photo rule (`photo_required.fuel`) is checked on creation: a device
 * holds the entry back until its photo is uploaded (outbox proof_ids gate), the server checks it.
 */
export async function saveFuelEntry(
  tx: Tx,
  ctx: OpCtx,
  args: { entityId: string; payload: unknown; baseVersion?: number | null; mint?: boolean },
): Promise<SavedFuel> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(FuelEntryPayload, args.payload);
  if (!can(member, "fuel.create", p.plant_id) || !member.plantIds.includes(p.plant_id))
    throw new AppError("forbidden");
  assertConsistent(p);

  const existing = (await findRow(tx, schema.fuelEntries as never, accountId, args.entityId)) as
    | FuelRow
    | undefined;
  const stamp = new Date(p.device_at);
  const businessDate = existing?.businessDate ?? businessDateIST(stamp);
  if (existing) {
    if (existing.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/plant_id"], keys: ["immutable"] });
    await assertEditable(tx, member, existing);
  }

  const proofFlags = existing
    ? []
    : await requireProof(
        tx,
        member,
        p.plant_id,
        (await plantWorkflows(tx, member, p.plant_id)).photoRequired,
        "fuel",
        args.entityId,
        p.photo_skipped === true,
      );
  if (p.supplier_id) await activeParty(tx, accountId, p.supplier_id, "supplier");

  let vehicleId: string | null = null;
  let vehicleReg: string | null = null;
  let machineryId: string | null = null;
  if (p.machinery_id) {
    // An archived machine keeps its old entries; only a new target must be active.
    await usableMachine(tx, accountId, p.machinery_id, p.plant_id, existing?.machineryId !== p.machinery_id);
    machineryId = p.machinery_id;
  } else {
    const { vehicle, reg } = await resolveTruck(tx, member, p, !existing && args.mint !== false, ctx.traceId);
    vehicleId = vehicle?.id ?? null;
    vehicleReg = reg;
    if (!vehicleId) throw new AppError("not_found", { entity: "vehicle" }); // an edit never mints a truck
  }

  const cancelled = p.status === "cancelled";
  const cols = {
    plantId: p.plant_id,
    vehicleId,
    vehicleReg,
    machineryId,
    driverName: p.driver_name ?? null,
    litresMilli: p.litres_milli,
    amountPaise: p.amount_paise ?? null,
    payMethod: p.pay_method ?? null,
    supplierId: p.supplier_id ?? null,
    odometerKm: p.odometer_km ?? null,
    hourMeterTenth: p.hour_meter_tenth ?? null,
    meterChanged: p.meter_changed,
    pumpSlipNo: p.pump_slip_no ?? null,
    status: cancelled ? "cancelled" : "active",
    cancelledReason: cancelled ? p.cancelled_reason! : null,
    cancelledAt: cancelled ? (existing?.cancelledAt ?? serverAt) : null,
    updatedBy: userId,
  };
  const t = schema.fuelEntries;
  const flags: string[] = [...proofFlags];
  let row: FuelRow;
  if (existing) {
    [row] = (await tx
      .update(t)
      .set(cols)
      .where(and(eq(t.accountId, accountId), eq(t.id, existing.id)))
      .returning()) as [FuelRow];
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
      })
      .returning()) as [FuelRow];
    if (row.clockDrift) flags.push("clock_drift");
  }
  await deriveFuelPostings(tx, row);
  if (cancelled) flags.push("cancelled");
  await audit(tx, ctx, {
    entity: "fuel_entries",
    entityId: row.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? row : undefined,
    flags: [
      ...flags,
      ...(existing && args.baseVersion != null && args.baseVersion !== existing.version
        ? ["concurrent_edit"]
        : []),
    ],
  });
  return { row, created: !existing, flags };
}

/** An existing row as the full payload a device would push, so edits and cancels share one code path. */
export function fuelAsPayload(row: FuelRow, changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plant_id: row.plantId,
    vehicle_id: row.vehicleId,
    vehicle_reg: row.vehicleReg,
    machinery_id: row.machineryId,
    driver_name: row.driverName,
    litres_milli: row.litresMilli,
    amount_paise: row.amountPaise,
    pay_method: row.payMethod,
    supplier_id: row.supplierId,
    odometer_km: row.odometerKm,
    hour_meter_tenth: row.hourMeterTenth,
    meter_changed: row.meterChanged,
    pump_slip_no: row.pumpSlipNo,
    device_at: (row.deviceAt ?? row.createdAt).toISOString(),
    ...changes,
  };
}

/** Owner / partner / the entry's own typist cancel it; the reason is kept and the postings go. */
export async function cancelFuelEntry(tx: Tx, ctx: OpCtx, id: string, reason: string): Promise<SavedFuel> {
  const existing = (await findRow(tx, schema.fuelEntries as never, ctx.member.accountId, id)) as
    | FuelRow
    | undefined;
  if (!existing || !ctx.member.plantIds.includes(existing.plantId))
    throw new AppError("not_found", { entity: "fuel_entry" });
  if (existing.deletedAt) throw new AppError("deleted");
  if (existing.status === "cancelled") return { row: existing, created: false, flags: [] };
  return saveFuelEntry(tx, ctx, {
    entityId: id,
    payload: fuelAsPayload(existing, { status: "cancelled", cancelled_reason: reason }),
  });
}
