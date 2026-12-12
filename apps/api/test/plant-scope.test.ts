import { schema } from "@crusherdesk/db";
import { businessDateIST } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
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
  op,
  push,
  type Res,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
} from "./support.ts";

// Plant scoping (53): a member restricted to Plant 1 can neither see nor touch Plant 2's records,
// on any route: REST trips, boulder and diesel entries, cash and expense pushes, payments, reports,
// the dashboard and sync pull. Records of Plant 2 are made by the owner, who has both plants.

let h: Harness;
let T: Tenant;
let P1: string;
let P2: string;
let owner: Client;
let opWeb: Client; // Operator A, Plant 1 only, in a browser
let opApp: Client; // Operator A on the Android app (offline pushes)
let partner: Client; // Plant 1 only, may see money and maintain boulder rates
const ids = { cust: "", supplier: "", stone: "", truck: "" };
const p2 = { trip: {} as Json, boulder: {} as Json, fuel: {} as Json, rate: "", expense: "", payment: "" };
const now = () => new Date().toISOString();
const today = businessDateIST(new Date());

const ok = (r: Res, code = 200) => {
  expect(r.statusCode, r.body).toBe(code);
  return r.json();
};
/** Refused: 403 for a plant named outright, 404 where a stored row of another plant is not even disclosed. */
const refused = (r: Res) => expect([403, 404], r.body).toContain(r.statusCode);
const pushOne = async (c: Client, o: Json) => (await push(h, c, [o]))[0]!;
const rejected = async (c: Client, o: Json) => {
  const r = await pushOne(c, o);
  expect(r.status, JSON.stringify(r)).toBe("rejected");
  // dependency_rejected is not_found for an id an earlier refused op already named
  expect(["forbidden", "not_found", "dependency_rejected"]).toContain(r.code);
};

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Scope Co", "+919850005001", "S1");
  P1 = T.plantId;
  P2 = await addPlant(h, T, "S2");
  await addMember(h, T, { phone: "+919850005002", role: "operator", plantIds: [P1] });
  await addMember(h, T, {
    phone: "+919850005003",
    role: "partner",
    plantIds: [P1],
    permissions: { "boulder.rates": true },
  });
  ids.cust = await seedParty(h, T, "Scope Customer");
  ids.supplier = await seedParty(h, T, "Scope Supplier", { type: "supplier" });
  ids.stone = await seedMaterial(h, T, "Stone");
  ids.truck = await seedVehicle(h, T, "MH12SC0001", { boulderTonsPerTripMilli: 10_000 });
  owner = await client(h, T.ownerPhone);
  opWeb = await client(h, "+919850005002");
  opApp = await client(h, "+919850005002", "android");
  partner = await client(h, "+919850005003");

  // Plant 2's records, one of each kind.
  const trip = ok(
    await call(h, owner, "POST", "/v1/trips", {
      plant_id: P2,
      vehicle_reg: "MH12SC0002",
      party_id: ids.cust,
      items: [{ material_id: ids.stone, qty_milli: 3000, rate_paise: 280_000 }],
      pay_mode: "credit",
    }),
    201,
  );
  p2.trip = trip.trip;
  p2.boulder = ok(
    await call(h, owner, "POST", "/v1/boulder-entries", {
      plant_id: P2,
      supplier_id: ids.supplier,
      vehicle_id: ids.truck,
      billing: "per_trip",
      rate_paise: 400_000,
    }),
    201,
  ).entries[0];
  p2.fuel = ok(
    await call(h, owner, "POST", "/v1/fuel/entries", {
      plant_id: P2,
      vehicle_id: ids.truck,
      litres_milli: 20_000,
    }),
    201,
  ).entry;
  for (const plant of [P1, P2, null])
    ok(
      await call(h, owner, "POST", "/v1/boulder-rates", {
        plant_id: plant,
        supplier_id: ids.supplier,
        billing: "per_trip",
        rate_paise: plant === P2 ? 777_700 : 400_000,
        effective_from: today,
      }),
      201,
    );
  const rates = ok(await call(h, owner, "GET", `/v1/boulder-rates?plant=${P2}`)).rates as Json[];
  p2.rate = rates.find((r) => r.plantId === P2)!.id;
  const expense = op("expenses", {
    plant_id: P2,
    category: "diesel",
    method: "cash",
    amount_paise: 5000,
    device_at: now(),
  });
  const payment = op("payments", {
    plant_id: P2,
    party_id: ids.cust,
    direction: "in",
    method: "cash",
    amount_paise: 10_000,
    device_at: now(),
  });
  expect((await push(h, owner, [expense, payment])).map((r) => r.status)).toEqual(["applied", "applied"]);
  p2.expense = expense.entity_id;
  p2.payment = payment.entity_id;
});
afterAll(async () => h.close());

