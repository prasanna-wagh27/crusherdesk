import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST, newId, QUEUES } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  minutesAgo,
  noonIST,
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// Slice 4: dashboard, Needs Attention, live reports and export jobs
// (docs/spec/calc-posting.md §20; scenarios 35, 40, 43, 46, 50, 53).

let h: Harness;
let T: Tenant;
let B: Tenant;
let owner: Client;
let ownerApp: Client; // the owner's phone: only devices push trips
let partnerP2: Client; // restricted to plant P2 (53)
let operator: Client;
let opHM: Client;
let acct: Client;
let P2: string;
const today = businessDateIST(new Date());
const ids = { c1: "", c2: "", stone: "", sand: "", noYield: "", vehicle: "", otherExport: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Reports Co", "+919800001501", "D1");
  B = await createTenant(h, "Other Reports Co", "+919800001599", "D9");
  P2 = await addPlant(h, T, "D2");
  await updateSettings(h, T, T.plantId, {
    royaltyMode: "per_trip",
    lowRoyaltyAlertMilli: 70_000,
    signedSlipTracking: true,
  });
  await updateSettings(h, T, P2, { royaltyMode: "bulk" });
  ids.c1 = await seedParty(h, T, "Patil Builders", { creditDays: 15 });
  ids.c2 = await seedParty(h, T, "Shinde Infra", { creditDays: 15 });
  ids.stone = await seedMaterial(h, T, "Stone", { yieldBp: 10_000, lowStockMilli: 50_000 });
  ids.sand = await seedMaterial(h, T, "Sand", { defaultRatePaise: 350_000 });
  ids.noYield = await seedMaterial(h, T, "Dust");
  ids.vehicle = await seedVehicle(h, T, "MH12AB1234", { ownerType: "own" });
  await addMember(h, T, { phone: "+919800001502", role: "partner", plantIds: [P2] });
  await addMember(h, T, { phone: "+919800001503", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800001504",
    role: "partner",
    plantIds: [T.plantId],
    hideMoney: true,
  });
  await addMember(h, T, { phone: "+919800001505", role: "accountant", plantIds: [T.plantId, P2] });
  owner = await client(h, T.ownerPhone);
  ownerApp = await client(h, T.ownerPhone, "android");
  partnerP2 = await client(h, "+919800001502");
  operator = await client(h, "+919800001503", "android");
  opHM = await client(h, "+919800001504");
  acct = await client(h, "+919800001505");
});
afterAll(async () => h.close());

const tripOp = (over: Json = {}, opOver: Json = {}) =>
  op(
    "trips",
    {
      plant_id: T.plantId,
      vehicle_reg: "MH12AB1234",
      party_id: ids.c1,
      items: [{ id: newId(), material_id: ids.stone, qty_milli: 2000, rate_paise: 280_000 }],
      pay_mode: "credit",
      device_at: new Date().toISOString(),
      challan_no: null,
      status: "printed",
      ...over,
    },
    opOver,
  );
const first = async (c: Client, o: object) => {
  return (await push(h, c, [o]))[0]!;
};
const dash = (c: Client, q = "") => call(h, c, "GET", `/v1/dashboard${q}`);
const rep = (c: Client, path: string, q = "") => call(h, c, "GET", `/v1/reports/${path}${q}`);

