import { Writable } from "node:stream";
import { createDb, type DbHandle, schema, withTenant } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createAccount } from "../src/admin/create-account.ts";
import { type App, buildApp } from "../src/app.ts";
import { createAuth, placeholderEmailForPhone } from "../src/auth.ts";
import { loadEnv } from "../src/env.ts";
import { createLogger } from "../src/logger.ts";
import { type Client, enrollTotp, type Harness } from "./support.ts";

// docs/spec/sync-numbering.md: devices, number blocks, push, pull; QA scenarios 18–28, 61, 62, 65.

let dbh: DbHandle;
let redis: Redis;
let app: App;
let auth: ReturnType<typeof createAuth>;

const PASSWORD = "sync-test-password-1";
const OWNER_PHONE = "+919600000001";
const ids = {
  account: "",
  plant: "",
  owner: "",
  operatorUser: newId(),
  customer: newId(),
  material: newId(),
  vehicle: newId(),
};

interface Device {
  headers: Record<string, string>;
  id: string;
  code: string | null;
  blocks: { id: string; series_id: string; start_no: number; end_no: number; prefix: string }[];
}
let phoneA: Device; // owner's phone
let phoneB: Device; // owner's second phone
let operatorPhone: Device; // Hide Money operator, history_days = 2
let ownerToken: string;

const challan = (d: Device, seq: number) => `S1N--${d.code}-${String(seq).padStart(6, "0")}`;
const today = () => businessDateIST(new Date());

async function signIn(phone: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: phone, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return res.headers["set-auth-token"] as string;
}

async function register(token: string, platform = "android"): Promise<Device> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/devices/register",
    headers: { authorization: `Bearer ${token}` },
    payload: { platform },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { ...body, headers: { authorization: `Bearer ${token}`, "x-device-id": body.id } };
}

async function addOperator(phone: string): Promise<void> {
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
  await withTenant(dbh.db, ids.account, async (tx) => {
    await tx.insert(schema.users).values({ id: ids.operatorUser, authUserId: u.id, name: "Operator", phone });
    await tx.insert(schema.memberships).values({
      id: newId(),
      accountId: ids.account,
      userId: ids.operatorUser,
      role: "operator",
      plantIds: [ids.plant],
      hideMoney: true,
      historyDays: 2,
    });
  });
}

type Json = Record<string, unknown>;
const op = (entity: string, payload: Json, over: Json = {}) => ({
  op_id: newId(),
  entity,
  entity_id: newId(),
  action: "upsert",
  base_version: null,
  payload,
  ...over,
});

const tripPayload = (over: Json = {}) => ({
  plant_id: ids.plant,
  vehicle_id: ids.vehicle,
  party_id: ids.customer,
  items: [{ id: newId(), material_id: ids.material, qty_milli: 3000, rate_paise: 280_000 }],
  pay_mode: "credit",
  device_at: new Date().toISOString(),
  challan_no: null,
  status: "printed",
  ...over,
});

async function push(d: Device, ops: object[], headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/sync/push",
    headers: { ...d.headers, ...headers },
    payload: { ops },
  });
  return res;
}
async function pushOk(d: Device, ops: object[]) {
  const res = await push(d, ops);
  expect(res.statusCode).toBe(200);
  return res.json().results as Json[];
}

async function pull(d: Device, cursor = 0, limit = 1000) {
  const res = await app.inject({
    method: "GET",
    url: `/v1/sync/pull?cursor=${cursor}&limit=${limit}`,
    headers: d.headers,
  });
  expect(res.statusCode).toBe(200);
  return res.json() as {
    rows: Record<string, Json[]>;
    tombstones: Json[];
    next_cursor: number;
    has_more: boolean;
  };
}

/** Pulls every page from a cursor, as the client loop does. */
async function pullAll(d: Device, cursor = 0, limit = 1000) {
  const rows: Record<string, Json[]> = {};
  let next = cursor;
  for (;;) {
    const page = await pull(d, next, limit);
    for (const [e, list] of Object.entries(page.rows)) rows[e] = [...(rows[e] ?? []), ...list];
    expect(page.next_cursor).toBeGreaterThanOrEqual(next);
    next = page.next_cursor;
    if (!page.has_more) return { rows, cursor: next };
  }
}

