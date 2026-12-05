import { schema, type Tx } from "@crusherdesk/db";
import {
  AppError,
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
  PayMode,
  priceTrip,
  UnitCode,
} from "@crusherdesk/shared";
import { and, between, eq, exists, ilike, inArray, isNull, notInArray, or, type SQL, sql } from "drizzle-orm";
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
export const normalizeReg = (reg: string) => reg.toUpperCase().replace(/[^A-Z0-9]/g, "");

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

export async function isDayClosed(tx: Tx, accountId: string, plantId: string, businessDate: string) {
  const [closed] = await tx
    .select({ id: schema.dayClosings.id })
    .from(schema.dayClosings)
    .where(
      and(
        eq(schema.dayClosings.accountId, accountId),
        eq(schema.dayClosings.plantId, plantId),
        eq(schema.dayClosings.businessDate, businessDate),
        isNull(schema.dayClosings.reopenedAt),
      ),
    );
  return closed !== undefined;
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

/**
 * Looks up plant, settings, party, site, vehicle, materials and rates, converts weight to
 * quantity and prices the trip. `gst` forces the series kind of an already numbered trip
 * (a slip printed as GST stays GST even if the customer's flag changed since).
 */
export async function resolveTrip(
  tx: Tx,
  member: Member,
  input: TripInput,
  businessDate: string,
  opts: { gst?: boolean; createVehicle?: boolean } = {},
) {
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
  if (!input.vehicle_id && !reg) throw invalid("vehicle_reg", "required");
  const [vehicle] = await tx
    .select()
    .from(schema.vehicles)
    .where(
      and(
        eq(schema.vehicles.accountId, accountId),
        isNull(schema.vehicles.deletedAt),
        input.vehicle_id ? eq(schema.vehicles.id, input.vehicle_id) : eq(schema.vehicles.regNo, reg!),
      ),
    );
  if (input.vehicle_id && !vehicle) throw new AppError("not_found", { entity: "vehicle" });
  // Scenario 1: a plate typed at the gate becomes a vehicle master (normalized), so it shows up
  // as a recent chip and syncs down. Owner type is unknown at the gate; customer trucks are the
  // common case and the owner can correct it later. Only on create: an edit never mints masters.
  let newVehicle: typeof schema.vehicles.$inferSelect | null = null;
  if (!vehicle && opts.createVehicle && reg) {
    [newVehicle = null] = await tx
      .insert(schema.vehicles)
      .values({
        id: newId(),
        accountId,
        regNo: reg,
        ownerType: "customer",
        tareKg: input.tare_kg ?? null,
        createdBy: member.userId,
        updatedBy: member.userId,
      })
      .returning();
  }
  const vehicleRow = vehicle ?? newVehicle;

  const materialIds = [...new Set(input.items.map((i) => i.material_id))];
  const materials = await tx
    .select()
    .from(schema.materials)
    .where(
      and(
        eq(schema.materials.accountId, accountId),
        inArray(schema.materials.id, materialIds),
        isNull(schema.materials.deletedAt),
        eq(schema.materials.active, true),
        or(isNull(schema.materials.plantId), eq(schema.materials.plantId, plant.id)),
      ),
    );
  const materialById = new Map(materials.map((m) => [m.id, m]));
  if (materialById.size !== materialIds.length) throw new AppError("not_found", { entity: "material" });
  const rates = await tx
    .select()
    .from(schema.rates)
    .where(
      and(
        eq(schema.rates.accountId, accountId),
        inArray(schema.rates.materialId, materialIds),
        isNull(schema.rates.deletedAt),
      ),
    );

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
    let qtyMilli: number;
    if (it.qty_milli !== undefined) {
      qtyMilli = convertQty(it.qty_milli, it.unit ?? m.sellUnit, m.sellUnit, m.tonsPerBrassMilli);
    } else if (single && net !== null) {
      qtyMilli = convertQty(net, "ton", m.sellUnit, m.tonsPerBrassMilli); // net kg = ton milli
    } else if (single && plant.mode === "brass_only" && vehicleRow?.capacityBrassMilli) {
      qtyMilli = convertQty(vehicleRow.capacityBrassMilli, "brass", m.sellUnit, m.tonsPerBrassMilli);
      weightSource = "capacity";
    } else {
      throw invalid(`items/${k}/qty_milli`, "required");
    }
    if (
      single &&
      it.qty_milli !== undefined &&
      plant.mode === "brass_only" &&
      vehicleRow?.capacityBrassMilli &&
      convertQty(qtyMilli, m.sellUnit, "brass", m.tonsPerBrassMilli) !== vehicleRow.capacityBrassMilli
    ) {
      flags.push("capacity_edited"); // scenario 6
    }

    const found = lookupRate(
      rates.filter((r) => r.materialId === m.id),
      { plantId: plant.id, partyId: party.id, siteId: input.site_id ?? null, businessDate },
    );
    const lookedUp = found?.ratePaise ?? (m.defaultRatePaise > 0 ? m.defaultRatePaise : null);
    if (it.rate_paise === undefined && lookedUp === null)
      throw invalid(`items/${k}/rate_paise`, "rate_required");
    const ratePaise = it.rate_paise ?? lookedUp!;
    if (ratePaise !== lookedUp) flags.push("rate_override"); // scenarios 2, 3
    return {
      id: it.id,
      m,
      qtyMilli,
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
      unit: l.m.sellUnit,
      tonsPerBrassMilli: l.m.tonsPerBrassMilli,
      rateType: l.rateType,
      ratePaise: l.ratePaise,
      gstBp: l.m.gstBp,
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
    vehicleReg: vehicleRow?.regNo ?? reg!,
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
    materialName: lines[k]!.m.nameMr,
    hsn: lines[k]!.m.hsn,
    qtyMilli: p.qtyMilli,
    unit: lines[k]!.m.sellUnit,
    qtyBrassMilli: p.qtyBrassMilli,
    qtyTonMilli: p.qtyTonMilli,
    tonsPerBrassMilli: lines[k]!.m.tonsPerBrassMilli,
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

/** Brass sold per material vs Σ stock_postings; returns the first short material id. */
export async function oversoldMaterial(tx: Tx, accountId: string, r: ResolvedTrip): Promise<string | null> {
  const sold = new Map<string, number>();
  for (const i of r.itemValues) sold.set(i.materialId, (sold.get(i.materialId) ?? 0) + i.qtyBrassMilli);
  const stock = await tx
    .select({
      materialId: schema.stockPostings.materialId,
      qty: sql<string>`coalesce(sum(${schema.stockPostings.deltaBrassMilli}), 0)`,
    })
    .from(schema.stockPostings)
    .where(
      and(
        eq(schema.stockPostings.accountId, accountId),
        eq(schema.stockPostings.plantId, r.plant.id),
        inArray(schema.stockPostings.materialId, [...sold.keys()]),
      ),
    )
    .groupBy(schema.stockPostings.materialId);
  const onHand = new Map(stock.map((s) => [s.materialId, Number(s.qty)]));
  for (const [materialId, qty] of sold) if ((onHand.get(materialId) ?? 0) < qty) return materialId;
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
        eq(t.vehicleReg, r.tripValues.vehicleReg),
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

/**
 * Trip postings (calc-posting.md "Posting rules"): never hand-edited; on any change of the
 * source they are deleted and derived again. Cancelled, rejected or deleted trips post nothing.
 */
export async function deriveTripPostings(tx: Tx, trip: TripRow, items: ItemRow[]): Promise<void> {
  await tx
    .delete(schema.partyPostings)
    .where(
      and(
        eq(schema.partyPostings.accountId, trip.accountId),
        inArray(schema.partyPostings.sourceType, ["trip", "freight_payable"]),
        eq(schema.partyPostings.sourceId, trip.id),
      ),
    );
  await tx
    .delete(schema.stockPostings)
    .where(
      and(
        eq(schema.stockPostings.accountId, trip.accountId),
        eq(schema.stockPostings.sourceType, "sold"),
        eq(schema.stockPostings.sourceId, trip.id),
      ),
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
  await tx.delete(schema.partyPostings).where(source(schema.partyPostings));
  await tx.delete(schema.cashPostings).where(source(schema.cashPostings));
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
    .where(and(eq(schema.partyPostings.accountId, accountId), eq(schema.partyPostings.partyId, partyId)));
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
 * Who may change an existing trip: billed or cancelled/rejected trips and closed days are
 * locked; operators edit only their own trips inside their history window (13, 34).
 */
export async function assertTripEditable(tx: Tx, member: Member, trip: TripRow) {
  if (trip.invoiceId || trip.status === "billed" || trip.status === "cancelled" || trip.status === "rejected")
    throw new AppError("locked");
  const start = historyStart(member);
  if (start && trip.businessDate < start) throw new AppError("locked", { reason: "history_window" });
  if (await isDayClosed(tx, member.accountId, trip.plantId, trip.businessDate))
    throw new AppError("locked", { reason: "day_closed" });
  if (!can(member, "trip.edit.any") && !(can(member, "trip.edit.own") && trip.createdBy === member.userId))
    throw new AppError("forbidden");
}
