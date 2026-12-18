import { schema, type Tx } from "@crusherdesk/db";
import {
  type Action,
  AppError,
  BoulderBilling,
  businessDateIST,
  CaptureMethod,
  CreditPolicy,
  can,
  canEditCustomer,
  canEditMaterial,
  canEditVehicle,
  canSetCustomerRate,
  exceedsCreditLimit,
  FreightRateBasis,
  formatChallanNo,
  hasClockDrift,
  MachineryCategory,
  newId,
  PartyType,
  PassType,
  PayDirection,
  PayMethod,
  parseChallanNo,
  RateType,
  SERVER_SERIES_CODE,
  UnitCode,
  VehicleOwner,
} from "@crusherdesk/shared";
import { and, eq, gte, isNull, lte, ne, notInArray, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { PHONE_E164_IN } from "../auth.ts";
import { repriceMissingRates, saveBoulderEntry } from "../boulder/entries.ts";
import { saveFuelEntry } from "../fuel/entries.ts";
import { historyStart, type Member } from "../member.ts";
import { plantWorkflows, requireProof } from "../plants/workflows.ts";
import { leaveTrip, ReasonBody } from "../trips/lifecycle.ts";
import {
  activeParty,
  assertNoHiddenMoney,
  assertTripEditable,
  assertUniqueItemIds,
  auditNewVehicle,
  derivePaymentPostings,
  deriveTripPostings,
  ensureSeries,
  hasRecentDuplicate,
  money,
  nextServerNo,
  normalizeReg,
  oversoldMaterial,
  partyBalance,
  positive,
  type RateFill,
  refreshCreditState,
  resolveTrip,
  TripInput,
  tripItems,
} from "../trips/trip-core.ts";
import {
  assertLive,
  audit,
  concurrent,
  date,
  findRow,
  type Op,
  type OpCtx,
  type Outcome,
  parse,
  type StdTable,
  text,
} from "./common.ts";
import { DATED_TABLES, DERIVE, deriveOpeningStock, isDatedOp, upsertDated } from "./ops.ts";

// One handler per synced entity (docs/spec/sync-numbering.md "Push", "Conflicts").
// Each runs inside the op's transaction, which already holds the account lock.

export type { Op, OpCtx, Outcome } from "./common.ts";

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

type MaterialRow = typeof schema.materials.$inferSelect;

type MasterTable =
  | typeof schema.vehicles
  | typeof schema.parties
  | typeof schema.royaltyPasses
  | typeof schema.materials
  | typeof schema.partySites
  | typeof schema.rates
  | typeof schema.freightRates
  | typeof schema.boulderRates
  | typeof schema.machinery;

interface MasterSpec {
  table: MasterTable;
  /** Needed to create or change a row; without it the vehicle/party rules below apply. */
  /** Any one of these actions allows the write. */
  perm?: Action | readonly Action[];
  /** Returns the columns to write; undefined keys are left as they are on update. */
  row: (
    payload: unknown,
    member: Member,
    tx: Tx,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** Live row with the same natural key (vehicle reg, phone, pass number). */
  naturalKey: (row: Record<string, unknown>) => SQL | null;
}

const MaterialPayload = z.object({
  plant_id: z.uuid().nullish(), // null = all plants
  name_mr: text(120),
  name_en: z.string().trim().max(120).nullish(),
  sell_unit: UnitCode.optional(),
  tons_per_brass_milli: positive.max(100_000).nullish(), // null = standard 4.5 t
  default_rate_paise: money.optional(),
  hsn: z
    .string()
    .regex(/^\d{4,8}$/)
    .nullish(),
  gst_bp: z.number().int().min(0).max(2800).optional(),
  royalty_rate_paise: money.nullish(),
  yield_bp: z.number().int().min(1).max(10_000).nullish(),
  opening_stock_milli: money.optional(),
  low_stock_milli: money.nullish(),
  active: z.boolean().optional(),
});

const PartySitePayload = z.object({
  party_id: z.uuid(),
  name: text(120),
  contact_name: z.string().trim().max(120).nullish(),
  contact_phone: z.string().regex(PHONE_E164_IN).nullish(),
  distance_km_x10: z.number().int().min(0).max(100_000).nullish(),
  active: z.boolean().optional(),
});

const RatePayload = z.object({
  plant_id: z.uuid().nullish(),
  material_id: z.uuid(),
  party_id: z.uuid().nullish(),
  site_id: z.uuid().nullish(),
  type: RateType.optional(),
  rate_paise: money,
  freight_rate_paise: money.nullish(),
  effective_from: date,
});

const BoulderRatePayload = z.object({
  plant_id: z.uuid().nullish(), // null = every plant
  supplier_id: z.uuid(),
  billing: BoulderBilling,
  rate_paise: money,
  transport_paise: money.default(0),
  effective_from: date,
});

const MachineryPayload = z.object({
  plant_id: z.uuid().nullish(), // null = every plant
  name: text(80),
  category: MachineryCategory,
  active: z.boolean().optional(),
});

const FreightRatePayload = z
  .object({
    transporter_id: z.uuid(),
    basis: FreightRateBasis,
    unit: UnitCode.nullish(),
    amount_paise: positive,
    effective_from: date,
  })
  .refine((p) => p.basis !== "per_unit" || Boolean(p.unit), { path: ["unit"], message: "required" });

/** Hide Money members cannot write prices or tax factors. */
function noHiddenMoney(member: Member) {
  if (member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });
}

function ownPlant(member: Member, plantId: string | null | undefined) {
  if (plantId && !member.plantIds.includes(plantId)) throw new AppError("forbidden");
}

/**
 * Edits, deletes and restores are scoped by the plant of the row as stored, not by the payload:
 * a member of plant A may not touch plant B's record by sending A's id in the body (finding 5).
 */
function assertStoredPlant(member: Member, row: Record<string, unknown>) {
  ownPlant(member, row.plantId as string | null | undefined);
}

const MASTERS: Record<string, MasterSpec> = {
  vehicles: {
    table: schema.vehicles,
    row: async (raw, member, tx) => {
      const p = parse(VehiclePayload, raw);
      // ids are client-chosen and foreign keys do not see tenants: the owner must be this account's party
      if (p.owner_party_id) await assertLive(tx, schema.parties, member.accountId, p.owner_party_id, "party");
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
  materials: {
    table: schema.materials,
    perm: "settings",
    row: (raw, member) => {
      noHiddenMoney(member);
      const p = parse(MaterialPayload, raw);
      ownPlant(member, p.plant_id);
      return {
        plantId: p.plant_id,
        nameMr: p.name_mr,
        nameEn: p.name_en,
        sellUnit: p.sell_unit,
        tonsPerBrassMilli: p.tons_per_brass_milli,
        defaultRatePaise: p.default_rate_paise,
        hsn: p.hsn,
        gstBp: p.gst_bp,
        royaltyRatePaise: p.royalty_rate_paise,
        yieldBp: p.yield_bp,
        openingStockMilli: p.opening_stock_milli,
        lowStockMilli: p.low_stock_milli,
        active: p.active,
      };
    },
    naturalKey: () => null,
  },
  party_sites: {
    table: schema.partySites,
    row: async (raw, member, tx) => {
      const p = parse(PartySitePayload, raw);
      await activeParty(tx, member.accountId, p.party_id, "customer");
      return {
        partyId: p.party_id,
        name: p.name,
        contactName: p.contact_name,
        contactPhone: p.contact_phone,
        distanceKmX10: p.distance_km_x10,
        active: p.active,
      };
    },
    naturalKey: () => null,
  },
  rates: {
    table: schema.rates,
    perm: ["rates.manage", "settings"],
    row: async (raw, member, tx) => {
      noHiddenMoney(member);
      const p = parse(RatePayload, raw);
      ownPlant(member, p.plant_id);
      await assertLive(tx, schema.materials, member.accountId, p.material_id, "material");
      if (p.party_id) await activeParty(tx, member.accountId, p.party_id, "customer");
      if (p.site_id) {
        if (!p.party_id)
          throw new AppError("validation", { fields: ["payload/party_id"], keys: ["required"] });
        const [site] = await tx
          .select({ id: schema.partySites.id })
          .from(schema.partySites)
          .where(
            and(
              eq(schema.partySites.accountId, member.accountId),
              eq(schema.partySites.id, p.site_id),
              eq(schema.partySites.partyId, p.party_id),
              isNull(schema.partySites.deletedAt),
            ),
          );
        if (!site) throw new AppError("not_found", { entity: "site" });
      }
      return {
        plantId: p.plant_id,
        materialId: p.material_id,
        partyId: p.party_id,
        siteId: p.site_id,
        type: p.type,
        ratePaise: p.rate_paise,
        freightRatePaise: p.freight_rate_paise,
        effectiveFrom: p.effective_from,
      };
    },
    naturalKey: () => null,
  },
  freight_rates: {
    table: schema.freightRates,
    perm: "settings",
    row: async (raw, member, tx) => {
      noHiddenMoney(member);
      const p = parse(FreightRatePayload, raw);
      await activeParty(tx, member.accountId, p.transporter_id, "transporter");
      return {
        transporterId: p.transporter_id,
        basis: p.basis,
        unit: p.unit ?? null,
        amountPaise: p.amount_paise,
        effectiveFrom: p.effective_from,
      };
    },
    naturalKey: () => null,
  },
  boulder_rates: {
    table: schema.boulderRates,
    perm: "boulder.rates",
    row: async (raw, member, tx) => {
      noHiddenMoney(member);
      const p = parse(BoulderRatePayload, raw);
      ownPlant(member, p.plant_id);
      await activeParty(tx, member.accountId, p.supplier_id, "supplier");
      return {
        plantId: p.plant_id ?? null,
        supplierId: p.supplier_id,
        billing: p.billing,
        ratePaise: p.rate_paise,
        transportPaise: p.transport_paise,
        effectiveFrom: p.effective_from,
      };
    },
    naturalKey: () => null,
  },
  machinery: {
    table: schema.machinery,
    perm: "machinery.manage",
    row: (raw, member) => {
      const p = parse(MachineryPayload, raw);
      ownPlant(member, p.plant_id);
      return { plantId: p.plant_id ?? null, name: p.name, category: p.category, active: p.active };
    },
    naturalKey: () => null,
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

/**
 * A cabin operator may correct any customer's name, phone and village. GSTIN, state, GST, credit
 * terms, active and the party type stay with settings holders (and the member who created the party).
 */
function customerContactEdit(member: Member, op: Op, existing: Record<string, unknown>): boolean {
  if (op.entity !== "parties" || existing.type !== "customer" || !canEditCustomer(member)) return false;
  const p = parse(PartyPayload, op.payload);
  return (
    p.type === "customer" &&
    [
      p.gstin,
      p.state_code,
      p.gst_enabled,
      p.credit_limit_paise,
      p.credit_days,
      p.credit_policy,
      p.active,
    ].every((v) => v === undefined)
  );
}

async function upsertMaster(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const spec = MASTERS[op.entity]!;
  const t = spec.table as StdTable;
  const { member } = ctx;
  const { accountId, userId } = member;
  const existing = await findRow(tx, t, accountId, op.entity_id);
  const restricted = spec.perm && ![spec.perm].flat().some((action) => can(member, action));
  if (restricted && op.entity === "materials" && member.role === "operator") {
    // Cabin operators: name, unit and price of a material of a plant where they enter trips, or of an
    // all-plant one (edit only: they add materials to a plant). The plant is the stored one on an edit
    // (a material never moves); every other field is the owner's.
    const p = parse(MaterialPayload, op.payload);
    const plantId = existing ? (existing.plantId as string | null) : (p.plant_id ?? null);
    const ownerOnly = [
      p.tons_per_brass_milli,
      p.hsn,
      p.gst_bp,
      p.royalty_rate_paise,
      p.yield_bp,
      p.opening_stock_milli,
      p.low_stock_milli,
      p.active,
    ];
    if (
      (!plantId && !existing) ||
      (p.plant_id !== undefined && p.plant_id !== plantId) ||
      ownerOnly.some((v) => v !== undefined) ||
      !canEditMaterial(member, plantId)
    )
      throw new AppError("forbidden");
  } else if (restricted) {
    if (op.entity !== "rates" || member.role !== "operator") throw new AppError("forbidden");
    const p = parse(RatePayload, op.payload);
    if (
      !p.plant_id ||
      !p.party_id ||
      p.site_id ||
      (p.type ?? "ex_plant") !== "ex_plant" ||
      p.freight_rate_paise != null ||
      !p.rate_paise ||
      p.effective_from !== businessDateIST(new Date()) ||
      !canSetCustomerRate(member, p.plant_id)
    )
      throw new AppError("forbidden");
    ownPlant(member, p.plant_id);
    // Under the tenant write lock, require the exact current row when revising today's price.
    const r = schema.rates;
    const [current] = await tx
      .select()
      .from(r)
      .where(
        and(
          eq(r.accountId, accountId),
          eq(r.plantId, p.plant_id),
          eq(r.partyId, p.party_id),
          eq(r.materialId, p.material_id),
          isNull(r.siteId),
          eq(r.effectiveFrom, p.effective_from),
          isNull(r.deletedAt),
        ),
      )
      .limit(1);
    if (
      current &&
      (current.id !== op.entity_id ||
        current.version !== op.base_version ||
        current.type !== "ex_plant" ||
        current.freightRatePaise != null)
    )
      throw new AppError("forbidden");
    if (!current && (existing || op.base_version != null)) throw new AppError("forbidden");
  }
  const row = await spec.row(op.payload, member, tx);

  if (!existing) {
    if (!spec.perm && !can(member, "trip.create") && !can(member, "settings"))
      throw new AppError("forbidden");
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
    // Apply defaults only on creation. Partial edits must preserve existing pricing.
    // Tons per brass and HSN stay blank unless the owner fills them.
    if (op.entity === "materials") row.defaultRatePaise ??= 0;
    const [created] = await tx
      .insert(spec.table)
      .values({ ...row, id: op.entity_id, accountId, createdBy: userId, updatedBy: userId } as never)
      .returning();
    if (op.entity === "materials") await deriveOpeningStock(tx, created as MaterialRow);
    if (op.entity === "boulder_rates") await repriceMissingRates(tx, ctx, row.supplierId as string);
    await audit(tx, ctx, { entity: op.entity, entityId: op.entity_id, action: "create" });
    if (op.entity === "rates") await repriceRatelessTrips(tx, ctx, created as RateRow);
    return { status: "applied", version: (created as { version: number }).version };
  }

  if (existing.deletedAt) throw new AppError("deleted");
  assertStoredPlant(member, existing);
  if (
    !spec.perm &&
    !can(member, "settings") &&
    existing.createdBy !== userId &&
    !customerContactEdit(member, op, existing) &&
    !(op.entity === "vehicles" && canEditVehicle(member))
  )
    throw new AppError("forbidden");
  const [updated] = await tx
    .update(spec.table)
    .set({ ...row, updatedBy: userId } as never)
    .where(and(eq(t.accountId, accountId), eq(t.id, op.entity_id)))
    .returning();
  if (op.entity === "materials") await deriveOpeningStock(tx, updated as MaterialRow);
  if (op.entity === "boulder_rates") await repriceMissingRates(tx, ctx, row.supplierId as string);
  await audit(tx, ctx, {
    entity: op.entity,
    entityId: op.entity_id,
    action: "update",
    old: existing,
    new: updated,
    flags: concurrent(op, existing.version),
  });
  if (op.entity === "rates") await repriceRatelessTrips(tx, ctx, updated as RateRow);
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
  /** Device-owned counter of printed copies after the first (13); the server only ever raises it. */
  reprint_count: z.number().int().min(0).max(99).default(0),
  /** Storage on the phone paused photos, so a required photo was waived (flagged for the owner). */
  photo_skipped: z.literal(true).optional(),
});

type TripRow = typeof schema.trips.$inferSelect;
const WebTripEdit = z
  .object({
    items: z
      .array(z.object({ id: z.uuid(), qty_milli: positive, rate_paise: money.optional() }))
      .min(1)
      .max(10),
    gross_kg: positive.optional(),
    tare_kg: positive.optional(),
    discount_paise: money.optional(),
  })
  .strict();

async function webEditPayload(tx: Tx, member: Member, trip: TripRow, changes: unknown) {
  const edit = parse(WebTripEdit, changes);
  if (
    member.hideMoney &&
    (edit.discount_paise !== undefined || edit.items.some((i) => i.rate_paise !== undefined))
  )
    throw new AppError("forbidden", { reason: "hide_money" });
  const lines = (await tripItems(tx, member.accountId, trip.id)).filter((i) => !i.deletedAt);
  const byId = new Map(edit.items.map((i) => [i.id, i]));
  if (byId.size !== lines.length || edit.items.length !== lines.length || !lines.every((i) => byId.has(i.id)))
    throw new AppError("stale_preview");
  return {
    plant_id: trip.plantId,
    vehicle_id: trip.vehicleId ?? undefined,
    vehicle_reg: trip.vehicleReg ?? undefined,
    customer_vehicle: !trip.vehicleId && !trip.vehicleReg ? true : undefined,
    party_id: trip.partyId,
    site_id: trip.siteId ?? undefined,
    gross_kg: edit.gross_kg ?? trip.grossKg ?? undefined,
    tare_kg: edit.tare_kg ?? trip.tareKg ?? undefined,
    items: lines.map((i) => ({ ...byId.get(i.id)!, material_id: i.materialId, unit: i.unit })),
    discount_paise: edit.discount_paise ?? trip.discountPaise,
    freight: {
      basis: trip.freightBasis,
      payee: trip.freightPayee ?? undefined,
      transporter_id: trip.transporterId ?? undefined,
      unit: trip.freightUnit ?? undefined,
      km_x10: trip.freightKmX10 ?? undefined,
      rate_paise: trip.freightRatePaise ?? undefined,
      amount_paise: trip.freightBasis === "fixed" ? trip.freightAmountPaise : undefined,
      billed: trip.freightBilled,
    },
    pay_mode: trip.payMode,
    paid_now_paise: trip.paidNowPaise,
    royalty_pass_id: trip.royaltyPassId,
    device_at: trip.deviceAt.toISOString(),
    challan_no: trip.challanNo,
    status: trip.status,
    reprint_count: trip.reprintCount,
  };
}

const STATUS_RANK: Record<string, number> = { entered: 0, printed: 1, signed: 2 };

/**
 * The status a pushed full row may set. Cancel and reject always apply (with their reasons);
 * otherwise the trip keeps the furthest of its stored and pushed status, and a stored signature
 * keeps it `signed`, so a stale offline edit can never leave signed_at set on a printed trip.
 */
export function settledStatus(
  existing: Pick<TripRow, "status" | "signedAt"> | undefined,
  pushed: "entered" | "printed" | "signed" | "cancelled" | "rejected",
): "entered" | "printed" | "signed" | "cancelled" | "rejected" {
  if (!existing || pushed === "cancelled" || pushed === "rejected") return pushed;
  if (existing.signedAt) return "signed";
  const stored = STATUS_RANK[existing.status] ?? 0;
  return stored > STATUS_RANK[pushed]! ? (existing.status as "printed" | "signed") : pushed;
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
        eq(schema.challanSeries.kind, "dispatch"),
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

/** `fill` is server-only (repriceRatelessTrips): no payload can set it. */
async function upsertTrip(tx: Tx, ctx: OpCtx, op: Op, fill?: RateFill): Promise<Outcome> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const [existing] = await tx
    .select()
    .from(schema.trips)
    .where(and(eq(schema.trips.accountId, accountId), eq(schema.trips.id, op.entity_id)));
  // Printing is additive and replay-safe through the sync op ID. Never reprice a trip to record a copy.
  if (op.payload.print_only === true) {
    if (!existing || existing.deletedAt || !member.plantIds.includes(existing.plantId))
      throw new AppError("not_found", { entity: "trip" });
    if (!can(member, "trip.create", existing.plantId) && !can(member, "invoice.create", existing.plantId))
      throw new AppError("forbidden");
    const start = historyStart(member);
    if (start && existing.businessDate < start) throw new AppError("locked", { reason: "history_window" });
    if (!existing.challanNo || existing.status === "cancelled" || existing.status === "rejected")
      throw new AppError("locked");
    const reprint = existing.status !== "entered";
    const [printed] = await tx
      .update(schema.trips)
      .set({
        status: reprint ? existing.status : "printed",
        reprintCount: reprint ? Math.min(99, existing.reprintCount + 1) : existing.reprintCount,
        updatedBy: userId,
      })
      .where(and(eq(schema.trips.accountId, accountId), eq(schema.trips.id, existing.id)))
      .returning();
    await audit(tx, ctx, { entity: "trips", entityId: existing.id, action: reprint ? "reprint" : "print" });
    return { status: "applied", version: printed!.version };
  }
  if (op.payload.trip_end !== undefined) {
    const change = parse(ReasonBody.extend({ kind: z.enum(["cancel", "reject"]) }), op.payload.trip_end);
    const { trip } = await leaveTrip(tx, member, op.entity_id, ctx.traceId, change.kind, change.reason);
    return { status: "applied", version: trip.version };
  }
  const cabinEdit = op.payload.cabin_edit !== undefined;
  const webEdit = op.payload.web_edit ?? op.payload.cabin_edit;
  let body: unknown = op.payload;
  if (webEdit !== undefined) {
    if (!existing || !member.plantIds.includes(existing.plantId))
      throw new AppError("not_found", { entity: "trip" });
    await assertTripEditable(tx, member, existing);
    if (
      existing.version !== op.base_version &&
      !(cabinEdit && op.base_version === null && member.deviceCode && existing.deviceId === member.deviceId)
    )
      throw new AppError("stale_preview");
    body = await webEditPayload(tx, member, existing, webEdit);
  }
  const p = parse(SyncTripPayload, body);
  const flags: string[] = [];
  const deviceAt = new Date(p.device_at);
  let gst: boolean | undefined;
  let saved: Awaited<ReturnType<typeof tripItems>> | undefined;
  if (webEdit === undefined) assertNoHiddenMoney(member, p);
  assertUniqueItemIds(p.items); // before anything is priced or written

  if (existing) {
    if (existing.deletedAt) throw new AppError("deleted");
    if (webEdit === undefined) await assertTripEditable(tx, member, existing);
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
    // Unchanged lines keep their pricing snapshot (rate, GST, tons per brass, HSN), also for
    // Hide Money qty-only edits (48); new or changed lines are priced from today's masters.
    saved = await tripItems(tx, accountId, existing.id);
  } else {
    if (!can(member, "trip.create", p.plant_id) || !member.plantIds.includes(p.plant_id))
      throw new AppError("forbidden");
    // Web numbers from the WEB series online (POST /v1/trips); only coded devices push trips.
    if (!member.deviceCode) throw new AppError("forbidden", { reason: "offline_device_only" });
  }
  if (p.status === "cancelled" && !p.cancelled_reason)
    throw new AppError("validation", { keys: ["reason_required"] });
  if (p.status === "rejected" && !p.rejected_reason)
    throw new AppError("validation", { keys: ["reason_required"] });

  // Business date is the device's date, even with a wrong clock (23).
  const businessDate = existing?.businessDate ?? businessDateIST(deviceAt);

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

  const r = await resolveTrip(tx, member, p, businessDate, {
    ...(gst === undefined ? {} : { gst }),
    ...(saved ? { saved } : {}),
    ...(existing ? { savedDiscountPaise: existing.discountPaise } : {}),
    ...(fill ? { fill } : {}),
    createVehicle: !existing,
  });
  if (p.status === "rejected" && !r.settings.rejectedLoadTracking) throw new AppError("forbidden");
  if (!existing)
    flags.push(
      ...(await requireProof(
        tx,
        member,
        p.plant_id,
        r.settings.photoRequired,
        "trip",
        op.entity_id,
        p.photo_skipped === true,
      )),
    );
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
      .select({ id: schema.royaltyPasses.id, brassMilli: schema.royaltyPasses.brassMilli })
      .from(schema.royaltyPasses)
      .where(
        and(
          eq(schema.royaltyPasses.accountId, accountId),
          eq(schema.royaltyPasses.id, p.royalty_pass_id),
          isNull(schema.royaltyPasses.deletedAt),
        ),
      );
    if (!pass) throw new AppError("not_found", { entity: "royalty_pass" });
    // 42: the pass covers less brass than the trip carries; saved and flagged.
    if (pass.brassMilli < r.itemValues.reduce((n, i) => n + i.qtyBrassMilli, 0)) flags.push("pass_short");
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
    if (await oversoldMaterial(tx, accountId, r))
      flags.push(r.settings.oversell === "block" ? "oversell_offline" : "oversell_warning");
    if (await hasRecentDuplicate(tx, accountId, r, deviceAt)) flags.push("duplicate_trip_warning"); // 17
  }

  // Lifecycle never goes backwards from a stale device copy (finding 7): entered < printed <
  // signed. A trip signed on the server stays signed, with its signature; a device that signed
  // offline sends `signed` and the server stamps signed_at/by so status and signature agree.
  const status = settledStatus(existing, p.status);
  const signed = status === "signed" && !existing?.signedAt ? { signedAt: serverAt, signedBy: userId } : {};
  if (existing && status !== p.status) flags.push("stale_status_ignored");
  const statusCols = {
    status,
    ...signed,
    cancelledReason: p.status === "cancelled" ? p.cancelled_reason! : null,
    cancelledAt: p.status === "cancelled" ? serverAt : null,
    rejectedReason: p.status === "rejected" ? p.rejected_reason! : null,
    paidNowPaise: p.paid_now_paise,
    royaltyPassId: p.royalty_pass_id ?? null,
    reprintCount: Math.max(existing?.reprintCount ?? 0, p.reprint_count),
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

  await auditNewVehicle(tx, member, r.newVehicle, ctx.traceId);
  await audit(tx, ctx, {
    entity: "trips",
    entityId: trip.id,
    action: existing ? "update" : "create",
    old: existing,
    new: existing ? trip : undefined,
    flags,
  });
  if (existing && trip.reprintCount > existing.reprintCount)
    await audit(tx, ctx, { entity: "trips", entityId: trip.id, action: "reprint" });
  return {
    status: "applied",
    version: trip.version,
    ...(flags.includes("oversell_warning") ? { flags: ["oversell_warning"] } : {}),
    ...(assigned ? { assigned } : {}),
  };
}

type RateRow = typeof schema.rates.$inferSelect;

/**
 * A customer's first rate for a material also prices that customer's earlier loads of it that were
 * saved at ₹0 because no rate applied (rate_filled). Only when nothing else could have priced them:
 * no other live rate for this customer or all customers (plants overlapping) and no material
 * default. Billed, cancelled, rejected and deleted trips, and lines that have a rate, are never
 * touched. Each trip goes through the edit path, so totals, postings, credit state and the audit
 * move together and devices pull the new version; a trip this member may not edit is left as is.
 */
async function repriceRatelessTrips(tx: Tx, ctx: OpCtx, rate: RateRow): Promise<void> {
  if (!rate.partyId || rate.deletedAt || rate.ratePaise === 0) return;
  const { accountId } = ctx.member;
  const r = schema.rates;
  const [material] = await tx
    .select({ defaultRatePaise: schema.materials.defaultRatePaise })
    .from(schema.materials)
    .where(and(eq(schema.materials.accountId, accountId), eq(schema.materials.id, rate.materialId)));
  if (material?.defaultRatePaise !== 0) return;
  const [other] = await tx
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        eq(r.accountId, accountId),
        eq(r.materialId, rate.materialId),
        ne(r.id, rate.id),
        isNull(r.deletedAt),
        or(isNull(r.partyId), eq(r.partyId, rate.partyId)),
        rate.plantId ? or(isNull(r.plantId), eq(r.plantId, rate.plantId)) : undefined,
      ),
    )
    .limit(1);
  if (other) return;

  const t = schema.trips;
  const i = schema.tripItems;
  const candidates = await tx
    .selectDistinct({ id: t.id, version: t.version })
    .from(i)
    .innerJoin(t, and(eq(t.accountId, i.accountId), eq(t.id, i.tripId)))
    .where(
      and(
        eq(i.accountId, accountId),
        eq(i.materialId, rate.materialId),
        eq(i.ratePaise, 0),
        isNull(i.rateId),
        isNull(i.deletedAt),
        eq(t.partyId, rate.partyId),
        isNull(t.deletedAt),
        isNull(t.invoiceId),
        notInArray(t.status, ["billed", "cancelled", "rejected"]),
        rate.plantId ? eq(t.plantId, rate.plantId) : undefined,
        rate.siteId ? eq(t.siteId, rate.siteId) : undefined,
      ),
    );
  const fill: RateFill = {
    id: rate.id,
    materialId: rate.materialId,
    ratePaise: rate.ratePaise,
    type: rate.type,
  };
  for (const trip of candidates) {
    const lines = (await tripItems(tx, accountId, trip.id)).filter((l) => !l.deletedAt);
    const edit: Op = {
      op_id: newId(),
      entity: "trips",
      entity_id: trip.id,
      action: "upsert",
      base_version: trip.version,
      payload: { web_edit: { items: lines.map((l) => ({ id: l.id, qty_milli: l.qtyMilli })) } },
    };
    try {
      // A savepoint per trip: one this member may not edit (history window, inactive customer)
      // is skipped without undoing the rate or the other trips.
      await tx.transaction((sp) => upsertTrip(sp as Tx, ctx, edit, fill));
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
    }
  }
}

// ---------------------------------------------------------------- payments

const SyncPaymentPayload = z.object({
  plant_id: z.uuid(),
  party_id: z.uuid(),
  direction: PayDirection,
  method: PayMethod,
  amount_paise: positive,
  trip_id: z.uuid().nullish(), // gate payment, same outbox batch as its trip
  boulder_entry_id: z.uuid().nullish(), // paid to the supplier at the gate, same outbox batch as its entry
  reference: z.string().max(60).nullish(),
  device_at: z.iso.datetime({ offset: true }),
  note: z.string().max(300).nullish(),
  /** Storage on the phone paused photos, so a required photo was waived (flagged for the owner). */
  photo_skipped: z.literal(true).optional(),
});

async function upsertPayment(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const { member, serverAt } = ctx;
  const { accountId, userId } = member;
  const p = parse(SyncPaymentPayload, op.payload);
  const gate = Boolean(p.trip_id) && p.direction === "in";
  const boulderPaid = Boolean(p.boulder_entry_id) && p.direction === "out";
  if (p.boulder_entry_id && (!boulderPaid || p.trip_id || !["cash", "upi"].includes(p.method)))
    throw new AppError("validation", {
      fields: ["payload/boulder_entry_id"],
      keys: ["boulder_payment_invalid"],
    });
  const action = gate
    ? "payment.in.gate"
    : boulderPaid
      ? "boulder.create"
      : p.direction === "in"
        ? "payment.in.create"
        : "payment.out.create";
  if (!can(member, action, p.plant_id) || !member.plantIds.includes(p.plant_id))
    throw new AppError("forbidden");
  // Hide Money members type only the gate cash of their own trips and what they paid a supplier.
  if (member.hideMoney && !gate && !boulderPaid) throw new AppError("forbidden", { reason: "hide_money" });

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
      .select({
        partyId: schema.trips.partyId,
        plantId: schema.trips.plantId,
        createdBy: schema.trips.createdBy,
      })
      .from(schema.trips)
      .where(
        and(
          eq(schema.trips.accountId, accountId),
          eq(schema.trips.id, p.trip_id),
          isNull(schema.trips.deletedAt),
        ),
      );
    if (!trip) throw new AppError("not_found", { entity: "trip" });
    if (member.hideMoney && trip.createdBy !== userId)
      throw new AppError("forbidden", { reason: "hide_money" });
    if (trip.partyId !== p.party_id || trip.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/trip_id"], keys: ["trip_mismatch"] });
  }

  if (p.boulder_entry_id) {
    // Money paid at the gate belongs to a live boulder entry of this plant and supplier; a cancelled
    // entry keeps its payment (supplier advance), so only deletion is refused.
    const e = schema.boulderEntries;
    const [entry] = await tx
      .select({
        supplierId: e.supplierId,
        plantId: e.plantId,
        createdBy: e.createdBy,
        businessDate: e.businessDate,
      })
      .from(e)
      .where(and(eq(e.accountId, accountId), eq(e.id, p.boulder_entry_id), isNull(e.deletedAt)));
    if (!entry) throw new AppError("not_found", { entity: "boulder_entry" });
    if (!entry.supplierId)
      throw new AppError("validation", {
        fields: ["payload/boulder_entry_id"],
        keys: ["own_quarry_no_payment"],
      });
    if (entry.supplierId !== p.party_id || entry.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/boulder_entry_id"], keys: ["entry_mismatch"] });
    if (member.hideMoney && entry.createdBy !== userId)
      throw new AppError("forbidden", { reason: "hide_money" });
  }

  const [existing] = await tx
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.accountId, accountId), eq(schema.payments.id, op.entity_id)));
  let proofFlags: string[] = [];
  if (!existing) {
    const settings = await plantWorkflows(tx, member, p.plant_id);
    proofFlags = await requireProof(
      tx,
      member,
      p.plant_id,
      settings.photoRequired,
      "payment",
      op.entity_id,
      p.photo_skipped === true,
    );
  }
  const deviceAt = new Date(p.device_at);
  const cols = {
    plantId: p.plant_id,
    partyId: p.party_id,
    direction: p.direction,
    method: p.method,
    amountPaise: p.amount_paise,
    tripId: p.trip_id ?? null,
    boulderEntryId: p.boulder_entry_id ?? null,
    reference: p.reference ?? null,
    note: p.note ?? null,
    updatedBy: userId,
  };
  let row: typeof schema.payments.$inferSelect;
  if (existing) {
    if (existing.deletedAt) throw new AppError("deleted");
    // A payment stays with the plant (drawer, day closing) it was taken at; moving it is a new receipt.
    if (existing.plantId !== p.plant_id)
      throw new AppError("validation", { fields: ["payload/plant_id"], keys: ["immutable"] });
    // Money in stays money in: flipping it would hide a receipt behind the payer's permission.
    if (existing.direction !== p.direction)
      throw new AppError("validation", { fields: ["payload/direction"], keys: ["immutable"] });
    // Only the person who entered a payment, the owner or the accountant changes it (third pass #2).
    // The stored row decides, never the payload; operators also stay inside their history window.
    if (existing.createdBy !== userId && member.role !== "owner" && member.role !== "accountant")
      throw new AppError("forbidden", { reason: "not_creator" });
    const start = historyStart(member);
    if (start && existing.businessDate < start) throw new AppError("locked", { reason: "history_window" });
    if (
      member.hideMoney &&
      (existing.createdBy !== userId ||
        (existing.direction === "in"
          ? existing.tripId !== p.trip_id
          : existing.boulderEntryId !== p.boulder_entry_id))
    )
      throw new AppError("forbidden", { reason: "hide_money" });
    [row] = (await tx
      .update(schema.payments)
      .set(cols)
      .where(and(eq(schema.payments.accountId, accountId), eq(schema.payments.id, existing.id)))
      .returning()) as [typeof row];
  } else {
    const businessDate = businessDateIST(deviceAt);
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
    flags: existing ? concurrent(op, existing.version) : proofFlags,
  });
  return { status: "applied", version: row.version };
}

