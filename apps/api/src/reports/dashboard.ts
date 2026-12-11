import { ageingPostings, type Db, fuelLitresTotal, schema, type Tx, withTenant } from "@crusherdesk/db";
import { AppError, addDays, businessDateIST, fifoAgeing, overdueDays } from "@crusherdesk/shared";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { assertDashboardViewer } from "./access.ts";
import { attentionCount } from "./attention.ts";
import {
  boulderIntakeFigures,
  collectionFigures,
  expenseFigures,
  royaltyBalances,
  salesFigures,
} from "./reports.ts";

export const DashboardQuery = z.object({
  /** One plant id, or `all` = every plant the member has (53). */
  plant: z.union([z.uuid(), z.literal("all")]).default("all"),
  date: z.iso.date().optional(),
});

const n = (v: unknown) => Number(v ?? 0);

/** Days back that an unclosed day is still reported on the dashboard. */
const OPEN_DAYS_LOOKBACK = 7;

/** Customers with the longest-overdue dues, ageing from FIFO. */
async function topOverdue(tx: Tx, member: Member, plants: string[], asOf: string) {
  const posts = await ageingPostings(tx, { accountId: member.accountId, plants, asOf });
  const rows = [...Map.groupBy(posts, (p) => p.partyId).entries()].map(([partyId, list]) => {
    const a = fifoAgeing(list, asOf);
    return {
      party_id: partyId,
      party_name: list[0]!.name,
      balance_paise: a.balancePaise,
      overdue_days: overdueDays(a, list[0]!.creditDays),
    };
  });
  const owing = rows.filter((r) => r.balance_paise > 0);
  return {
    udhari_paise: owing.reduce((x, r) => x + r.balance_paise, 0),
    top_overdue: owing
      .sort(
        (a, b) =>
          b.overdue_days - a.overdue_days ||
          b.balance_paise - a.balance_paise ||
          (a.party_id < b.party_id ? -1 : 1),
      )
      .slice(0, 5),
  };
}

/** Per material and plant: stock on hand, and a low-stock alert only where a yield makes stock meaningful (46). */
async function stockStatus(tx: Tx, member: Member, plants: string[], asOf: string) {
  const sp = schema.stockPostings;
  const m = schema.materials;
  const rows = await tx
    .select({
      plantId: sp.plantId,
      materialId: sp.materialId,
      name: m.nameMr,
      yieldBp: m.yieldBp,
      lowStock: m.lowStockMilli,
      stock: sql<string>`coalesce(sum(${sp.deltaBrassMilli}), 0)`,
    })
    .from(sp)
    .innerJoin(m, eq(m.id, sp.materialId))
    .where(
      and(
        eq(sp.accountId, member.accountId),
        inArray(sp.plantId, plants),
        lte(sp.businessDate, asOf),
        isNull(sp.deletedAt),
        isNull(m.deletedAt),
        eq(m.active, true),
      ),
    )
    .groupBy(sp.plantId, sp.materialId, m.nameMr, m.yieldBp, m.lowStockMilli);
  return rows.map((r) => ({
    plant_id: r.plantId,
    material_id: r.materialId,
    material_name: r.name,
    stock_brass_milli: n(r.stock),
    // No yield factor: stock only moves on opening, sales and adjustments, so a low-stock alert would mislead.
    low: r.yieldBp === null || r.lowStock === null ? false : n(r.stock) < r.lowStock,
    alert_enabled: r.yieldBp !== null && r.lowStock !== null,
  }));
}

/** Days with trips or cash that nobody closed (35): a day that is open stays open, and it is shown. */
async function unclosedDays(tx: Tx, member: Member, plants: string[], date: string) {
  const from = addDays(date, -OPEN_DAYS_LOOKBACK);
  const to = addDays(date, -1);
  const active = await tx.execute<{ plant_id: string; business_date: string }>(sql`
    select distinct plant_id, business_date::text as business_date from (
      select plant_id, business_date from trips
        where account_id = ${member.accountId} and deleted_at is null and status not in ('cancelled','rejected')
        and plant_id in (${sql.join(
          plants.map((p) => sql`${p}::uuid`),
          sql`, `,
        )}) and business_date between ${from}::date and ${to}::date
      union all
      select plant_id, business_date from cash_postings
        where account_id = ${member.accountId} and deleted_at is null
        and plant_id in (${sql.join(
          plants.map((p) => sql`${p}::uuid`),
          sql`, `,
        )}) and business_date between ${from}::date and ${to}::date
    ) x`);
  if (active.rows.length === 0) return [];
  const dc = schema.dayClosings;
  const closed = await tx
    .select({ plantId: dc.plantId, businessDate: dc.businessDate })
    .from(dc)
    .where(
      and(
        eq(dc.accountId, member.accountId),
        inArray(dc.plantId, plants),
        gte(dc.businessDate, from),
        lte(dc.businessDate, to),
        isNull(dc.reopenedAt),
      ),
    );
  const done = new Set(closed.map((c) => `${c.plantId}|${c.businessDate}`));
  return active.rows
    .filter((r) => !done.has(`${r.plant_id}|${r.business_date}`))
    .map((r) => ({ plant_id: r.plant_id, business_date: r.business_date }))
    .sort((a, b) => (a.business_date + a.plant_id).localeCompare(b.business_date + b.plant_id));
}

