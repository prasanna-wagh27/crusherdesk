import { ageingPostings, type Db, fuelReport, schema, type Tx, withTenant } from "@crusherdesk/db";
import {
  AppError,
  assertSafeInt,
  BUSINESS_TZ,
  businessDateIST,
  fifoAgeing,
  overdueDays,
  PayMethod,
  roundDiv,
  safeSum,
  TripStatus,
  UnitCode,
} from "@crusherdesk/shared";
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { assertMoneyViewer } from "../cash/ledger.ts";
import { type Member, reportRange } from "../member.ts";

// Live SQL reports over trips and postings (docs/spec/calc-posting.md §20). Plant scope and Hide
// Money are enforced here, not in the client: operators and Hide Money members get 403.

const range = {
  plant: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};
const rangeOk = (q: { from?: string | undefined; to?: string | undefined }) =>
  !q.from || !q.to || q.from <= q.to;
const refine = <T extends z.ZodType<{ from?: string | undefined; to?: string | undefined }>>(s: T) =>
  s.refine(rangeOk, { path: ["to"], message: "before_from" });

export const DailySalesQuery = refine(
  z.object({
    ...range,
    gst: z.enum(["true", "false"]).optional(),
    status: TripStatus.optional(),
  }),
);
export const MaterialSalesQuery = refine(z.object({ ...range, unit: UnitCode.default("brass") }));
export const DuesQuery = z.object({
  plant: z.uuid().optional(),
  party: z.uuid().optional(),
  as_of: z.iso.date().optional(),
});
export const BoulderStockQuery = refine(z.object({ ...range, material: z.uuid().optional() }));
export const FuelReportQuery = refine(z.object({ ...range }));
export const ExpensesQuery = refine(
  z.object({ ...range, category: z.string().trim().min(1).max(60).optional(), method: PayMethod.optional() }),
);
export const VehicleFreightQuery = refine(
  z.object({ ...range, vehicle: z.uuid().optional(), transporter: z.uuid().optional() }),
);
export const RoyaltyQuery = refine(z.object({ ...range }));

/** `plant` narrows to one of the member's plants; otherwise every plant they have (53). */
export function plantScope(member: Member, plant: string | undefined): string[] {
  if (plant && !member.plantIds.includes(plant)) throw new AppError("forbidden");
  return plant ? [plant] : member.plantIds;
}

/** SQL sums arrive as strings: a value past 2^53 is refused, never rounded (finding 13). */
const n = (v: unknown) => assertSafeInt(Number(v ?? 0), "aggregate");

/**
 * Material-Wise Sales vs Daily Sales Register (calc-posting.md "Reports"): material lines plus
 * billed freight, its GST and the royalty bill line make the trip totals. Both reports return
 * this bridge, and a gap is data damage, so it is reported, not hidden.
 */
function bridgeOf(x: {
  material: number;
  freight: number;
  freightTax: number;
  royalty: number;
  total: number;
}) {
  const bridged = safeSum([x.material, x.freight, x.freightTax, x.royalty]);
  return {
    material_total_paise: x.material,
    freight_paise: x.freight,
    freight_tax_paise: x.freightTax,
    royalty_paise: x.royalty,
    trip_total_paise: x.total,
    reconciled: bridged === x.total,
  };
}
const sumOf = (col: unknown) => sql<string>`coalesce(sum(${col}), 0)`;

/** Live, billable-or-not sales: not deleted, not cancelled or rejected. */
function liveTrips(accountId: string, plants: string[], from?: string, to?: string): SQL {
  const t = schema.trips;
  return and(
    eq(t.accountId, accountId),
    inArray(t.plantId, plants),
    isNull(t.deletedAt),
    notInArray(t.status, ["cancelled", "rejected"]),
    from ? gte(t.businessDate, from) : undefined,
    to ? lte(t.businessDate, to) : undefined,
  )!;
}

// ---------------------------------------------------------------- figures shared with the dashboard

