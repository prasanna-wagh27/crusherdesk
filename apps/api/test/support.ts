import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { createDb, type DbHandle, schema, withTenant } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { expect, inject } from "vitest";
import { createAccount } from "../src/admin/create-account.ts";
import { type App, buildApp } from "../src/app.ts";
import { createAuth, placeholderEmailForPhone } from "../src/auth.ts";
import { loadEnv } from "../src/env.ts";
import { createLogger } from "../src/logger.ts";

// Shared by the slice 3 tests: one app + database per test file, one tenant per scenario group.

export const SUPPLIER_GSTIN = "27AAPFU0939F1ZV";
export const SUPPLIER_ADDRESS = "Plot 4, Pune, Maharashtra";
export const PASSWORD = "slice3-test-password-1";
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely in tests
export type Json = Record<string, any>;

/** Jobs the API handed to the worker, recorded instead of queued. */
export interface RecordedJob {
  queue: string;
  name: string;
  data: Json;
  opts?: Json | undefined;
}

export interface Harness {
  app: App;
  /** diag_writer connection (the only role that writes diag_logs). */
  diagDb: DbHandle;
  /** Superuser connection: reads diag_logs and bypasses RLS, to assert what the app roles cannot see. */
  admin: DbHandle;
  jobs: RecordedJob[];
  /** Files root of this harness (a temp dir, removed on close). */
  filesRoot: string;
  supportRoot: string;
  auth: ReturnType<typeof createAuth>;
  dbh: DbHandle;
  redis: Redis;
  close: () => Promise<void>;
}

export async function startHarness(
  opts: { whatsappFetch?: typeof fetch; minimothFetch?: typeof fetch; env?: Record<string, string> } = {},
): Promise<Harness> {
  const filesRoot = await mkdtemp(join(tmpdir(), "cd-files-"));
  const supportRoot = await mkdtemp(join(tmpdir(), "cd-support-"));
  const env = loadEnv({
    NODE_ENV: "test",
    FILES_ROOT: filesRoot,
    SUPPORT_ROOT: supportRoot,
    WHATSAPP_PHONE_NUMBER_ID: "1000000000001",
    WHATSAPP_ACCESS_TOKEN: "test-access-token",
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "verify-token-123",
    DATABASE_URL: inject("db").appUrl,
    VALKEY_URL: inject("valkeyUrl"),
    PUBLIC_API_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0003",
    SYNC_PUSH_PER_SEC: "1000",
    RATE_LIMIT_PER_MIN: "100000",
    ...opts.env,
  });
  const dbh = createDb({ connectionString: env.DATABASE_URL, max: 8 });
  const redis = new Redis(env.VALKEY_URL);
  const diagDb = createDb({ connectionString: inject("db").diagUrl, max: 4 });
  const admin = createDb({ connectionString: inject("db").adminUrl, max: 2 });
  const jobs: RecordedJob[] = [];
  const auth = createAuth({
    db: dbh.db,
    baseURL: env.PUBLIC_API_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [],
    production: false,
  });
  const app = await buildApp({
    env,
    log: createLogger(
      { level: "info", service: "api", appVersion: "test" },
      new Writable({ write: (_c, _e, cb) => cb() }),
    ),
    db: dbh.db,
    redis,
    auth,
    diagDb: diagDb.db,
    whatsappFetch: opts.whatsappFetch,
    minimothFetch: opts.minimothFetch,
    jobs: {
      enqueue: async (queue, name, data, opts) => {
        jobs.push({ queue, name, data, opts });
      },
      close: async () => {},
    },
  });
  await app.ready();
  return {
    app,
    diagDb,
    admin,
    jobs,
    filesRoot,
    supportRoot,
    auth,
    dbh,
    redis,
    close: async () => {
      await rm(filesRoot, { recursive: true, force: true });
      await rm(supportRoot, { recursive: true, force: true });
      await app.close();
      await dbh.close();
      await diagDb.close();
      await admin.close();
      await redis.quit();
    },
  };
}

export interface Tenant {
  accountId: string;
  plantId: string;
  ownerUserId: string;
  ownerPhone: string;
}

