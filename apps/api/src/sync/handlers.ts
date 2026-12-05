import { schema, type Tx } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  CaptureMethod,
  CreditPolicy,
  can,
  exceedsCreditLimit,
  formatChallanNo,
  hasClockDrift,
  newId,
  PartyType,
  PassType,
  PayDirection,
  PayMethod,
  parseChallanNo,
  SERVER_SERIES_CODE,
  type SyncAction,
  VehicleOwner,
} from "@crusherdesk/shared";
import { and, eq, gte, isNull, lte, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { PHONE_E164_IN } from "../auth.ts";
import { historyStart, type Member } from "../member.ts";
import {
  assertNoHiddenMoney,
  derivePaymentPostings,
  deriveTripPostings,
  ensureSeries,
  isDayClosed,
  money,
  nextServerNo,
  normalizeReg,
  oversoldMaterial,
  partyBalance,
  positive,
  refreshCreditState,
  resolveTrip,
  TripInput,
} from "../trips/trip-core.ts";

// One handler per synced entity (docs/spec/sync-numbering.md "Push", "Conflicts").
// Each runs inside the op's transaction, which already holds the account lock.

export interface Op {
  op_id: string;
  entity: string;
  entity_id: string;
  action: z.infer<typeof SyncAction>;
  payload: Record<string, unknown>;
  base_version: number | null;
  device_at?: string | undefined;
}

export interface OpCtx {
  member: Member;
  traceId: string;
  serverAt: Date;
}

export type Outcome =
  | { status: "applied"; version: number; assigned?: { challan_no: string } }
  | { status: "rejected"; code: "duplicate_key"; canonicalId: string };

const date = z.iso.date();
const text = (n: number) => z.string().trim().min(1).max(n);

function parse<T extends z.ZodType>(schemaOf: T, payload: unknown): z.infer<T> {
  const r = schemaOf.safeParse(payload);
  if (!r.success) {
    throw new AppError("validation", {
      fields: r.error.issues.map((i) => `payload/${i.path.join("/")}`),
      keys: r.error.issues.map((i) => i.code),
    });
  }
  return r.data;
}

async function audit(
  tx: Tx,
  ctx: OpCtx,
  e: { entity: string; entityId: string; action: string; old?: unknown; new?: unknown; flags?: string[] },
) {
  await tx.insert(schema.auditLog).values({
    id: newId(),
    accountId: ctx.member.accountId,
    entity: e.entity,
    entityId: e.entityId,
    action: e.action,
    actorUserId: ctx.member.userId,
    deviceId: ctx.member.deviceId,
    traceId: ctx.traceId,
    old: e.old ?? null,
    new: e.new ?? null,
    flags: e.flags && e.flags.length > 0 ? [...new Set(e.flags)] : null,
  });
}

/** Stale base_version on an editable record: applied, last received wins, audit flag (20). */
const concurrent = (op: Op, version: number) => (op.base_version !== version ? ["concurrent_edit"] : []);

// ---------------------------------------------------------------- masters

const VehiclePayload = z.object({
  reg_no: text(20).transform(normalizeReg),
  owner_type: VehicleOwner,
  owner_party_id: z.uuid().nullish(),
  capacity_brass_milli: positive.nullish(),
  capacity_ton_milli: positive.nullish(),
  tare_kg: positive.nullish(),
  boulder_tons_per_trip_milli: positive.nullish(),
  puc_until: date.nullish(),
  tax_until: date.nullish(),
  insurance_until: date.nullish(),
  fitness_until: date.nullish(),
  gps_until: date.nullish(),
});

const PartyPayload = z.object({
  type: PartyType,
  name: text(120),
  phone: z.string().regex(PHONE_E164_IN).nullish(),
  gstin: z.string().max(15).nullish(),
  address: z.string().max(300).nullish(),
  state_code: z
    .string()
    .regex(/^\d{2}$/)
    .nullish(),
  gst_enabled: z.boolean().optional(),
  credit_limit_paise: money.nullish(),
  credit_days: z.number().int().min(0).max(365).nullish(),
  credit_policy: CreditPolicy.optional(),
  active: z.boolean().optional(),
});

const RoyaltyPassPayload = z.object({
  plant_id: z.uuid(),
  pass_no: text(40),
  pass_type: PassType.optional(),
  party_id: z.uuid().nullish(),
  vehicle_reg: z.string().trim().max(20).transform(normalizeReg).nullish(),
  brass_milli: positive,
  issued_at: z.iso.datetime({ offset: true }).nullish(),
  capture_method: CaptureMethod,
  raw_qr: z.string().max(2000).nullish(),
});

type StdTable = typeof schema.vehicles; // every synced table has the same std() columns
type MasterTable = typeof schema.vehicles | typeof schema.parties | typeof schema.royaltyPasses;

interface MasterSpec {
  table: MasterTable;
  /** Returns the columns to write; undefined keys are left as they are on update. */
  row: (payload: unknown, member: Member) => Record<string, unknown>;
  /** Live row with the same natural key (vehicle reg, phone, pass number). */
  naturalKey: (row: Record<string, unknown>) => SQL | null;
}

const MASTERS: Record<string, MasterSpec> = {
  vehicles: {
    table: schema.vehicles,
    row: (raw) => {
      const p = parse(VehiclePayload, raw);
      return {
        regNo: p.reg_no,
        ownerType: p.owner_type,
        ownerPartyId: p.owner_party_id,
        capacityBrassMilli: p.capacity_brass_milli,
        capacityTonMilli: p.capacity_ton_milli,
        tareKg: p.tare_kg,
        boulderTonsPerTripMilli: p.boulder_tons_per_trip_milli,
        pucUntil: p.puc_until,
        taxUntil: p.tax_until,
        insuranceUntil: p.insurance_until,
        fitnessUntil: p.fitness_until,
        gpsUntil: p.gps_until,
      };
    },
    naturalKey: (r) => eq(schema.vehicles.regNo, r.regNo as string),
  },
  parties: {
    table: schema.parties,
    row: (raw, member) => {
      const p = parse(PartyPayload, raw);
      // Hide Money devices never see or set credit limits; their full row leaves it alone.
      if (member.hideMoney && p.credit_limit_paise != null)
        throw new AppError("forbidden", { reason: "hide_money" });
      return {
        type: p.type,
        name: p.name,
        phone: p.phone,
        gstin: p.gstin,
        address: p.address,
        stateCode: p.state_code,
        gstEnabled: p.gst_enabled,
        creditLimitPaise: member.hideMoney ? undefined : p.credit_limit_paise,
        creditDays: p.credit_days,
        creditPolicy: p.credit_policy,
        active: p.active,
      };
    },
    naturalKey: (r) =>
      r.phone
        ? and(eq(schema.parties.type, r.type as "customer"), eq(schema.parties.phone, r.phone as string))!
        : null,
  },
  royalty_passes: {
    table: schema.royaltyPasses,
    row: (raw, member) => {
      const p = parse(RoyaltyPassPayload, raw);
      if (!member.plantIds.includes(p.plant_id)) throw new AppError("forbidden");
      return {
        plantId: p.plant_id,
        passNo: p.pass_no,
        passType: p.pass_type,
        partyId: p.party_id,
        vehicleReg: p.vehicle_reg,
        brassMilli: p.brass_milli,
        issuedAt: p.issued_at ? new Date(p.issued_at) : p.issued_at,
        captureMethod: p.capture_method,
        rawQr: p.raw_qr,
      };
    },
    naturalKey: (r) => eq(schema.royaltyPasses.passNo, r.passNo as string),
  },
};

const isMaster = (entity: string) => entity in MASTERS;

async function findRow(tx: Tx, table: StdTable, accountId: string, id: string) {
  const [row] = await tx
    .select()
    .from(table)
    .where(and(eq(table.accountId, accountId), eq(table.id, id)));
  return row as
    | (Record<string, unknown> & { version: number; deletedAt: Date | null; createdBy: string | null })
    | undefined;
}

async function upsertMaster(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const spec = MASTERS[op.entity]!;
  const t = spec.table as StdTable;
  const { member } = ctx;
  const { accountId, userId } = member;
  const row = spec.row(op.payload, member);
  const existing = await findRow(tx, t, accountId, op.entity_id);

  if (!existing) {
    if (!can(member, "trip.create") && !can(member, "settings")) throw new AppError("forbidden");
    // Duplicate natural key created offline on another device: point this id at the live row.
    const key = spec.naturalKey(row);
    if (key) {
      const [dup] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.accountId, accountId), isNull(t.deletedAt), key));
      if (dup) {
        await tx
          .insert(schema.entityAliases)
          .values({ accountId, entity: op.entity, fromId: op.entity_id, toId: dup.id })
          .onConflictDoNothing();
        return { status: "rejected", code: "duplicate_key", canonicalId: dup.id };
      }
    }
    const [created] = await tx
      .insert(spec.table)
      .values({ ...row, id: op.entity_id, accountId, createdBy: userId, updatedBy: userId } as never)
      .returning();
    await audit(tx, ctx, { entity: op.entity, entityId: op.entity_id, action: "create" });
    return { status: "applied", version: (created as { version: number }).version };
  }

  if (existing.deletedAt) throw new AppError("deleted");
  if (!can(member, "settings") && existing.createdBy !== userId) throw new AppError("forbidden");
  const [updated] = await tx
    .update(spec.table)
    .set({ ...row, updatedBy: userId } as never)
    .where(and(eq(t.accountId, accountId), eq(t.id, op.entity_id)))
    .returning();
  await audit(tx, ctx, {
    entity: op.entity,
    entityId: op.entity_id,
    action: "update",
    old: existing,
    new: updated,
    flags: concurrent(op, existing.version),
  });
  return { status: "applied", version: (updated as { version: number }).version };
}