/** Trips, brass sold and sales for a date range: the Daily Sales Register total and the dashboard tile. */
export async function salesFigures(tx: Tx, accountId: string, plants: string[], from: string, to: string) {
  const t = schema.trips;
  const [s] = await tx
    .select({ trips: sql<string>`count(*)`, taxable: sumOf(t.taxablePaise), total: sumOf(t.totalPaise) })
    .from(t)
    .where(liveTrips(accountId, plants, from, to));
  const [q] = await tx
    .select({
      brass: sumOf(schema.tripItems.qtyBrassMilli),
      ton: sumOf(schema.tripItems.qtyTonMilli),
      // What was actually typed per unit; qty_brass/ton_milli above convert every line to both units.
      enteredBrass: sumOf(
        sql`case when ${schema.tripItems.unit} = 'brass' then ${schema.tripItems.qtyMilli} end`,
      ),
      enteredTon: sumOf(
        sql`case when ${schema.tripItems.unit} = 'ton' then ${schema.tripItems.qtyMilli} end`,
      ),
      enteredCft: sumOf(
        sql`case when ${schema.tripItems.unit} = 'cft' then ${schema.tripItems.qtyMilli} end`,
      ),
    })
    .from(schema.tripItems)
    .innerJoin(t, eq(t.id, schema.tripItems.tripId))
    .where(and(liveTrips(accountId, plants, from, to), isNull(schema.tripItems.deletedAt)));
  return {
    trips: n(s!.trips),
    qty_brass_milli: n(q!.brass),
    qty_ton_milli: n(q!.ton),
    qty_entered_milli: { brass: n(q!.enteredBrass), ton: n(q!.enteredTon), cft: n(q!.enteredCft) },
    taxable_paise: n(s!.taxable),
    sales_paise: n(s!.total),
  };
}

export async function expenseFigures(tx: Tx, accountId: string, plants: string[], from: string, to: string) {
  const e = schema.expenses;
  const [r] = await tx
    .select({ total: sumOf(e.amountPaise) })
    .from(e)
    .where(
      and(
        eq(e.accountId, accountId),
        inArray(e.plantId, plants),
        isNull(e.deletedAt),
        gte(e.businessDate, from),
        lte(e.businessDate, to),
      ),
    );
  return n(r!.total);
}

/** Money received per method (payments in) over the range. */
export async function collectionFigures(
  tx: Tx,
  accountId: string,
  plants: string[],
  from: string,
  to: string,
) {
  const p = schema.payments;
  const rows = await tx
    .select({ method: p.method, total: sumOf(p.amountPaise) })
    .from(p)
    .where(
      and(
        eq(p.accountId, accountId),
        inArray(p.plantId, plants),
        isNull(p.deletedAt),
        eq(p.direction, "in"),
        gte(p.businessDate, from),
        lte(p.businessDate, to),
      ),
    )
    .groupBy(p.method);
  const by = (m: string) => n(rows.find((r) => r.method === m)?.total);
  return { cash_paise: by("cash"), upi_paise: by("upi"), other_paise: by("cheque") + by("bank") };
}

// ---------------------------------------------------------------- Daily Sales Register

