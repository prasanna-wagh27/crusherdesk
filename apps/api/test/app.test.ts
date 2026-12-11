import { Writable } from "node:stream";
import { createDb, type DbHandle, schema, withTenant } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { createAccount } from "../src/admin/create-account.ts";
import { type App, buildApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { loadEnv } from "../src/env.ts";
import { createLogger } from "../src/logger.ts";

const logLines: string[] = [];
const sink = new Writable({
  write(chunk, _enc, cb) {
    logLines.push(chunk.toString());
    cb();
  },
});

let dbh: DbHandle;
let redis: Redis;
let app: App;
let auth: ReturnType<typeof createAuth>;

const OWNER_PHONE = "+919812345678";
const OWNER_PASSWORD = "very-secret-pass-42";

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
  dbh = createDb({ connectionString: env.DATABASE_URL, max: 4 });
  redis = new Redis(env.VALKEY_URL);
  await redis.flushdb();
  auth = createAuth({
    db: dbh.db,
    baseURL: env.PUBLIC_API_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [],
    production: false,
  });
  const log = createLogger({ level: "info", service: "api", appVersion: "test" }, sink);
  app = await buildApp({ env, log, db: dbh.db, redis, auth });
  // A route only for this test, to exercise schema validation errors.
  app.post(
    "/test/echo",
    { schema: { body: z.object({ qtyMilli: z.number().int() }) } },
    async (req) => req.body,
  );
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await dbh.close();
  await redis.quit();
});

describe("health", () => {
  it("/healthz answers without dependencies", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });

  it("/readyz checks Postgres and Valkey", async () => {
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", checks: { db: "ok", valkey: "ok" } });
  });
});

describe("error shape {code, message_key, details}", () => {
  it("unknown route → not_found", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ code: "not_found", message_key: "errors.not_found", details: {} });
  });

  it("schema failure → validation with field paths, never the submitted value", async () => {
    const res = await app.inject({ method: "POST", url: "/test/echo", payload: { qtyMilli: "Patil 3.5" } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body).toMatchObject({ code: "validation", message_key: "errors.validation" });
    expect(body.details.fields).toEqual(["body/qtyMilli"]);
    expect(JSON.stringify(body)).not.toContain("Patil");
  });
});

describe("trace ids", () => {
  it("echoes a valid x-trace-id and replaces an invalid one", async () => {
    const trace = newId();
    const ok = await app.inject({ method: "GET", url: "/healthz", headers: { "x-trace-id": trace } });
    expect(ok.headers["x-trace-id"]).toBe(trace);
    const bad = await app.inject({ method: "GET", url: "/healthz", headers: { "x-trace-id": "not-a-uuid" } });
    expect(bad.headers["x-trace-id"]).not.toBe("not-a-uuid");
    expect(bad.headers["x-trace-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("accounts and login", () => {
  let accountId: string;

  it("admin script creates account, owner, plant, settings and membership in one tenant", async () => {
    const created = await createAccount(
      { db: dbh.db, auth },
      {
        accountName: "Test Crusher",
        plan: "single_plant",
        status: "trial",
        ownerName: "Owner",
        ownerPhone: OWNER_PHONE,
        ownerPassword: OWNER_PASSWORD,
        plantName: "Main",
        plantCode: "A1",
      },
    );
    accountId = created.accountId;
    const rows = await withTenant(dbh.db, accountId, async (tx) => ({
      account: await tx.select().from(schema.accounts),
      plants: await tx.select().from(schema.plants),
      settings: await tx.select().from(schema.plantSettings),
      members: await tx
        .select()
        .from(schema.memberships)
        .where(eq(schema.memberships.userId, created.ownerUserId)),
      audit: await tx.select().from(schema.auditLog),
    }));
    expect(rows.account).toHaveLength(1);
    expect(rows.account[0]).toMatchObject({ plan: "single_plant", maxPlants: 1, status: "trial" });
    expect(rows.plants.map((p) => p.code)).toEqual(["A1"]);
    expect(rows.settings).toHaveLength(1);
    expect(rows.members[0]).toMatchObject({ role: "owner", plantIds: [created.plantId] });
    expect(rows.audit).toHaveLength(3);
  });

  it("rejects owner passwords shorter than 8 characters", async () => {
    await expect(
      createAccount(
        { db: dbh.db, auth },
        {
          accountName: "X",
          plan: "single_plant",
          status: "trial",
          ownerName: "X",
          ownerPhone: "+919800000001",
          ownerPassword: "123456",
          plantName: "X",
          plantCode: "X1",
        },
      ),
    ).rejects.toThrow();
  });

  it("owner signs in with phone + password and gets a bearer token", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: OWNER_PHONE, password: OWNER_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["set-auth-token"]).toBeTruthy();
  });

  it("a wrong password is refused", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: OWNER_PHONE, password: "wrong-password-1" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("public sign-up and SMS OTP routes are switched off", async () => {
    const signUp = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-up/email",
      payload: { email: "x@example.com", password: "password-123", name: "X" },
    });
    expect(signUp.statusCode).toBe(404);
    const otp = await app.inject({
      method: "POST",
      url: "/v1/auth/phone-number/send-otp",
      payload: { phoneNumber: OWNER_PHONE },
    });
    expect(otp.statusCode).toBe(404);
  });

  it("logs never carry the password, the phone number or a token (Tech Doc §26.9)", () => {
    const all = logLines.join("\n");
    expect(all).toContain("infra.http.request");
    expect(all).not.toContain(OWNER_PASSWORD);
    expect(all).not.toContain(OWNER_PHONE);
    expect(all).not.toContain("9812345678");
    expect(all).not.toMatch(/authorization|set-auth-token|cookie/i);
  });
});
