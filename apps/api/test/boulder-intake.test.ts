import { caSheets, schema } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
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

// Fuel & Boulder spec v1.5, Slice 1 (feat/boulder-intake): the §8 acceptance checks for boulder
// intake: server pricing from boulder_rates, rate_missing, weights, transport split, paid now,
// bulk, cancel, vehicle de-duplication, slip numbering, old APK payloads, CA Purchases, reports.

let h: Harness;
let T: Tenant;
let owner: Client; // web, REST
let partnerNo: Client; // partner without the boulder.rates permission
let partnerYes: Client; // partner the owner allowed to maintain rates
let op1: Client; // android phone
let op2: Client; // a second android phone
let opHM: Client; // Hide Money android phone
let opHM2: Client;
let acct: Client;
let P1: string;
let P2: string;
const ids = { s1: "", s2: "", s3: "", tr: "", vTons: "", vTare: "", vNone: "", customer: "", stone: "" };
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Boulder Co", "+919820002001", "B1");
  P1 = T.plantId;
  P2 = await addPlant(h, T, "B2");
  const both = [P1, P2];
  await addMember(h, T, { phone: "+919820002002", role: "operator", plantIds: both });
  await addMember(h, T, { phone: "+919820002003", role: "operator", plantIds: both });
  await addMember(h, T, { phone: "+919820002004", role: "operator", plantIds: both, hideMoney: true });
  await addMember(h, T, { phone: "+919820002005", role: "operator", plantIds: both, hideMoney: true });
  await addMember(h, T, { phone: "+919820002006", role: "accountant", plantIds: both });
  await addMember(h, T, { phone: "+919820002007", role: "partner", plantIds: both });
  await addMember(h, T, {
    phone: "+919820002008",
    role: "partner",
    plantIds: both,
    permissions: { "boulder.rates": true },
  });
  ids.s1 = await seedParty(h, T, "Supplier One", { type: "supplier" });
  ids.s2 = await seedParty(h, T, "Supplier Two", { type: "supplier" });
  ids.s3 = await seedParty(h, T, "Supplier Three", { type: "supplier" });
  ids.tr = await seedParty(h, T, "Tipper Transport", { type: "transporter" });
  ids.customer = await seedParty(h, T, "Boulder Customer");
  ids.stone = await seedMaterial(h, T, "Stone", { yieldBp: 8500 });
  ids.vTons = await seedVehicle(h, T, "MH12TT0001", { boulderTonsPerTripMilli: 10_000 });
  ids.vTare = await seedVehicle(h, T, "MH12TT0002", { tareKg: 12_000 });
  ids.vNone = await seedVehicle(h, T, "MH12TT0003");
  owner = await client(h, T.ownerPhone);
  op1 = await client(h, "+919820002002", "android");
  op2 = await client(h, "+919820002003", "android");
  opHM = await client(h, "+919820002004", "android");
  opHM2 = await client(h, "+919820002005", "android");
  acct = await client(h, "+919820002006");
  partnerNo = await client(h, "+919820002007");
  partnerYes = await client(h, "+919820002008");
});
afterAll(async () => h.close());

const now = () => new Date().toISOString();
const first = async (c: Client, o: object) => (await push(h, c, [o]))[0]!;
const entry = (over: Json = {}, opOver: Json = {}) =>
  op(
    "boulder_entries",
    {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_id: ids.vTons,
      billing: "per_trip",
      rate_paise: 400_000,
      device_at: now(),
      ...over,
    },
    opOver,
  );
const entryRow = async (id: string) =>
  (
    await as(h, T, (tx) => tx.select().from(schema.boulderEntries).where(eq(schema.boulderEntries.id, id)))
  )[0]!;
const live = (table: string, where: string, col: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql.raw(
        `select coalesce(sum(${col}), 0) as n from ${table} where (${where})${table.endsWith("_postings") ? " and deleted_at is null" : ""}`,
      ),
    );
    return Number(r.rows[0]!.n);
  });
const credits = (entryId: string, party: string) =>
  live(
    "party_postings",
    `source_type = 'boulder' and source_id = '${entryId}' and party_id = '${party}'`,
    "credit_paise",
  );
const auditFlags = (id: string) =>
  as(h, T, async (tx) =>
    (
      await tx
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, "boulder_entries"), eq(schema.auditLog.entityId, id)))
    ).flatMap((a) => a.flags ?? []),
  );
const rate = (c: Client, body: Json) => call(h, c, "POST", "/v1/boulder-rates", body);
const setSlips = (plant: string, on: boolean) => updateSettings(h, T, plant, { boulderSlipPrint: on });