const tripRow = async (id: string) => {
  const [t] = await withTenant(dbh.db, ids.account, (tx) =>
    tx.select().from(schema.trips).where(eq(schema.trips.id, id)),
  );
  return t;
};

beforeAll(async () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: inject("db").appUrl,
    VALKEY_URL: inject("valkeyUrl"),
    PUBLIC_API_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
    SYNC_PUSH_PER_SEC: "1000",
    RATE_LIMIT_PER_MIN: "100000",
  });
  dbh = createDb({ connectionString: env.DATABASE_URL, max: 12 });
  redis = new Redis(env.VALKEY_URL);
  auth = createAuth({
    db: dbh.db,
    baseURL: env.PUBLIC_API_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [],
    production: false,
  });
  app = await buildApp({
    env,
    log: createLogger(
      { level: "info", service: "api", appVersion: "test" },
      new Writable({ write: (_c, _e, cb) => cb() }),
    ),
    db: dbh.db,
    redis,
    auth,
  });
  await app.ready();

  const created = await createAccount(
    { db: dbh.db, auth },
    {
      accountName: "Sync Co",
      plan: "single_plant",
      status: "active",
      ownerName: "Owner",
      ownerPhone: OWNER_PHONE,
      ownerPassword: PASSWORD,
      plantName: "Main",
      plantCode: "S1",
    },
  );
  ids.account = created.accountId;
  ids.plant = created.plantId;
  ids.owner = created.ownerUserId;
  const a = ids.account;
  await withTenant(dbh.db, a, async (tx) => {
    await tx.insert(schema.parties).values({
      id: ids.customer,
      accountId: a,
      type: "customer",
      name: "Patil Builders",
      creditLimitPaise: 500_000_000,
      creditPolicy: "warn",
    });
    await tx.insert(schema.materials).values({
      id: ids.material,
      accountId: a,
      nameMr: "खडी 20mm",
      tonsPerBrassMilli: 4500,
      defaultRatePaise: 300_000,
    });
    await tx.insert(schema.rates).values({
      id: newId(),
      accountId: a,
      materialId: ids.material,
      partyId: ids.customer,
      ratePaise: 280_000,
      effectiveFrom: "2026-01-01",
    });
    await tx
      .insert(schema.vehicles)
      .values({ id: ids.vehicle, accountId: a, regNo: "MH12AB1234", ownerType: "hired" });
  });
  await addOperator("+919600000002");

  ownerToken = await signIn(OWNER_PHONE);
  phoneA = await register(ownerToken);
  phoneB = await register(ownerToken);
  operatorPhone = await register(await signIn("+919600000002"));
});

afterAll(async () => {
  await app.close();
  await dbh.close();
  await redis.quit();
});

describe("devices and number blocks", () => {
  it("mobile devices get a base36 code and a first 1,000-number block; web gets neither", async () => {
    expect(phoneA.code).toMatch(/^[0-9A-Z]{3}$/);
    expect(phoneA.blocks).toMatchObject([{ prefix: "S1N-", start_no: 1, end_no: 1000 }]);
    const web = await register(ownerToken, "web");
    expect(web).toMatchObject({ code: null, blocks: [] });
  });

  it("27: two devices on the same series get disjoint blocks", () => {
    expect(phoneB.blocks[0]!.series_id).toBe(phoneA.blocks[0]!.series_id);
    expect(phoneB.blocks[0]).toMatchObject({ start_no: 1001, end_no: 2000 });
    expect(operatorPhone.blocks[0]).toMatchObject({ start_no: 2001, end_no: 3000 });
    expect(new Set([phoneA.code, phoneB.code, operatorPhone.code]).size).toBe(3);
  });

  it("28: a reinstall is a new device with a new code and a block that never reuses old numbers", async () => {
    const again = await register(ownerToken);
    expect(again.id).not.toBe(phoneA.id);
    expect(again.code! > operatorPhone.code!).toBe(true);
    expect(again.blocks[0]!.start_no).toBe(3001);
  });

  it("top-up allocates from max(end_no)+1 under lock; repeated calls do not hoard", async () => {
    const seriesId = phoneA.blocks[0]!.series_id;
    const topUp = () =>
      app.inject({
        method: "POST",
        url: "/v1/numbering/blocks",
        headers: phoneA.headers,
        payload: { series_id: seriesId },
      });
    const [r1, r2] = await Promise.all([topUp(), topUp()]);
    const issued = [r1, r2].filter((r) => r.statusCode === 201);
    expect(issued).toHaveLength(1);
    expect(issued[0]!.json().block).toMatchObject({ start_no: 4001, end_no: 5000 });
    expect((await topUp()).statusCode).toBe(200); // two open blocks: the newest comes back
    const blocks = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.deviceNumberBlocks).where(eq(schema.deviceNumberBlocks.seriesId, seriesId)),
    );
    const sorted = blocks.sort((x, y) => x.startNo - y.startNo);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.startNo).toBe(sorted[i - 1]!.endNo + 1);
  });
});