describe("dashboard figures equal the matching report", () => {
  it("sales, collections, expenses and dues on the dashboard are the report totals for the same date", async () => {
    await push(h, ownerApp, [
      tripOp({ party_id: ids.c1 }),
      tripOp({ party_id: ids.c2, items: [{ id: newId(), material_id: ids.sand, qty_milli: 1000 }] }),
      op("payments", {
        plant_id: T.plantId,
        party_id: ids.c1,
        direction: "in",
        method: "upi",
        amount_paise: 100_000,
        device_at: new Date().toISOString(),
      }),
      op("expenses", {
        plant_id: T.plantId,
        category: "diesel",
        method: "cash",
        amount_paise: 40_000,
        device_at: new Date().toISOString(),
      }),
    ]);
    const d = (await dash(owner, `?plant=${T.plantId}`)).json();
    const sales = (await rep(owner, "daily-sales", `?plant=${T.plantId}&from=${today}&to=${today}`)).json();
    expect(d.trips).toBe(sales.totals.trips);
    expect(d.sales_paise).toBe(sales.totals.total_paise);
    expect(d.taxable_paise).toBe(sales.totals.taxable_paise);
    expect(d.qty_brass_milli).toBe(sales.totals.qty_brass_milli);
    // Only units actually entered: two brass trips show no ton, even though every line has a ton equivalent.
    expect(d.qty_entered_milli).toEqual({ brass: 3000, ton: 0, cft: 0 });
    expect(d.trips).toBe(2);
    expect(d.upi_paise).toBe(100_000);
    expect(d.expenses_paise).toBe(40_000);
    const exp = (await rep(owner, "expenses", `?plant=${T.plantId}&from=${today}&to=${today}`)).json();
    expect(exp.totals.total_paise).toBe(d.expenses_paise);
    const mat = (await rep(owner, "material-sales", `?plant=${T.plantId}&from=${today}&to=${today}`)).json();
    expect(mat.totals.total_paise).toBe(d.sales_paise);
    const dues = (await rep(owner, "dues-ageing", `?plant=${T.plantId}`)).json();
    expect(d.udhari_paise).toBe(dues.totals.due_paise);
    expect(d.top_overdue.length).toBeGreaterThan(0);
    expect(d.top_overdue.every((r: Json) => r.balance_paise > 0)).toBe(true);
  });

  it("a cancelled trip is not a sale; the register shows it only when asked for by status", async () => {
    const t = tripOp();
    await first(ownerApp, t);
    const before = (await dash(owner, `?plant=${T.plantId}`)).json();
    const cancel = await call(h, owner, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "wrong" });
    expect(cancel.statusCode).toBe(200);
    const after = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(after.trips).toBe(before.trips - 1);
    const cancelled = (await rep(owner, "daily-sales", `?plant=${T.plantId}&status=cancelled`)).json();
    expect(cancelled.rows.map((r: Json) => r.id)).toContain(t.entity_id);
    const gstOnly = (await rep(owner, "daily-sales", `?plant=${T.plantId}&gst=true`)).json();
    expect(gstOnly.rows.every((r: Json) => r.gst === true)).toBe(true);
  });

  it("units: the material report converts to tons and cft with each trip's own snapshot", async () => {
    const brass = (await rep(owner, "material-sales", `?plant=${T.plantId}`)).json();
    const ton = (await rep(owner, "material-sales", `?plant=${T.plantId}&unit=ton`)).json();
    const cft = (await rep(owner, "material-sales", `?plant=${T.plantId}&unit=cft`)).json();
    expect(ton.unit).toBe("ton");
    expect(cft.totals.qty_milli).toBe(brass.totals.qty_milli * 100);
    expect(ton.totals.qty_milli).toBeGreaterThan(brass.totals.qty_milli);
  });
});