export async function dailySales(db: Db, member: Member, q: z.infer<typeof DailySalesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const t = schema.trips;
  return withTenant(db, member.accountId, async (tx) => {
    const gstCol = schema.challanSeries.gst;
    const rows = await tx
      .select({
        id: t.id,
        business_date: t.businessDate,
        challan_no: t.challanNo,
        party_id: t.partyId,
        party_name: t.partyName,
        vehicle_reg: t.vehicleReg,
        status: t.status,
        gst: gstCol,
        taxable_paise: t.taxablePaise,
        cgst_paise: t.cgstPaise,
        sgst_paise: t.sgstPaise,
        igst_paise: t.igstPaise,
        total_paise: t.totalPaise,
        // the bridge to Material-Wise Sales: total = material lines + billed freight + its tax + royalty line
        material_total_paise: sql<string>`(select coalesce(sum(i.total_paise), 0) from trip_items i where i.trip_id = ${t.id} and i.deleted_at is null)`,
        freight_paise: sql<string>`case when ${t.freightBilled} then ${t.freightAmountPaise} else 0 end`,
        freight_tax_paise: sql<string>`${t.freightCgstPaise} + ${t.freightSgstPaise} + ${t.freightIgstPaise}`,
        royalty_paise: t.royaltyLinePaise,
        qty_brass_milli: sql<string>`(select coalesce(sum(i.qty_brass_milli), 0) from trip_items i where i.trip_id = ${t.id} and i.deleted_at is null)`,
      })
      .from(t)
      .innerJoin(schema.challanSeries, eq(schema.challanSeries.id, t.seriesId))
      .where(
        and(
          // an explicit status filter may ask for cancelled or rejected trips; otherwise they are not sales
          q.status
            ? and(
                eq(t.accountId, member.accountId),
                inArray(t.plantId, plants),
                isNull(t.deletedAt),
                eq(t.status, q.status),
                gte(t.businessDate, from),
                lte(t.businessDate, to),
              )
            : liveTrips(member.accountId, plants, from, to),
          q.gst ? eq(gstCol, q.gst === "true") : undefined,
        ),
      )
      .orderBy(asc(t.businessDate), asc(t.challanNo), asc(t.id));
    const out = rows.map((r) => ({
      ...r,
      qty_brass_milli: n(r.qty_brass_milli),
      material_total_paise: n(r.material_total_paise),
      freight_paise: n(r.freight_paise),
      freight_tax_paise: n(r.freight_tax_paise),
    }));
    const sum = (f: (r: (typeof out)[number]) => number) => safeSum(out.map(f));
    return {
      rows: out,
      totals: {
        trips: out.length,
        qty_brass_milli: sum((r) => r.qty_brass_milli),
        taxable_paise: sum((r) => r.taxable_paise),
        total_paise: sum((r) => r.total_paise),
        ...bridgeOf({
          material: sum((r) => r.material_total_paise),
          freight: sum((r) => r.freight_paise),
          freightTax: sum((r) => r.freight_tax_paise),
          royalty: sum((r) => r.royalty_paise),
          total: sum((r) => r.total_paise),
        }),
      },
    };
  });
}

// ---------------------------------------------------------------- Material-Wise Sales

export async function materialSales(db: Db, member: Member, q: z.infer<typeof MaterialSalesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const i = schema.tripItems;
  // every quantity is shown in ONE unit; each trip keeps its own tons-per-brass snapshot (47)
  const qty =
    q.unit === "ton" ? i.qtyTonMilli : q.unit === "cft" ? sql`${i.qtyBrassMilli} * 100` : i.qtyBrassMilli;
  return withTenant(db, member.accountId, async (tx) => {
    const rows = await tx
      .select({
        material_id: i.materialId,
        material_name: sql<string>`max(${i.materialName})`,
        qty_milli: sumOf(qty),
        taxable_paise: sumOf(i.taxablePaise),
        total_paise: sumOf(i.totalPaise),
        trips: sql<string>`count(distinct ${i.tripId})`,
      })
      .from(i)
      .innerJoin(schema.trips, eq(schema.trips.id, i.tripId))
      .where(and(liveTrips(member.accountId, plants, from, to), isNull(i.deletedAt)))
      .groupBy(i.materialId)
      .orderBy(asc(sql`max(${i.materialName})`), asc(i.materialId));
    const out = rows.map((r) => ({
      ...r,
      qty_milli: n(r.qty_milli),
      taxable_paise: n(r.taxable_paise),
      total_paise: n(r.total_paise),
      trips: n(r.trips),
    }));
    // Material lines alone leave out billed freight, its tax and the royalty bill line, which sit on
    // the trip, not on an item. The bridge adds them back to the Daily Sales Register total.
    const t = schema.trips;
    const [b] = await tx
      .select({
        freight: sumOf(sql`case when ${t.freightBilled} then ${t.freightAmountPaise} else 0 end`),
        freightTax: sumOf(sql`${t.freightCgstPaise} + ${t.freightSgstPaise} + ${t.freightIgstPaise}`),
        royalty: sumOf(t.royaltyLinePaise),
        total: sumOf(t.totalPaise),
      })
      .from(t)
      .where(liveTrips(member.accountId, plants, from, to));
    const material = safeSum(out.map((r) => r.total_paise));
    return {
      unit: q.unit,
      rows: out,
      totals: {
        qty_milli: safeSum(out.map((r) => r.qty_milli)),
        taxable_paise: safeSum(out.map((r) => r.taxable_paise)),
        total_paise: material,
      },
      bridge: bridgeOf({
        material,
        freight: n(b!.freight),
        freightTax: n(b!.freightTax),
        royalty: n(b!.royalty),
        total: n(b!.total),
      }),
    };
  });
}