// ---------------------------------------------------------------- trips

const SyncTripPayload = TripInput.extend({
  device_at: z.iso.datetime({ offset: true }),
  /** From the device's block; null when the block ran out offline (server assigns SRV). */
  challan_no: z.string().max(20).nullable(),
  status: z.enum(["entered", "printed", "signed", "cancelled", "rejected"]).default("entered"),
  cancelled_reason: text(200).optional(),
  rejected_reason: text(200).optional(),
  paid_now_paise: money.default(0), // display only; the gate payment op posts
  royalty_pass_id: z.uuid().nullish(),
});

type TripRow = typeof schema.trips.$inferSelect;

/**
 * Who may change an existing trip: billed or cancelled/rejected trips and closed days are
 * locked; operators edit only their own trips inside their history window (13, 34).
 */
async function assertTripEditable(tx: Tx, member: Member, trip: TripRow) {
  if (trip.invoiceId || trip.status === "billed" || trip.status === "cancelled" || trip.status === "rejected")
    throw new AppError("locked");
  const start = historyStart(member);
  if (start && trip.businessDate < start) throw new AppError("locked", { reason: "history_window" });
  if (await isDayClosed(tx, member.accountId, trip.plantId, trip.businessDate))
    throw new AppError("locked", { reason: "day_closed" });
  if (!can(member, "trip.edit.any") && !(can(member, "trip.edit.own") && trip.createdBy === member.userId))
    throw new AppError("forbidden");
}