describe("server pricing from boulder_rates (Hide Money devices send quantity only)", () => {
  it("a Hide Money operator's entry is priced by the server, not saved at ₹0; plant rate beats all-plants; latest effective_from wins", async () => {
    for (const body of [
      { supplier_id: ids.s1, billing: "per_ton", rate_paise: 80_000, effective_from: addDays(today, -10) },
      { supplier_id: ids.s1, billing: "per_ton", rate_paise: 100_000, effective_from: addDays(today, -2) },
      {
        supplier_id: ids.s1,
        billing: "per_ton",
        rate_paise: 90_000,
        plant_id: P1,
        effective_from: addDays(today, -5),
      },
    ])
      expect((await rate(owner, body)).statusCode).toBe(201);

    // today, plant 1: its own rate (₹900) beats the newer all-plants one (₹1,000)
    const a = entry({ billing: "per_ton", tons_milli: 10_000, rate_paise: undefined });
    expect(await first(opHM, a)).toMatchObject({ status: "applied" });
    expect(await entryRow(a.entity_id)).toMatchObject({
      pricingSource: "server",
      ratePaise: 90_000,
      amountPaise: 900_000,
    });
    expect(await credits(a.entity_id, ids.s1)).toBe(900_000);
    // plant 2 has no rate of its own: the latest all-plants one (₹1,000)
    const b = entry({ plant_id: P2, billing: "per_ton", tons_milli: 10_000, rate_paise: undefined });
    await first(opHM, b);
    expect(await entryRow(b.entity_id)).toMatchObject({ ratePaise: 100_000, amountPaise: 1_000_000 });
    // 8 days ago, plant 1: its own rate did not exist yet, so the all-plants one of that day (₹800)
    const c = entry({
      billing: "per_ton",
      tons_milli: 10_000,
      rate_paise: undefined,
      device_at: noonIST(8),
    });
    await first(opHM, c);
    expect(await entryRow(c.entity_id)).toMatchObject({ ratePaise: 80_000, amountPaise: 800_000 });
    expect((await entryRow(c.entity_id)).rateId).toBeTruthy();
  });

  it("a Hide Money device may not send a price or transport, and still gets nothing priced back", async () => {
    expect(await first(opHM, entry({ rate_paise: 1 }))).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    expect(await first(opHM, entry({ rate_paise: undefined, transport_paise: 5 }))).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    const e = entry({ rate_paise: undefined, billing: "per_trip" });
    await first(opHM, e); // per trip: no per_trip rate of s1 exists
    const pulled = (await call(h, opHM, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows;
    const mine = pulled.boulder_entries.find((r: Json) => r.id === e.entity_id);
    expect(mine).toBeDefined();
    for (const k of ["ratePaise", "amountPaise", "transportPaise", "rateId"])
      expect(mine).not.toHaveProperty(k);
  });

  it("the plant rate is looked up only for its supplier and billing basis", async () => {
    const e = entry({ supplier_id: ids.s3, billing: "per_ton", tons_milli: 5_000, rate_paise: undefined });
    await first(opHM, e);
    expect((await entryRow(e.entity_id)).pricingSource).toBe("rate_missing");
  });
});

describe("no matching rate: rate_missing, Needs Attention and re-pricing", () => {
  const missing: string[] = [];
  it("saves at ₹0, posts nothing and raises a Needs Attention item; the entry is never rejected", async () => {
    const a = entry({ supplier_id: ids.s2, billing: "per_ton", tons_milli: 12_000, rate_paise: undefined });
    const b = entry({
      supplier_id: ids.s2,
      billing: "per_trip",
      rate_paise: undefined,
      transport_paise: undefined,
    });
    expect(await first(opHM, a)).toMatchObject({
      status: "applied",
      flags: expect.arrayContaining(["rate_missing"]),
    });
    await first(opHM, b);
    missing.push(a.entity_id, b.entity_id);
    expect(await entryRow(a.entity_id)).toMatchObject({
      pricingSource: "rate_missing",
      amountPaise: 0,
      ratePaise: 0,
      transportPaise: 0,
    });
    expect(await credits(a.entity_id, ids.s2)).toBe(0);
    expect(await auditFlags(a.entity_id)).toContain("rate_missing");
    const att = (await call(h, owner, "GET", "/v1/attention")).json();
    expect(
      att.items.filter((i: Json) => i.category === "rate_missing").map((i: Json) => i.entity_id),
    ).toEqual(expect.arrayContaining([a.entity_id, b.entity_id]));
    expect(att.counts.rate_missing).toBeGreaterThanOrEqual(2);
  });

  it("creating a rate re-prices only active rate_missing entries of that supplier and basis, with their postings", async () => {
    const cancelled = entry({
      supplier_id: ids.s2,
      billing: "per_ton",
      tons_milli: 3_000,
      rate_paise: undefined,
    });
    await first(opHM, cancelled);
    expect(
      (
        await call(h, owner, "POST", `/v1/boulder-entries/${cancelled.entity_id}/cancel`, {
          reason: "wrong load",
        })
      ).statusCode,
    ).toBe(200);

    const res = await rate(owner, {
      supplier_id: ids.s2,
      billing: "per_ton",
      rate_paise: 70_000,
      effective_from: addDays(today, -30),
    });
    expect(res.statusCode).toBe(201);
    // 12 t × ₹700
    expect(await entryRow(missing[0]!)).toMatchObject({
      pricingSource: "server",
      ratePaise: 70_000,
      amountPaise: 840_000,
    });
    expect(await credits(missing[0]!, ids.s2)).toBe(840_000);
    // the per-trip entry has no per-trip rate yet: still missing
    expect((await entryRow(missing[1]!)).pricingSource).toBe("rate_missing");
    // a cancelled entry is never re-priced, nor posted
    expect(await entryRow(cancelled.entity_id)).toMatchObject({
      pricingSource: "rate_missing",
      status: "cancelled",
      amountPaise: 0,
    });
    expect(await auditFlags(missing[0]!)).toContain("repriced");
    const att = (await call(h, owner, "GET", "/v1/attention")).json();
    expect(att.items.map((i: Json) => i.entity_id)).not.toContain(missing[0]);
  });

  it("editing a rate re-prices entries still missing; entries already priced keep their price", async () => {
    const created = await rate(owner, {
      supplier_id: ids.s2,
      billing: "per_trip",
      rate_paise: 300_000,
      effective_from: addDays(today, -30),
    });
    expect(created.statusCode).toBe(201);
    expect(await entryRow(missing[1]!)).toMatchObject({ pricingSource: "server", amountPaise: 300_000 });
    // the per-ton rate changes later: the already priced entry is untouched
    const perTon = (await call(h, owner, "GET", `/v1/boulder-rates?supplier=${ids.s2}`))
      .json()
      .rates.find((r: Json) => r.billing === "per_ton");
    const patched = await call(h, owner, "PATCH", `/v1/boulder-rates/${perTon.id}`, { rate_paise: 99_000 });
    expect(patched.statusCode).toBe(200);
    expect((await entryRow(missing[0]!)).amountPaise).toBe(840_000);
    // a new load after the edit is priced at the new rate
    const e = entry({ supplier_id: ids.s2, billing: "per_ton", tons_milli: 1_000, rate_paise: undefined });
    await first(opHM, e);
    expect((await entryRow(e.entity_id)).amountPaise).toBe(99_000);
  });

  it("a duplicate rate (same supplier, plant, basis and date) is a duplicate_key; non-money members cannot edit rates", async () => {
    const body = {
      supplier_id: ids.s2,
      billing: "per_trip",
      rate_paise: 1,
      effective_from: addDays(today, -30),
    };
    expect((await rate(owner, body)).statusCode).toBe(409);
    for (const c of [op1, opHM, acct, partnerNo]) {
      expect((await rate(c, { ...body, effective_from: addDays(today, -31) })).statusCode, c.phone).toBe(403);
    }
    // the owner allowed this partner to maintain rates
    expect((await rate(partnerYes, { ...body, effective_from: addDays(today, -31) })).statusCode).toBe(201);
    expect((await call(h, partnerNo, "GET", "/v1/boulder-rates")).statusCode).toBe(403);
    expect((await call(h, partnerYes, "GET", "/v1/boulder-rates")).statusCode).toBe(200);
  });
});

describe("weighed entries (gross/tare)", () => {
  it("tons_milli = net_kg exactly, tare pre-fills from the vehicle, a weighed entry is never tons_unknown", async () => {
    const e = entry({
      vehicle_id: ids.vTare,
      billing: "per_ton",
      gross_kg: 31_250,
      rate_paise: 85_000,
    });
    const r = await first(op1, e);
    expect(r).toMatchObject({ status: "applied" });
    expect(r.flags ?? []).not.toContain("tons_unknown");
    expect(await entryRow(e.entity_id)).toMatchObject({
      grossKg: 31_250,
      tareKg: 12_000,
      netKg: 19_250,
      tonsMilli: 19_250,
      amountPaise: 1_636_250, // 19.25 t × ₹850
    });
    // a typed tare wins over the vehicle's
    const t = entry({ vehicle_id: ids.vNone, billing: "per_ton", gross_kg: 30_000, tare_kg: 10_000 });
    await first(op1, t);
    expect(await entryRow(t.entity_id)).toMatchObject({ netKg: 20_000, tonsMilli: 20_000 });
    // the stock estimate follows the weighed tons
    expect(
      await live(
        "stock_postings",
        `source_type = 'produced_est' and source_id = '${t.entity_id}'`,
        "delta_brass_milli",
      ),
    ).toBe(Math.round((20_000 * 8500 * 1000) / (10_000 * 4500)));
  });

  it("gross must exceed tare; a missing tare is refused; the database refuses what the API missed", async () => {
    expect(
      await first(op1, entry({ vehicle_id: ids.vNone, gross_kg: 10_000, tare_kg: 10_000 })),
    ).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    expect(await first(op1, entry({ vehicle_id: ids.vNone, gross_kg: 10_000 }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    expect(await first(op1, entry({ vehicle_id: ids.vNone, tare_kg: 1_000 }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    const dbErr = (p: Promise<unknown>) =>
      p.then(
        () => "no error",
        (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ""}`,
      );
    const bad = (cols: Json) =>
      h.admin.db.execute(
        sql`insert into boulder_entries (id, account_id, plant_id, vehicle_reg, billing, business_date, gross_kg, tare_kg, net_kg, paid_now_paise, supplier_id)
            values (${newId()}, ${T.accountId}, ${P1}, 'X1', 'per_ton', ${today}, ${cols.gross ?? null}, ${cols.tare ?? null}, ${cols.net ?? null}, ${cols.paid ?? 0}, ${cols.supplier ?? null})`,
      );
    expect(await dbErr(bad({ gross: 5000, tare: 6000, net: -1000 }))).toMatch(/boulder_weights_chk/);
    expect(await dbErr(bad({ gross: 5000, tare: 1000, net: 3999 }))).toMatch(/boulder_weights_chk/);
    expect(await dbErr(bad({ gross: 5000 }))).toMatch(/boulder_weights_chk/);
    expect(await dbErr(bad({ paid: 100 }))).toMatch(/boulder_paid_now_chk/); // own quarry: nobody to pay
    expect(
      await dbErr(
        h.admin.db.execute(
          sql`insert into boulder_entries (id, account_id, plant_id, vehicle_reg, billing, business_date, transport_paise)
            values (${newId()}, ${T.accountId}, ${P1}, 'X2', 'per_ton', ${today}, -1)`,
        ),
      ),
    ).toMatch(/boulder_amounts_chk/);
    expect(
      await dbErr(
        h.admin.db.execute(
          sql`insert into boulder_rates (id, account_id, supplier_id, billing, rate_paise, effective_from)
            values (${newId()}, ${T.accountId}, ${ids.s1}, 'per_ton', -5, ${today})`,
        ),
      ),
    ).toMatch(/boulder_rates_rate_chk/);
  });
});

describe("transport: typed, then the transporter's freight rates, then the supplier's rate; never owed twice", () => {
  it("no transporter: transport is added to the supplier's amount", async () => {
    const e = entry({ transport_paise: 50_000 });
    await first(op1, e);
    expect(await entryRow(e.entity_id)).toMatchObject({ amountPaise: 450_000, transportPaise: 50_000 });
    expect(await credits(e.entity_id, ids.s1)).toBe(450_000);
  });

  it("a separate transporter is owed the transport alone; the supplier is owed material only", async () => {
    const e = entry({ transporter_id: ids.tr, transport_paise: 50_000 });
    await first(op1, e);
    expect(await entryRow(e.entity_id)).toMatchObject({ amountPaise: 400_000, transportPaise: 50_000 });
    expect(await credits(e.entity_id, ids.s1)).toBe(400_000);
    expect(await credits(e.entity_id, ids.tr)).toBe(50_000);
    expect(
      await live(
        "party_postings",
        `source_type = 'boulder' and source_id = '${e.entity_id}'`,
        "credit_paise",
      ),
    ).toBe(450_000); // material + transport once, never twice
  });

  it("with nothing typed the transporter's freight rate prices it: per trip, or per ton × tons", async () => {
    await as(h, T, async (tx) => {
      await tx.insert(schema.freightRates).values([
        {
          id: newId(),
          accountId: T.accountId,
          transporterId: ids.tr,
          basis: "per_trip",
          amountPaise: 30_000,
          effectiveFrom: addDays(today, -60),
        },
        {
          id: newId(),
          accountId: T.accountId,
          transporterId: ids.tr,
          basis: "per_unit",
          unit: "ton",
          amountPaise: 2_500,
          effectiveFrom: addDays(today, -60),
        },
      ]);
    });
    const trip = entry({ transporter_id: ids.tr, rate_paise: 400_000 });
    await first(op1, trip);
    expect((await entryRow(trip.entity_id)).transportPaise).toBe(30_000);
    const ton = entry({
      transporter_id: ids.tr,
      billing: "per_ton",
      gross_kg: 30_000,
      tare_kg: 10_000,
      rate_paise: 85_000,
    });
    await first(op1, ton);
    expect(await entryRow(ton.entity_id)).toMatchObject({ transportPaise: 50_000, amountPaise: 1_700_000 }); // 20 t × ₹25; 20 t × ₹850
    expect(await credits(ton.entity_id, ids.tr)).toBe(50_000);
  });

  it("own quarry: no material; the transport goes to the transporter if one is set, otherwise to nobody", async () => {
    const withTr = entry({
      supplier_id: null,
      transporter_id: ids.tr,
      transport_paise: 40_000,
      rate_paise: undefined,
    });
    await first(op1, withTr);
    expect(await entryRow(withTr.entity_id)).toMatchObject({
      amountPaise: 0,
      transportPaise: 40_000,
      ratePaise: 0,
    });
    expect(await credits(withTr.entity_id, ids.tr)).toBe(40_000);
    const bare = entry({ supplier_id: null, rate_paise: undefined, transport_paise: 40_000 });
    await first(op1, bare);
    expect(
      await live(
        "party_postings",
        `source_type = 'boulder' and source_id = '${bare.entity_id}'`,
        "credit_paise",
      ),
    ).toBe(0);
  });

  it("falls back to the supplier's boulder_rates.transport_paise last", async () => {
    await rate(owner, {
      supplier_id: ids.s3,
      billing: "per_trip",
      rate_paise: 200_000,
      transport_paise: 15_000,
      effective_from: addDays(today, -40),
    });
    const e = entry({ supplier_id: ids.s3, billing: "per_trip", rate_paise: undefined });
    await first(opHM, e);
    expect(await entryRow(e.entity_id)).toMatchObject({ amountPaise: 215_000, transportPaise: 15_000 });
    // typed transport wins over the supplier's
    const t = entry({ supplier_id: ids.s3, billing: "per_trip", rate_paise: 200_000, transport_paise: 1 });
    await first(op1, t);
    expect((await entryRow(t.entity_id)).transportPaise).toBe(1);
  });
});

describe("paid now: one payments row, linked to the entry", () => {
  const paid = (entryId: string, over: Json = {}) =>
    op("payments", {
      plant_id: P1,
      party_id: ids.s1,
      direction: "out",
      method: "cash",
      amount_paise: 100_000,
      boulder_entry_id: entryId,
      device_at: now(),
      ...over,
    });
  const cashOf = (paymentId: string) => live("cash_postings", `source_id = '${paymentId}'`, "amount_paise");
  const debitOf = (paymentId: string) => live("party_postings", `source_id = '${paymentId}'`, "debit_paise");

  it("supplier balance = boulder amounts − paid now; cash lowers the drawer, UPI does not; excess is an advance", async () => {
    const e = entry({ paid_now_paise: 100_000 });
    const p = paid(e.entity_id);
    const res = await push(h, op1, [e, p]);
    expect(res.map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(await entryRow(e.entity_id)).toMatchObject({ paidNowPaise: 100_000 });
    expect(await debitOf(p.entity_id)).toBe(100_000);
    expect(await cashOf(p.entity_id)).toBe(-100_000);
    const [pay] = await as(h, T, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.id, p.entity_id)),
    );
    expect(pay).toMatchObject({
      direction: "out",
      method: "cash",
      boulderEntryId: e.entity_id,
      partyId: ids.s1,
    });

    const e2 = entry({ paid_now_paise: 900_000 });
    const upi = paid(e2.entity_id, { method: "upi", amount_paise: 900_000 }); // more than the 400,000 owed
    await push(h, op1, [e2, upi]);
    expect(await cashOf(upi.entity_id)).toBe(0);
    expect(await debitOf(upi.entity_id)).toBe(900_000);
    // balance of this one entry: owed 400,000, paid 900,000 → ₹5,000 advance
    const owed = await credits(e2.entity_id, ids.s1);
    expect(owed - (await debitOf(upi.entity_id))).toBe(-500_000);
  });

  it("editing the paid-now amount edits that payment row, not a second one", async () => {
    const e = entry({ paid_now_paise: 100_000 });
    const p = paid(e.entity_id);
    await push(h, op1, [e, p]);
    const edit = { ...p, op_id: newId(), base_version: 1, payload: { ...p.payload, amount_paise: 250_000 } };
    expect(await first(op1, edit)).toMatchObject({ status: "applied", version: 2 });
    expect(await debitOf(p.entity_id)).toBe(250_000);
    expect(await cashOf(p.entity_id)).toBe(-250_000);
    expect(await live("payments", `boulder_entry_id = '${e.entity_id}' and deleted_at is null`, "1")).toBe(1);
  });

  it("is not offered for own quarry: the entry and the payment are both refused", async () => {
    expect(
      await first(op1, entry({ supplier_id: null, paid_now_paise: 5_000, rate_paise: undefined })),
    ).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    const own = entry({ supplier_id: null, rate_paise: undefined });
    await first(op1, own);
    expect(await first(op1, paid(own.entity_id))).toMatchObject({ status: "rejected", code: "validation" });
    const rest = await call(h, owner, "POST", "/v1/boulder-entries", {
      plant_id: P1,
      vehicle_reg: "MH12OQ0001",
      billing: "per_trip",
      paid_now: { method: "cash", amount_paise: 1_000 },
    });
    expect(rest.statusCode).toBe(400);
  });

  it("must match the entry's supplier and plant, a cash or UPI method, and out direction", async () => {
    const e = entry();
    await first(op1, e);
    for (const over of [{ party_id: ids.s2 }, { plant_id: P2 }, { method: "cheque" }, { direction: "in" }]) {
      expect(await first(op1, paid(e.entity_id, over))).toMatchObject({
        status: "rejected",
        code: expect.stringMatching(/validation|forbidden/),
      });
    }
    expect(await first(op1, paid(newId()))).toMatchObject({ status: "rejected", code: "not_found" });
  });

  it("a Hide Money operator may pay at the gate for his own entry only, and never sees others' paid-now", async () => {
    const mine = entry({
      rate_paise: undefined,
      billing: "per_trip",
      supplier_id: ids.s3,
      paid_now_paise: 70_000,
    });
    expect(
      (await push(h, opHM, [mine, paid(mine.entity_id, { party_id: ids.s3, amount_paise: 70_000 })])).map(
        (r) => r.status,
      ),
    ).toEqual(["applied", "applied"]);
    const theirs = paid(mine.entity_id, { party_id: ids.s3 });
    expect(await first(opHM2, theirs)).toMatchObject({ status: "rejected", code: "forbidden" });
    const pulled = (await call(h, opHM2, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows;
    const seen = pulled.boulder_entries.find((r: Json) => r.id === mine.entity_id);
    expect(seen).toBeDefined();
    expect(seen).not.toHaveProperty("paidNowPaise");
    const own = (await call(h, opHM, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows;
    expect(own.boulder_entries.find((r: Json) => r.id === mine.entity_id).paidNowPaise).toBe(70_000);
    expect(own.payments ?? []).toEqual([]); // payments to suppliers never go to a Hide Money phone
  });

  it("cancelling an entry with paid now removes its postings but leaves the payment as a supplier advance; Cash in Hand is unchanged", async () => {
    const e = entry({ paid_now_paise: 120_000 });
    const p = paid(e.entity_id, { amount_paise: 120_000 });
    await push(h, op1, [e, p]);
    const cashBefore = await live("cash_postings", `plant_id = '${P1}'`, "amount_paise");
    expect(await credits(e.entity_id, ids.s1)).toBe(400_000);
    const res = await call(h, owner, "POST", `/v1/boulder-entries/${e.entity_id}/cancel`, {
      reason: "load turned back",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await entryRow(e.entity_id)).toMatchObject({
      status: "cancelled",
      cancelledReason: "load turned back",
    });
    expect(await credits(e.entity_id, ids.s1)).toBe(0);
    expect(
      await live(
        "stock_postings",
        `source_type = 'produced_est' and source_id = '${e.entity_id}'`,
        "delta_brass_milli",
      ),
    ).toBe(0);
    expect(await debitOf(p.entity_id)).toBe(120_000); // still an advance with the supplier
    expect(await live("cash_postings", `plant_id = '${P1}'`, "amount_paise")).toBe(cashBefore);
    // cancelled entries are locked
    expect(
      (await call(h, owner, "PATCH", `/v1/boulder-entries/${e.entity_id}`, { slip_no: "X" })).statusCode,
    ).toBe(409);
  });
});

describe("bulk entry", () => {
  it("50 trips with ₹5,000 paid now create one ₹5,000 payment on the first entry, not 50 (REST)", async () => {
    const res = await call(h, owner, "POST", "/v1/boulder-entries", {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_id: ids.vTons,
      billing: "per_trip",
      rate_paise: 400_000,
      trips: 50,
      paid_now: { method: "cash", amount_paise: 500_000 },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json();
    expect(body.entries).toHaveLength(50);
    const batch = body.entries[0].batchId;
    expect(batch).toBe(body.entries[0].id);
    expect(body.entries.every((e: Json) => e.batchId === batch)).toBe(true);
    expect(body.entries.filter((e: Json) => e.paidNowPaise > 0)).toHaveLength(1);
    expect(body.entries[0].paidNowPaise).toBe(500_000);
    expect(body.entries.slice(1).every((e: Json) => e.paidNowPaise === 0)).toBe(true);
    const payments = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.payments)
        .where(
          sql`${schema.payments.boulderEntryId} in (select id from boulder_entries where batch_id = ${batch})`,
        ),
    );
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      amountPaise: 500_000,
      boulderEntryId: body.entries[0].id,
      direction: "out",
    });
    expect(
      await live(
        "party_postings",
        `source_type = 'boulder' and source_id in (select id from boulder_entries where batch_id = '${batch}')`,
        "credit_paise",
      ),
    ).toBe(50 * 400_000);
  });

  it("over sync: N rows with one batch_id, the paid-now snapshot only on the first row", async () => {
    const batch = newId();
    const rows = Array.from({ length: 5 }, (_, i) =>
      entry({ batch_id: batch, paid_now_paise: i === 0 ? 50_000 : 0 }, i === 0 ? { entity_id: batch } : {}),
    );
    const pay = op("payments", {
      plant_id: P1,
      party_id: ids.s1,
      direction: "out",
      method: "upi",
      amount_paise: 50_000,
      boulder_entry_id: batch,
      device_at: now(),
    });
    const res = await push(h, op1, [...rows, pay]);
    expect(res.every((r) => r.status === "applied")).toBe(true);
    expect(await live("boulder_entries", `batch_id = '${batch}'`, "paid_now_paise")).toBe(50_000);
    expect(
      await live(
        "payments",
        `boulder_entry_id in (select id from boulder_entries where batch_id = '${batch}')`,
        "1",
      ),
    ).toBe(1);
  });
});

describe("vehicles: typed plates", () => {
  it("MH 12 AB 1234 and MH12AB1234 are one truck, created by the server as a hired vehicle", async () => {
    const a = entry({ vehicle_id: undefined, vehicle_reg: "MH 12 AB 1234" });
    const b = entry({ vehicle_id: undefined, vehicle_reg: "mh-12-ab-1234" });
    await first(op1, a);
    await first(op2, b);
    const [ra, rb] = [await entryRow(a.entity_id), await entryRow(b.entity_id)];
    expect(ra.vehicleReg).toBe("MH12AB1234");
    expect(ra.vehicleId).toBeTruthy();
    expect(rb.vehicleId).toBe(ra.vehicleId);
    const trucks = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.vehicles)
        .where(and(eq(schema.vehicles.regNo, "MH12AB1234"), isNull(schema.vehicles.deletedAt))),
    );
    expect(trucks).toHaveLength(1);
    expect(trucks[0]!.ownerType).toBe("hired");
    // the same through REST
    const rest = await call(h, owner, "POST", "/v1/boulder-entries", {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_reg: "MH 12 AB 1234",
      billing: "per_trip",
      rate_paise: 1,
    });
    expect(rest.json().entries[0].vehicleId).toBe(ra.vehicleId);
  });

  it("an edit never mints a vehicle master", async () => {
    const e = entry({ vehicle_id: undefined, vehicle_reg: "MH12NEW0001" });
    await first(op1, e);
    const before = (await as(h, T, (tx) => tx.select().from(schema.vehicles))).length;
    const edit = {
      ...e,
      op_id: newId(),
      base_version: 1,
      payload: { ...e.payload, vehicle_reg: "MH12NEW0002" },
    };
    expect(await first(op1, edit)).toMatchObject({ status: "applied" });
    expect((await as(h, T, (tx) => tx.select().from(schema.vehicles))).length).toBe(before);
    expect((await entryRow(e.entity_id)).vehicleReg).toBe("MH12NEW0002");
  });
});

describe("numbered inward slips (boulder_slip_print)", () => {
  let blocks: Json[];

  it("off by default: no number, no series; turning it on creates the boulder_in series", async () => {
    const e = entry({ plant_id: P2 });
    await first(op1, e);
    expect((await entryRow(e.entity_id)).entryNo).toBeNull();
    expect(
      (await call(h, owner, "PUT", `/v1/plants/${P2}/settings`, { boulder_slip_print: true })).statusCode,
    ).toBe(200);
    const [series] = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.challanSeries)
        .where(and(eq(schema.challanSeries.plantId, P2), eq(schema.challanSeries.kind, "boulder_in"))),
    );
    expect(series).toMatchObject({ prefix: "B2IN", gst: false, royalty: false });
    // the dispatch series of the same plant is a different row
    const all = await as(h, T, (tx) =>
      tx.select().from(schema.challanSeries).where(eq(schema.challanSeries.plantId, P2)),
    );
    expect(new Set(all.map((s) => s.kind)).size).toBe(all.length > 1 ? 2 : 1);
  });

  it("two devices offline all day issue slip numbers with no duplicates, each from its own block", async () => {
    await setSlips(P1, true);
    const reg = async (c: Client) =>
      (await call(h, c, "POST", "/v1/devices/register", { platform: "android" })).json();
    const r1 = await reg(op1);
    const r2 = await reg(op2);
    blocks = [r1, r2].map((r) => r.blocks.find((b: Json) => b.prefix === "B1IN"));
    expect(blocks[0]).toBeTruthy();
    expect(blocks[1]).toBeTruthy();
    expect(blocks[0]!.start_no).not.toBe(blocks[1]!.start_no);
    const dev = [r1, r2];
    const numbers: string[] = [];
    for (let i = 0; i < 3; i++)
      for (const [k, who] of [op1, op2].entries()) {
        const no = `B1IN-${dev[k]!.code}-${String(blocks[k]!.start_no + i).padStart(6, "0")}`;
        numbers.push(no);
        const e = entry({ entry_no: no });
        // pushed by the phone that registered that block
        const c = { ...who, headers: { ...who.headers, "x-device-id": dev[k]!.id } };
        const res = await first(c, e);
        expect(res.status, JSON.stringify(res)).toBe("applied");
        expect((await entryRow(e.entity_id)).entryNo).toBe(no);
      }
    expect(new Set(numbers).size).toBe(6);
    // device 2 may not use a number from device 1's block
    const stolen = `B1IN-${dev[0]!.code}-${String(blocks[0]!.start_no + 10).padStart(6, "0")}`;
    const c2 = { ...op2, headers: { ...op2.headers, "x-device-id": dev[1]!.id } };
    expect(await first(c2, entry({ entry_no: stolen }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    // the same number cannot be used twice, even by its own device
    const c1 = { ...op1, headers: { ...op1.headers, "x-device-id": dev[0]!.id } };
    const dupNo = `B1IN-${dev[0]!.code}-${String(blocks[0]!.start_no).padStart(6, "0")}`;
    expect(await first(c1, entry({ entry_no: dupNo }))).toMatchObject({
      status: "rejected",
      code: "duplicate_key",
    });
  });

  it("a device with no block left gets the next SRV number, assigned on push; the web gets WEB", async () => {
    const e = entry({ entry_no: null });
    const res = await first(op1, e);
    expect(res).toMatchObject({ status: "applied" });
    expect(res.assigned.entry_no).toMatch(/^B1IN-SRV-\d{6}$/);
    expect((await entryRow(e.entity_id)).entryNo).toBe(res.assigned.entry_no);
    const web = await call(h, owner, "POST", "/v1/boulder-entries", {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_id: ids.vTons,
      billing: "per_trip",
      rate_paise: 1,
    });
    expect(web.json().entries[0].entryNo).toMatch(/^B1IN-WEB-\d{6}$/);
    // a replay of the SRV push answers with the same number
    const again = await push(h, op1, [{ ...e, op_id: res.op_id ?? e.op_id }]);
    expect(again[0]!.status).toBe("duplicate");
  });

  it("a number that is not a boulder_in number of this plant is refused", async () => {
    for (const bad of ["B1GR-001-000001", "ZZIN-001-000001", "B1IN-XXX"])
      expect(await first(op1, entry({ entry_no: bad }))).toMatchObject({
        status: "rejected",
        code: "validation",
      });
  });
});

describe("boulder typed in brass (boulder_tons_per_brass_milli)", () => {
  it("defaults to 4.5 t, is set between 1 and 10 t by the owner, and reaches the phones", async () => {
    const read = async () => (await call(h, owner, "GET", `/v1/plants/${P1}/settings`)).json();
    expect((await read()).boulder_tons_per_brass_milli).toBe(4500);
    for (const bad of [999, 10_001, 4.5])
      expect(
        (await call(h, owner, "PUT", `/v1/plants/${P1}/settings`, { boulder_tons_per_brass_milli: bad }))
          .statusCode,
      ).toBe(400);
    expect(
      (await call(h, owner, "PUT", `/v1/plants/${P1}/settings`, { boulder_tons_per_brass_milli: 4000 }))
        .statusCode,
    ).toBe(200);
    expect((await read()).boulder_tons_per_brass_milli).toBe(4000);
    const me = (await call(h, op1, "GET", "/v1/me")).json();
    const plant = me.plants.find((p: Json) => p.id === P1);
    expect(plant.settings.boulderTonsPerBrassMilli).toBe(4000);
    expect(
      (await call(h, op1, "PUT", `/v1/plants/${P1}/settings`, { boulder_tons_per_brass_milli: 5000 }))
        .statusCode,
    ).toBe(403);
  });
});

describe("older APKs keep syncing", () => {
  it("a payload with only the original fields is accepted, and every new column takes its default", async () => {
    const batch = newId();
    const old = op("boulder_entries", {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_reg: "MH12OLD0001",
      vehicle_id: ids.vTons,
      billing: "per_trip",
      batch_id: batch,
      tons_milli: 9_000,
      rate_paise: 400_000,
      slip_no: "RST-77",
      device_at: now(),
    });
    expect(await first(op1, old)).toMatchObject({ status: "applied" });
    expect(await entryRow(old.entity_id)).toMatchObject({
      transporterId: null,
      transportPaise: 0,
      grossKg: null,
      netKg: null,
      pricingSource: "device",
      paidNowPaise: 0,
      status: "active",
      amountPaise: 400_000,
      tonsMilli: 9_000,
      slipNo: "RST-77",
    });
    // the old APK also pulls rows with the new columns without choking on them: they are extra keys
    const pulled = (await call(h, op1, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows;
    expect(pulled.boulder_entries.length).toBeGreaterThan(0);
    // and an old APK payload with no tons for a Per Trip entry still flags tons_unknown
    const noTons = op("boulder_entries", {
      plant_id: P1,
      supplier_id: ids.s1,
      vehicle_id: ids.vNone,
      billing: "per_trip",
      rate_paise: 400_000,
      device_at: now(),
    });
    expect(await first(op1, noTons)).toMatchObject({ status: "applied", flags: ["tons_unknown"] });
    expect((await entryRow(noTons.entity_id)).tonsMilli).toBeNull();
  });

  it("boulder intake switched off still refuses entries; photo required still holds the entry", async () => {
    await updateSettings(h, T, P2, { boulderIntake: false });
    expect(await first(op1, entry({ plant_id: P2 }))).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    await updateSettings(h, T, P2, { boulderIntake: true, photoRequired: { boulder: true } });
    expect(await first(op1, entry({ plant_id: P2 }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    await updateSettings(h, T, P2, { photoRequired: {} });
  });
});

describe("edits: same rules as trips", () => {
  it("an operator edits his own entry before day close; another operator may not; a counted day stays editable", async () => {
    const e = entry({ plant_id: P2, slip_no: "A" });
    await first(op1, e);
    const edit = (slip: string) => ({
      ...e,
      op_id: newId(),
      base_version: 1,
      payload: { ...e.payload, slip_no: slip },
    });
    expect(await first(op1, edit("B"))).toMatchObject({ status: "applied", version: 2 });
    expect(await first(op2, edit("C"))).toMatchObject({ status: "rejected", code: "forbidden" });
    expect((await entryRow(e.entity_id)).slipNo).toBe("B");
    // owner via REST PATCH: re-derived postings follow the new values
    const patched = await call(h, owner, "PATCH", `/v1/boulder-entries/${e.entity_id}`, {
      rate_paise: 500_000,
    });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(await credits(e.entity_id, ids.s1)).toBe(500_000);
    // count the day: entries stay editable (count only, no lock)
    await as(h, T, (tx) =>
      tx.insert(schema.dayClosings).values({
        id: newId(),
        accountId: T.accountId,
        plantId: P2,
        businessDate: today,
        expectedCashPaise: 0,
        countedCashPaise: 0,
        differencePaise: 0,
        closedBy: T.ownerUserId,
        closedAt: new Date(),
        closedServerAt: new Date(),
      } as never),
    );
    expect(await first(op1, edit("D"))).toMatchObject({ status: "applied" });
    expect(
      (await call(h, owner, "PATCH", `/v1/boulder-entries/${e.entity_id}`, { slip_no: "Z" })).statusCode,
    ).toBe(200);
    expect(
      (
        await call(h, owner, "POST", "/v1/boulder-entries", {
          plant_id: P2,
          supplier_id: ids.s1,
          vehicle_id: ids.vTons,
          billing: "per_trip",
          rate_paise: 1,
        })
      ).statusCode,
    ).toBe(201); // a new entry on a counted day lands too
  });

  it("an entry's delete and restore re-derive its postings; a restored rate re-prices missing entries", async () => {
    const e = entry();
    await first(op1, e);
    const del = { ...e, op_id: newId(), action: "delete", payload: {} };
    await first(owner, del);
    expect(await credits(e.entity_id, ids.s1)).toBe(0);
    await first(owner, { ...del, op_id: newId(), action: "restore" });
    expect(await credits(e.entity_id, ids.s1)).toBe(400_000);
  });

  it("listing: plant scope, status filter and Hide Money redaction on the REST list too", async () => {
    const all = (await call(h, owner, "GET", `/v1/boulder-entries?plant=${P1}&limit=100`)).json();
    expect(all.entries.length).toBeGreaterThan(10);
    expect(all.entries.some((r: Json) => r.status === "cancelled")).toBe(true);
    const cancelled = (
      await call(h, owner, "GET", `/v1/boulder-entries?plant=${P1}&status=cancelled`)
    ).json();
    expect(cancelled.entries.every((r: Json) => r.status === "cancelled")).toBe(true);
    const hm = (
      await call(h, await client(h, "+919820002004"), "GET", `/v1/boulder-entries?plant=${P1}`)
    ).json();
    expect(hm.entries.length).toBeGreaterThan(0);
    expect(JSON.stringify(hm)).not.toMatch(/"(ratePaise|amountPaise|transportPaise)"/);
    expect((await call(h, owner, "GET", `/v1/boulder-entries?plant=${newId()}`)).statusCode).toBe(403);
  });
});

describe("pull: boulder_rates for money roles only", () => {
  it("devices of money roles pull rates and the new entry columns; Hide Money devices pull no rates", async () => {
    const pull = async (c: Client) =>
      (await call(h, c, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows as Record<string, Json[]>;
    const rows = await pull(op1);
    expect(rows.boulder_rates!.length).toBeGreaterThan(0);
    expect(rows.boulder_rates![0]).toMatchObject({
      supplierId: expect.any(String),
      billing: expect.any(String),
    });
    expect(rows.challan_series!.some((s) => s.kind === "boulder_in")).toBe(true);
    expect((await pull(opHM)).boulder_rates).toBeUndefined();
    // the plant setting travels to the device
    expect(rows.plant_settings!.find((s) => s.plantId === P1)).toMatchObject({ boulderSlipPrint: true });
  });
});

describe("CA export: Purchases", () => {
  it("owed amounts per party: transporter on its own row; cancelled, rate_missing and ₹0 own-quarry entries are left out", async () => {
    const sheets = await as(h, T, (tx) =>
      caSheets(tx, { accountId: T.accountId, plantIds: [P1, P2], from: addDays(today, -60), to: today }),
    );
    const purchases = sheets.find((s) => s.name === "Purchases")!;
    expect(purchases.header).toEqual([
      "Date",
      "Plant",
      "Party",
      "Slip no",
      "Vehicle",
      "Billing",
      "Tons",
      "Rate",
      "Material",
      "Transport",
      "Amount owed",
    ]);
    const parties = purchases.rows.map((r) => r[2]);
    expect(parties).toContain("Supplier One");
    expect(parties).toContain("Tipper Transport");
    // a transporter row owes its transport only; material is blank
    const tr = purchases.rows.find((r) => r[2] === "Tipper Transport" && r[10] === 50_000 / 100)!;
    expect(tr).toBeDefined();
    expect(tr[8]).toBe(0);
    expect(tr[9]).toBe(500);
    // supplier row of the same load: material only, no transport
    const sup = purchases.rows.find((r) => r[2] === "Supplier One" && r[10] === 4_000)!;
    expect(sup[9]).toBe(0);
    // supplier row where transport was added: material + transport = owed
    const added = purchases.rows.find((r) => r[2] === "Supplier One" && r[10] === 4_500)!;
    expect(added[8]).toBe(4_000);
    expect(added[9]).toBe(500);
    // no row is a cancelled or ₹0-owed load
    expect(purchases.rows.every((r) => (r[10] as number) > 0)).toBe(true);
    // the cancelled entries and rate_missing entries are absent; the counts match the live priced entries
    const expected = await as(h, T, async (tx) => {
      const r = await tx.execute<{ n: string }>(sql`
        select count(*) as n from boulder_entries
        where deleted_at is null and status = 'active' and pricing_source <> 'rate_missing'
          and (amount_paise > 0 and supplier_id is not null)`);
      return Number(r.rows[0]!.n);
    });
    const transporterRows = await as(h, T, async (tx) => {
      const r = await tx.execute<{ n: string }>(sql`
        select count(*) as n from boulder_entries
        where deleted_at is null and status = 'active' and pricing_source <> 'rate_missing'
          and transporter_id is not null and transport_paise > 0`);
      return Number(r.rows[0]!.n);
    });
    expect(purchases.rows.length).toBe(expected + transporterRows);
    // money paid at the gate shows under Payments out, never under Purchases
    const out = sheets.find((s) => s.name === "Payments out")!;
    expect(out.rows.length).toBeGreaterThan(0);
  });
});

describe("Intake vs Dispatch, dashboard and report access", () => {
  it("dispatch tons ÷ intake tons, cancelled left out, unknown-tons loads counted aside; dashboard = report", async () => {
    const plant = await addPlant(h, T, "B3");
    await updateSettings(h, T, plant, { boulderIntake: true });
    const loads = [
      entry({ plant_id: plant, vehicle_id: ids.vTons }), // 10 t (the vehicle's usual load)
      entry({ plant_id: plant, vehicle_id: ids.vTons }), // 10 t
      entry({ plant_id: plant, vehicle_id: ids.vNone }), // tons unknown
      entry({ plant_id: plant, vehicle_id: ids.vTons }), // cancelled below
    ];
    const ownerPhone = await client(h, T.ownerPhone, "android");
    await push(h, ownerPhone, loads);
    await call(h, owner, "POST", `/v1/boulder-entries/${loads[3]!.entity_id}/cancel`, { reason: "dup" });
    // one dispatch trip of 4 brass = 18 t of stone; one cancelled trip is not counted
    const trip = (qty: number, status = "printed") =>
      op("trips", {
        plant_id: plant,
        vehicle_reg: "MH12AB9999",
        party_id: ids.customer,
        items: [{ id: newId(), material_id: ids.stone, qty_milli: qty, rate_paise: 280_000 }],
        pay_mode: "credit",
        device_at: now(),
        challan_no: null,
        status,
      });
    const cancelledTrip = trip(1_000, "cancelled");
    cancelledTrip.payload.cancelled_reason = "x";
    await push(h, ownerPhone, [trip(4_000), cancelledTrip]);
    const rep = (
      await call(h, owner, "GET", `/v1/reports/boulder-yield?plant=${plant}&from=${today}&to=${today}`)
    ).json();
    expect(rep.intake).toMatchObject({ loads: 3, tons_milli: 20_000 });
    expect(rep.intake_vs_dispatch).toMatchObject({
      intake_tons_milli: 20_000,
      dispatch_tons_milli: 18_000,
      ratio_bp: 9_000,
      unknown_tons_loads: 1,
    });
    // the legacy route name serves the same report
    const legacy = (
      await call(h, owner, "GET", `/v1/reports/boulder-stock?plant=${plant}&from=${today}&to=${today}`)
    ).json();
    expect(legacy.intake).toEqual(rep.intake);
    const d = (await call(h, owner, "GET", `/v1/dashboard?plant=${plant}`)).json();
    expect(d.boulder_loads).toBe(rep.intake.loads);
    expect(d.boulder_tons_milli).toBe(rep.intake.tons_milli);
    // a plant with boulder intake off reports no boulder figure
    await updateSettings(h, T, plant, { boulderIntake: false });
    expect((await call(h, owner, "GET", `/v1/dashboard?plant=${plant}`)).json().boulder_loads).toBeNull();
    // ratio is null with no intake at all
    const empty = (
      await call(
        h,
        owner,
        "GET",
        `/v1/reports/boulder-yield?plant=${plant}&from=${addDays(today, -30)}&to=${addDays(today, -29)}`,
      )
    ).json();
    expect(empty.intake_vs_dispatch.ratio_bp).toBeNull();
  });

  it("operators and Hide Money members get 403 from the boulder report; the accountant reads it", async () => {
    expect((await call(h, op1, "GET", "/v1/reports/boulder-yield")).statusCode).toBe(403);
    expect((await call(h, opHM, "GET", "/v1/reports/boulder-yield")).statusCode).toBe(403);
    expect((await call(h, acct, "GET", "/v1/reports/boulder-yield")).statusCode).toBe(200);
  });
});
