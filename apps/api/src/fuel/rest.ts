import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import {
  AppError,
  can,
  FuelPayMethod,
  HIDE_MONEY_FIELDS,
  MachineryCategory,
  newId,
  stripFields,
} from "@crusherdesk/shared";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import type { OpCtx } from "../sync/common.ts";
import { applyOp } from "../sync/handlers.ts";
import { positive } from "../trips/trip-core.ts";
import { cancelFuelEntry, fuelAsPayload, saveFuelEntry } from "./entries.ts";
import type { FuelRow } from "./postings.ts";

// Online (web and admin workspace) side of the diesel log: /v1/fuel/entries and /v1/machinery
// (Fuel & Boulder spec §7). Devices use the sync push; both end in saveFuelEntry / applyOp.

/** Hide Money members get no amount back (spec §4.1): the same fields the sync pull strips. */
export function visibleFuel(row: FuelRow, member: Pick<Member, "hideMoney">): Partial<FuelRow> {
  return member.hideMoney ? stripFields(row, HIDE_MONEY_FIELDS.fuel_entries!) : row;
}

const ctxOf = (member: Member, traceId: string): OpCtx => ({ member, traceId, serverAt: new Date() });

const plantScope = (member: Member, plant: string | undefined) => {
  if (plant && !member.plantIds.includes(plant)) throw new AppError("forbidden");
  return plant ? [plant] : member.plantIds;
};

export const ListFuelQuery = z.object({
  plant: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  vehicle: z.uuid().optional(),
  machinery: z.uuid().optional(),
  status: z.enum(["active", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export async function listFuelEntries(db: Db, member: Member, q: z.infer<typeof ListFuelQuery>) {
  const e = schema.fuelEntries;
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
    q.vehicle ? eq(e.vehicleId, q.vehicle) : undefined,
    q.machinery ? eq(e.machineryId, q.machinery) : undefined,
    q.status ? eq(e.status, q.status) : undefined,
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
      entries: rows.slice(0, q.limit).map((r) => visibleFuel(r, member)),
      has_more: rows.length > q.limit,
    };
  });
}

const EntryFields = {
  plant_id: z.uuid(),
  vehicle_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).nullish(),
  machinery_id: z.uuid().nullish(),
  driver_name: z.string().trim().max(80).nullish(),
  litres_milli: positive,
  amount_paise: positive.nullish(),
  pay_method: FuelPayMethod.nullish(),
  supplier_id: z.uuid().nullish(),
  odometer_km: z.number().int().min(0).nullish(),
  hour_meter_tenth: z.number().int().min(0).nullish(),
  meter_changed: z.boolean().optional(),
  pump_slip_no: z.string().trim().max(40).nullish(),
};

export const CreateFuelBody = z
  .object({
    id: z.uuid().optional(),
    ...EntryFields,
    device_at: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type CreateFuelBody = z.infer<typeof CreateFuelBody>;

export const PatchFuelBody = z
  .object({
    ...z.object(EntryFields).partial().omit({ plant_id: true }).shape,
    base_version: z.number().int().positive().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "base_version"), { message: "empty" });
export type PatchFuelBody = z.infer<typeof PatchFuelBody>;

/** POST /v1/fuel/entries: one diesel entry (a typed plate becomes a hired vehicle on the spot). */
export async function createFuelEntry(
  deps: { db: Db },
  member: Member,
  body: CreateFuelBody,
  traceId: string,
) {
  if (!can(member, "fuel.create", body.plant_id) || !member.plantIds.includes(body.plant_id))
    throw new AppError("forbidden");
  const { id = newId(), device_at: at, ...fields } = body;
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const [dup] = await tx
      .select({ id: schema.fuelEntries.id })
      .from(schema.fuelEntries)
      .where(and(eq(schema.fuelEntries.accountId, member.accountId), eq(schema.fuelEntries.id, id)));
    if (dup) throw new AppError("duplicate_key", { entity: "fuel_entry" });
    const saved = await saveFuelEntry(tx, ctxOf(member, traceId), {
      entityId: id,
      payload: { ...fields, device_at: at ?? new Date().toISOString() },
    });
    return { entry: visibleFuel(saved.row, member), flags: saved.flags };
  });
}