async function tripItems(tx: Tx, accountId: string, tripId: string) {
  return tx
    .select()
    .from(schema.tripItems)
    .where(and(eq(schema.tripItems.accountId, accountId), eq(schema.tripItems.tripId, tripId)));
}

/** Validates a device-numbered challan against the pushing device's own blocks. */
async function useBlockNumber(
  tx: Tx,
  member: Member,
  plant: { id: string; code: string },
  challanNo: string,
) {
  const parsed = parseChallanNo(challanNo);
  if (!parsed || parsed.plantCode !== plant.code || parsed.deviceCode !== member.deviceCode)
    throw new AppError("validation", { fields: ["payload/challan_no"], keys: ["challan_not_in_block"] });
  const blocks = schema.deviceNumberBlocks;
  const [block] = await tx
    .select({ id: blocks.id, seriesId: blocks.seriesId })
    .from(blocks)
    .innerJoin(schema.challanSeries, eq(schema.challanSeries.id, blocks.seriesId))
    .where(
      and(
        eq(blocks.accountId, member.accountId),
        eq(blocks.deviceId, member.deviceId!),
        eq(schema.challanSeries.plantId, plant.id),
        eq(schema.challanSeries.prefix, parsed.prefix),
        lte(blocks.startNo, parsed.seq),
        gte(blocks.endNo, parsed.seq),
      ),
    );
  if (!block)
    throw new AppError("validation", { fields: ["payload/challan_no"], keys: ["challan_not_in_block"] });
  await tx
    .update(blocks)
    .set({
      nextNo: sql`greatest(${blocks.nextNo}, ${parsed.seq + 1})`,
      exhaustedAt: sql`case when ${parsed.seq} >= ${blocks.endNo} then coalesce(${blocks.exhaustedAt}, now()) else ${blocks.exhaustedAt} end`,
      updatedBy: member.userId,
    })
    .where(and(eq(blocks.accountId, member.accountId), eq(blocks.id, block.id)));
  return { seriesId: block.seriesId, gst: parsed.gst };
}