// ---------------------------------------------------------------- boulder entries

/** One boulder entry from a device (offline) or a full-row edit; see boulder/entries.ts. */
async function upsertBoulderEntry(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const saved = await saveBoulderEntry(tx, ctx, {
    entityId: op.entity_id,
    payload: op.payload,
    baseVersion: op.base_version,
  });
  return {
    status: "applied",
    version: saved.row.version,
    ...(saved.flags.length ? { flags: saved.flags } : {}),
    ...(saved.assignedEntryNo ? { assigned: { entry_no: saved.assignedEntryNo } } : {}),
  };
}

// ---------------------------------------------------------------- diesel entries

/** One diesel entry from a device (offline) or a full-row edit; see fuel/entries.ts. */
async function upsertFuelEntry(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  const saved = await saveFuelEntry(tx, ctx, {
    entityId: op.entity_id,
    payload: op.payload,
    baseVersion: op.base_version,
  });
  return {
    status: "applied",
    version: saved.row.version,
    ...(saved.flags.length ? { flags: saved.flags } : {}),
  };
}

// ---------------------------------------------------------------- delete / restore

const TABLES: Record<string, StdTable> = {
  vehicles: schema.vehicles,
  parties: schema.parties as unknown as StdTable,
  royalty_passes: schema.royaltyPasses as unknown as StdTable,
  trips: schema.trips as unknown as StdTable,
  payments: schema.payments as unknown as StdTable,
  materials: schema.materials as unknown as StdTable,
  party_sites: schema.partySites as unknown as StdTable,
  rates: schema.rates as unknown as StdTable,
  freight_rates: schema.freightRates as unknown as StdTable,
  boulder_rates: schema.boulderRates as unknown as StdTable,
  boulder_entries: schema.boulderEntries as unknown as StdTable,
  machinery: schema.machinery as unknown as StdTable,
  fuel_entries: schema.fuelEntries as unknown as StdTable,
  ...DATED_TABLES,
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
  assertStoredPlant(member, existing);
  if (Boolean(existing.deletedAt) === del) return { status: "applied", version: existing.version };
  if (op.entity === "trips") {
    const trip = existing as unknown as TripRow;
    if (trip.invoiceId || trip.status === "billed") throw new AppError("locked");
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
  } else {
    await DERIVE[op.entity]?.(tx, row as never);
    if (op.entity === "boulder_rates" && !del)
      await repriceMissingRates(tx, ctx, (row as unknown as { supplierId: string }).supplierId);
  }
  await audit(tx, ctx, { entity: op.entity, entityId: op.entity_id, action: op.action, old: existing });
  if (op.entity === "rates" && !del) await repriceRatelessTrips(tx, ctx, row as unknown as RateRow);
  return { status: "applied", version: row!.version };
}