describe("Operator A (Plant 1 only) and Plant 2", () => {
  it("/v1/me lists Plant 1 only", async () => {
    const me = ok(await call(h, opWeb, "GET", "/v1/me"));
    expect(me.membership.plantIds).toEqual([P1]);
    expect(me.plants.map((p: Json) => p.id)).toEqual([P1]);
    expect(me.company).toMatchObject({ name: "Scope Co", code: expect.any(String) });
  });

  it("cannot read Plant 2 trips, boulder or diesel entries, by filter, by id or by challan", async () => {
    for (const url of [
      `/v1/trips?plant=${P2}`,
      `/v1/boulder-entries?plant=${P2}`,
      `/v1/fuel/entries?plant=${P2}`,
    ])
      expect((await call(h, opWeb, "GET", url)).statusCode, url).toBe(403);
    const trips = ok(await call(h, opWeb, "GET", "/v1/trips")).trips as Json[];
    expect(trips.some((t) => t.plantId === P2)).toBe(false);
    const boulder = ok(await call(h, opWeb, "GET", "/v1/boulder-entries")).entries as Json[];
    expect(boulder.some((e) => e.plantId === P2)).toBe(false);
    const fuel = ok(await call(h, opWeb, "GET", "/v1/fuel/entries")).entries as Json[];
    expect(fuel.some((e) => e.plantId === P2)).toBe(false);
    refused(await call(h, opWeb, "GET", `/v1/trips/lookup?challan_no=${p2.trip.challanNo}`));
    refused(await call(h, opWeb, "GET", `/v1/trips/${p2.trip.id}/pdf`));
  });

  it("cannot create a trip, boulder entry, diesel entry, expense or payment in Plant 2", async () => {
    refused(
      await call(h, opWeb, "POST", "/v1/trips", {
        plant_id: P2,
        vehicle_reg: "MH12SC0003",
        party_id: ids.cust,
        items: [{ material_id: ids.stone, qty_milli: 1000 }],
        pay_mode: "credit",
      }),
    );
    refused(
      await call(h, opWeb, "POST", "/v1/boulder-entries", {
        plant_id: P2,
        supplier_id: ids.supplier,
        vehicle_id: ids.truck,
        billing: "per_trip",
      }),
    );
    refused(
      await call(h, opWeb, "POST", "/v1/fuel/entries", {
        plant_id: P2,
        vehicle_id: ids.truck,
        litres_milli: 1000,
      }),
    );
    await rejected(
      opApp,
      op("trips", {
        plant_id: P2,
        vehicle_reg: "MH12SC0004",
        party_id: ids.cust,
        items: [{ id: crypto.randomUUID(), material_id: ids.stone, qty_milli: 1000 }],
        pay_mode: "credit",
        device_at: now(),
        challan_no: null,
        status: "printed",
      }),
    );
    await rejected(
      opApp,
      op("expenses", { plant_id: P2, category: "tea", method: "cash", amount_paise: 1000, device_at: now() }),
    );
    await rejected(
      opApp,
      op("payments", {
        plant_id: P2,
        party_id: ids.cust,
        direction: "in",
        method: "cash",
        amount_paise: 1000,
        trip_id: p2.trip.id,
        device_at: now(),
      }),
    );
    await rejected(
      opApp,
      op("cash_transfers", {
        plant_id: P2,
        kind: "handover",
        amount_paise: 1000,
        to_user_id: T.ownerUserId,
        device_at: now(),
      }),
    );
  });

  it("cannot edit Plant 2 records, whichever plant the body names", async () => {
    refused(await call(h, opWeb, "PATCH", `/v1/boulder-entries/${p2.boulder.id}`, { slip_no: "X" }));
    refused(await call(h, opWeb, "PATCH", `/v1/fuel/entries/${p2.fuel.id}`, { driver_name: "X" }));
    await rejected(
      opApp,
      op(
        "trips",
        { web_edit: { vehicle_reg: "MH12SC0009" } },
        { entity_id: p2.trip.id, base_version: p2.trip.version },
      ),
    );
    await rejected(opApp, op("trips", { print_only: true }, { entity_id: p2.trip.id }));
    for (const plant of [P1, P2]) {
      const exp = op(
        "expenses",
        { plant_id: plant, category: "tea", method: "cash", amount_paise: 1, device_at: now() },
        { entity_id: p2.expense },
      );
      const r = await pushOne(opApp, exp);
      expect(r.status, JSON.stringify(r)).toBe("rejected");
      const pay = op(
        "payments",
        {
          plant_id: plant,
          party_id: ids.cust,
          direction: "in",
          method: "cash",
          amount_paise: 1,
          device_at: now(),
        },
        { entity_id: p2.payment },
      );
      expect((await pushOne(opApp, pay)).status).toBe("rejected");
    }
    await rejected(
      opApp,
      op(
        "boulder_entries",
        {
          plant_id: P2,
          supplier_id: ids.supplier,
          vehicle_id: ids.truck,
          billing: "per_trip",
          device_at: now(),
        },
        { entity_id: p2.boulder.id },
      ),
    );
  });

  it("cannot cancel or delete Plant 2 records", async () => {
    refused(await call(h, opWeb, "POST", `/v1/trips/${p2.trip.id}/cancel`, { reason: "not mine" }));
    refused(await call(h, opWeb, "POST", `/v1/trips/${p2.trip.id}/reject`, { reason: "not mine" }));
    refused(await call(h, opWeb, "POST", `/v1/trips/${p2.trip.id}/sign`, {}));
    refused(
      await call(h, opWeb, "POST", `/v1/boulder-entries/${p2.boulder.id}/cancel`, { reason: "not mine" }),
    );
    refused(await call(h, opWeb, "POST", `/v1/fuel/entries/${p2.fuel.id}/cancel`, { reason: "not mine" }));
    await rejected(
      opApp,
      op("trips", { trip_end: { kind: "cancel", reason: "not mine" } }, { entity_id: p2.trip.id }),
    );
    for (const [entity, id] of [
      ["trips", p2.trip.id],
      ["payments", p2.payment],
      ["expenses", p2.expense],
      ["boulder_entries", p2.boulder.id],
      ["fuel_entries", p2.fuel.id],
    ] as const)
      await rejected(opApp, op(entity, {}, { entity_id: id, action: "delete" }));
  });

  it("sync pull carries no Plant 2 row", async () => {
    const res = ok(await call(h, opApp, "GET", "/v1/sync/pull?cursor=0&limit=1000"));
    for (const [entity, rows] of Object.entries(res.rows as Record<string, Json[]>)) {
      for (const row of rows) {
        expect(row.plantId ?? null, `${entity} ${row.id}`).not.toBe(P2);
        if (entity === "plants") expect(row.id).toBe(P1);
      }
    }
    const pulled = new Set(
      Object.values(res.rows as Record<string, Json[]>).flatMap((rows) => rows.map((r) => r.id)),
    );
    for (const id of [p2.trip.id, p2.boulder.id, p2.fuel.id, p2.expense, p2.payment, p2.rate])
      expect(pulled.has(id), id).toBe(false);
  });

  it("Plant 2's records are untouched", async () => {
    const [trip] = await as(h, T, (tx) =>
      tx.select().from(schema.trips).where(eq(schema.trips.id, p2.trip.id)),
    );
    expect(trip).toMatchObject({ status: p2.trip.status, version: p2.trip.version, deletedAt: null });
    const [pay] = await as(h, T, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.id, p2.payment)),
    );
    expect(pay).toMatchObject({ amountPaise: 10_000, deletedAt: null });
    const [exp] = await as(h, T, (tx) =>
      tx.select().from(schema.expenses).where(eq(schema.expenses.id, p2.expense)),
    );
    expect(exp).toMatchObject({ amountPaise: 5000, category: "diesel", deletedAt: null });
    const [b] = await as(h, T, (tx) =>
      tx.select().from(schema.boulderEntries).where(eq(schema.boulderEntries.id, p2.boulder.id)),
    );
    expect(b).toMatchObject({
      status: p2.boulder.status,
      version: p2.boulder.version,
      slipNo: p2.boulder.slipNo,
    });
    const [f] = await as(h, T, (tx) =>
      tx.select().from(schema.fuelEntries).where(eq(schema.fuelEntries.id, p2.fuel.id)),
    );
    expect(f).toMatchObject({
      version: p2.fuel.version,
      driverName: p2.fuel.driverName,
      status: p2.fuel.status,
    });
  });
});

