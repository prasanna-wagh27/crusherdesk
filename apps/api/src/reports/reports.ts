import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  fifoAgeing,
  overdueDays,
  PayMethod,
  TripStatus,
  UnitCode,
} from "@crusherdesk/shared";
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { assertMoneyViewer } from "../cash/ledger.ts";
import type { Member } from "../member.ts";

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

const n = (v: unknown) => Number(v ?? 0);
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
    .select({ brass: sumOf(schema.tripItems.qtyBrassMilli) })
    .from(schema.tripItems)
    .innerJoin(t, eq(t.id, schema.tripItems.tripId))
    .where(and(liveTrips(accountId, plants, from, to), isNull(schema.tripItems.deletedAt)));
  return {
    trips: n(s!.trips),
    qty_brass_milli: n(q!.brass),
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
                q.from ? gte(t.businessDate, q.from) : undefined,
                q.to ? lte(t.businessDate, q.to) : undefined,
              )
            : liveTrips(member.accountId, plants, q.from, q.to),
          q.gst ? eq(gstCol, q.gst === "true") : undefined,
        ),
      )
      .orderBy(asc(t.businessDate), asc(t.challanNo), asc(t.id));
    const out = rows.map((r) => ({ ...r, qty_brass_milli: n(r.qty_brass_milli) }));
    const sum = (f: (r: (typeof out)[number]) => number) => out.reduce((x, r) => x + f(r), 0);
    return {
      rows: out,
      totals: {
        trips: out.length,
        qty_brass_milli: sum((r) => r.qty_brass_milli),
        taxable_paise: sum((r) => r.taxable_paise),
        total_paise: sum((r) => r.total_paise),
      },
    };
  });
}

// ---------------------------------------------------------------- Material-Wise Sales

export async function materialSales(db: Db, member: Member, q: z.infer<typeof MaterialSalesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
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
      .where(and(liveTrips(member.accountId, plants, q.from, q.to), isNull(i.deletedAt)))
      .groupBy(i.materialId)
      .orderBy(asc(sql`max(${i.materialName})`), asc(i.materialId));
    const out = rows.map((r) => ({
      ...r,
      qty_milli: n(r.qty_milli),
      taxable_paise: n(r.taxable_paise),
      total_paise: n(r.total_paise),
      trips: n(r.trips),
    }));
    return {
      unit: q.unit,
      rows: out,
      totals: {
        qty_milli: out.reduce((x, r) => x + r.qty_milli, 0),
        taxable_paise: out.reduce((x, r) => x + r.taxable_paise, 0),
        total_paise: out.reduce((x, r) => x + r.total_paise, 0),
      },
    };
  });
}

// ---------------------------------------------------------------- Customer Dues & Ageing

export async function duesAgeing(db: Db, member: Member, q: z.infer<typeof DuesQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const asOf = q.as_of ?? businessDateIST(new Date());
  const pp = schema.partyPostings;
  return withTenant(db, member.accountId, async (tx) => {
    const posts = await tx
      .select({
        partyId: pp.partyId,
        name: schema.parties.name,
        creditDays: schema.parties.creditDays,
        businessDate: pp.businessDate,
        debitPaise: pp.debitPaise,
        creditPaise: pp.creditPaise,
      })
      .from(pp)
      .innerJoin(schema.parties, eq(schema.parties.id, pp.partyId))
      .where(
        and(
          eq(pp.accountId, member.accountId),
          eq(schema.parties.type, "customer"),
          isNull(schema.parties.deletedAt),
          sql`(${pp.plantId} is null or ${inArray(pp.plantId, plants)})`,
          lte(pp.businessDate, asOf),
          q.party ? eq(pp.partyId, q.party) : undefined,
        ),
      )
      .orderBy(asc(pp.businessDate), asc(pp.serverSeq));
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

// ---------------------------------------------------------------- Boulder Intake & Stock Summary

export async function boulderStock(db: Db, member: Member, q: z.infer<typeof BoulderStockQuery>) {
  assertMoneyViewer(member);
  const plants = plantScope(member, q.plant);
  const b = schema.boulderEntries;
  const sp = schema.stockPostings;
  return withTenant(db, member.accountId, async (tx) => {
    const [intake] = await tx
      .select({ loads: sql<string>`count(*)`, tons: sumOf(b.tonsMilli), amount: sumOf(b.amountPaise) })
      .from(b)
      .where(
        and(
          eq(b.accountId, member.accountId),
          inArray(b.plantId, plants),
          isNull(b.deletedAt),
          q.from ? gte(b.businessDate, q.from) : undefined,
          q.to ? lte(b.businessDate, q.to) : undefined,
        ),
      );
    const before = (type?: string) =>
      q.from
        ? sql`coalesce(sum(case when ${sp.businessDate} < ${q.from}${type ? sql` and ${sp.sourceType} = ${type}` : sql``} then ${sp.deltaBrassMilli} else 0 end), 0)`
        : sql`0`;
    const inRange = (type: string) =>
      sql`coalesce(sum(case when ${sp.sourceType} = ${type} and (${q.from ?? null}::date is null or ${sp.businessDate} >= ${q.from ?? null}::date) and (${q.to ?? null}::date is null or ${sp.businessDate} <= ${q.to ?? null}::date) then ${sp.deltaBrassMilli} else 0 end), 0)`;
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
        closing: sql<string>`coalesce(sum(case when ${q.to ?? null}::date is null or ${sp.businessDate} <= ${q.to ?? null}::date then ${sp.deltaBrassMilli} else 0 end), 0)`,
      })
      .from(sp)
      .innerJoin(schema.materials, eq(schema.materials.id, sp.materialId))
      .where(
        and(
          eq(sp.accountId, member.accountId),
          inArray(sp.plantId, plants),
          q.material ? eq(sp.materialId, q.material) : undefined,
        ),
      )
      .groupBy(sp.plantId, sp.materialId)
      .orderBy(asc(sp.plantId), asc(sql`max(${schema.materials.nameMr})`), asc(sp.materialId));
    return {
      intake: { loads: n(intake!.loads), tons_milli: n(intake!.tons), amount_paise: n(intake!.amount) },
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
          q.from ? gte(e.businessDate, q.from) : undefined,
          q.to ? lte(e.businessDate, q.to) : undefined,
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
  const t = schema.trips;
  return withTenant(db, member.accountId, async (tx) => {
    const where = and(
      liveTrips(member.accountId, plants, q.from, q.to),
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
          q.from ? gte(rp.businessDate, q.from) : undefined,
          q.to ? lte(rp.businessDate, q.to) : undefined,
        ),
      )
      .orderBy(asc(rp.businessDate), asc(rp.id));
    const passes = await tx
      .select({ id: ps.id, plant_id: ps.plantId, pass_no: ps.passNo, brass_milli: ps.brassMilli })
      .from(ps)
      .where(
        and(
          eq(ps.accountId, member.accountId),
          inArray(ps.plantId, plants),
          isNull(ps.deletedAt),
          q.from ? sql`${ps.createdAt} >= ${q.from}::date` : undefined,
          q.to ? sql`${ps.createdAt} < (${q.to}::date + 1)` : undefined,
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
              q.from,
              q.to,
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