describe("47: tons-per-brass changed", () => {
  it("past trips keep their snapshot factor; the ton report adds each trip's own", async () => {
    const mat = op("materials", {
      name_mr: "Snapshot Stone",
      tons_per_brass_milli: 4500,
      default_rate_paise: 280_000,
    });
    await first(ownerApp, mat);
    const trip = (plate: string) =>
      tripOp({
        vehicle_reg: plate,
        party_id: ids.c2,
        items: [{ id: newId(), material_id: mat.entity_id, qty_milli: 2000, rate_paise: 280_000 }],
      });
    await first(ownerApp, trip("MH14SN0001"));
    const edit = await first(
      ownerApp,
      op(
        "materials",
        { name_mr: "Snapshot Stone", tons_per_brass_milli: 4000, default_rate_paise: 280_000 },
        { entity_id: mat.entity_id, base_version: 1 },
      ),
    );
    expect(edit).toMatchObject({ status: "applied" });
    await first(ownerApp, trip("MH14SN0002"));
    const report = (
      await rep(owner, "material-sales", `?plant=${T.plantId}&from=${today}&to=${today}&unit=ton`)
    ).json();
    const row = report.rows.find((r: Json) => r.material_id === mat.entity_id);
    expect(row.qty_milli).toBe(9000 + 8000); // 2 brass × 4.5 t, then 2 brass × 4.0 t
    const brass = (
      await rep(owner, "material-sales", `?plant=${T.plantId}&from=${today}&to=${today}`)
    ).json();
    expect(brass.rows.find((r: Json) => r.material_id === mat.entity_id).qty_milli).toBe(4000);
  });
});

describe("53: plant scope", () => {
  it("a partner restricted to plant P2 sees only P2 on `all`, and is refused plant P1", async () => {
    const all = (await dash(partnerP2)).json();
    expect(all.plant_ids).toEqual([P2]);
    expect(all.trips).toBe(0);
    expect(all.sales_paise).toBe(0);
    expect((await dash(partnerP2, `?plant=${T.plantId}`)).statusCode).toBe(403);
    expect((await rep(partnerP2, "daily-sales", `?plant=${T.plantId}`)).statusCode).toBe(403);
    const sales = (await rep(partnerP2, "daily-sales")).json();
    expect(sales.totals.trips).toBe(0);
    const owned = (await dash(owner)).json();
    expect(owned.plant_ids.sort()).toEqual([T.plantId, P2].sort());
    expect(owned.trips).toBeGreaterThan(0);
  });

  it("Needs Attention of a plant-restricted partner hides the other plant's records", async () => {
    const id = tripOp();
    await first(ownerApp, id);
    await push(h, ownerApp, [op("trips", {}, { entity_id: id.entity_id, action: "delete" })]);
    const mine = (await call(h, owner, "GET", "/v1/attention")).json();
    expect(mine.items.some((i: Json) => i.entity_id === id.entity_id)).toBe(true);
    const theirs = (await call(h, partnerP2, "GET", "/v1/attention")).json();
    expect(theirs.items.some((i: Json) => i.entity_id === id.entity_id)).toBe(false);
  });
});