describe("a Plant 1 partner: reports, dashboard, cash and rates", () => {
  it("asking for Plant 2 is refused on every money view", async () => {
    for (const url of [
      `/v1/dashboard?plant=${P2}`,
      `/v1/reports/daily-sales?plant=${P2}`,
      `/v1/reports/material-sales?plant=${P2}`,
      `/v1/reports/dues-ageing?plant=${P2}`,
      `/v1/reports/fuel?plant=${P2}`,
      `/v1/reports/expenses?plant=${P2}`,
      `/v1/reports/royalty-register?plant=${P2}`,
      `/v1/cashbook?plant=${P2}`,
      `/v1/day-closings?plant=${P2}`,
      `/v1/parties/${ids.cust}/ledger?plant=${P2}`,
      `/v1/invoices?plant=${P2}`,
      `/v1/boulder-rates?plant=${P2}`,
    ])
      expect((await call(h, partner, "GET", url)).statusCode, url).toBe(403);
    refused(
      await call(h, partner, "POST", "/v1/exports", {
        report: "daily_sales",
        plant: P2,
        from: today,
        to: today,
      }),
    );
  });

  it("'all plants' means Plant 1: no Plant 2 sales, expenses, payments or rates", async () => {
    const dash = ok(await call(h, partner, "GET", "/v1/dashboard?plant=all"));
    expect(dash.plant_ids).toEqual([P1]);
    const sales = ok(await call(h, partner, "GET", "/v1/reports/daily-sales"));
    expect(JSON.stringify(sales)).not.toContain(p2.trip.id);
    const expenses = ok(await call(h, partner, "GET", "/v1/reports/expenses"));
    expect(JSON.stringify(expenses)).not.toContain(p2.expense);
    const ledger = ok(await call(h, partner, "GET", `/v1/parties/${ids.cust}/ledger`));
    expect(JSON.stringify(ledger)).not.toContain(p2.payment);
    expect(JSON.stringify(ledger)).not.toContain(p2.trip.id);
    // Rate cards: the all-plant rate and Plant 1's, never Plant 2's.
    const rates = ok(await call(h, partner, "GET", "/v1/boulder-rates")).rates as Json[];
    expect(rates.map((r) => r.plantId).sort()).toEqual([P1, null].sort());
    expect(rates.some((r) => r.ratePaise === 777_700)).toBe(false);
    refused(await call(h, partner, "PATCH", `/v1/boulder-rates/${p2.rate}`, { rate_paise: 1 }));
  });
});
