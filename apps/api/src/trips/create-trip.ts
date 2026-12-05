import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  can,
  challanSeriesPrefix,
  convertQty,
  creditState,
  exceedsCreditLimit,
  FreightBasis,
  FreightPayee,
  formatChallanNo,
  hasClockDrift,
  lookupRate,
  netKg,
  newId,
  PayMode,
  priceTrip,
  stripFields,
  TRIP_ITEM_MONEY_FIELDS,
  TRIP_MONEY_FIELDS,
  UnitCode,
  WEB_SERIES_CODE,
} from "@crusherdesk/shared";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";

const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const CreateTripBody = z.object({
  plant_id: z.uuid(),
  device_at: z.iso.datetime({ offset: true }).optional(),
  vehicle_id: z.uuid().optional(),
  vehicle_reg: z.string().trim().min(1).max(20).optional(),
  party_id: z.uuid(),
  site_id: z.uuid().optional(),
  gross_kg: positive.optional(),
  tare_kg: positive.optional(),
  items: z
    .array(
      z.object({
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
  gate_payment: z.object({ method: z.enum(["cash", "upi"]), amount_paise: positive }).optional(),
  credit_override: z.boolean().default(false),
});
export type CreateTripBody = z.infer<typeof CreateTripBody>;

const invalid = (field: string, key: string) =>
  new AppError("validation", { fields: [`body/${field}`], keys: [key] });
const normalizeReg = (reg: string) => reg.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Online trip entry (web, WEB series), docs/spec/calc-posting.md + sync-numbering.md.
 * One tenant transaction under the account's advisory lock: price, number, insert trip +
 * items + gate payment, derive postings, refresh credit_state, audit.
 */
export async function createTrip(deps: { db: Db }, member: Member, body: CreateTripBody, traceId: string) {
  const { accountId } = member;
  if (!can(member, "trip.create") || !member.plantIds.includes(body.plant_id))
    throw new AppError("forbidden");
  if (body.gate_payment && !can(member, "payment.in.gate")) throw new AppError("forbidden");
  if (
    member.hideMoney &&
    (body.discount_paise > 0 ||
      body.items.some((i) => i.rate_paise !== undefined) ||
      body.freight.rate_paise !== undefined ||
      body.freight.amount_paise !== undefined)
  ) {
    // Hide Money members send quantities only; the server prices (§14).
    throw new AppError("forbidden", { reason: "hide_money" });
  }
  if ((body.pay_mode === "credit") !== !body.gate_payment) throw invalid("gate_payment", "pay_mode_mismatch");

  const serverAt = new Date();
  const deviceAt = body.device_at ? new Date(body.device_at) : serverAt;
  const businessDate = businessDateIST(deviceAt);

  const result = await withTenant(deps.db, accountId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId}::text, 0))`);
    const flags: string[] = [];

    const [device] = await tx
      .select({ platform: schema.devices.platform })
      .from(schema.devices)
      .where(and(eq(schema.devices.accountId, accountId), eq(schema.devices.id, member.deviceId!)));
    // Offline devices number trips from their own blocks and arrive through sync.
    if (device?.platform !== "web") throw new AppError("forbidden", { reason: "web_only" });

    const [plant] = await tx
      .select()
      .from(schema.plants)
      .where(
        and(
          eq(schema.plants.accountId, accountId),
          eq(schema.plants.id, body.plant_id),
          isNull(schema.plants.deletedAt),
        ),
      );
    if (!plant) throw new AppError("not_found", { entity: "plant" });
    const [settings] = await tx
      .select()
      .from(schema.plantSettings)
      .where(and(eq(schema.plantSettings.accountId, accountId), eq(schema.plantSettings.plantId, plant.id)));
    if (!settings) throw new AppError("not_found", { entity: "plant_settings" });

    const [closed] = await tx
      .select({ id: schema.dayClosings.id })
      .from(schema.dayClosings)
      .where(
        and(
          eq(schema.dayClosings.accountId, accountId),
          eq(schema.dayClosings.plantId, plant.id),
          eq(schema.dayClosings.businessDate, businessDate),
          isNull(schema.dayClosings.reopenedAt),
        ),
      );
    if (closed) throw new AppError("day_closed");

    const party = await activeParty(tx, accountId, body.party_id, "customer");
    let siteName: string | null = null;
    if (body.site_id) {
      const [site] = await tx
        .select()
        .from(schema.partySites)
        .where(
          and(
            eq(schema.partySites.accountId, accountId),
            eq(schema.partySites.id, body.site_id),
            eq(schema.partySites.partyId, party.id),
            isNull(schema.partySites.deletedAt),
          ),
        );
      if (!site) throw new AppError("not_found", { entity: "site" });
      siteName = site.name;
    }

    // Vehicle: picked, or typed (normalized and linked when the master exists).
    const reg = body.vehicle_reg ? normalizeReg(body.vehicle_reg) : null;
    if (!body.vehicle_id && !reg) throw invalid("vehicle_reg", "required");
    const [vehicle] = await tx
      .select()
      .from(schema.vehicles)
      .where(
        and(
          eq(schema.vehicles.accountId, accountId),
          isNull(schema.vehicles.deletedAt),
          body.vehicle_id ? eq(schema.vehicles.id, body.vehicle_id) : eq(schema.vehicles.regNo, reg!),
        ),
      );
    if (body.vehicle_id && !vehicle) throw new AppError("not_found", { entity: "vehicle" });

    const materialIds = [...new Set(body.items.map((i) => i.material_id))];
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
    const tareKg = body.tare_kg ?? (body.gross_kg ? vehicle?.tareKg : undefined) ?? null;
    if (body.gross_kg !== undefined) {
      if (tareKg === null) throw invalid("tare_kg", "required");
      net = netKg(body.gross_kg, tareKg);
    }
    let weightSource: string | null = net !== null ? "manual" : null;
    const single = body.items.length === 1;

    const lines = body.items.map((it, k) => {
      const m = materialById.get(it.material_id)!;
      let qtyMilli: number;
      if (it.qty_milli !== undefined) {
        qtyMilli = convertQty(it.qty_milli, it.unit ?? m.sellUnit, m.sellUnit, m.tonsPerBrassMilli);
      } else if (single && net !== null) {
        qtyMilli = convertQty(net, "ton", m.sellUnit, m.tonsPerBrassMilli); // net kg = ton milli
      } else if (single && plant.mode === "brass_only" && vehicle?.capacityBrassMilli) {
        qtyMilli = convertQty(vehicle.capacityBrassMilli, "brass", m.sellUnit, m.tonsPerBrassMilli);
        weightSource = "capacity";
      } else {
        throw invalid(`items/${k}/qty_milli`, "required");
      }
      if (
        single &&
        it.qty_milli !== undefined &&
        plant.mode === "brass_only" &&
        vehicle?.capacityBrassMilli &&
        convertQty(qtyMilli, m.sellUnit, "brass", m.tonsPerBrassMilli) !== vehicle.capacityBrassMilli
      ) {
        flags.push("capacity_edited"); // scenario 6
      }

      const found = lookupRate(
        rates.filter((r) => r.materialId === m.id),
        { plantId: plant.id, partyId: party.id, siteId: body.site_id ?? null, businessDate },
      );
      const lookedUp = found?.ratePaise ?? (m.defaultRatePaise > 0 ? m.defaultRatePaise : null);
      if (it.rate_paise === undefined && lookedUp === null)
        throw invalid(`items/${k}/rate_paise`, "rate_required");
      const ratePaise = it.rate_paise ?? lookedUp!;
      if (ratePaise !== lookedUp) flags.push("rate_override"); // scenarios 2, 3
      return {
        m,
        qtyMilli,
        ratePaise,
        rateId: ratePaise === found?.ratePaise ? found.id : null,
        rateType: found?.type ?? ("ex_plant" as const),
      };
    });

    const f = body.freight;
    let transporterId: string | null = null;
    if (f.basis !== "none" && f.payee === "transporter") {
      if (!f.transporter_id) throw invalid("freight/transporter_id", "required");
      transporterId = (await activeParty(tx, accountId, f.transporter_id, "transporter")).id;
    }
    const gst = settings.gstEnabled && party.gstEnabled;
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
      discountPaise: body.discount_paise,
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

    // Credit check (scenarios 8, 9): balance + this trip's unpaid part vs limit.
    const paidNow = body.gate_payment?.amount_paise ?? 0;
    const balance = await partyBalance(tx, accountId, party.id);
    if (
      party.creditPolicy !== "off" &&
      exceedsCreditLimit(balance, pricing.totalPaise - paidNow, party.creditLimitPaise)
    ) {
      if (party.creditPolicy === "block" && !(body.credit_override && can(member, "credit.override"))) {
        throw new AppError("credit_limit_block");
      }
      flags.push("credit_override");
    }

    // Oversell (scenario 11): stock = Σ stock_postings per plant + material.
    if (settings.oversell === "block") {
      const sold = new Map<string, number>();
      pricing.items.forEach((p, k) => {
        sold.set(lines[k]!.m.id, (sold.get(lines[k]!.m.id) ?? 0) + p.qtyBrassMilli);
      });
      const stock = await tx
        .select({
          materialId: schema.stockPostings.materialId,
          qty: sql<string>`coalesce(sum(${schema.stockPostings.deltaBrassMilli}), 0)`,
        })
        .from(schema.stockPostings)
        .where(
          and(
            eq(schema.stockPostings.accountId, accountId),
            eq(schema.stockPostings.plantId, plant.id),
            inArray(schema.stockPostings.materialId, [...sold.keys()]),
          ),
        )
        .groupBy(schema.stockPostings.materialId);
      const onHand = new Map(stock.map((s) => [s.materialId, Number(s.qty)]));
      for (const [materialId, qty] of sold) {
        if ((onHand.get(materialId) ?? 0) < qty)
          throw new AppError("oversell_block", { material_id: materialId });
      }
    }

    // Challan number from the plant's WEB server series, in this transaction.
    const royalty = settings.royaltyMode !== "off";
    const prefix = challanSeriesPrefix(plant.code, gst, royalty);
    let [series] = await tx
      .select({ id: schema.challanSeries.id })
      .from(schema.challanSeries)
      .where(
        and(
          eq(schema.challanSeries.accountId, accountId),
          eq(schema.challanSeries.plantId, plant.id),
          eq(schema.challanSeries.gst, gst),
          eq(schema.challanSeries.royalty, royalty),
          isNull(schema.challanSeries.deletedAt),
        ),
      );
    if (!series) {
      [series] = await tx
        .insert(schema.challanSeries)
        .values({ id: newId(), accountId, plantId: plant.id, gst, royalty, prefix, createdBy: member.userId })
        .returning({ id: schema.challanSeries.id });
    }
    const [counter] = await tx
      .insert(schema.serverChallanCounters)
      .values({ seriesId: series!.id, code: WEB_SERIES_CODE, accountId, nextNo: 2 })
      .onConflictDoUpdate({
        target: [schema.serverChallanCounters.seriesId, schema.serverChallanCounters.code],
        set: { nextNo: sql`${schema.serverChallanCounters.nextNo} + 1` },
      })
      .returning({ nextNo: schema.serverChallanCounters.nextNo });
    const challanNo = formatChallanNo(prefix, WEB_SERIES_CODE, counter!.nextNo - 1);

    const tripId = newId();
    const audit = { createdBy: member.userId, updatedBy: member.userId };
    const [trip] = await tx
      .insert(schema.trips)
      .values({
        id: tripId,
        accountId,
        ...audit,
        plantId: plant.id,
        deviceId: member.deviceId!,
        seriesId: series!.id,
        challanNo,
        businessDate,
        deviceAt,
        serverAt,
        clockDrift: hasClockDrift(deviceAt, serverAt),
        vehicleId: vehicle?.id ?? null,
        vehicleReg: vehicle?.regNo ?? reg!,
        partyId: party.id,
        partyName: party.name,
        siteId: body.site_id ?? null,
        siteName,
        grossKg: body.gross_kg ?? null,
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
        pricingSource: member.hideMoney ? "server" : "device",
        payMode: body.pay_mode,
        paidNowPaise: paidNow, // display only; the payments row posts
      })
      .returning();
    const items = await tx
      .insert(schema.tripItems)
      .values(
        pricing.items.map((p, k) => ({
          id: newId(),
          accountId,
          ...audit,
          tripId,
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
        })),
      )
      .returning();

    // Postings, derived in the same transaction (calc-posting.md "Posting rules").
    const posting = { accountId, plantId: plant.id, businessDate };
    const partyRows: (typeof schema.partyPostings.$inferInsert)[] = [
      {
        id: newId(),
        ...posting,
        partyId: party.id,
        sourceType: "trip",
        sourceId: tripId,
        debitPaise: trip!.totalPaise,
      },
    ];
    if (transporterId && pricing.freight.amountPaise > 0) {
      partyRows.push({
        id: newId(),
        ...posting,
        partyId: transporterId,
        sourceType: "freight_payable",
        sourceId: tripId,
        creditPaise: pricing.freight.amountPaise,
      });
    }
    let paymentId: string | null = null;
    if (body.gate_payment) {
      paymentId = newId();
      await tx.insert(schema.payments).values({
        id: paymentId,
        ...posting,
        ...audit,
        partyId: party.id,
        direction: "in",
        method: body.gate_payment.method,
        amountPaise: paidNow,
        tripId,
        deviceAt,
        serverAt,
      });
      partyRows.push({
        id: newId(),
        ...posting,
        partyId: party.id,
        sourceType: "payment",
        sourceId: paymentId,
        creditPaise: paidNow,
      });
      if (body.gate_payment.method === "cash") {
        await tx.insert(schema.cashPostings).values({
          id: newId(),
          ...posting,
          sourceType: "payment",
          sourceId: paymentId,
          amountPaise: paidNow,
        });
      }
    }
    await tx.insert(schema.partyPostings).values(partyRows);
    await tx.insert(schema.stockPostings).values(
      items.map((i) => ({
        id: newId(),
        ...posting,
        materialId: i.materialId,
        sourceType: "sold",
        sourceId: tripId,
        deltaBrassMilli: -i.qtyBrassMilli,
      })),
    );

    const state = creditState(
      balance + trip!.totalPaise - paidNow,
      party.creditLimitPaise,
      party.creditPolicy as "off" | "warn" | "block",
    );
    if (state !== party.creditState) {
      await tx
        .update(schema.parties)
        .set({ creditState: state, updatedBy: member.userId })
        .where(and(eq(schema.parties.accountId, accountId), eq(schema.parties.id, party.id)));
    }

    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId,
      entity: "trips",
      entityId: tripId,
      action: "create",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
      flags: [...new Set(flags)],
    });

    return { trip: trip!, items, paymentId, flags: [...new Set(flags)] };
  });

  if (!member.hideMoney) return result;
  // Hide Money: strip every money field server-side; the gate cash typed is the one amount returned.
  return {
    trip: { ...stripFields(result.trip, TRIP_MONEY_FIELDS), paidNowPaise: result.trip.paidNowPaise },
    items: result.items.map((i) => stripFields(i, TRIP_ITEM_MONEY_FIELDS)),
    paymentId: result.paymentId,
    flags: result.flags.filter((x) => x !== "rate_override"),
  };
}

async function activeParty(tx: Tx, accountId: string, id: string, type: "customer" | "transporter") {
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

async function partyBalance(tx: Tx, accountId: string, partyId: string): Promise<number> {
  const [row] = await tx
    .select({
      balance: sql<string>`coalesce(sum(${schema.partyPostings.debitPaise} - ${schema.partyPostings.creditPaise}), 0)`,
    })
    .from(schema.partyPostings)
    .where(and(eq(schema.partyPostings.accountId, accountId), eq(schema.partyPostings.partyId, partyId)));
  return Number(row!.balance);
}
