import { Writable } from "node:stream";
import { createDb, type DbHandle, schema, withTenant } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createAccount } from "../src/admin/create-account.ts";
import { type App, buildApp } from "../src/app.ts";
import { createAuth, placeholderEmailForPhone } from "../src/auth.ts";
import { loadEnv } from "../src/env.ts";
import { createLogger } from "../src/logger.ts";

let dbh: DbHandle;
let redis: Redis;
let app: App;
let auth: ReturnType<typeof createAuth>;

const PASSWORD = "trip-test-password-1";
const ids = {
  account: "",
  plant: "",
  owner: "",
  customer: newId(),
  tight: newId(), // customer with a low credit limit, policy block
  transporter: newId(),
  material: newId(),
  material2: newId(),
  vehicle: newId(),
};
let ownerHeaders: Record<string, string>;
let operatorHeaders: Record<string, string>;
let pricedOperatorHeaders: Record<string, string>; // an operator who sees money
let otherAccountParty: string;

async function signIn(phone: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: phone, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return res.headers["set-auth-token"] as string;
}

async function webDevice(token: string): Promise<Record<string, string>> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/devices/register",
    headers: { authorization: `Bearer ${token}` },
    payload: { platform: "web" },
  });
  expect(res.statusCode).toBe(201);
  return { authorization: `Bearer ${token}`, "x-device-id": res.json().id };
}

/** An operator with Hide Money, created the way the admin script creates the owner. */
async function addOperator(phone: string, hideMoney = true): Promise<void> {
  const ctx = await auth.$context;
  const u = await ctx.internalAdapter.createUser(
    { name: "Operator", email: placeholderEmailForPhone(phone) },
    { method: "admin" },
  );
  await ctx.internalAdapter.updateUser(u.id, { phoneNumber: phone, phoneNumberVerified: false });
  await ctx.internalAdapter.linkAccount({
    userId: u.id,
    providerId: "credential",
    accountId: u.id,
    password: await ctx.password.hash(PASSWORD),
  });
  const userId = newId();
  await withTenant(dbh.db, ids.account, async (tx) => {
    await tx.insert(schema.users).values({ id: userId, authUserId: u.id, name: "Operator", phone });
    await tx.insert(schema.memberships).values({
      id: newId(),
      accountId: ids.account,
      userId,
      role: "operator",
      plantIds: [ids.plant],
      hideMoney,
      historyDays: 2,
    });
  });
}

const trip = (over: Record<string, unknown> = {}) => ({
  plant_id: ids.plant,
  vehicle_id: ids.vehicle,
  party_id: ids.customer,
  items: [{ material_id: ids.material, qty_milli: 3500 }],
  pay_mode: "credit",
  ...over,
});

const post = (headers: Record<string, string>, payload: unknown) =>
  app.inject({ method: "POST", url: "/v1/trips", headers, payload: payload as object });

beforeAll(async () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: inject("db").appUrl,
    VALKEY_URL: inject("valkeyUrl"),
    PUBLIC_API_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
    // Test files share one Valkey and one client IP; keep the per-IP limit out of their way.
    RATE_LIMIT_PER_MIN: "100000",
  });
  dbh = createDb({ connectionString: env.DATABASE_URL, max: 8 });
  redis = new Redis(env.VALKEY_URL);
  auth = createAuth({
    db: dbh.db,
    baseURL: env.PUBLIC_API_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [],
    production: false,
  });
  const sink = new Writable({ write: (_c, _e, cb) => cb() });
  app = await buildApp({
    env,
    log: createLogger({ level: "info", service: "api", appVersion: "test" }, sink),
    db: dbh.db,
    redis,
    auth,
  });
  await app.ready();

  const base = {
    plan: "single_plant",
    status: "active",
    ownerName: "Owner",
    ownerPassword: PASSWORD,
  } as const;
  const created = await createAccount(
    { db: dbh.db, auth },
    { ...base, accountName: "Trips Co", ownerPhone: "+919700000001", plantName: "Main", plantCode: "T1" },
  );
  ids.account = created.accountId;
  ids.plant = created.plantId;
  ids.owner = created.ownerUserId;
  const a = ids.account;
  await withTenant(dbh.db, a, async (tx) => {
    await tx.insert(schema.parties).values([
      { id: ids.customer, accountId: a, type: "customer", name: "Patil Builders", stateCode: "27" },
      {
        id: ids.tight,
        accountId: a,
        type: "customer",
        name: "Tight Credit",
        creditLimitPaise: 100_000,
        creditPolicy: "block",
      },
      { id: ids.transporter, accountId: a, type: "transporter", name: "Shinde Transport" },
    ]);
    await tx.insert(schema.materials).values([
      {
        id: ids.material,
        accountId: a,
        nameMr: "खडी 20mm",
        tonsPerBrassMilli: 4500,
        defaultRatePaise: 300_000,
      },
      { id: ids.material2, accountId: a, nameMr: "क्रश सँड", tonsPerBrassMilli: 4000, defaultRatePaise: 0 },
    ]);
    await tx.insert(schema.rates).values({
      id: newId(),
      accountId: a,
      materialId: ids.material,
      partyId: ids.customer,
      ratePaise: 280_000,
      effectiveFrom: "2026-01-01",
    });
    await tx.insert(schema.vehicles).values({
      id: ids.vehicle,
      accountId: a,
      regNo: "MH12AB1234",
      ownerType: "hired",
      tareKg: 9_000,
      capacityBrassMilli: 3000,
    });
  });
  await addOperator("+919700000002");
  await addOperator("+919700000003", false);

  const other = await createAccount(
    { db: dbh.db, auth },
    { ...base, accountName: "Other Co", ownerPhone: "+919700000009", plantName: "X", plantCode: "X1" },
  );
  otherAccountParty = newId();
  await withTenant(dbh.db, other.accountId, (tx) =>
    tx
      .insert(schema.parties)
      .values({ id: otherAccountParty, accountId: other.accountId, type: "customer", name: "Not yours" }),
  );

  ownerHeaders = await webDevice(await signIn("+919700000001"));
  operatorHeaders = await webDevice(await signIn("+919700000002"));
  pricedOperatorHeaders = await webDevice(await signIn("+919700000003"));
});