export async function createTenant(
  h: Harness,
  name: string,
  phone: string,
  plantCode: string,
  plan: "single_plant" | "multi_plant" = "multi_plant",
): Promise<Tenant> {
  const created = await createAccount(
    { db: h.dbh.db, auth: h.auth },
    {
      accountName: name,
      plan,
      status: "active",
      ownerName: "Owner",
      ownerPhone: phone,
      ownerPassword: PASSWORD,
      plantName: "Main",
      plantAddress: SUPPLIER_ADDRESS,
      plantGstin: SUPPLIER_GSTIN,
      plantCode,
    },
  );
  await withTenant(h.dbh.db, created.accountId, (tx) =>
    tx
      .update(schema.plantSettings)
      .set({ boulderIntake: true, rejectedLoadTracking: true })
      .where(sql`plant_id = ${created.plantId}`),
  );
  return {
    accountId: created.accountId,
    plantId: created.plantId,
    ownerUserId: created.ownerUserId,
    ownerPhone: phone,
  };
}

/** A second plant in the account, with default settings. */
export async function addPlant(h: Harness, t: Tenant, code: string, settings: Json = {}): Promise<string> {
  const id = newId();
  await withTenant(h.dbh.db, t.accountId, async (tx) => {
    await tx.insert(schema.plants).values({
      id,
      accountId: t.accountId,
      name: `Plant ${code}`,
      address: SUPPLIER_ADDRESS,
      gstin: SUPPLIER_GSTIN,
      code,
    });
    await tx.insert(schema.plantSettings).values({
      plantId: id,
      accountId: t.accountId,
      boulderIntake: true,
      rejectedLoadTracking: true,
      ...settings,
    });
    await tx.execute(
      sql`update memberships set plant_ids = array_append(plant_ids, ${id}::uuid) where user_id = ${t.ownerUserId}`,
    );
  });
  return id;
}

export async function updateSettings(h: Harness, t: Tenant, plantId: string, set: Json) {
  await withTenant(h.dbh.db, t.accountId, (tx) =>
    tx.update(schema.plantSettings).set(set).where(sql`plant_id = ${plantId}`),
  );
}

export interface MemberSpec {
  phone: string;
  role: "owner" | "partner" | "operator" | "accountant";
  plantIds: string[];
  hideMoney?: boolean;
  historyDays?: number | null;
  permissions?: Json;
  active?: boolean;
}

export async function addMember(h: Harness, t: Tenant, m: MemberSpec): Promise<string> {
  const ctx = await h.auth.$context;
  const u = await ctx.internalAdapter.createUser(
    { name: m.role, email: placeholderEmailForPhone(m.phone) },
    { method: "admin" },
  );
  await ctx.internalAdapter.updateUser(u.id, { phoneNumber: m.phone, phoneNumberVerified: false });
  await ctx.internalAdapter.linkAccount({
    userId: u.id,
    providerId: "credential",
    accountId: u.id,
    password: await ctx.password.hash(PASSWORD),
  });
  const userId = newId();
  await withTenant(h.dbh.db, t.accountId, async (tx) => {
    await tx.insert(schema.users).values({ id: userId, authUserId: u.id, name: m.role, phone: m.phone });
    await tx.insert(schema.memberships).values({
      id: newId(),
      accountId: t.accountId,
      userId,
      role: m.role,
      plantIds: m.plantIds,
      hideMoney: m.hideMoney ?? false,
      historyDays: m.historyDays ?? null,
      permissions: m.permissions ?? {},
      active: m.active ?? true,
    });
  });
  return userId;
}

/** One company whose owner and operators hold these phones: Login with OTP sends only to members. */
export async function registerPhones(h: Harness, name: string, plantCode: string, phones: string[]) {
  const t = await createTenant(h, name, phones[0]!, plantCode);
  for (const phone of phones.slice(1))
    await addMember(h, t, { phone, role: "operator", plantIds: [t.plantId] });
  return t;
}

export async function signIn(h: Harness, phone: string): Promise<string> {
  const res = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: phone, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return res.headers["set-auth-token"] as string;
}

export interface Client {
  headers: Record<string, string>;
  deviceId: string;
  code: string | null;
  token: string;
  phone: string;
}

/** Signs in and registers a device: `web` (WEB series, online) or `android` (own block of numbers). */
export async function client(
  h: Harness,
  phone: string,
  platform: "web" | "android" = "web",
): Promise<Client> {
  const token = await signIn(h, phone);
  const res = await h.app.inject({
    method: "POST",
    url: "/v1/devices/register",
    headers: { authorization: `Bearer ${token}` },
    payload: { platform },
  });
  expect(res.statusCode).toBe(201);
  const d = res.json();
  return {
    headers: { authorization: `Bearer ${token}`, "x-device-id": d.id },
    deviceId: d.id,
    code: d.code,
    token,
    phone,
  };
}