async function upsertTrip(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(SyncTripPayload, op.payload);
  const [existing] = await tx
    .select()
    .from(schema.trips)
    .where(and(eq(schema.trips.accountId, accountId), eq(schema.trips.id, op.entity_id)));
  const flags: string[] = [];
  const deviceAt = new Date(p.device_at);
  let gst: boolean | undefined;
  assertNoHiddenMoney(member, p); // before rate snapshots are filled in below

  if (existing) {
    if (existing.deletedAt) throw new AppError("deleted");
    await assertTripEditable(tx, member, existing);
    if (p.plant_id !== existing.plantId)
      throw new AppError("validation", { fields: ["payload/plant_id"], keys: ["immutable"] });
    const [series] = await tx
      .select({ gst: schema.challanSeries.gst })
      .from(schema.challanSeries)
      .where(
        and(eq(schema.challanSeries.accountId, accountId), eq(schema.challanSeries.id, existing.seriesId)),
      );
    gst = series?.gst;
    flags.push(...concurrent(op, existing.version));
    if (existing.status !== "entered") flags.push("edited_after_print"); // 13
    if (member.hideMoney) {
      // Qty-only edit: unchanged lines keep their rate snapshot (48); new lines are looked up.
      const old = new Map((await tripItems(tx, accountId, existing.id)).map((i) => [i.id, i]));
      p.items = p.items.map((i) => {
        const o = i.id ? old.get(i.id) : undefined;
        return o && o.materialId === i.material_id ? { ...i, rate_paise: o.ratePaise } : i;
      });
    }
  } else {
    if (!can(member, "trip.create") || !member.plantIds.includes(p.plant_id)) throw new AppError("forbidden");
    // Web numbers from the WEB series online (POST /v1/trips); only coded devices push trips.
    if (!member.deviceCode) throw new AppError("forbidden", { reason: "offline_device_only" });
  }
  if (p.status === "cancelled" && !p.cancelled_reason)
    throw new AppError("validation", { keys: ["reason_required"] });
  if (p.status === "rejected" && !p.rejected_reason)
    throw new AppError("validation", { keys: ["reason_required"] });

  // Business date is the device's date, even with a wrong clock (23).
  const businessDate = existing?.businessDate ?? businessDateIST(deviceAt);
  if (!existing && (await isDayClosed(tx, accountId, p.plant_id, businessDate)))
    throw new AppError("day_closed");

  let seriesId = existing?.seriesId;
  let challanNo = existing?.challanNo ?? null;
  let assigned: { challan_no: string } | undefined;
  if (!existing && p.challan_no !== null) {
    const [plant] = await tx
      .select({ id: schema.plants.id, code: schema.plants.code })
      .from(schema.plants)
      .where(and(eq(schema.plants.accountId, accountId), eq(schema.plants.id, p.plant_id)));
    if (!plant) throw new AppError("not_found", { entity: "plant" });
    const used = await useBlockNumber(tx, member, plant, p.challan_no);
    seriesId = used.seriesId;
    gst = used.gst;
    challanNo = p.challan_no;
  }

  const r = await resolveTrip(tx, member, p, businessDate, gst === undefined ? {} : { gst });
  flags.push(...(member.hideMoney ? r.flags.filter((f) => f !== "rate_override") : r.flags));

  if (!existing && challanNo === null) {
    // Block exhausted offline (26): next number of the plant's SRV series, same transaction.
    const series = await ensureSeries(tx, accountId, r.plant, r.gst, r.royalty, userId);
    seriesId = series.id;
    challanNo = formatChallanNo(
      series.prefix,
      SERVER_SERIES_CODE,
      await nextServerNo(tx, accountId, series.id, SERVER_SERIES_CODE),
    );
    assigned = { challan_no: challanNo };
  }

  if (p.royalty_pass_id) {
    const [pass] = await tx
      .select({ id: schema.royaltyPasses.id })
      .from(schema.royaltyPasses)
      .where(
        and(
          eq(schema.royaltyPasses.accountId, accountId),
          eq(schema.royaltyPasses.id, p.royalty_pass_id),
          isNull(schema.royaltyPasses.deletedAt),
        ),
      );
    if (!pass) throw new AppError("not_found", { entity: "royalty_pass" });
  }

  if (!existing) {
    // Offline sales are never refused for credit or stock; they are flagged (10, 11).
    const unpaid = r.pricing.totalPaise - p.paid_now_paise;
    if (
      r.party.creditPolicy !== "off" &&
      exceedsCreditLimit(await partyBalance(tx, accountId, r.party.id), unpaid, r.party.creditLimitPaise)
    ) {
      flags.push(r.party.creditPolicy === "block" ? "credit_breach_offline" : "credit_override");
    }
    if (r.settings.oversell === "block" && (await oversoldMaterial(tx, accountId, r)))
      flags.push("oversell_offline");
  }

  const statusCols = {
    status: p.status,
    cancelledReason: p.status === "cancelled" ? p.cancelled_reason! : null,
    cancelledAt: p.status === "cancelled" ? serverAt : null,
    rejectedReason: p.status === "rejected" ? p.rejected_reason! : null,
    paidNowPaise: p.paid_now_paise,
    royaltyPassId: p.royalty_pass_id ?? null,
    pricingSource: member.hideMoney ? "server" : existing?.pricingSource === "server" ? "server" : "device",
    updatedBy: userId,
  };
  let trip: TripRow;
  if (existing) {
    [trip] = (await tx
      .update(schema.trips)
      .set({ ...r.tripValues, ...statusCols })
      .where(and(eq(schema.trips.accountId, accountId), eq(schema.trips.id, existing.id)))
      .returning()) as [TripRow];
  } else {
    [trip] = (await tx
      .insert(schema.trips)
      .values({
        ...r.tripValues,
        ...statusCols,
        id: op.entity_id,
        accountId,
        createdBy: userId,
        deviceId: member.deviceId!,
        seriesId: seriesId!,
        challanNo,
        businessDate,
        deviceAt,
        serverAt,
        clockDrift: hasClockDrift(deviceAt, serverAt),
      })
      .returning()) as [TripRow];
  }

  // Items: same id = same line; lines missing from the full row are soft-deleted.
  const old = new Map((await tripItems(tx, accountId, trip.id)).map((i) => [i.id, i]));
  const itemWhere = (id: string) =>
    and(
      eq(schema.tripItems.accountId, accountId),
      eq(schema.tripItems.tripId, trip.id),
      eq(schema.tripItems.id, id),
    );
  const keep = new Set<string>();
  for (const v of r.itemValues) {
    const id = v.id ?? newId();
    keep.add(id);
    const cols = { ...v, id, updatedBy: userId, deletedAt: null, deletedBy: null };
    if (old.has(id)) await tx.update(schema.tripItems).set(cols).where(itemWhere(id));
    else await tx.insert(schema.tripItems).values({ ...cols, accountId, tripId: trip.id, createdBy: userId });
  }
  for (const [id, item] of old) {
    if (!keep.has(id) && !item.deletedAt)
      await tx
        .update(schema.tripItems)
        .set({ deletedAt: serverAt, deletedBy: userId, updatedBy: userId })
        .where(itemWhere(id));
  }

  await deriveTripPostings(tx, trip, await tripItems(tx, accountId, trip.id));
  await refreshCreditState(tx, accountId, trip.partyId, userId);
  if (existing && existing.partyId !== trip.partyId)
    await refreshCreditState(tx, accountId, existing.partyId, userId);
  if (!existing && hasClockDrift(deviceAt, serverAt)) flags.push("clock_drift");

  await audit(tx, ctx, {
    entity: "trips",
    entityId: trip.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? trip : undefined,
    flags,
  });
  return { status: "applied", version: trip.version, ...(assigned ? { assigned } : {}) };
}