// ---------------------------------------------------------------- Customer Dues & Ageing

export async function duesAgeing(db: Db, member: Member, q: z.infer<typeof DuesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const asOf = q.as_of ?? businessDateIST(new Date());
  return withTenant(db, member.accountId, async (tx) => {
    const posts = await ageingPostings(tx, { accountId: member.accountId, plants, asOf, partyId: q.party });
    const byParty = Map.groupBy(posts, (p) => p.partyId);
    const rows = [...byParty.entries()]
      .map(([partyId, list]) => {
        const a = fifoAgeing(list, asOf);
        return {
          party_id: partyId,
          party_name: list[0]!.name,
          balance_paise: a.balancePaise,
          buckets_paise: a.bucketsPaise,
          oldest_unpaid_date: a.oldestUnpaidDate,
          overdue_days: overdueDays(a, list[0]!.creditDays),
        };
      })
      .filter((r) => r.balance_paise !== 0)
      .sort(
        (x, y) =>
          y.overdue_days - x.overdue_days ||
          y.balance_paise - x.balance_paise ||
          (x.party_id < y.party_id ? -1 : 1),
      );
    return {
      as_of: asOf,
      bucket_labels: ["0-30", "31-60", "61-90", "91-180", "181-365", "365+"],
      rows,
      totals: {
        due_paise: rows.reduce((x, r) => x + Math.max(0, r.balance_paise), 0),
        advance_paise: rows.reduce((x, r) => x + Math.max(0, -r.balance_paise), 0),
      },
    };
  });
}

// ---------------------------------------------------------------- Diesel Report

/**
 * GET /v1/reports/fuel (Fuel & Boulder spec §6): per truck and machine for the dates, its litres,
 * amount, km or hours, km/L, L/hr, L/trip and cost per trip. Ratios are integers ×1000 and null
 * ("—") where there is no figure. Cancelled and deleted entries are left out; the totals row is the
 * dashboard's own query, so the two agree for the same plants and dates. Money viewers only.
 */
export async function fuelReportOf(db: Db, member: Member, q: z.infer<typeof FuelReportQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  return withTenant(db, member.accountId, async (tx) => {
    const r = await fuelReport(tx, { accountId: member.accountId, plantIds: plants, from, to });
    return {
      plant_ids: plants,
      from,
      to,
      rows: r.rows.map((x) => ({
        target_id: x.targetId,
        kind: x.kind,
        name: x.name,
        category: x.category,
        litres_milli: x.litresMilli,
        amount_paise: x.amountPaise,
        km: x.km,
        hours_tenth: x.hoursTenth,
        km_per_litre_milli: x.kmPerLitreMilli,
        litres_per_hour_milli: x.litresPerHourMilli,
        trips: x.trips,
        litres_per_trip_milli: x.litresPerTripMilli,
        cost_per_trip_paise: x.costPerTripPaise,
      })),
      totals: { litres_milli: r.litresMilli, amount_paise: r.amountPaise },
    };
  });
}

// ---------------------------------------------------------------- Boulder Intake & Stock Summary

/**
 * Boulder intake of a date range (spec §3.6, §6): live, active entries only. Entries without tons
 * (a Per Trip load of a truck with no estimate) are counted apart. One function for the report and
 * the dashboard, so their totals are the same.
 */