/**
 * GET /v1/dashboard?plant=<id|all>&date=. `all` means the member's own plants, so a partner
 * restricted to plant B sees only plant B (53). Every figure comes from the same functions as the
 * matching report, so report totals equal the dashboard for the same date and plant.
 */
export async function dashboard(db: Db, member: Member, q: z.infer<typeof DashboardQuery>) {
  assertDashboardViewer(member);
  if (q.plant !== "all" && !member.plantIds.includes(q.plant)) throw new AppError("forbidden");
  const plants = q.plant === "all" ? member.plantIds : [q.plant];
  const today = businessDateIST(new Date());
  const date = q.date ?? today;
  return withTenant(db, member.accountId, async (tx) => {
    const sales = await salesFigures(tx, member.accountId, plants, date, date);
    const collections = await collectionFigures(tx, member.accountId, plants, date, date);
    const expenses = await expenseFigures(tx, member.accountId, plants, date, date);
    const dues = await topOverdue(tx, member, plants, date);
    const stock = await stockStatus(tx, member, plants, date);

    const settings = await tx
      .select({
        plantId: schema.plantSettings.plantId,
        mode: schema.plantSettings.royaltyMode,
        threshold: schema.plantSettings.lowRoyaltyAlertMilli,
        boulder: schema.plantSettings.boulderIntake,
      })
      .from(schema.plantSettings)
      .where(
        and(
          eq(schema.plantSettings.accountId, member.accountId),
          inArray(schema.plantSettings.plantId, plants),
        ),
      );
    const settingsBoulder = settings.map((s) => ({ plantId: s.plantId, on: s.boulder }));
    const balances = await royaltyBalances(tx, member.accountId, plants);
    const royalty = settings
      .filter((s) => s.mode !== "off")
      .map((s) => {
        const b = balances.get(s.plantId)!;
        return {
          plant_id: s.plantId,
          balance_brass_milli: b.balance_brass_milli,
          threshold_brass_milli: s.threshold,
          low: s.threshold !== null && b.balance_brass_milli < s.threshold,
        };
      });

    const dc = schema.dayClosings;
    const closings = await tx
      .select()
      .from(dc)
      .where(and(eq(dc.accountId, member.accountId), inArray(dc.plantId, plants), eq(dc.businessDate, date)));
    const closingByPlant = new Map(closings.filter((c) => c.reopenedAt === null).map((c) => [c.plantId, c]));
    const days = plants.map((plant_id) => {
      const c = closingByPlant.get(plant_id);
      return {
        plant_id,
        closed: c !== undefined,
        difference_paise: c?.differencePaise ?? null,
        difference_reason: c?.differenceReason ?? null,
      };
    });
    const open = await unclosedDays(tx, member, plants, date);
    // Today's boulder loads and tons, only where boulder intake is on (the same figures as the report).
    const intakePlants = settingsBoulder.filter((s) => s.on).map((s) => s.plantId);
    const boulder = intakePlants.length
      ? await boulderIntakeFigures(tx, member.accountId, intakePlants, date, date)
      : null;

    return {
      plant: q.plant,
      plant_ids: plants,
      date,
      ...sales,
      ...collections,
      expenses_paise: expenses,
      udhari_paise: dues.udhari_paise,
      top_overdue: dues.top_overdue,
      royalty,
      stock,
      alerts: [
        ...royalty.filter((r) => r.low).map((r) => ({ type: "low_royalty", plant_id: r.plant_id })),
        ...stock
          .filter((s) => s.low)
          .map((s) => ({ type: "low_stock", plant_id: s.plant_id, material_id: s.material_id })),
      ],
      days,
      day_not_closed: open.length > 0,
      unclosed_days: open,
      boulder_loads: boulder?.loads ?? null,
      boulder_tons_milli: boulder?.tons_milli ?? null,
      // Today's diesel: litres only, from the same query as the Diesel Report's totals (no amount here).
      diesel_litres_milli: await fuelLitresTotal(tx, {
        accountId: member.accountId,
        plantIds: plants,
        from: date,
        to: date,
      }),
      attention_count: await attentionCount(tx, member, plants, date),
    };
  });
}