// ---------------------------------------------------------------- payments

const SyncPaymentPayload = z.object({
  plant_id: z.uuid(),
  party_id: z.uuid(),
  direction: PayDirection,
  method: PayMethod,
  amount_paise: positive,
  trip_id: z.uuid().nullish(), // gate payment, same outbox batch as its trip
  reference: z.string().max(60).nullish(),
  device_at: z.iso.datetime({ offset: true }),
  note: z.string().max(300).nullish(),
});

async function upsertPayment(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(SyncPaymentPayload, op.payload);
  const gate = Boolean(p.trip_id) && p.direction === "in";
  const action = gate ? "payment.in.gate" : p.direction === "in" ? "payment.in.create" : "payment.out.create";
  if (!can(member, action) || !member.plantIds.includes(p.plant_id)) throw new AppError("forbidden");
  // Hide Money members type only the gate cash of their own trips.
  if (member.hideMoney && !gate) throw new AppError("forbidden", { reason: "hide_money" });

  const [party] = await tx
    .select({ id: schema.parties.id })
    .from(schema.parties)
    .where(
      and(
        eq(schema.parties.accountId, accountId),
        eq(schema.parties.id, p.party_id),
        isNull(schema.parties.deletedAt),
      ),
    );
  if (!party) throw new AppError("not_found", { entity: "party" });
  if (p.trip_id) {
    const [trip] = await tx
      .select({ partyId: schema.trips.partyId, plantId: schema.trips.plantId })
      .from(schema.trips)
      .where(
        and(
          eq(schema.trips.accountId, accountId),
          eq(schema.trips.id, p.trip_id),
          isNull(schema.trips.deletedAt),
        ),
      );
    if (!trip) throw new AppError("not_found", { entity: "trip" });
    if (trip.partyId !== p.party_id || trip.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/trip_id"], keys: ["trip_mismatch"] });
  }

  const [existing] = await tx
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.accountId, accountId), eq(schema.payments.id, op.entity_id)));
  const deviceAt = new Date(p.device_at);
  const cols = {
    plantId: p.plant_id,
    partyId: p.party_id,
    direction: p.direction,
    method: p.method,
    amountPaise: p.amount_paise,
    tripId: p.trip_id ?? null,
    reference: p.reference ?? null,
    note: p.note ?? null,
    updatedBy: userId,
  };
  let row: typeof schema.payments.$inferSelect;
  if (existing) {
    if (existing.deletedAt) throw new AppError("deleted");
    if (await isDayClosed(tx, accountId, existing.plantId, existing.businessDate))
      throw new AppError("locked", { reason: "day_closed" });
    if (member.hideMoney && existing.createdBy !== userId) throw new AppError("forbidden");
    [row] = (await tx
      .update(schema.payments)
      .set(cols)
      .where(and(eq(schema.payments.accountId, accountId), eq(schema.payments.id, existing.id)))
      .returning()) as [typeof row];
  } else {
    const businessDate = businessDateIST(deviceAt);
    if (await isDayClosed(tx, accountId, p.plant_id, businessDate)) throw new AppError("day_closed");
    [row] = (await tx
      .insert(schema.payments)
      .values({ ...cols, id: op.entity_id, accountId, createdBy: userId, businessDate, deviceAt, serverAt })
      .returning()) as [typeof row];
  }
  await derivePaymentPostings(tx, row);
  await refreshCreditState(tx, accountId, row.partyId, userId);
  if (existing && existing.partyId !== row.partyId)
    await refreshCreditState(tx, accountId, existing.partyId, userId);
  await audit(tx, ctx, {
    entity: "payments",
    entityId: row.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? row : undefined,
    flags: existing ? concurrent(op, existing.version) : [],
  });
  return { status: "applied", version: row.version };
}