export async function boulderIntakeFigures(
  tx: Tx,
  accountId: string,
  plants: string[],
  from?: string,
  to?: string,
) {
  const b = schema.boulderEntries;
  const [row] = await tx
    .select({
      loads: sql<string>`count(*)`,
      tons: sumOf(b.tonsMilli),
      amount: sumOf(b.amountPaise),
      transport: sumOf(b.transportPaise),
      own_tons: sql<string>`coalesce(sum(case when ${b.supplierId} is null then ${b.tonsMilli} else 0 end), 0)`,
      unknown: sql<string>`count(*) filter (where ${b.tonsMilli} is null)`,
      missing_rate: sql<string>`count(*) filter (where ${b.pricingSource} = 'rate_missing')`,
    })
    .from(b)
    .where(
      and(
        eq(b.accountId, accountId),
        inArray(b.plantId, plants),
        isNull(b.deletedAt),
        eq(b.status, "active"),
        from ? gte(b.businessDate, from) : undefined,
        to ? lte(b.businessDate, to) : undefined,
      ),
    );
  return {
    loads: n(row!.loads),
    tons_milli: n(row!.tons),
    amount_paise: n(row!.amount),
    transport_paise: n(row!.transport),
    own_quarry_tons_milli: n(row!.own_tons),
    unknown_tons_loads: n(row!.unknown),
    rate_missing_loads: n(row!.missing_rate),
  };
}

export async function boulderStock(db: Db, member: Member, q: z.infer<typeof BoulderStockQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const sp = schema.stockPostings;
  return withTenant(db, member.accountId, async (tx) => {
    const intake = await boulderIntakeFigures(tx, member.accountId, plants, from, to);
    const t = schema.trips;
    const ti = schema.tripItems;
    const [dispatched] = await tx
      .select({ tons: sumOf(ti.qtyTonMilli) })
      .from(ti)
      .innerJoin(t, and(eq(t.accountId, ti.accountId), eq(t.id, ti.tripId)))
      .where(
        and(
          eq(t.accountId, member.accountId),
          inArray(t.plantId, plants),
          isNull(t.deletedAt),
          isNull(ti.deletedAt),
          notInArray(t.status, ["cancelled", "rejected"]),
          gte(t.businessDate, from),
          lte(t.businessDate, to),
        ),
      );
    const intakeTons = intake.tons_milli;
    const dispatchTons = n(dispatched!.tons);
    const before = (type?: string) =>
      sql`coalesce(sum(case when ${sp.businessDate} < ${from}${type ? sql` and ${sp.sourceType} = ${type}` : sql``} then ${sp.deltaBrassMilli} else 0 end), 0)`;
    const inRange = (type: string) =>
      sql`coalesce(sum(case when ${sp.sourceType} = ${type} and ${sp.businessDate} >= ${from}::date and ${sp.businessDate} <= ${to}::date then ${sp.deltaBrassMilli} else 0 end), 0)`;
    const stock = await tx
      .select({
        plant_id: sp.plantId,
        material_id: sp.materialId,
        material_name: sql<string>`max(${schema.materials.nameMr})`,
        opening: sql<string>`${before()}`,
        opening_stock: inRange("opening"),
        produced: sql<string>`${inRange("produced_est")} + ${inRange("produced")}`,
        sold: inRange("sold"),
        adjusted: inRange("adjustment"),
        closing: sql<string>`coalesce(sum(case when ${sp.businessDate} <= ${to}::date then ${sp.deltaBrassMilli} else 0 end), 0)`,
      })
      .from(sp)
      .innerJoin(schema.materials, eq(schema.materials.id, sp.materialId))
      .where(
        and(
          eq(sp.accountId, member.accountId),
          inArray(sp.plantId, plants),
          isNull(sp.deletedAt),
          q.material ? eq(sp.materialId, q.material) : undefined,
        ),
      )
      .groupBy(sp.plantId, sp.materialId)
      .orderBy(asc(sp.plantId), asc(sql`max(${schema.materials.nameMr})`), asc(sp.materialId));
    return {
      intake: {
        loads: intake.loads,
        tons_milli: intake.tons_milli,
        amount_paise: intake.amount_paise,
        transport_paise: intake.transport_paise,
        own_quarry_tons_milli: intake.own_quarry_tons_milli,
        rate_missing_loads: intake.rate_missing_loads,
      },
      // "Intake vs Dispatch" (not yield: stockpiles are ignored; true yield waits for production
      // entry). Loads without tons are left out of intake and shown as a count beside the figure.
      intake_vs_dispatch: {
        intake_tons_milli: intakeTons,
        dispatch_tons_milli: dispatchTons,
        ratio_bp: intakeTons > 0 ? roundDiv(dispatchTons * 10_000, intakeTons) : null,
        unknown_tons_loads: intake.unknown_tons_loads,
      },
      stock: stock.map((s) => ({
        plant_id: s.plant_id,
        material_id: s.material_id,
        material_name: s.material_name,
        opening_brass_milli: n(s.opening),
        opening_stock_brass_milli: n(s.opening_stock),
        produced_est_brass_milli: n(s.produced),
        sold_brass_milli: -n(s.sold),
        adjusted_brass_milli: n(s.adjusted),
        closing_brass_milli: n(s.closing),
      })),
    };
  });
}