describe("push", () => {
  let batch: ReturnType<typeof op>[];

  it("18: a whole offline day (40 trips + gate cash) drains in one push, in order", async () => {
    batch = [];
    for (let i = 1; i <= 40; i++) {
      const t = op(
        "trips",
        tripPayload({ challan_no: challan(phoneA, i), pay_mode: i % 4 === 0 ? "partial" : "credit" }),
      );
      batch.push(t);
      if (i % 4 === 0) {
        batch.push(
          op("payments", {
            plant_id: ids.plant,
            party_id: ids.customer,
            direction: "in",
            method: "cash",
            amount_paise: 100_000,
            trip_id: t.entity_id,
            device_at: new Date().toISOString(),
          }),
        );
      }
    }
    const results = await pushOk(phoneA, batch);
    expect(results.map((r) => r.status)).toEqual(batch.map(() => "applied"));
    expect(results.map((r) => r.op_id)).toEqual(batch.map((o) => o.op_id));

    const sums = await withTenant(dbh.db, ids.account, async (tx) => ({
      trips: await tx.select({ total: schema.trips.totalPaise }).from(schema.trips),
      debits: await tx
        .select({ d: schema.partyPostings.debitPaise })
        .from(schema.partyPostings)
        .where(eq(schema.partyPostings.sourceType, "trip")),
      cash: await tx.select({ a: schema.cashPostings.amountPaise }).from(schema.cashPostings),
      block: await tx
        .select()
        .from(schema.deviceNumberBlocks)
        .where(eq(schema.deviceNumberBlocks.id, phoneA.blocks[0]!.id)),
    }));
    expect(sums.trips).toHaveLength(40);
    // 3 brass × ₹2,800 = ₹8,400 each, priced on the server with the shared calc
    expect(sums.trips.every((t) => t.total === 840_000)).toBe(true);
    expect(sums.debits.reduce((s, r) => s + r.d, 0)).toBe(40 * 840_000);
    expect(sums.cash.reduce((s, r) => s + r.a, 0)).toBe(10 * 100_000); // payments post, not paid_now
    expect(sums.block[0]!.nextNo).toBe(41);
  });

  it("19: re-sent ops after the app was killed return duplicate, nothing applies twice", async () => {
    const again = await pushOk(phoneA, batch);
    expect(again.every((r) => r.status === "duplicate")).toBe(true);
    expect(again[0]).toMatchObject({ version: 1 });

    // Two overlapping retries at once: every op lands exactly once.
    const fresh = Array.from({ length: 5 }, (_, i) =>
      op("trips", tripPayload({ challan_no: challan(phoneA, 41 + i) })),
    );
    const [x, y] = await Promise.all([pushOk(phoneA, fresh), pushOk(phoneA, fresh)]);
    fresh.forEach((_, i) => {
      expect([x[i]!.status, y[i]!.status].sort()).toEqual(["applied", "duplicate"]);
    });
    const [{ n }] = (
      await withTenant(dbh.db, ids.account, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from trips where account_id = ${ids.account}`,
        ),
      )
    ).rows as [{ n: number }];
    expect(n).toBe(45);
  });

  it("20: interleaved edits from two phones: later received wins, audit keeps both (concurrent_edit)", async () => {
    const t = op("trips", tripPayload({ challan_no: challan(phoneA, 100) }));
    await pushOk(phoneA, [t]);
    const item = (t.payload as { items: Json[] }).items[0]!;
    const edit = (qty: number) =>
      op(
        "trips",
        { ...t.payload, items: [{ ...item, qty_milli: qty }] },
        { entity_id: t.entity_id, base_version: 1 },
      );
    const [a] = await pushOk(phoneA, [edit(2000)]);
    const [b] = await pushOk(phoneB, [edit(4000)]);
    expect(a).toMatchObject({ status: "applied", version: 2 });
    expect(b).toMatchObject({ status: "applied", version: 3 });
    expect(await tripRow(t.entity_id)).toMatchObject({
      totalPaise: 1_120_000,
      challanNo: challan(phoneA, 100),
    });

    const audits = await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, t.entity_id))
        .orderBy(schema.auditLog.at),
    );
    expect(audits.map((x) => x.action)).toEqual(["create", "update", "update"]);
    expect(audits[1]!.flags).toEqual(["edited_after_print"]); // base_version was current
    expect(audits[2]!.flags).toEqual(["concurrent_edit", "edited_after_print"]);
    expect((audits[2]!.old as Json).totalPaise).toBe(560_000); // phone A's values, kept
    const items = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.tripItems).where(eq(schema.tripItems.tripId, t.entity_id)),
    );
    expect(items).toHaveLength(1); // same line id: updated, not duplicated
  });

  it("21: owner deletes a trip, operator then pushes an edit: rejected deleted", async () => {
    const t = op(
      "trips",
      tripPayload({
        challan_no: challan(operatorPhone, 2001),
        items: [{ id: newId(), material_id: ids.material, qty_milli: 1000 }],
      }),
    );
    expect((await pushOk(operatorPhone, [t]))[0]!.status).toBe("applied");
    const del = await pushOk(phoneB, [
      op("trips", {}, { entity_id: t.entity_id, action: "delete", base_version: 1 }),
    ]);
    expect(del[0]!.status).toBe("applied");
    const [edit] = await pushOk(operatorPhone, [
      op("trips", { ...t.payload, status: "signed" }, { entity_id: t.entity_id, base_version: 1 }),
    ]);
    expect(edit).toMatchObject({ status: "rejected", code: "deleted" });
    const postings = await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .select()
        .from(schema.partyPostings)
        .where(and(eq(schema.partyPostings.sourceId, t.entity_id), isNull(schema.partyPostings.deletedAt))),
    );
    expect(postings).toEqual([]);
  });

  it("22 + aliases: duplicate masters created offline are re-pointed in the same push and later ones", async () => {
    const phone = "+919811111111";
    const passNo = "TP-2026-000123";
    const driverPhone = "+919811111112";
    const fA = op("parties", { type: "transporter", name: "Transport", phone: driverPhone });
    const fB = op("parties", { type: "transporter", name: "Transport Pvt", phone: driverPhone });
    const vA = op("vehicles", { reg_no: "MH 14 CD 9876", owner_type: "customer" });
    const pA = op("parties", { type: "customer", name: "Jadhav Infra", phone });
    const rA = op("royalty_passes", {
      plant_id: ids.plant,
      pass_no: passNo,
      brass_milli: 3000,
      capture_method: "qr",
    });
    expect((await pushOk(phoneA, [vA, pA, rA, fA])).map((r) => r.status)).toEqual([
      "applied",
      "applied",
      "applied",
      "applied",
    ]);

    // Phone B created the same three offline, then a trip and gate cash using its own copies.
    const vB = op("vehicles", { reg_no: "mh14cd9876", owner_type: "customer" });
    const pB = op("parties", { type: "customer", name: "Jadhav Infra Pvt", phone });
    const rB = op("royalty_passes", {
      plant_id: ids.plant,
      pass_no: passNo,
      brass_milli: 3000,
      capture_method: "typed",
    });
    const trip = op(
      "trips",
      tripPayload({
        challan_no: challan(phoneB, 1001),
        vehicle_id: vB.entity_id,
        party_id: pB.entity_id,
        royalty_pass_id: rB.entity_id,
        pay_mode: "partial",
        freight: { basis: "fixed", amount_paise: 5000, payee: "transporter", transporter_id: fB.entity_id },
      }),
    );
    const cash = op("payments", {
      plant_id: ids.plant,
      party_id: pB.entity_id,
      direction: "in",
      method: "cash",
      amount_paise: 50_000,
      trip_id: trip.entity_id,
      device_at: new Date().toISOString(),
    });
    const results = await pushOk(phoneB, [vB, pB, rB, fB, trip, cash]);
    expect(results.slice(0, 4)).toEqual([
      expect.objectContaining({ status: "rejected", code: "duplicate_key", canonical_id: vA.entity_id }),
      expect.objectContaining({ status: "rejected", code: "duplicate_key", canonical_id: pA.entity_id }),
      expect.objectContaining({ status: "rejected", code: "duplicate_key", canonical_id: rA.entity_id }),
      expect.objectContaining({ status: "rejected", code: "duplicate_key", canonical_id: fA.entity_id }),
    ]);
    expect(results.slice(4).map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(await tripRow(trip.entity_id)).toMatchObject({
      vehicleId: vA.entity_id,
      partyId: pA.entity_id,
      royaltyPassId: rA.entity_id,
      partyName: "Jadhav Infra",
      transporterId: fA.entity_id,
    });

    // A later push still carrying the duplicate id (outbox not yet rewritten) is re-pointed too.
    const later = op("trips", tripPayload({ challan_no: challan(phoneB, 1002), party_id: pB.entity_id }));
    const rename = op(
      "parties",
      { type: "customer", name: "Jadhav Infra (Hadapsar)", phone },
      { entity_id: pB.entity_id, base_version: 1 },
    );
    expect((await pushOk(phoneB, [later, rename])).map((r) => r.status)).toEqual(["applied", "applied"]);
    expect((await tripRow(later.entity_id))!.partyId).toBe(pA.entity_id);
    const [party] = await withTenant(dbh.db, ids.account, (tx) =>
      tx.select().from(schema.parties).where(eq(schema.parties.id, pA.entity_id)),
    );
    expect(party).toMatchObject({ name: "Jadhav Infra (Hadapsar)", version: 2 });
    const aliases = await withTenant(dbh.db, ids.account, (tx) => tx.select().from(schema.entityAliases));
    expect(aliases).toHaveLength(4);
    expect(aliases).toContainEqual(expect.objectContaining({ fromId: fB.entity_id, toId: fA.entity_id }));
  });

  it("an op depending on a rejected op is dependency_rejected (same push and a later one)", async () => {
    const bad = op(
      "trips",
      tripPayload({
        challan_no: challan(phoneA, 200),
        items: [{ id: newId(), material_id: newId(), qty_milli: 1000, rate_paise: 1 }],
      }),
    );
    const cash = op("payments", {
      plant_id: ids.plant,
      party_id: ids.customer,
      direction: "in",
      method: "cash",
      amount_paise: 1_000,
      trip_id: bad.entity_id,
      device_at: new Date().toISOString(),
    });
    const edit = op("trips", bad.payload, { entity_id: bad.entity_id, base_version: 1 });
    const results = await pushOk(phoneA, [bad, cash, edit]);
    expect(results.map((r) => r.code)).toEqual(["not_found", "dependency_rejected", "dependency_rejected"]);
    const [later] = await pushOk(phoneA, [{ ...cash, op_id: newId(), entity_id: newId() }]);
    expect(later).toMatchObject({ status: "rejected", code: "dependency_rejected" });
  });

  it("billed trips are locked; a stranger's challan number is refused", async () => {
    const t = op("trips", tripPayload({ challan_no: challan(phoneA, 300) }));
    await pushOk(phoneA, [t]);
    await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .update(schema.trips)
        .set({ status: "billed", invoiceId: newId() })
        .where(eq(schema.trips.id, t.entity_id)),
    );
    const [edit] = await pushOk(phoneA, [
      op("trips", t.payload, { entity_id: t.entity_id, base_version: 2 }),
    ]);
    expect(edit).toMatchObject({ status: "rejected", code: "locked" });

    const [stolen] = await pushOk(phoneA, [op("trips", tripPayload({ challan_no: challan(phoneB, 1500) }))]);
    expect(stolen).toMatchObject({ status: "rejected", code: "validation" });
  });

  it("23: device clock 2 h off: stored with device time and business date, flagged", async () => {
    const deviceAt = new Date(Date.now() - 2 * 3600_000);
    const t = op(
      "trips",
      tripPayload({ challan_no: challan(phoneA, 400), device_at: deviceAt.toISOString() }),
    );
    await pushOk(phoneA, [t]);
    const row = await tripRow(t.entity_id);
    expect(row).toMatchObject({ clockDrift: true, businessDate: businessDateIST(deviceAt) });
    expect(row!.deviceAt.getTime()).toBe(deviceAt.getTime());
  });

  it("26: block exhausted offline: challan_no null gets the next SRV number on push", async () => {
    const t1 = op("trips", tripPayload());
    const t2 = op("trips", tripPayload());
    const [r1, r2] = await pushOk(phoneA, [t1, t2]);
    expect(r1).toMatchObject({ status: "applied", assigned: { challan_no: "S1N--SRV-000001" } });
    expect(r2).toMatchObject({ assigned: { challan_no: "S1N--SRV-000002" } });
    const [replay] = await pushOk(phoneA, [t1]);
    expect(replay).toMatchObject({ status: "duplicate", assigned: { challan_no: "S1N--SRV-000001" } });
  });

  it("preserves each action trace in a batch and falls back to the request trace", async () => {
    const traceId = newId();
    const actionTraceId = newId();
    const fallback = op("trips", tripPayload({ challan_no: challan(phoneA, 500) }));
    const traced = {
      ...op("trips", tripPayload({ challan_no: challan(phoneA, 501) })),
      trace_id: actionTraceId,
    };
    expect((await push(phoneA, [fallback, traced], { "x-trace-id": traceId })).statusCode).toBe(200);
    await withTenant(dbh.db, ids.account, async (tx) => {
      for (const [operation, expected] of [
        [fallback, traceId],
        [traced, actionTraceId],
      ] as const) {
        const [stored] = await tx
          .select()
          .from(schema.syncOps)
          .where(eq(schema.syncOps.opId, operation.op_id));
        const [event] = await tx
          .select()
          .from(schema.auditLog)
          .where(eq(schema.auditLog.entityId, operation.entity_id));
        expect(stored?.traceId).toBe(expected);
        expect(event?.traceId).toBe(expected);
      }
    });
  });
});

describe("Hide Money (65)", () => {
  it("offline Hide Money trip pushes qty only; the server prices it; money never comes back", async () => {
    const t = op(
      "trips",
      tripPayload({
        challan_no: challan(operatorPhone, 2002),
        items: [{ id: newId(), material_id: ids.material, qty_milli: 3500 }],
        pay_mode: "partial",
        paid_now_paise: 200_000,
      }),
    );
    const cash = op("payments", {
      plant_id: ids.plant,
      party_id: ids.customer,
      direction: "in",
      method: "cash",
      amount_paise: 200_000,
      trip_id: t.entity_id,
      device_at: new Date().toISOString(),
    });
    expect((await pushOk(operatorPhone, [t, cash])).map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(await tripRow(t.entity_id)).toMatchObject({ pricingSource: "server", totalPaise: 980_000 });

    const priced = op("trips", tripPayload({ challan_no: challan(operatorPhone, 2003) }));
    expect((await pushOk(operatorPhone, [priced]))[0]).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });

    const { rows } = await pullAll(operatorPhone);
    for (const e of ["rates", "party_postings", "cash_postings", "invoices", "party_opening_dues"])
      expect(rows[e]).toBeUndefined();
    const mine = rows.trips!.find((r) => r.id === t.entity_id)!;
    const moneyKeys = (o: Json) => Object.keys(o).filter((k) => /Paise$|Bp$|^rate/.test(k));
    expect(moneyKeys(mine)).toEqual(["paidNowPaise"]); // the gate cash they typed
    for (const r of rows.trips!.filter((x) => x.createdBy !== ids.operatorUser))
      expect(moneyKeys(r)).toEqual([]);
    for (const i of rows.trip_items!) expect(moneyKeys(i)).toEqual([]);
    for (const m of rows.materials!) expect(Object.keys(m).filter((k) => k.endsWith("Paise"))).toEqual([]);
    const customer = rows.parties!.find((p) => p.id === ids.customer)!;
    expect(customer).not.toHaveProperty("creditLimitPaise");
    expect(customer.creditState).toBe("ok");
    expect(rows.payments!.map((p) => p.createdBy)).toEqual([ids.operatorUser]);
  });

  it("only sends and accepts incoming gate payments on the Hide Money operator's own trips", async () => {
    const otherTrip = op("trips", tripPayload());
    expect((await pushOk(phoneA, [otherTrip]))[0]?.status).toBe("applied");
    const payment = {
      plant_id: ids.plant,
      party_id: ids.customer,
      method: "cash",
      amount_paise: 500,
      device_at: new Date().toISOString(),
    };
    const invalid = [
      { ...payment, direction: "in" },
      { ...payment, direction: "out", trip_id: otherTrip.entity_id },
      { ...payment, direction: "in", trip_id: otherTrip.entity_id },
    ] as const;
    expect(
      (
        await pushOk(
          operatorPhone,
          invalid.map((p) => op("payments", p)),
        )
      ).map((r) => r.code),
    ).toEqual(["forbidden", "forbidden", "forbidden"]);
    const before = (await pullAll(operatorPhone)).rows.payments?.map((p) => p.id);
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.insert(schema.payments).values(
        invalid.map((p): typeof schema.payments.$inferInsert => ({
          id: newId(),
          accountId: ids.account,
          createdBy: ids.operatorUser,
          plantId: ids.plant,
          partyId: ids.customer,
          businessDate: today(),
          deviceAt: new Date(),
          serverAt: new Date(),
          direction: p.direction,
          tripId: "trip_id" in p ? p.trip_id : null,
          method: "cash",
          amountPaise: 500,
        })),
      ),
    );
    expect((await pullAll(operatorPhone)).rows.payments?.map((p) => p.id)).toEqual(before);
  });

  it("a Hide Money qty edit keeps the trip's rate snapshot", async () => {
    const t = op(
      "trips",
      tripPayload({
        challan_no: challan(operatorPhone, 2004),
        items: [{ id: newId(), material_id: ids.material, qty_milli: 1000 }],
      }),
    );
    await pushOk(operatorPhone, [t]);
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.update(schema.rates).set({ ratePaise: 999_000 }).where(eq(schema.rates.materialId, ids.material)),
    );
    const item = (t.payload as { items: Json[] }).items[0]!;
    const [r] = await pushOk(operatorPhone, [
      op(
        "trips",
        { ...t.payload, items: [{ ...item, qty_milli: 2000 }] },
        { entity_id: t.entity_id, base_version: 1 },
      ),
    ]);
    await withTenant(dbh.db, ids.account, (tx) =>
      tx.update(schema.rates).set({ ratePaise: 280_000 }).where(eq(schema.rates.materialId, ids.material)),
    );
    expect(r!.status).toBe("applied");
    expect((await tripRow(t.entity_id))!.totalPaise).toBe(560_000);
  });
});

describe("pull", () => {
  it("paging with a small limit returns exactly the rows of one big page, in server_seq order", async () => {
    const whole = await pull(phoneA, 0, 1000);
    expect(whole.has_more).toBe(false);
    const paged = await pullAll(phoneA, 0, 7);
    // A first sync (cursor 0) never receives retired postings; later pages may, and a device just
    // drops them. So the live rows match exactly, and anything extra is a retired posting.
    const retired = (e: string, r: Json) => e.endsWith("_postings") && r.deletedAt !== null;
    const keys = (rows: Record<string, Json[]>, live = true) =>
      Object.entries(rows)
        .flatMap(([e, list]) =>
          list.filter((r) => !live || !retired(e, r)).map((r) => `${e}:${r.id ?? r.plantId}`),
        )
        .sort();
    expect(keys(paged.rows)).toEqual(keys(whole.rows));
    expect(keys(whole.rows, false)).toEqual(keys(whole.rows));
    expect(paged.cursor).toBe(whole.next_cursor);
    expect(whole.tombstones).toEqual([]); // soft deletes travel as rows; tombstones are purge-only
    const seqs = whole.rows.trips!.map((t) => t.serverSeq as number);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("62: rows outside the operator's history window are not sent and get no tombstone", async () => {
    const old = op(
      "trips",
      tripPayload({ challan_no: challan(phoneA, 600), device_at: `${addDays(today(), -10)}T10:00:00+05:30` }),
    );
    await pushOk(phoneA, [old]);
    const operator = await pullAll(operatorPhone);
    expect(operator.rows.trips!.some((t) => t.id === old.entity_id)).toBe(false);
    expect(operator.rows.trips!.every((t) => (t.businessDate as string) >= addDays(today(), -1))).toBe(true);
    expect((await pull(operatorPhone, 0)).tombstones).toEqual([]);
    const owner = await pullAll(phoneA);
    expect(owner.rows.trips!.some((t) => t.id === old.entity_id)).toBe(true);
  });

  it("61: a write racing a pull: the pull never skips a row (trigger lock = commit-order server_seq)", async () => {
    const { cursor } = await pullAll(phoneA);

    // A worker-style write holds the account lock with its row uncommitted.
    const client = await dbh.pool.connect();
    const held = newId();
    try {
      await client.query("begin");
      await client.query("select set_config('app.account_id', $1, true)", [ids.account]);
      await client.query(
        "insert into vehicles (id, account_id, reg_no, owner_type) values ($1, $2, 'MH01WK0001', 'own')",
        [held, ids.account],
      );

      // A sync write arriving now must wait for the lock instead of taking a later seq first.
      let pushDone = false;
      const racing = op("vehicles", { reg_no: "MH01SY0002", owner_type: "own" });
      const pushing = pushOk(phoneB, [racing]).then((r) => {
        pushDone = true;
        return r;
      });

      const during = await pull(phoneA, cursor);
      expect(during.rows.vehicles ?? []).toEqual([]);
      expect(during.next_cursor).toBe(cursor);
      await new Promise((r) => setTimeout(r, 200));
      expect(pushDone).toBe(false);

      await client.query("commit");
      expect((await pushing)[0]!.status).toBe("applied");
      const after = await pullAll(phoneA, during.next_cursor);
      expect(after.rows.vehicles!.map((v) => v.id)).toEqual([held, racing.entity_id]);
    } finally {
      client.release();
    }
  });

  it("plant scope: another plant's trips are not pulled", async () => {
    const otherPlant = newId();
    await withTenant(dbh.db, ids.account, async (tx) => {
      await tx
        .insert(schema.plants)
        .values({ id: otherPlant, accountId: ids.account, name: "B", code: "S2" });
      await tx.execute(
        sql`update trips set plant_id = ${otherPlant} where challan_no = ${challan(phoneA, 1)}`,
      );
    });
    const { rows } = await pullAll(phoneA);
    expect(rows.trips!.some((t) => t.plantId === otherPlant)).toBe(false);
    expect(rows.plants!.map((p) => p.id)).toEqual([ids.plant]);
  });
});

describe("25: lost device", () => {
  it("revoke needs 2FA, lists last sync first, closes blocks; the device is refused next time", async () => {
    const list = await app.inject({ method: "GET", url: "/v1/devices", headers: phoneA.headers });
    expect(Object.keys(list.json().devices[0])[1]).toBe("last_sync_at");
    expect(list.json().devices.find((d: Json) => d.id === phoneB.id).last_sync_at).not.toBeNull();

    const revoke = (code?: string) =>
      app.inject({
        method: "POST",
        url: `/v1/devices/${phoneB.id}/revoke`,
        headers: { ...phoneA.headers, ...(code ? { "x-totp-code": code } : {}) },
      });
    const detail = async (code?: string) => {
      const res = await revoke(code);
      return { status: res.statusCode, code: res.json().code, reason: res.json().details?.reason };
    };
    // A fresh authenticator code is needed, not just a login that once had one (logging-security.md).
    expect(await detail()).toEqual({ status: 403, code: "needs_2fa", reason: "code_required" });
    expect(await detail("123456")).toEqual({ status: 403, code: "needs_2fa", reason: "not_enrolled" });
    const totp = await enrollTotp(
      { app, auth, dbh, redis } as unknown as Harness,
      { headers: phoneA.headers, phone: OWNER_PHONE } as Client,
      ids.owner,
      PASSWORD,
    );
    expect((await detail("000000")).reason).toBe("invalid_code");
    const res = await revoke(await totp.fresh());
    expect(res.statusCode).toBe(200);
    expect(res.json().closed_blocks).toBeGreaterThanOrEqual(1);

    const lost = await push(phoneB, [op("trips", tripPayload({ challan_no: challan(phoneB, 1003) }))]);
    expect(lost.json().code).toBe("device_revoked");
    const open = await withTenant(dbh.db, ids.account, (tx) =>
      tx
        .select()
        .from(schema.deviceNumberBlocks)
        .where(and(eq(schema.deviceNumberBlocks.deviceId, phoneB.id), sql`exhausted_at is null`)),
    );
    expect(open).toEqual([]);
  });
});