// ---------------------------------------------------------------- delete / restore

const TABLES: Record<string, StdTable> = {
  vehicles: schema.vehicles,
  parties: schema.parties as unknown as StdTable,
  royalty_passes: schema.royaltyPasses as unknown as StdTable,
  trips: schema.trips as unknown as StdTable,
  payments: schema.payments as unknown as StdTable,
};

export const SYNCED_ENTITIES = Object.keys(TABLES);

/** Recycle Bin: soft delete and restore; postings follow (removed / derived again). */
async function deleteOrRestore(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const del = op.action === "delete";
  if (!can(member, del ? "record.delete" : "record.restore")) throw new AppError("forbidden");
  const t = TABLES[op.entity]!;
  const existing = await findRow(tx, t, accountId, op.entity_id);
  if (!existing) throw new AppError("not_found", { entity: op.entity });
  if (Boolean(existing.deletedAt) === del) return { status: "applied", version: existing.version };
  if (op.entity === "trips") {
    const trip = existing as unknown as TripRow;
    if (trip.invoiceId || trip.status === "billed") throw new AppError("locked");
    if (await isDayClosed(tx, accountId, trip.plantId, trip.businessDate))
      throw new AppError(del ? "locked" : "day_closed"); // 56: owner reopens the day first
  }
  const [row] = await tx
    .update(t)
    .set(
      del
        ? { deletedAt: serverAt, deletedBy: userId, updatedBy: userId }
        : { deletedAt: null, deletedBy: null, updatedBy: userId },
    )
    .where(and(eq(t.accountId, accountId), eq(t.id, op.entity_id)))
    .returning();
  if (op.entity === "trips") {
    const trip = row as unknown as TripRow;
    await deriveTripPostings(tx, trip, await tripItems(tx, accountId, trip.id));
    await refreshCreditState(tx, accountId, trip.partyId, userId);
  } else if (op.entity === "payments") {
    const payment = row as unknown as typeof schema.payments.$inferSelect;
    await derivePaymentPostings(tx, payment);
    await refreshCreditState(tx, accountId, payment.partyId, userId);
  }
  await audit(tx, ctx, { entity: op.entity, entityId: op.entity_id, action: op.action, old: existing });
  return { status: "applied", version: row!.version };
}