// ---------------------------------------------------------------- Expenses by Category

export async function expensesReport(db: Db, member: Member, q: z.infer<typeof ExpensesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const e = schema.expenses;
  return withTenant(db, member.accountId, async (tx) => {
    const rows = await tx
      .select({ category: e.category, count: sql<string>`count(*)`, total: sumOf(e.amountPaise) })
      .from(e)
      .where(
        and(
          eq(e.accountId, member.accountId),
          inArray(e.plantId, plants),
          isNull(e.deletedAt),
          gte(e.businessDate, from),
          lte(e.businessDate, to),
          q.category ? eq(e.category, q.category) : undefined,
          q.method ? eq(e.method, q.method) : undefined,
        ),
      )
      .groupBy(e.category)
      .orderBy(asc(e.category));
    const out = rows.map((r) => ({ category: r.category, count: n(r.count), total_paise: n(r.total) }));
    return { rows: out, totals: { total_paise: out.reduce((x, r) => x + r.total_paise, 0) } };
  });
}

// ---------------------------------------------------------------- Vehicle Trips & Freight

export async function vehicleFreight(db: Db, member: Member, q: z.infer<typeof VehicleFreightQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const t = schema.trips;
  return withTenant(db, member.accountId, async (tx) => {
    const where = and(
      liveTrips(member.accountId, plants, from, to),
      q.vehicle ? eq(t.vehicleId, q.vehicle) : undefined,
      q.transporter ? eq(t.transporterId, q.transporter) : undefined,
    );
    const vehicles = await tx
      .select({
        vehicle_id: t.vehicleId,
        vehicle_reg: t.vehicleReg,
        trips: sql<string>`count(*)`,
        freight_paise: sumOf(t.freightAmountPaise),
      })
      .from(t)
      .where(where)
      .groupBy(t.vehicleId, t.vehicleReg)
      .orderBy(asc(t.vehicleReg));
    const payees = await tx
      .select({
        payee: t.freightPayee,
        transporter_id: t.transporterId,
        trips: sql<string>`count(*)`,
        freight_paise: sumOf(t.freightAmountPaise),
      })
      .from(t)
      .where(and(where, sql`${t.freightAmountPaise} > 0`))
      .groupBy(t.freightPayee, t.transporterId)
      .orderBy(asc(t.freightPayee), asc(t.transporterId));
    return {
      vehicles: vehicles.map((v) => ({ ...v, trips: n(v.trips), freight_paise: n(v.freight_paise) })),
      freight_by_payee: payees.map((v) => ({ ...v, trips: n(v.trips), freight_paise: n(v.freight_paise) })),
    };
  });
}

// ---------------------------------------------------------------- Internal Royalty Register