/** PATCH /v1/fuel/entries/:id: the changed fields merged onto the stored entry, then saved again. */
export async function patchFuelEntry(
  deps: { db: Db },
  member: Member,
  id: string,
  body: PatchFuelBody,
  traceId: string,
) {
  const { base_version: baseVersion, ...changes } = body;
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const e = schema.fuelEntries;
    const [existing] = await tx
      .select()
      .from(e)
      .where(and(eq(e.accountId, member.accountId), eq(e.id, id), isNull(e.deletedAt)));
    if (!existing || !member.plantIds.includes(existing.plantId))
      throw new AppError("not_found", { entity: "fuel_entry" });
    const merged = fuelAsPayload(existing);
    for (const [k, v] of Object.entries(changes)) if (v !== undefined) merged[k] = v;
    // A new target is its own id; the other kind of target and its meter go with it.
    if (changes.machinery_id) {
      merged.vehicle_id = null;
      merged.vehicle_reg = null;
      merged.odometer_km = changes.odometer_km ?? null;
    } else if (changes.vehicle_id || changes.vehicle_reg) {
      merged.machinery_id = null;
      merged.hour_meter_tenth = changes.hour_meter_tenth ?? null;
      if (changes.vehicle_reg !== undefined && changes.vehicle_id === undefined) merged.vehicle_id = null;
    }
    // "Paid how" is nothing without an amount, and the other way round; a pump only matters for credit.
    if (changes.amount_paise === null && changes.pay_method === undefined) merged.pay_method = null;
    if (changes.pay_method === null && changes.amount_paise === undefined) merged.amount_paise = null;
    const saved = await saveFuelEntry(tx, ctxOf(member, traceId), {
      entityId: id,
      payload: merged,
      ...(baseVersion !== undefined ? { baseVersion } : {}),
      mint: false,
    });
    return { entry: visibleFuel(saved.row, member), flags: saved.flags };
  });
}

export async function cancelFuel(
  deps: { db: Db },
  member: Member,
  id: string,
  reason: string,
  traceId: string,
) {
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const saved = await cancelFuelEntry(tx, ctxOf(member, traceId), id, reason);
    return { entry: visibleFuel(saved.row, member) };
  });
}

// ---------------------------------------------------------------- machinery

const MachineryFields = {
  plant_id: z.uuid().nullish(), // null = every plant
  name: z.string().trim().min(1).max(80),
  category: MachineryCategory,
  active: z.boolean().optional(),
};
export const CreateMachineryBody = z.object({ id: z.uuid().optional(), ...MachineryFields }).strict();
export const PatchMachineryBody = z
  .object({
    ...z.object(MachineryFields).partial().shape,
    base_version: z.number().int().positive().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "base_version"), { message: "empty" });

export const ListMachineryQuery = z.object({
  plant: z.uuid().optional(),
  active: z.enum(["true", "false"]).optional(),
});

/** Machines usable on the member's plants (their own and the all-plants ones); archived on request. */
export async function listMachinery(db: Db, member: Member, q: z.infer<typeof ListMachineryQuery>) {
  const plants = plantScope(member, q.plant);
  const m = schema.machinery;
  return withTenant(db, member.accountId, async (tx) => ({
    machinery: await tx
      .select()
      .from(m)
      .where(
        and(
          eq(m.accountId, member.accountId),
          isNull(m.deletedAt),
          or(isNull(m.plantId), inArray(m.plantId, plants)),
          q.active ? eq(m.active, q.active === "true") : undefined,
        ),
      )
      .orderBy(asc(m.name), asc(m.id)),
  }));
}

/** pg unique violations on machinery are a business answer (the name is already used there). */
function uniqueAsDuplicate(err: unknown): never {
  const pg = err as { cause?: { code?: string }; code?: string };
  if ((pg.cause?.code ?? pg.code) === "23505") throw new AppError("duplicate_key");
  throw err;
}

const assertManager = (member: Member) => {
  if (!can(member, "machinery.manage")) throw new AppError("forbidden");
};

async function machineById(tx: Tx, member: Member, id: string) {
  const m = schema.machinery;
  const [row] = await tx
    .select()
    .from(m)
    .where(and(eq(m.accountId, member.accountId), eq(m.id, id), isNull(m.deletedAt)));
  if (!row) throw new AppError("not_found", { entity: "machinery" });
  return row;
}

export async function createMachinery(
  deps: { db: Db },
  member: Member,
  body: z.infer<typeof CreateMachineryBody>,
  traceId: string,
) {
  assertManager(member);
  const { id = newId(), ...payload } = body;
  try {
    return await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const out = await applyOp(tx, ctxOf(member, traceId), {
        op_id: newId(),
        entity: "machinery",
        entity_id: id,
        action: "upsert",
        base_version: null,
        payload,
      });
      if (out.status === "rejected") throw new AppError("duplicate_key");
      return machineById(tx, member, id);
    });
  } catch (err) {
    return uniqueAsDuplicate(err);
  }
}

export async function patchMachinery(
  deps: { db: Db },
  member: Member,
  id: string,
  body: z.infer<typeof PatchMachineryBody>,
  traceId: string,
) {
  assertManager(member);
  const { base_version: baseVersion, ...changes } = body;
  try {
    return await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const current = await machineById(tx, member, id);
      const merged = {
        plant_id: current.plantId,
        name: current.name,
        category: current.category,
        active: current.active,
        ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      };
      const out = await applyOp(tx, ctxOf(member, traceId), {
        op_id: newId(),
        entity: "machinery",
        entity_id: id,
        action: "upsert",
        base_version: baseVersion ?? current.version,
        payload: merged,
      });
      if (out.status === "rejected") throw new AppError("duplicate_key");
      return machineById(tx, member, id);
    });
  } catch (err) {
    return uniqueAsDuplicate(err);
  }
}