export async function applyOp(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  if (!(op.entity in TABLES))
    throw new AppError("validation", { fields: ["entity"], keys: ["entity_not_supported"] });
  if (op.action !== "upsert") return deleteOrRestore(tx, ctx, op);
  if (isMaster(op.entity)) return upsertMaster(tx, ctx, op);
  return op.entity === "trips" ? upsertTrip(tx, ctx, op) : upsertPayment(tx, ctx, op);
}

/** Current version (and server-set challan) of an entity, for replayed ops (19). */
export async function currentState(tx: Tx, accountId: string, entity: string, id: string) {
  const t = TABLES[entity];
  if (!t) return {};
  const row = await findRow(tx, t, accountId, id);
  if (!row) return {};
  const challanNo = entity === "trips" ? (row as unknown as TripRow).challanNo : null;
  return {
    version: row.version,
    ...(challanNo?.includes(`-${SERVER_SERIES_CODE}-`) ? { assigned: { challan_no: challanNo } } : {}),
  };
}

/** Payload fields that point at masters, rewritten through entity_aliases. */
export const REF_FIELDS: Readonly<Record<string, string>> = {
  vehicle_id: "vehicles",
  party_id: "parties",
  transporter_id: "parties",
  owner_party_id: "parties",
  royalty_pass_id: "royalty_passes",
  trip_id: "trips",
};