/** The parts of an injected response the tests read. */
export interface Res {
  statusCode: number;
  body: string;
  headers: Record<string, unknown>;
  json: () => Json;
}

export function call(
  h: Harness,
  c: Client,
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  payload?: unknown,
  headers: Json = {},
): Promise<Res> {
  return h.app.inject({
    method,
    url,
    headers: { ...c.headers, ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

// ------------------------------------------------------------------ sync ops

export const op = (entity: string, payload: Json, over: Json = {}) => ({
  op_id: newId(),
  entity,
  entity_id: newId(),
  action: "upsert",
  base_version: null,
  payload,
  ...over,
});

export async function push(h: Harness, c: Client, ops: object[]): Promise<Json[]> {
  const res = await call(h, c, "POST", "/v1/sync/push", { ops });
  expect(res.statusCode).toBe(200);
  return res.json().results;
}

// ------------------------------------------------------------------ TOTP

/** Raw secret bytes of an otpauth URI's base32 `secret` (Better Auth base32-encodes its raw secret). */
export function base32Decode(input: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/**
 * Enrols the user in TOTP (as the owner does with an authenticator app) and returns a function
 * that yields a currently valid code. Each call also forgets used codes, so one test can step up
 * several times inside the same 30-second window; the replay test calls `current` directly.
 */
export async function enrollTotp(h: Harness, c: Client, userId: string, password = PASSWORD) {
  const headers = new Headers({ authorization: c.headers.authorization! });
  const enabled = await h.auth.api.enableTwoFactor({ body: { password }, headers });
  if (enabled.method !== "totp") throw new Error("expected TOTP enrolment");
  const { totpURI } = enabled;
  const secret = base32Decode(new URL(totpURI).searchParams.get("secret")!);
  await h.dbh.db.execute(
    sql`update auth_two_factor set verified = true where user_id = (select id from auth_user where phone_number = ${c.phone})`,
  );
  await h.dbh.db.execute(sql`update auth_user set two_factor_enabled = true where phone_number = ${c.phone}`);
  const current = async () => (await h.auth.api.generateTOTP({ body: { secret } })).code;
  return {
    current,
    fresh: async () => {
      const keys = await h.redis.keys(`crusherdesk:2fa:used:${userId}:*`);
      if (keys.length > 0) await h.redis.del(...keys);
      return current();
    },
  };
}

// ------------------------------------------------------------------ small helpers

/** Run SQL-builder code as the tenant (RLS on), like the API does. */
export const as = <T>(h: Harness, t: Tenant, fn: Parameters<typeof withTenant<T>>[2]) =>
  withTenant(h.dbh.db, t.accountId, fn);

/** Noon IST of the business date n days before today: a stable device_at for dated scenarios. */
export const noonIST = (daysAgo: number) =>
  `${addDays(businessDateIST(new Date()), -daysAgo)}T12:00:00+05:30`;

export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export async function seedParty(h: Harness, t: Tenant, name: string, over: Json = {}): Promise<string> {
  const id = newId();
  await as(h, t, (tx) =>
    tx
      .insert(schema.parties)
      .values({ id, accountId: t.accountId, type: "customer", name, creditPolicy: "off", ...over } as never),
  );
  return id;
}

export async function seedMaterial(h: Harness, t: Tenant, name: string, over: Json = {}): Promise<string> {
  const id = newId();
  await as(h, t, (tx) =>
    tx.insert(schema.materials).values({
      id,
      accountId: t.accountId,
      nameMr: name,
      tonsPerBrassMilli: 4500,
      defaultRatePaise: 280_000,
      ...over,
    } as never),
  );
  return id;
}

export async function seedVehicle(h: Harness, t: Tenant, regNo: string, over: Json = {}): Promise<string> {
  const id = newId();
  await as(h, t, (tx) =>
    tx
      .insert(schema.vehicles)
      .values({ id, accountId: t.accountId, regNo, ownerType: "hired", ...over } as never),
  );
  return id;
}

export const MONEY_KEYS = [
  "totalPaise",
  "taxablePaise",
  "cgstPaise",
  "sgstPaise",
  "igstPaise",
  "discountPaise",
  "freightAmountPaise",
  "royaltyLinePaise",
  "ratePaise",
  "grossPaise",
  "defaultRatePaise",
  "royaltyRatePaise",
  "creditLimitPaise",
];