afterAll(async () => {
  await app.close();
  await dbh.close();
  await redis.quit();
});

describe("POST /v1/trips: access", () => {
  it("needs a session and a registered device", async () => {
    expect((await post({}, trip())).json().code).toBe("unauthorized");
    const noDevice = await post({ authorization: ownerHeaders.authorization! }, trip());
    expect(noDevice.statusCode).toBe(401);
    const unknown = await post({ ...ownerHeaders, "x-device-id": newId() }, trip());
    expect(unknown.json()).toMatchObject({ code: "unauthorized", details: { reason: "unknown_device" } });
  });

  it("another account's party is invisible (tenancy)", async () => {
    const res = await post(ownerHeaders, trip({ party_id: otherAccountParty }));
    expect(res.statusCode).toBe(404);
  });

  it("a revoked device is refused", async () => {
    const h = await webDevice(ownerHeaders.authorization!.slice(7));
    await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .update(schema.devices)
        .set({ revokedAt: new Date() })
        .where(eq(schema.devices.id, h["x-device-id"]!)),
    );
    expect((await post(h, trip())).json().code).toBe("device_revoked");
  });
});

describe("POST /v1/trips: pricing, numbering, postings", () => {
  it("weighbridge trip: qty from gross − tare, customer rate, WEB challan, postings", async () => {
    const res = await post(
      ownerHeaders,
      trip({ items: [{ material_id: ids.material }], gross_kg: 24_750, tare_kg: 9_000 }),
    );
    expect(res.statusCode).toBe(201);
    const { trip: t, items, flags } = res.json();
    // 15.75 t ÷ 4.5 t/brass = 3.5 brass × ₹2,800 = ₹9,800
    expect(items[0]).toMatchObject({ qtyMilli: 3500, qtyTonMilli: 15_750, ratePaise: 280_000 });
    expect(t).toMatchObject({
      challanNo: "T1N--WEB-000001",
      netKg: 15_750,
      totalPaise: 980_000,
      status: "entered",
      pricingSource: "device",
    });
    expect(Number(t.serverSeq)).toBeGreaterThan(0);
    expect(flags).toEqual(["oversell_warning"]);

    const rows = await withTenant(dbh.db, ids.account, async (tx) => ({
      party: await tx.select().from(schema.partyPostings).where(eq(schema.partyPostings.sourceId, t.id)),
      stock: await tx.select().from(schema.stockPostings).where(eq(schema.stockPostings.sourceId, t.id)),
      audit: await tx.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, t.id)),
    }));
    expect(rows.party).toMatchObject([{ sourceType: "trip", debitPaise: 980_000, creditPaise: 0 }]);
    expect(rows.stock).toMatchObject([{ sourceType: "sold", deltaBrassMilli: -3500 }]);
    expect(rows.audit[0]).toMatchObject({ action: "create", actorUserId: ids.owner });
  });

  it("tare > gross is a validation error (scenario 5)", async () => {
    const res = await post(ownerHeaders, trip({ items: [{ material_id: ids.material }], gross_kg: 8_000 }));
    expect(res.json()).toMatchObject({ code: "validation", details: { keys: ["tare_exceeds_gross"] } });
  });

  it("gate cash part-payment posts through payments only (scenario 12)", async () => {
    const res = await post(
      ownerHeaders,
      trip({ pay_mode: "partial", gate_payment: { method: "cash", amount_paise: 500_000 } }),
    );
    expect(res.statusCode).toBe(201);
    const { trip: t, paymentId } = res.json();
    expect(t).toMatchObject({ challanNo: "T1N--WEB-000002", paidNowPaise: 500_000, totalPaise: 980_000 });
    const rows = await withTenant(dbh.db, ids.account, async (tx) => ({
      party: await tx.select().from(schema.partyPostings).where(eq(schema.partyPostings.sourceId, paymentId)),
      cash: await tx.select().from(schema.cashPostings).where(eq(schema.cashPostings.sourceId, paymentId)),
    }));
    expect(rows.party).toMatchObject([{ sourceType: "payment", creditPaise: 500_000 }]);
    expect(rows.cash).toMatchObject([{ amountPaise: 500_000 }]);
  });

  it("pay mode and gate payment must agree", async () => {
    const res = await post(ownerHeaders, trip({ pay_mode: "cash" }));
    expect(res.json()).toMatchObject({ code: "validation", details: { keys: ["pay_mode_mismatch"] } });
  });

  it("typed rate ≠ looked-up rate is saved and flagged (scenario 3)", async () => {
    const res = await post(
      ownerHeaders,
      trip({ items: [{ material_id: ids.material, qty_milli: 1000, rate_paise: 1 }] }),
    );
    expect(res.statusCode).toBe(201);
    // Every trip here is the same truck, customer and material within minutes: that warning is its own test.
    expect(res.json().flags.filter((f: string) => f !== "duplicate_trip_warning")).toEqual([
      "rate_override",
      "oversell_warning",
    ]);
    expect(res.json().items[0].rateId).toBeNull();
  });

  it("third pass #4: an operator trips at the set rate; a typed rate or a discount is refused", async () => {
    for (const over of [
      { items: [{ material_id: ids.material, qty_milli: 1000, rate_paise: 1 }] },
      { discount_paise: 100 },
    ]) {
      const res = await post(pricedOperatorHeaders, trip(over));
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json()).toMatchObject({ code: "forbidden", details: { reason: "price_locked" } });
    }
    const res = await post(
      pricedOperatorHeaders,
      trip({ items: [{ material_id: ids.material, qty_milli: 1000 }] }),
    );
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().flags).not.toContain("rate_override");
    expect(res.json().items[0].rateId).not.toBeNull();
  });

  it("no rate saves quantity at zero without a rate override (scenario 2)", async () => {
    const res = await post(ownerHeaders, trip({ items: [{ material_id: ids.material2, qty_milli: 1000 }] }));
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().trip.totalPaise).toBe(0);
    expect(res.json().items[0]).toMatchObject({ qtyMilli: 1000, ratePaise: 0, rateId: null });
    expect(res.json().flags).not.toContain("rate_override");
    const id = res.json().trip.id;
    const stock = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.stockPostings).where(eq(schema.stockPostings.sourceId, id)),
    );
    expect(stock).toMatchObject([{ sourceType: "sold", deltaBrassMilli: -1000 }]);
  });

  it("freight to a transporter posts a payable; brass-only capacity edit is flagged", async () => {
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.update(schema.plants).set({ mode: "brass_only" }).where(eq(schema.plants.id, ids.plant)),
    );
    const res = await post(
      ownerHeaders,
      trip({
        items: [{ material_id: ids.material, qty_milli: 2500 }],
        freight: {
          basis: "fixed",
          payee: "transporter",
          transporter_id: ids.transporter,
          amount_paise: 150_000,
        },
      }),
    );
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.update(schema.plants).set({ mode: "weighbridge" }).where(eq(schema.plants.id, ids.plant)),
    );
    expect(res.statusCode).toBe(201);
    const { trip: t, flags } = res.json();
    expect(flags.filter((f: string) => f !== "duplicate_trip_warning")).toEqual([
      "capacity_edited",
      "oversell_warning",
    ]);
    expect(t).toMatchObject({ freightAmountPaise: 150_000, freightBilled: false, totalPaise: 700_000 });
    const payable = await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .select()
        .from(schema.partyPostings)
        .where(
          and(eq(schema.partyPostings.sourceId, t.id), eq(schema.partyPostings.partyId, ids.transporter)),
        ),
    );
    expect(payable).toMatchObject([{ sourceType: "freight_payable", creditPaise: 150_000 }]);
  });

  it("concurrent trips get distinct consecutive numbers (advisory lock)", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => post(ownerHeaders, trip())));
    const nos = results.map((r) => r.json().trip.challanNo as string).sort();
    expect(new Set(nos).size).toBe(5);
    const seqs = nos.map((n) => Number(n.slice(-6)));
    expect(seqs[4]! - seqs[0]!).toBe(4);
  });

  it("Σ trip totals = Σ trip debits in the ledger", async () => {
    const sums = await withTenant(dbh.db, ids.account, async (tx) => ({
      trips: await tx.select({ t: schema.trips.totalPaise }).from(schema.trips),
      debits: await tx
        .select({ d: schema.partyPostings.debitPaise })
        .from(schema.partyPostings)
        .where(eq(schema.partyPostings.sourceType, "trip")),
    }));
    const total = sums.trips.reduce((s, r) => s + r.t, 0);
    expect(total).toBeGreaterThan(0);
    expect(sums.debits.reduce((s, r) => s + r.d, 0)).toBe(total);
  });
});