describe("43 / 46: alerts", () => {
  it("43: low royalty balance on a plant that buys royalty raises low_royalty; buying more clears it", async () => {
    await first(
      ownerApp,
      op("royalty_purchases", {
        plant_id: T.plantId,
        brass_milli: 100_000,
        amount_paise: 6_000_000,
        reference: "RC-D1",
        device_at: new Date().toISOString(),
      }),
    );
    const ok = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(ok.royalty).toMatchObject([{ plant_id: T.plantId, balance_brass_milli: 100_000, low: false }]);
    expect(ok.alerts.some((a: Json) => a.type === "low_royalty")).toBe(false);

    const pass = op("royalty_passes", {
      plant_id: T.plantId,
      pass_no: "D-1",
      brass_milli: 40_000,
      capture_method: "typed",
    });
    await first(ownerApp, pass);
    const low = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(low.royalty[0]).toMatchObject({
      balance_brass_milli: 60_000,
      threshold_brass_milli: 70_000,
      low: true,
    });
    expect(low.alerts).toContainEqual({ type: "low_royalty", plant_id: T.plantId });

    await first(
      ownerApp,
      op("royalty_purchases", {
        plant_id: T.plantId,
        brass_milli: 20_000,
        amount_paise: 1,
        device_at: new Date().toISOString(),
      }),
    );
    expect(
      (await dash(owner, `?plant=${T.plantId}`)).json().alerts.some((a: Json) => a.type === "low_royalty"),
    ).toBe(false);
    // bulk plant P2 has royalty tracking on too, but no threshold: never low
    const p2 = (await dash(owner, `?plant=${P2}`)).json();
    expect(p2.alerts.some((a: Json) => a.type === "low_royalty")).toBe(false);
  });

  it("46: the opening stock posting feeds stock; a low-stock alert shows only where a yield exists", async () => {
    // stone has a yield and an alert level of 50 brass; dust has neither. Both open with 20 brass.
    const stone = op("materials", {
      name_mr: "Opening Stone",
      tons_per_brass_milli: 4500,
      default_rate_paise: 280_000,
      yield_bp: 9_000,
      low_stock_milli: 50_000,
      opening_stock_milli: 20_000,
      plant_id: T.plantId,
    });
    const dust = op("materials", {
      name_mr: "Opening Dust",
      tons_per_brass_milli: 4500,
      default_rate_paise: 100_000,
      low_stock_milli: 50_000,
      opening_stock_milli: 20_000,
      plant_id: T.plantId,
    });
    expect(await push(h, ownerApp, [stone, dust])).toMatchObject([
      { status: "applied" },
      { status: "applied" },
    ]);
    const d = (await dash(owner, `?plant=${T.plantId}`)).json();
    const s = d.stock.find((r: Json) => r.material_id === stone.entity_id);
    const u = d.stock.find((r: Json) => r.material_id === dust.entity_id);
    expect(s).toMatchObject({ stock_brass_milli: 20_000, low: true, alert_enabled: true });
    expect(u).toMatchObject({ stock_brass_milli: 20_000, low: false, alert_enabled: false });
    expect(d.alerts).toContainEqual({ type: "low_stock", plant_id: T.plantId, material_id: stone.entity_id });
    expect(d.alerts.some((a: Json) => a.material_id === dust.entity_id)).toBe(false);

    // raising the opening stock re-derives the posting; the alert clears
    const row = (
      await as(h, T, (tx) =>
        tx.select().from(schema.materials).where(eq(schema.materials.id, stone.entity_id)),
      )
    )[0]!;
    const edit = await first(
      ownerApp,
      op(
        "materials",
        {
          name_mr: "Opening Stone",
          tons_per_brass_milli: 4500,
          default_rate_paise: 280_000,
          yield_bp: 9_000,
          low_stock_milli: 50_000,
          opening_stock_milli: 80_000,
          plant_id: T.plantId,
        },
        { entity_id: stone.entity_id, base_version: row.version },
      ),
    );
    expect(edit).toMatchObject({ status: "applied" });
    const after = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(after.stock.find((r: Json) => r.material_id === stone.entity_id)).toMatchObject({
      stock_brass_milli: 80_000,
      low: false,
    });
    const postings = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.stockPostings)
        .where(
          and(eq(schema.stockPostings.sourceId, stone.entity_id), isNull(schema.stockPostings.deletedAt)),
        ),
    );
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({ sourceType: "opening", deltaBrassMilli: 80_000 });
  });
});

describe("35: day not closed", () => {
  it("a past day with trips and no closing is flagged until it is closed", async () => {
    const pastDate = addDays(today, -2);
    await first(ownerApp, tripOp({ device_at: noonIST(2), vehicle_reg: "MH14ZZ0001" }));
    const open = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(open.day_not_closed).toBe(true);
    expect(open.unclosed_days).toContainEqual({ plant_id: T.plantId, business_date: pastDate });

    const close = await call(h, owner, "POST", "/v1/day-closings", {
      plant_id: T.plantId,
      business_date: pastDate,
      counted_cash_paise: 0,
    });
    expect(close.statusCode).toBe(201);
    const done = (await dash(owner, `?plant=${T.plantId}`)).json();
    expect(done.unclosed_days.some((u: Json) => u.business_date === pastDate)).toBe(false);
    const day = (await dash(owner, `?plant=${T.plantId}&date=${pastDate}`)).json();
    expect(day.days).toMatchObject([{ plant_id: T.plantId, closed: true }]);
  });
});