/** Σ purchased brass − Σ passes brass, per plant (calc-posting.md "Royalty balance"). */
export async function royaltyBalances(tx: Tx, accountId: string, plants: string[]) {
  const rp = schema.royaltyPurchases;
  const ps = schema.royaltyPasses;
  const bought = await tx
    .select({ plant_id: rp.plantId, brass: sumOf(rp.brassMilli) })
    .from(rp)
    .where(and(eq(rp.accountId, accountId), inArray(rp.plantId, plants), isNull(rp.deletedAt)))
    .groupBy(rp.plantId);
  const used = await tx
    .select({ plant_id: ps.plantId, brass: sumOf(ps.brassMilli) })
    .from(ps)
    .where(and(eq(ps.accountId, accountId), inArray(ps.plantId, plants), isNull(ps.deletedAt)))
    .groupBy(ps.plantId);
  return new Map(
    plants.map((p) => {
      const purchased = n(bought.find((b) => b.plant_id === p)?.brass);
      const passes = n(used.find((u) => u.plant_id === p)?.brass);
      return [
        p,
        {
          purchased_brass_milli: purchased,
          passes_brass_milli: passes,
          balance_brass_milli: purchased - passes,
        },
      ];
    }),
  );
}

export async function royaltyRegister(db: Db, member: Member, q: z.infer<typeof RoyaltyQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const { from, to } = reportRange(member, q);
  const rp = schema.royaltyPurchases;
  const ps = schema.royaltyPasses;
  const t = schema.trips;
  return withTenant(db, member.accountId, async (tx) => {
    const purchases = await tx
      .select({
        id: rp.id,
        plant_id: rp.plantId,
        business_date: rp.businessDate,
        brass_milli: rp.brassMilli,
        amount_paise: rp.amountPaise,
        reference: rp.reference,
      })
      .from(rp)
      .where(
        and(
          eq(rp.accountId, member.accountId),
          inArray(rp.plantId, plants),
          isNull(rp.deletedAt),
          gte(rp.businessDate, from),
          lte(rp.businessDate, to),
        ),
      )
      .orderBy(asc(rp.businessDate), asc(rp.id));
    const passes = await tx
      .select({
        id: ps.id,
        plant_id: ps.plantId,
        pass_no: ps.passNo,
        brass_milli: ps.brassMilli,
        issued_at: ps.issuedAt,
      })
      .from(ps)
      .where(
        and(
          eq(ps.accountId, member.accountId),
          inArray(ps.plantId, plants),
          isNull(ps.deletedAt),
          // the pass's own issue time (typed or read from the QR), else when it was entered, on IST
          // business days: from 00:00 IST of `from` up to 00:00 IST of the day after `to`
          sql`coalesce(${ps.issuedAt}, ${ps.createdAt}) >= (${from}::date::timestamp at time zone ${BUSINESS_TZ})`,
          sql`coalesce(${ps.issuedAt}, ${ps.createdAt}) < ((${to}::date + 1)::timestamp at time zone ${BUSINESS_TZ})`,
        ),
      )
      .orderBy(asc(ps.passNo));
    // Trips without a pass exist only on per-trip plants; in bulk mode there is no pass field (40).
    const perTrip = await tx
      .select({ plantId: schema.plantSettings.plantId })
      .from(schema.plantSettings)
      .where(
        and(
          eq(schema.plantSettings.accountId, member.accountId),
          inArray(schema.plantSettings.plantId, plants),
          eq(schema.plantSettings.royaltyMode, "per_trip"),
        ),
      );
    let tripsWithoutPass: number | null = null;
    if (perTrip.length > 0) {
      const [r] = await tx
        .select({ c: sql<string>`count(*)` })
        .from(t)
        .where(
          and(
            liveTrips(
              member.accountId,
              perTrip.map((p) => p.plantId),
              from,
              to,
            ),
            isNull(t.royaltyPassId),
          ),
        );
      tripsWithoutPass = n(r!.c);
    }
    const balances = await royaltyBalances(tx, member.accountId, plants);
    return {
      balances: [...balances.entries()].map(([plant_id, b]) => ({ plant_id, ...b })),
      purchases,
      passes,
      trips_without_pass: tripsWithoutPass,
    };
  });
}