/**
 * A purged id is never written again (§19): a delayed offline push for it would otherwise create
 * the record anew. Read inside the op's transaction, which holds the account lock the purge also
 * takes, so a purge cannot slip in between this check and the write.
 */
async function assertNotPurged(tx: Tx, accountId: string, op: Op) {
  const [grave] = await tx
    .select({ id: schema.tombstones.entityId })
    .from(schema.tombstones)
    .where(
      and(
        eq(schema.tombstones.accountId, accountId),
        eq(schema.tombstones.entity, op.entity),
        eq(schema.tombstones.entityId, op.entity_id),
      ),
    );
  if (grave) throw new AppError("deleted", { reason: "purged" });
}

export async function applyOp(tx: Tx, ctx: OpCtx, op: Op): Promise<Outcome> {
  if (!(op.entity in TABLES))
    throw new AppError("validation", { fields: ["entity"], keys: ["entity_not_supported"] });
  await assertNotPurged(tx, ctx.member.accountId, op);
  if (op.action !== "upsert") return deleteOrRestore(tx, ctx, op);
  if (isMaster(op.entity)) return upsertMaster(tx, ctx, op);
  if (op.entity === "boulder_entries") return upsertBoulderEntry(tx, ctx, op);
  if (op.entity === "fuel_entries") return upsertFuelEntry(tx, ctx, op);
  if (isDatedOp(op.entity)) return upsertDated(tx, ctx, op);
  return op.entity === "trips" ? upsertTrip(tx, ctx, op) : upsertPayment(tx, ctx, op);
}

/** Current version (and server-set challan) of an entity, for replayed ops (19). */
export async function currentState(tx: Tx, accountId: string, entity: string, id: string) {
  const t = TABLES[entity];
  if (!t) return {};
  const row = await findRow(tx, t, accountId, id);
  if (!row) return {};
  const challanNo = entity === "trips" ? (row as unknown as TripRow).challanNo : null;
  const entryNo = entity === "boulder_entries" ? (row as { entryNo?: string | null }).entryNo : null;
  return {
    version: row.version,
    ...(challanNo?.includes(`-${SERVER_SERIES_CODE}-`) ? { assigned: { challan_no: challanNo } } : {}),
    ...(entryNo?.includes(`-${SERVER_SERIES_CODE}-`) ? { assigned: { entry_no: entryNo } } : {}),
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
  site_id: "party_sites",
  material_id: "materials",
  supplier_id: "parties",
  machinery_id: "machinery",
};