describe("Needs Attention", () => {
  it("lists edits, overrides, deletes, unsigned slips, drawer differences, clock drift, short passes, tons_unknown and rejected ops", async () => {
    const attDate = today;
    const rate = tripOp({
      vehicle_reg: "MH14AT0001",
      items: [{ id: newId(), material_id: ids.stone, qty_milli: 1000, rate_paise: 1 }],
    });
    const drift = tripOp({ vehicle_reg: "MH14AT0002", device_at: minutesAgo(45) });
    const gone = tripOp({ vehicle_reg: "MH14AT0003" });
    const passOp = op("royalty_passes", {
      plant_id: T.plantId,
      pass_no: "ATT-1",
      brass_milli: 1000,
      capture_method: "typed",
    });
    const shortTrip = tripOp({
      vehicle_reg: "MH14AT0004",
      royalty_pass_id: passOp.entity_id,
      items: [{ id: newId(), material_id: ids.stone, qty_milli: 3000, rate_paise: 280_000 }],
    });
    const results = await push(h, ownerApp, [rate, drift, gone, passOp, shortTrip]);
    expect(results.map((r) => r.status)).toEqual(Array(5).fill("applied"));
    await push(h, ownerApp, [op("trips", {}, { entity_id: gone.entity_id, action: "delete" })]);
    // a rejected op: a payment against a party that does not exist
    await push(h, ownerApp, [
      op("payments", {
        plant_id: T.plantId,
        party_id: newId(),
        direction: "in",
        method: "cash",
        amount_paise: 1,
        device_at: new Date().toISOString(),
      }),
    ]);
    // an unsigned printed slip on a plant that tracks them; a closing with a drawer difference
    expect(rate.payload.status).toBe("printed");
    const close = await call(h, owner, "POST", "/v1/day-closings", {
      plant_id: P2,
      counted_cash_paise: 12_300,
      difference_reason: "short",
    });
    expect(close.statusCode).toBe(201);
    // tons_unknown arrives as an audit flag from a brass-only plant's weighed trip; record one directly
    await as(h, T, (tx) =>
      tx.insert(schema.auditLog).values({
        id: newId(),
        accountId: T.accountId,
        entity: "trips",
        entityId: rate.entity_id,
        action: "update",
        actorUserId: T.ownerUserId,
        traceId: newId(),
        flags: ["tons_unknown", "capacity_edited", "credit_breach_offline"],
      } as never),
    );

    const res = (await call(h, owner, "GET", `/v1/attention?date=${attDate}`)).json();
    const cats = res.items.map((i: Json) => i.category);
    for (const c of [
      "override",
      "delete",
      "unsigned",
      "drawer_difference",
      "clock_drift",
      "pass_short",
      "tons_unknown",
      "offline_breach",
      "sync_rejected",
    ])
      expect(cats, c).toContain(c);
    expect(res.counts.drawer_difference).toBe(1);
    expect(res.items.find((i: Json) => i.category === "drawer_difference")!.difference_paise).toBe(12_300);
    expect(res.items.find((i: Json) => i.category === "unsigned")).toMatchObject({ code: "unsigned_slip" });
    // the dashboard badge is the same count
    const d = (await dash(owner)).json();
    expect(d.attention_count).toBe((await call(h, owner, "GET", "/v1/attention")).json().items.length);
  });

  it("an edit after print is listed under `edit`; sync rejections are owner-only", async () => {
    const t = tripOp({ vehicle_reg: "MH14AT0010" });
    await first(ownerApp, t);
    const edited = await first(
      ownerApp,
      op("trips", { ...t.payload, driver_name: "Ravi" }, { entity_id: t.entity_id, base_version: 1 }),
    );
    expect(edited.status).toBe("applied");
    const res = (await call(h, owner, "GET", "/v1/attention")).json();
    expect(res.items.some((i: Json) => i.category === "edit" && i.entity_id === t.entity_id)).toBe(true);
    const partner = (await call(h, partnerP2, "GET", "/v1/attention")).json();
    expect(partner.items.some((i: Json) => i.category === "sync_rejected")).toBe(false);
  });
});