describe("POST /v1/trips: credit, day close", () => {
  it("over limit with Block refuses, owner override saves and audits (scenario 9)", async () => {
    const blocked = await post(ownerHeaders, trip({ party_id: ids.tight }));
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().code).toBe("credit_limit_block");
    const ok = await post(ownerHeaders, trip({ party_id: ids.tight, credit_override: true }));
    expect(ok.statusCode).toBe(201);
    expect(ok.json().flags).toEqual(["credit_override", "oversell_warning"]);
    const [p] = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.parties).where(eq(schema.parties.id, ids.tight)),
    );
    expect(p!.creditState).toBe("block");
  });

  it("a counted day still takes a late trip (count only, no lock)", async () => {
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.insert(schema.dayClosings).values({
        id: newId(),
        accountId: ids.account,
        plantId: ids.plant,
        businessDate: "2026-01-15",
        expectedCashPaise: 0,
        countedCashPaise: 0,
        differencePaise: 0,
        closedBy: ids.owner,
        closedServerAt: new Date(),
      }),
    );
    const res = await post(ownerHeaders, trip({ device_at: "2026-01-15T10:00:00+05:30" }));
    expect(res.statusCode).toBe(201);
    expect(res.json().code).toBeUndefined();
  });
});

describe("POST /v1/trips: Hide Money", () => {
  it.each([
    ["rate", { items: [{ material_id: "MAT", qty_milli: 1000, rate_paise: 1 }] }],
    ["discount", { discount_paise: 100 }],
    ["freight amount", { freight: { basis: "fixed", payee: "own", amount_paise: 100 } }],
    ["freight rate", { freight: { basis: "per_ton_km", payee: "own", km_x10: 10, rate_paise: 100 } }],
  ])("%s from a Hide Money member is refused", async (_name, over) => {
    const payload = JSON.parse(JSON.stringify(trip(over)).replace('"MAT"', JSON.stringify(ids.material)));
    const res = await post(operatorHeaders, payload);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "forbidden", details: { reason: "hide_money" } });
  });

  it("qty-only trip is priced on the server and returned without money", async () => {
    const res = await post(
      operatorHeaders,
      trip({ pay_mode: "cash", gate_payment: { method: "cash", amount_paise: 200_000 } }),
    );
    expect(res.statusCode).toBe(201);
    const { trip: t, items } = res.json();
    expect(t).not.toHaveProperty("totalPaise");
    expect(t).not.toHaveProperty("taxablePaise");
    expect(items[0]).not.toHaveProperty("ratePaise");
    expect(items[0]).toMatchObject({ qtyMilli: 3500 });
    expect(t.paidNowPaise).toBe(200_000); // the gate cash they typed
    // §14: that one payment amount is the only money in the whole response.
    const moneyKeys = (o: object) => Object.keys(o).filter((k) => /Paise$|Bp$|^rate/.test(k));
    expect(moneyKeys(t)).toEqual(["paidNowPaise"]);
    for (const i of items) expect(moneyKeys(i)).toEqual([]);
    const [payment] = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.tripId, t.id)),
    );
    expect(payment).toMatchObject({ method: "cash", amountPaise: 200_000, direction: "in" });
    const [stored] = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.trips).where(eq(schema.trips.id, t.id)),
    );
    expect(stored).toMatchObject({ pricingSource: "server", totalPaise: 980_000 });
  });
});

describe("materials with blank tons per brass and HSN", () => {
  it("a material with blank tons per brass and HSN converts at the standard 4.5 t and keeps HSN empty", async () => {
    const blank = newId();
    await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .insert(schema.materials)
        .values({ id: blank, accountId: ids.account, nameMr: "Blank", defaultRatePaise: 0 }),
    );
    const res = await post(
      ownerHeaders,
      trip({ items: [{ material_id: blank }], gross_kg: 24_750, tare_kg: 9_000 }),
    );
    expect(res.statusCode).toBe(201);
    // 15.75 t ÷ 4.5 t/brass = 3.5 brass
    expect(res.json().items[0]).toMatchObject({ qtyMilli: 3500, tonsPerBrassMilli: 4500, hsn: null });
  });
});
