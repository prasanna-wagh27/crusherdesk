import { schema, type Tx } from "@crusherdesk/db";
import {
  AppError,
  boulderSeriesPrefix,
  CHALLAN_SEQ_MAX,
  can,
  challanSeriesPrefix,
  convertQty,
  creditState,
  DUPLICATE_TRIP_WINDOW_MS,
  FreightBasis,
  FreightPayee,
  lookupRate,
  netKg,
  newId,
  normalizeReg,
  PayMode,
  priceTrip,
  stripFields,
  TRIP_ITEM_MONEY_FIELDS,
  TRIP_MONEY_FIELDS,
  tonsPerBrass,
  UnitCode,
} from "@crusherdesk/shared";
import {
  and,
  asc,
  between,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";

// Shared by POST /v1/trips (web, WEB series) and sync push (offline devices): one place
// resolves masters, prices with packages/shared/calc, numbers and derives postings.

export const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const TripInput = z.object({
  plant_id: z.uuid(),
  vehicle_id: z.uuid().optional(),
  vehicle_reg: z.string().trim().min(1).max(20).optional(),
  vehicle_owner: z.enum(["own", "customer"]).optional(),
  /** The customer came in their own truck: no vehicle number is recorded. */
  customer_vehicle: z.boolean().optional(),
  party_id: z.uuid(),
  site_id: z.uuid().optional(),
  gross_kg: positive.optional(),
  tare_kg: positive.optional(),
  items: z
    .array(
      z.object({
        id: z.uuid().optional(), // device-generated on sync; REST ignores it
        material_id: z.uuid(),
        qty_milli: positive.optional(),
        unit: UnitCode.optional(), // default: the material's sell unit
        rate_paise: money.optional(), // typed rate; omitted = looked up
      }),
    )
    .min(1)
    .max(10),
  discount_paise: money.default(0),
  freight: z
    .object({
      basis: FreightBasis,
      payee: FreightPayee.optional(),
      transporter_id: z.uuid().optional(),
      unit: UnitCode.optional(),
      km_x10: positive.optional(),
      rate_paise: money.optional(),
      amount_paise: money.optional(),
      billed: z.boolean().default(false),
    })
    .default({ basis: "none", billed: false }),
  pay_mode: PayMode,
});
export type TripInput = z.infer<typeof TripInput>;

export const invalid = (field: string, key: string) =>
  new AppError("validation", { fields: [`body/${field}`], keys: [key] });
export { normalizeReg };

/** Plate search: matches any plate containing the typed letters and digits; punctuation alone matches nothing. */
export function plateLike(column: AnyPgColumn, typed: string): SQL {
  const plate = normalizeReg(typed);
  return plate ? ilike(column, `%${plate}%`) : sql`false`;
}

/** Hide Money members send quantities only; the server prices (§14). */
export function assertNoHiddenMoney(member: Member, input: TripInput): void {
  if (
    member.hideMoney &&
    (input.discount_paise > 0 ||
      input.items.some((i) => i.rate_paise !== undefined) ||
      input.freight.rate_paise !== undefined ||
      input.freight.amount_paise !== undefined)
  ) {
    throw new AppError("forbidden", { reason: "hide_money" });
  }
}

export async function activeParty(
  tx: Tx,
  accountId: string,
  id: string,
  type: "customer" | "supplier" | "transporter",
) {
  const [p] = await tx
    .select()
    .from(schema.parties)
    .where(
      and(
        eq(schema.parties.accountId, accountId),
        eq(schema.parties.id, id),
        eq(schema.parties.type, type),
        eq(schema.parties.active, true),
        isNull(schema.parties.deletedAt),
      ),
    );
  if (!p) throw new AppError("not_found", { entity: type });
  return p;
}

type SavedItem = typeof schema.tripItems.$inferSelect;

/**
 * The saved line an edited line keeps its pricing snapshot from: same item id, same material, and
 * no new rate typed (or the same one). Such a line keeps its rate, rate id, rate type, GST rate,
 * tons-per-brass, unit, HSN and name as saved; only a new line, a changed material or a
 * deliberately changed rate is priced from today's masters (calc-posting.md "Edits").
 */
function keptLine(saved: Map<string, SavedItem>, it: TripInput["items"][number]): SavedItem | undefined {
  const o = it.id ? saved.get(it.id) : undefined;
  if (!o || o.materialId !== it.material_id) return undefined;
  return it.rate_paise === undefined || it.rate_paise === o.ratePaise ? o : undefined;
}

/** The rate row a rate-less line takes when its customer's first rate is saved (rate_filled). */
export type RateFill = Pick<typeof schema.rates.$inferSelect, "id" | "materialId" | "ratePaise" | "type">;

/** A line priced at ₹0 with no rate row: saved when no rate applied (or ₹0 typed; see repriceRatelessTrips). */
export const isRateless = (i: { ratePaise: number; rateId: string | null }) =>
  i.ratePaise === 0 && i.rateId === null;

/** Item ids must be unique within a trip: a repeated id would price two lines and save one (finding 2). */
export function assertUniqueItemIds(items: TripInput["items"]): void {
  const seen = new Set<string>();
  items.forEach((it, k) => {
    if (!it.id) return;
    if (seen.has(it.id)) throw invalid(`items/${k}/id`, "duplicate_item_id");
    seen.add(it.id);
  });
}

/**
 * Looks up plant, settings, party, site, vehicle, materials and rates, converts weight to
 * quantity and prices the trip. `gst` forces the series kind of an already numbered trip
 * (a slip printed as GST stays GST even if the customer's flag changed since). `saved` are the
 * trip's current items on an edit: unchanged lines keep their pricing snapshot (keptLine).
 */
export async function resolveTrip(
  tx: Tx,
  member: Member,
  input: TripInput,
  businessDate: string,
  opts: {
    gst?: boolean;
    createVehicle?: boolean;
    saved?: SavedItem[];
    savedDiscountPaise?: number;
    /** Server-only (never from a payload): a customer's first rate fills kept lines saved at ₹0 with no rate. */
    fill?: RateFill;
  } = {},
) {
  assertUniqueItemIds(input.items);
  const { accountId } = member;
  const flags: string[] = [];

  const [plant] = await tx
    .select()
    .from(schema.plants)
    .where(
      and(
        eq(schema.plants.accountId, accountId),
        eq(schema.plants.id, input.plant_id),
        isNull(schema.plants.deletedAt),
      ),
    );
  if (!plant) throw new AppError("not_found", { entity: "plant" });
  // Members without trip.price use the applicable rate card:
  // no typed rate that differs from the looked-up one, and no new or changed discount. Hide Money
  // members send no money at all (assertNoHiddenMoney).
  const priceLocked = !member.hideMoney && !can(member, "trip.price", plant.id);
  if (priceLocked && input.discount_paise !== (opts.savedDiscountPaise ?? 0))
    throw new AppError("forbidden", { reason: "price_locked" });
  const [settings] = await tx
    .select()
    .from(schema.plantSettings)
    .where(and(eq(schema.plantSettings.accountId, accountId), eq(schema.plantSettings.plantId, plant.id)));
  if (!settings) throw new AppError("not_found", { entity: "plant_settings" });

  const party = await activeParty(tx, accountId, input.party_id, "customer");
  let siteName: string | null = null;
  if (input.site_id) {
    const [site] = await tx
      .select()
      .from(schema.partySites)
      .where(
        and(
          eq(schema.partySites.accountId, accountId),
          eq(schema.partySites.id, input.site_id),
          eq(schema.partySites.partyId, party.id),
          isNull(schema.partySites.deletedAt),
        ),
      );
    if (!site) throw new AppError("not_found", { entity: "site" });
    siteName = site.name;
  }

  // Vehicle: picked, or typed (normalized and linked when the master exists).
  const reg = input.vehicle_reg ? normalizeReg(input.vehicle_reg) : null;
  if (!input.vehicle_id && !reg && !input.customer_vehicle) throw invalid("vehicle_reg", "required");
  const [vehicle] =
    input.vehicle_id || reg
      ? await tx
          .select()
          .from(schema.vehicles)
          .where(
            and(
              eq(schema.vehicles.accountId, accountId),
              isNull(schema.vehicles.deletedAt),
              input.vehicle_id ? eq(schema.vehicles.id, input.vehicle_id) : eq(schema.vehicles.regNo, reg!),
            ),
          )
      : [];
  if (input.vehicle_id && !vehicle) throw new AppError("not_found", { entity: "vehicle" });
  // Scenario 1: a plate typed at the gate becomes a vehicle master (normalized), so it shows up
  // as a recent chip and syncs down. Older clients omit ownership and default to customer. Only on create: an edit never mints masters.
  let newVehicle: typeof schema.vehicles.$inferSelect | null = null;
  if (!vehicle && opts.createVehicle && reg) {
    [newVehicle = null] = await tx
      .insert(schema.vehicles)
      .values({
        id: newId(),
        accountId,
        regNo: reg,
        ownerType: input.vehicle_owner ?? "customer",
        tareKg: input.tare_kg ?? null,
        createdBy: member.userId,
        updatedBy: member.userId,
      })
      .returning();
  }
  const vehicleRow = vehicle ?? newVehicle;

  const savedById = new Map((opts.saved ?? []).filter((i) => !i.deletedAt).map((i) => [i.id, i]));
  const kept = input.items.map((it) => keptLine(savedById, it));
  const materialIds = [...new Set(input.items.map((i) => i.material_id))];
  const materials = await tx
    .select()
    .from(schema.materials)
    .where(and(eq(schema.materials.accountId, accountId), inArray(schema.materials.id, materialIds)));
  const materialById = new Map(materials.map((m) => [m.id, m]));
  // A new or changed line needs a live, active material of this plant; a kept line only its row
  // (its snapshot stands even if the material was since deactivated).
  input.items.forEach((it, k) => {
    const m = materialById.get(it.material_id);
    const usable = m && !m.deletedAt && m.active && (m.plantId === null || m.plantId === plant.id);
    if (!m || (!kept[k] && !usable)) throw new AppError("not_found", { entity: "material" });
  });
  const rates = await tx
    .select()
    .from(schema.rates)
    .where(
      and(
        eq(schema.rates.accountId, accountId),
        inArray(schema.rates.materialId, materialIds),
        isNull(schema.rates.deletedAt),
      ),
    )
    .orderBy(asc(schema.rates.id));

  // Weight → qty (weighbridge) or vehicle capacity (brass-only), for single-item trips.
  let net: number | null = null;
  const tareKg = input.tare_kg ?? (input.gross_kg ? vehicleRow?.tareKg : undefined) ?? null;
  if (input.gross_kg !== undefined) {
    if (tareKg === null) throw invalid("tare_kg", "required");
    net = netKg(input.gross_kg, tareKg);
  }
  let weightSource: string | null = net !== null ? "manual" : null;
  const single = input.items.length === 1;

  const lines = input.items.map((it, k) => {
    const m = materialById.get(it.material_id)!;
    const o = kept[k];
    const unit = o ? o.unit : m.sellUnit;
    const tpb = o ? o.tonsPerBrassMilli : tonsPerBrass(m.tonsPerBrassMilli);
    let qtyMilli: number;
    if (it.qty_milli !== undefined) {
      qtyMilli = convertQty(it.qty_milli, it.unit ?? unit, unit, tpb);
    } else if (single && net !== null) {
      qtyMilli = convertQty(net, "ton", unit, tpb); // net kg = ton milli
    } else if (single && plant.mode === "brass_only" && vehicleRow?.capacityBrassMilli) {
      qtyMilli = convertQty(vehicleRow.capacityBrassMilli, "brass", unit, tpb);
      weightSource = "capacity";
    } else {
      throw invalid(`items/${k}/qty_milli`, "required");
    }
    if (
      single &&
      it.qty_milli !== undefined &&
      plant.mode === "brass_only" &&
      vehicleRow?.capacityBrassMilli &&
      convertQty(qtyMilli, unit, "brass", tpb) !== vehicleRow.capacityBrassMilli
    ) {
      flags.push("capacity_edited"); // scenario 6
    }
    const snapshot = { id: it.id, m, unit, tpb, qtyMilli };
    if (o) {
      const fill =
        opts.fill && isRateless(o) && o.materialId === opts.fill.materialId ? opts.fill : undefined;
      if (fill) flags.push("rate_filled");
      return {
        ...snapshot,
        name: o.materialName,
        hsn: o.hsn,
        gstBp: o.gstBp,
        ratePaise: fill?.ratePaise ?? o.ratePaise,
        rateId: fill?.id ?? o.rateId,
        rateType: fill?.type ?? o.rateType,
      };
    }

    const found = lookupRate(
      rates.filter((r) => r.materialId === m.id),
      { plantId: plant.id, partyId: party.id, siteId: input.site_id ?? null, businessDate },
    );
    const lookedUp = found?.ratePaise ?? m.defaultRatePaise;
    if (priceLocked && it.rate_paise !== undefined && it.rate_paise !== lookedUp)
      throw new AppError("forbidden", { reason: "price_locked" });
    const ratePaise = it.rate_paise ?? lookedUp;
    if (ratePaise !== lookedUp) flags.push("rate_override"); // scenarios 2, 3
    return {
      ...snapshot,
      name: m.nameMr,
      hsn: m.hsn,
      gstBp: m.gstBp,
      ratePaise,
      rateId: ratePaise === found?.ratePaise ? found.id : null,
      rateType: found?.type ?? ("ex_plant" as const),
    };
  });

  const f = input.freight;
  let transporterId: string | null = null;
  if (f.basis !== "none" && f.payee === "transporter") {
    if (!f.transporter_id) throw invalid("freight/transporter_id", "required");
    transporterId = (await activeParty(tx, accountId, f.transporter_id, "transporter")).id;
  }
  const gst = opts.gst ?? (settings.gstEnabled && party.gstEnabled);
  const royalty = settings.royaltyMode !== "off";
  const pricing = priceTrip({
    items: lines.map((l) => ({
      qtyMilli: l.qtyMilli,
      unit: l.unit,
      tonsPerBrassMilli: l.tpb,
      rateType: l.rateType,
      ratePaise: l.ratePaise,
      gstBp: l.gstBp,
      royaltyRatePaise: l.m.royaltyRatePaise,
    })),
    discountPaise: input.discount_paise,
    gst,
    interState: party.stateCode !== null && party.stateCode !== plant.stateCode,
    freight: {
      basis: f.basis,
      amountPaise: f.amount_paise,
      ratePaise: f.rate_paise,
      unit: f.unit,
      kmX10: f.km_x10,
      billed: f.billed,
    },
    royaltyAsBillLine: settings.royaltyAsBillLine,
  });

  /** Trip columns that follow from the input (no ids, numbering, status or audit). */
  const tripValues = {
    plantId: plant.id,
    vehicleId: vehicleRow?.id ?? null,
    vehicleReg: vehicleRow?.regNo ?? reg,
    partyId: party.id,
    partyName: party.name,
    siteId: input.site_id ?? null,
    siteName,
    grossKg: input.gross_kg ?? null,
    tareKg: net !== null ? tareKg : null,
    netKg: net,
    weightSource,
    freightBasis: f.basis,
    freightPayee: f.basis === "none" ? null : (f.payee ?? null),
    transporterId,
    freightUnit: f.unit ?? null,
    freightKmX10: f.km_x10 ?? null,
    freightRatePaise: f.rate_paise ?? null,
    freightAmountPaise: pricing.freight.amountPaise,
    freightBilled: pricing.freight.billed,
    freightGstBp: pricing.freight.gstBp,
    freightCgstPaise: pricing.freight.cgstPaise,
    freightSgstPaise: pricing.freight.sgstPaise,
    freightIgstPaise: pricing.freight.igstPaise,
    royaltyLinePaise: pricing.royaltyLinePaise,
    discountPaise: pricing.discountPaise,
    taxablePaise: pricing.taxablePaise,
    cgstPaise: pricing.cgstPaise,
    sgstPaise: pricing.sgstPaise,
    igstPaise: pricing.igstPaise,
    totalPaise: pricing.totalPaise,
    payMode: input.pay_mode,
  } satisfies Partial<typeof schema.trips.$inferInsert>;

  /** Item columns per line, in input order. */
  const itemValues = pricing.items.map((p, k) => ({
    id: lines[k]!.id,
    materialId: lines[k]!.m.id,
    materialName: lines[k]!.name,
    hsn: lines[k]!.hsn,
    qtyMilli: p.qtyMilli,
    unit: lines[k]!.unit,
    qtyBrassMilli: p.qtyBrassMilli,
    qtyTonMilli: p.qtyTonMilli,
    tonsPerBrassMilli: lines[k]!.tpb,
    rateId: lines[k]!.rateId,
    rateType: lines[k]!.rateType,
    ratePaise: lines[k]!.ratePaise,
    grossPaise: p.grossPaise,
    discountPaise: p.discountPaise,
    taxablePaise: p.taxablePaise,
    gstBp: p.gstBp,
    cgstPaise: p.cgstPaise,
    sgstPaise: p.sgstPaise,
    igstPaise: p.igstPaise,
    totalPaise: p.totalPaise,
  }));

  return { plant, settings, party, gst, royalty, pricing, tripValues, itemValues, flags, newVehicle };
}

export type ResolvedTrip = Awaited<ReturnType<typeof resolveTrip>>;

/**
 * Brass sold per material vs Σ stock_postings; returns the first short material id. Only materials
 * whose stock is kept at this plant (an opening, production or adjustment posting) are checked.
 */
export async function oversoldMaterial(tx: Tx, accountId: string, r: ResolvedTrip): Promise<string | null> {
  const sold = new Map<string, number>();
  for (const i of r.itemValues) sold.set(i.materialId, (sold.get(i.materialId) ?? 0) + i.qtyBrassMilli);
  const stock = await tx
    .select({
      materialId: schema.stockPostings.materialId,
      qty: sql<string>`coalesce(sum(${schema.stockPostings.deltaBrassMilli}), 0)`,
      // Stock is kept for this material only once something other than a sale has moved it
      // (opening, production, adjustment). Without that there is nothing to oversell (46).
      tracked: sql<boolean>`bool_or(${schema.stockPostings.sourceType} <> 'sold')`,
    })
    .from(schema.stockPostings)
    .where(
      and(
        eq(schema.stockPostings.accountId, accountId),
        eq(schema.stockPostings.plantId, r.plant.id),
        inArray(schema.stockPostings.materialId, [...sold.keys()]),
        livePosting(schema.stockPostings),
      ),
    )
    .groupBy(schema.stockPostings.materialId);
  const onHand = new Map(stock.filter((s) => s.tracked).map((s) => [s.materialId, Number(s.qty)]));
  for (const [materialId, qty] of sold) {
    const have = onHand.get(materialId);
    if (have !== undefined && have < qty) return materialId;
  }
  return null;
}

/** challan_series rows are created lazily per plant per used GST/royalty combination. */
export async function ensureSeries(
  tx: Tx,
  accountId: string,
  plant: { id: string; code: string },
  gst: boolean,
  royalty: boolean,
  userId: string,
): Promise<{ id: string; prefix: string }> {
  const where = and(
    eq(schema.challanSeries.accountId, accountId),
    eq(schema.challanSeries.plantId, plant.id),
    eq(schema.challanSeries.kind, "dispatch"),
    eq(schema.challanSeries.gst, gst),
    eq(schema.challanSeries.royalty, royalty),
    isNull(schema.challanSeries.deletedAt),
  );
  const cols = { id: schema.challanSeries.id, prefix: schema.challanSeries.prefix };
  const [found] = await tx.select(cols).from(schema.challanSeries).where(where);
  if (found) return found;
  const prefix = challanSeriesPrefix(plant.code, gst, royalty);
  const [created] = await tx
    .insert(schema.challanSeries)
    .values({ id: newId(), accountId, plantId: plant.id, gst, royalty, prefix, createdBy: userId })
    .returning(cols);
  return created!;
}

/**
 * The plant's boulder inward slip series (`kind = boulder_in`, prefix `{plant}IN`), created lazily
 * like the dispatch ones. GST and royalty do not apply to it, so both are false.
 */
export async function ensureBoulderSeries(
  tx: Tx,
  accountId: string,
  plant: { id: string; code: string },
  userId: string,
): Promise<{ id: string; prefix: string }> {
  const where = and(
    eq(schema.challanSeries.accountId, accountId),
    eq(schema.challanSeries.plantId, plant.id),
    eq(schema.challanSeries.kind, "boulder_in"),
    isNull(schema.challanSeries.deletedAt),
  );
  const cols = { id: schema.challanSeries.id, prefix: schema.challanSeries.prefix };
  const [found] = await tx.select(cols).from(schema.challanSeries).where(where);
  if (found) return found;
  const [created] = await tx
    .insert(schema.challanSeries)
    .values({
      id: newId(),
      accountId,
      plantId: plant.id,
      kind: "boulder_in",
      gst: false,
      royalty: false,
      prefix: boulderSeriesPrefix(plant.code),
      createdBy: userId,
    })
    .returning(cols);
  return created!;
}

/** Next number of a per-plant server series (WEB or SRV), in the caller's transaction. */
export async function nextServerNo(tx: Tx, accountId: string, seriesId: string, code: "WEB" | "SRV") {
  const [counter] = await tx
    .insert(schema.serverChallanCounters)
    .values({ seriesId, code, accountId, nextNo: 2 })
    .onConflictDoUpdate({
      target: [schema.serverChallanCounters.seriesId, schema.serverChallanCounters.code],
      set: { nextNo: sql`${schema.serverChallanCounters.nextNo} + 1` },
    })
    .returning({ nextNo: schema.serverChallanCounters.nextNo });
  const no = counter!.nextNo - 1;
  if (no > CHALLAN_SEQ_MAX) throw new AppError("validation", { keys: ["series_exhausted"] });
  return no;
}

/** Audit row for a vehicle master minted by a trip (scenario 1), in the trip's transaction. */
export async function auditNewVehicle(
  tx: Tx,
  member: Member,
  vehicle: { id: string } | null,
  traceId: string,
): Promise<void> {
  if (!vehicle) return;
  await tx.insert(schema.auditLog).values({
    id: newId(),
    accountId: member.accountId,
    entity: "vehicles",
    entityId: vehicle.id,
    action: "create",
    actorUserId: member.userId,
    deviceId: member.deviceId,
    traceId,
    flags: ["created_inline"],
  });
}

/**
 * The truck of a boulder or diesel entry: a picked vehicle, or a typed plate. The plate is normalised
 * (`MH 12 AB 1234` and `MH12AB1234` are one truck) and a new one is created by the server as a `hired`
 * vehicle in the caller's transaction, never by the device (no sync-order problem). An edit never
 * mints masters (`mint` false).
 */
export async function resolveTruck(
  tx: Tx,
  member: Member,
  p: {
    vehicle_id?: string | null | undefined;
    vehicle_reg?: string | null | undefined;
    tare_kg?: number | null | undefined;
  },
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

/**
 * Scenario 17: another live trip of the same vehicle and customer, with one of the same
 * materials, within 20 minutes either side of this trip's device time (same plant). A warning
 * only; the caller flags the trip.
 */
export async function hasRecentDuplicate(
  tx: Tx,
  accountId: string,
  r: ResolvedTrip,
  deviceAt: Date,
): Promise<boolean> {
  const t = schema.trips;
  const i = schema.tripItems;
  const [hit] = await tx
    .select({ id: t.id })
    .from(t)
    .where(
      and(
        eq(t.accountId, accountId),
        eq(t.plantId, r.plant.id),
        r.tripValues.vehicleReg ? eq(t.vehicleReg, r.tripValues.vehicleReg) : isNull(t.vehicleReg),
        eq(t.partyId, r.party.id),
        isNull(t.deletedAt),
        notInArray(t.status, ["cancelled", "rejected"]),
        between(
          t.deviceAt,
          new Date(deviceAt.getTime() - DUPLICATE_TRIP_WINDOW_MS),
          new Date(deviceAt.getTime() + DUPLICATE_TRIP_WINDOW_MS),
        ),
        exists(
          tx
            .select({ one: sql`1` })
            .from(i)
            .where(
              and(
                eq(i.tripId, t.id),
                isNull(i.deletedAt),
                inArray(
                  i.materialId,
                  r.itemValues.map((v) => v.materialId),
                ),
              ),
            ),
        ),
      ),
    )
    .limit(1);
  return hit !== undefined;
}

type TripRow = typeof schema.trips.$inferSelect;
type ItemRow = typeof schema.tripItems.$inferSelect;
type PaymentRow = typeof schema.payments.$inferSelect;

type PostingTable = typeof schema.partyPostings | typeof schema.cashPostings | typeof schema.stockPostings;

/**
 * Removes the live postings of a source. Soft: deleted_at is set and the stamp_row trigger gives
 * each row a new server_seq, so GET /v1/sync/pull hands the removal to every device (an incremental
 * pull then holds exactly what a fresh pull would). Postings are never updated in place otherwise.
 */
export async function retirePostings(tx: Tx, t: PostingTable, where: SQL): Promise<void> {
  await tx
    .update(t as typeof schema.partyPostings)
    .set({ deletedAt: new Date() })
    .where(and(where, isNull(t.deletedAt)));
}

/** Live postings only: every balance, report and check reads through this. */
export const livePosting = (t: PostingTable) => isNull(t.deletedAt);

/**
 * Trip postings (calc-posting.md "Posting rules"): never hand-edited; on any change of the
 * source they are retired and derived again. Cancelled, rejected or deleted trips post nothing.
 */
export async function deriveTripPostings(tx: Tx, trip: TripRow, items: ItemRow[]): Promise<void> {
  const pp = schema.partyPostings;
  const sp = schema.stockPostings;
  await retirePostings(
    tx,
    pp,
    and(
      eq(pp.accountId, trip.accountId),
      inArray(pp.sourceType, ["trip", "freight_payable"]),
      eq(pp.sourceId, trip.id),
    )!,
  );
  await retirePostings(
    tx,
    sp,
    and(eq(sp.accountId, trip.accountId), eq(sp.sourceType, "sold"), eq(sp.sourceId, trip.id))!,
  );
  if (trip.deletedAt || trip.status === "cancelled" || trip.status === "rejected") return;

  const posting = { accountId: trip.accountId, plantId: trip.plantId, businessDate: trip.businessDate };
  const partyRows: (typeof schema.partyPostings.$inferInsert)[] = [
    {
      id: newId(),
      ...posting,
      partyId: trip.partyId,
      sourceType: "trip",
      sourceId: trip.id,
      debitPaise: trip.totalPaise,
    },
  ];
  if (trip.transporterId && trip.freightAmountPaise > 0) {
    partyRows.push({
      id: newId(),
      ...posting,
      partyId: trip.transporterId,
      sourceType: "freight_payable",
      sourceId: trip.id,
      creditPaise: trip.freightAmountPaise,
    });
  }
  await tx.insert(schema.partyPostings).values(partyRows);
  const live = items.filter((i) => !i.deletedAt);
  if (live.length > 0) {
    await tx.insert(schema.stockPostings).values(
      live.map((i) => ({
        id: newId(),
        ...posting,
        materialId: i.materialId,
        sourceType: "sold",
        sourceId: trip.id,
        deltaBrassMilli: -i.qtyBrassMilli,
      })),
    );
  }
}

/** payments is the only payment posting source; cash moves the drawer. */
export async function derivePaymentPostings(tx: Tx, p: PaymentRow): Promise<void> {
  const source = (t: typeof schema.partyPostings | typeof schema.cashPostings) =>
    and(eq(t.accountId, p.accountId), eq(t.sourceType, "payment"), eq(t.sourceId, p.id));
  await retirePostings(tx, schema.partyPostings, source(schema.partyPostings)!);
  await retirePostings(tx, schema.cashPostings, source(schema.cashPostings)!);
  if (p.deletedAt) return;
  const posting = { id: newId(), accountId: p.accountId, plantId: p.plantId, businessDate: p.businessDate };
  await tx.insert(schema.partyPostings).values({
    ...posting,
    partyId: p.partyId,
    sourceType: "payment",
    sourceId: p.id,
    ...(p.direction === "in" ? { creditPaise: p.amountPaise } : { debitPaise: p.amountPaise }),
  });
  if (p.method === "cash") {
    await tx.insert(schema.cashPostings).values({
      ...posting,
      id: newId(),
      sourceType: "payment",
      sourceId: p.id,
      amountPaise: p.direction === "in" ? p.amountPaise : -p.amountPaise,
    });
  }
}

export async function partyBalance(tx: Tx, accountId: string, partyId: string): Promise<number> {
  const [row] = await tx
    .select({
      balance: sql<string>`coalesce(sum(${schema.partyPostings.debitPaise} - ${schema.partyPostings.creditPaise}), 0)`,
    })
    .from(schema.partyPostings)
    .where(
      and(
        eq(schema.partyPostings.accountId, accountId),
        eq(schema.partyPostings.partyId, partyId),
        livePosting(schema.partyPostings),
      ),
    );
  return Number(row!.balance);
}

/** parties.credit_state is recomputed after every posting; Hide Money devices get only this. */
export async function refreshCreditState(tx: Tx, accountId: string, partyId: string, userId: string) {
  const [party] = await tx
    .select()
    .from(schema.parties)
    .where(and(eq(schema.parties.accountId, accountId), eq(schema.parties.id, partyId)));
  if (!party) return;
  const state = creditState(
    await partyBalance(tx, accountId, partyId),
    party.creditLimitPaise,
    party.creditPolicy as "off" | "warn" | "block",
  );
  if (state !== party.creditState) {
    await tx
      .update(schema.parties)
      .set({ creditState: state, updatedBy: userId })
      .where(and(eq(schema.parties.accountId, accountId), eq(schema.parties.id, partyId)));
  }
}

export async function tripItems(tx: Tx, accountId: string, tripId: string) {
  return tx
    .select()
    .from(schema.tripItems)
    .where(and(eq(schema.tripItems.accountId, accountId), eq(schema.tripItems.tripId, tripId)));
}

/**
 * Who may change an existing trip: only members of its (stored) plant; billed or cancelled/rejected
 * trips are locked (a counted day never is); members with a history window (operators) edit any trip
 * of their plant inside it, whoever entered it, since trips are entered across cabin phones and shifts
 * (13, 34; decision 4). `trip.edit.own` switched off limits a member to nothing but `trip.edit.any`.
 * Async and given the transaction so callers keep one shape.
 */
export async function assertTripEditable(_tx: Tx, member: Member, trip: TripRow) {
  // The stored row's plant decides, never the payload's (finding 5).
  if (!member.plantIds.includes(trip.plantId)) throw new AppError("forbidden");
  if (trip.invoiceId || trip.status === "billed") throw new AppError("locked", { reason: "already_billed" });
  if (trip.status === "cancelled" || trip.status === "rejected")
    throw new AppError("locked", { reason: "trip_ended" });
  const start = historyStart(member);
  if (start && trip.businessDate < start) throw new AppError("locked", { reason: "history_window" });
  if (!can(member, "trip.edit.any", trip.plantId) && !can(member, "trip.edit.own", trip.plantId))
    throw new AppError("forbidden");
}

type Redacted<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

export function visibleTrip(
  trip: TripRow,
  member: Member,
): Redacted<TripRow, (typeof TRIP_MONEY_FIELDS)[number]> {
  if (!member.hideMoney) return trip;
  return {
    ...(stripFields(trip, TRIP_MONEY_FIELDS) as Redacted<TripRow, (typeof TRIP_MONEY_FIELDS)[number]>),
    ...(trip.createdBy === member.userId ? { paidNowPaise: trip.paidNowPaise } : {}),
  };
}

export function visibleTripItem(
  item: ItemRow,
  member: Member,
): Redacted<ItemRow, (typeof TRIP_ITEM_MONEY_FIELDS)[number]> {
  return member.hideMoney
    ? (stripFields(item, TRIP_ITEM_MONEY_FIELDS) as Redacted<
        ItemRow,
        (typeof TRIP_ITEM_MONEY_FIELDS)[number]
      >)
    : item;
}