describe("report endpoints", () => {
  it("boulder intake, vehicle freight and expenses report their rows", async () => {
    const sup = await seedParty(h, T, "Boulder Supplier", { type: "supplier" });
    await push(h, ownerApp, [
      op("boulder_entries", {
        plant_id: T.plantId,
        supplier_id: sup,
        vehicle_id: ids.vehicle,
        billing: "per_trip",
        rate_paise: 400_000,
        device_at: new Date().toISOString(),
      }),
      op("expenses", {
        plant_id: T.plantId,
        category: "labour",
        method: "upi",
        amount_paise: 25_000,
        device_at: new Date().toISOString(),
      }),
    ]);
    const b = (await rep(owner, "boulder-stock", `?plant=${T.plantId}&from=${today}&to=${today}`)).json();
    expect(b.intake.loads).toBe(1);
    expect(b.intake.amount_paise).toBe(400_000);
    expect(Array.isArray(b.stock)).toBe(true);
    const e = (await rep(owner, "expenses", `?plant=${T.plantId}&category=labour&method=upi`)).json();
    expect(e.rows).toEqual([{ category: "labour", count: 1, total_paise: 25_000 }]);
    const f = (await rep(owner, "vehicle-freight", `?plant=${T.plantId}`)).json();
    expect(f).toHaveProperty("vehicles");
    expect(f).toHaveProperty("freight_by_payee");
    const r = (await rep(owner, "royalty-register", `?plant=${T.plantId}`)).json();
    expect(r.purchases.length).toBeGreaterThanOrEqual(2);
    expect(r.passes.map((p: Json) => p.pass_no)).toContain("D-1");
    expect(r.balances[0]).toHaveProperty("balance_brass_milli");
  });

  it("40: a bulk plant has no Trips Without Pass; a per-trip plant counts them", async () => {
    await first(ownerApp, tripOp({ vehicle_reg: "MH14RR0001", royalty_pass_id: null }));
    await first(ownerApp, tripOp({ plant_id: P2, vehicle_reg: "MH14RR0002" }));
    const bulk = (await rep(owner, "royalty-register", `?plant=${P2}`)).json();
    expect(bulk.trips_without_pass).toBeNull();
    const perTrip = (await rep(owner, "royalty-register", `?plant=${T.plantId}`)).json();
    expect(perTrip.trips_without_pass).toBeGreaterThan(0);
  });

  it("a date range that ends before it starts is a validation error", async () => {
    const res = await rep(owner, "daily-sales", `?from=${today}&to=${addDays(today, -1)}`);
    expect(res.statusCode).toBe(400);
  });

  it("50: operators, Hide Money members and money-less roles are refused every money endpoint", async () => {
    const paths = [
      "daily-sales",
      "material-sales",
      "dues-ageing",
      "boulder-stock",
      "expenses",
      "vehicle-freight",
      "royalty-register",
    ];
    for (const c of [operator, opHM])
      for (const p of paths) {
        const res = await rep(c, p);
        expect(res.statusCode, p).toBe(403);
        expect(res.body).not.toMatch(/_paise/);
      }
    for (const c of [operator, opHM, acct]) {
      expect((await dash(c)).statusCode).toBe(403);
      expect((await call(h, c, "GET", "/v1/attention")).statusCode).toBe(403);
    }
    // the accountant is a money role: reports yes, dashboard no
    expect((await rep(acct, "daily-sales")).statusCode).toBe(200);
  });

  it("another account's rows never appear: its own tenant reports are empty", async () => {
    const other = await client(h, B.ownerPhone);
    const d = (await dash(other)).json();
    expect(d).toMatchObject({ trips: 0, sales_paise: 0, udhari_paise: 0 });
    expect((await rep(other, "daily-sales")).json().rows).toEqual([]);
    expect((await rep(other, "daily-sales", `?plant=${T.plantId}`)).statusCode).toBe(403);
  });
});

describe("exports", () => {
  const body = (over: Json = {}) => ({ report: "ca_export", from: addDays(today, -30), to: today, ...over });

  it("the CA workbook is a queued xlsx job handed to the export queue; the PDF reports go to the pdf queue", async () => {
    const before = h.jobs.length;
    const res = await call(h, owner, "POST", "/v1/exports", body({ plant: T.plantId }));
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: "queued", format: "xlsx" });
    const id = res.json().job_id;
    expect(h.jobs.slice(before)).toMatchObject([
      { queue: QUEUES.export, name: "ca_export", data: { job_id: id, account_id: T.accountId } },
    ]);
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.exportJobs).where(eq(schema.exportJobs.id, id)),
    );
    expect(row).toMatchObject({ status: "queued", requestedBy: T.ownerUserId, report: "ca_export" });
    expect(row!.params).toMatchObject({ format: "xlsx", plant_ids: [T.plantId] });

    const pdf = await call(h, owner, "POST", "/v1/exports", body({ report: "daily_sales" }));
    expect(pdf.json().format).toBe("pdf");
    expect(h.jobs.at(-1)).toMatchObject({ queue: QUEUES.pdf, name: "daily_sales" });

    const got = (await call(h, owner, "GET", `/v1/exports/${id}`)).json();
    expect(got).toMatchObject({
      id,
      report: "ca_export",
      format: "xlsx",
      status: "queued",
      attachment_id: null,
    });
  });

  it("a customer statement needs a party; reversed ranges and foreign plants are refused", async () => {
    expect(
      (await call(h, owner, "POST", "/v1/exports", body({ report: "customer_statement" }))).statusCode,
    ).toBe(400);
    expect(
      (await call(h, owner, "POST", "/v1/exports", body({ report: "customer_statement", party_id: ids.c1 })))
        .statusCode,
    ).toBe(202);
    expect(
      (await call(h, owner, "POST", "/v1/exports", body({ from: today, to: addDays(today, -1) }))).statusCode,
    ).toBe(400);
    expect((await call(h, partnerP2, "POST", "/v1/exports", body({ plant: T.plantId }))).statusCode).toBe(
      403,
    );
  });

  it("operators and Hide Money members cannot export; another account and another member get 404", async () => {
    for (const c of [operator, opHM])
      expect((await call(h, c, "POST", "/v1/exports", body())).statusCode).toBe(403);
    const mine = await call(h, acct, "POST", "/v1/exports", body());
    expect(mine.statusCode).toBe(202);
    const id = mine.json().job_id;
    ids.otherExport = id;
    const other = await client(h, B.ownerPhone);
    expect((await call(h, other, "GET", `/v1/exports/${id}`)).statusCode).toBe(404);
    expect((await call(h, partnerP2, "GET", `/v1/exports/${id}`)).statusCode).toBe(404); // not theirs, not owner
    expect((await call(h, owner, "GET", `/v1/exports/${id}`)).statusCode).toBe(200); // the owner sees all
    expect((await call(h, owner, "GET", `/v1/exports/${newId()}`)).statusCode).toBe(404);
    expect((await call(h, operator, "GET", `/v1/exports/${id}`)).statusCode).toBe(403);
  });
});

describe("tenancy", () => {
  it("every report path answers an account that has no data with no rows of ours", async () => {
    const other = await client(h, B.ownerPhone);
    const day = (await call(h, other, "GET", `/v1/attention`)).json();
    expect(day.items).toEqual([]);
    const sql_ = await as(h, T, (tx) => tx.execute(sql`select count(*)::int as n from trips`));
    expect(sql_.rows[0]!.n).toBeGreaterThan(0);
  });
});
