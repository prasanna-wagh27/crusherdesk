import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedSuperAdmin } from "../src/admin/seed-super-admin.ts";
import { placeholderEmailForPhone } from "../src/auth.ts";
import { sealKey, totpAt, totpStep } from "../src/super-admin/crypto.ts";
import type { SuperAdminRole } from "../src/super-admin/session.ts";
import { superAdminTx } from "../src/super-admin/tx.ts";
import { createLogin } from "../src/members/members.ts";
import {
  addMember,
  call,
  client,
  createTenant,
  PASSWORD,
  type Harness,
  type Json,
  op,
  push,
  SUPPLIER_ADDRESS,
  SUPPLIER_GSTIN,
  seedMaterial,
  seedParty,
  seedVehicle,
  signIn,
  startHarness,
  type Tenant,
} from "./support.ts";

// Outgrid super-admin console, slice 1 (docs/spec/admin-panel.md §8 acceptance gates 1–7).

const SECRET = "test-secret-test-secret-test-secret-0003"; // support.ts BETTER_AUTH_SECRET
const ADMIN_PASSWORD = "outgrid-admin-password-1";

interface Admin {
  id: string;
  email: string;
  secret: string;
  cookie: string;
}

let h: Harness;
const admins = {} as Record<SuperAdminRole, Admin>;

/** A TOTP code for an unburnt step (the replay guard burns each step once per admin). */
async function code(a: Admin): Promise<string> {
  const keys = await h.redis.keys(`crusherdesk:sa:2fa:used:${a.id}:*`);
  if (keys.length) await h.redis.del(...keys);
  return totpAt(a.secret, totpStep());
}

async function makeAdmin(role: SuperAdminRole): Promise<Admin> {
  const email = `${role}-${newId().slice(-12)}@outgrid.test`;
  const r = await seedSuperAdmin(h.dbh.db, sealKey(SECRET), {
    email,
    name: role,
    password: ADMIN_PASSWORD,
    role,
  });
  if (!r.created) throw new Error("seed");
  const secret = new URL(r.otpauth).searchParams.get("secret")!;
  const a: Admin = { id: r.id, email, secret, cookie: "" };
  a.cookie = await login(a);
  return a;
}

async function login(a: Admin): Promise<string> {
  const start = await h.app.inject({
    method: "POST",
    url: "/v1/super-admin/auth/login",
    payload: { email: a.email, password: ADMIN_PASSWORD },
  });
  expect(start.statusCode, start.body).toBe(200);
  const verify = await h.app.inject({
    method: "POST",
    url: "/v1/super-admin/auth/verify-totp",
    payload: { challenge: start.json().challenge, code: await code(a) },
  });
  expect(verify.statusCode, verify.body).toBe(200);
  const set = String(verify.headers["set-cookie"]);
  expect(set).toMatch(/HttpOnly/);
  expect(set).toMatch(/SameSite=Strict/);
  return set.split(";")[0]!;
}

/** Every /accounts/:id/* call carries X-Target-Account-Id, as the console does. */
function sa(a: Admin, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, headers: Json = {}) {
  const target = /^\/accounts\/([0-9a-f-]{36})(?:\/|$)/.exec(url)?.[1];
  return h.app.inject({
    method,
    url: `/v1/super-admin${url}`,
    headers: { cookie: a.cookie, ...(target ? { "x-target-account-id": target } : {}), ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

let seq = 0;
const phone = () => `+9198770${String(++seq).padStart(5, "0")}`;

async function company(a: Admin, over: Json = {}) {
  const res = await sa(a, "POST", "/accounts", {
    name: `Test Crusher ${newId().slice(-8)}`,
    contact_phone: phone(),
    plan_code: "growth",
    ...over,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

const plantBody = (over: Json = {}) => ({
  name: "Main",
  code: "A1",
  gstin: SUPPLIER_GSTIN,
  address: SUPPLIER_ADDRESS,
  gst_enabled: true,
  ...over,
});

const saLog = (traceOrAccount: { trace?: string; account?: string }) =>
  h.admin.db
    .select()
    .from(schema.superAdminAuditLog)
    .where(
      traceOrAccount.trace
        ? eq(schema.superAdminAuditLog.traceId, traceOrAccount.trace)
        : eq(schema.superAdminAuditLog.targetAccountId, traceOrAccount.account!),
    );

beforeAll(async () => {
  h = await startHarness();
  for (const role of ["owner", "onboarding", "support", "billing"] as const)
    admins[role] = await makeAdmin(role);
});
afterAll(async () => h.close());

describe("super-admin auth", () => {
  it("seeding is idempotent and never stores the password or TOTP secret in clear", async () => {
    const again = await seedSuperAdmin(h.dbh.db, sealKey(SECRET), {
      email: admins.owner.email.toUpperCase(),
      name: "x",
      password: "another-password-123",
    });
    expect(again).toEqual({ created: false, id: admins.owner.id });
    const [row] = await h.admin.db
      .select()
      .from(schema.superAdmins)
      .where(eq(schema.superAdmins.id, admins.owner.id));
    expect(row!.passwordHash).not.toContain(ADMIN_PASSWORD);
    expect(row!.totpSecretEnc).not.toContain(admins.owner.secret);
  });

  it("needs password then TOTP; me works with the cookie and logout ends the session", async () => {
    const a = await makeAdmin("support");
    const me = await sa(a, "GET", "/auth/me");
    expect(me.statusCode).toBe(200);
    expect(me.json().admin).toMatchObject({ id: a.id, role: "support" });
    const wrong = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/login",
      payload: { email: a.email, password: "wrong-password" },
    });
    expect(wrong.statusCode).toBe(401);
    expect((await sa(a, "POST", "/auth/logout")).statusCode).toBe(200);
    expect((await sa(a, "GET", "/auth/me")).statusCode).toBe(401);
  });

  it("a login code is single-use (90 s replay guard)", async () => {
    const a = admins.support;
    const start = async () =>
      (
        await h.app.inject({
          method: "POST",
          url: "/v1/super-admin/auth/login",
          payload: { email: a.email, password: ADMIN_PASSWORD },
        })
      ).json().challenge;
    const c = await code(a);
    const first = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/verify-totp",
      payload: { challenge: await start(), code: c },
    });
    expect(first.statusCode).toBe(200);
    const replay = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/verify-totp",
      payload: { challenge: await start(), code: c },
    });
    expect(replay.statusCode).toBe(403);
    expect(replay.json().details.reason).toBe("code_used");
  });
});

describe("gate 1: tenant tokens never reach the console", () => {
  let T: Tenant;
  beforeAll(async () => {
    T = await createTenant(h, "Tenant Gate", phone(), "G1");
  });

  it("answers 403 to a tenant bearer token on every console route, even with an admin cookie", async () => {
    const token = await signIn(h, T.ownerPhone);
    for (const [method, url] of [
      ["GET", "/v1/super-admin/accounts"],
      ["GET", "/v1/super-admin/auth/me"],
      ["POST", "/v1/super-admin/auth/login"],
      ["GET", "/v1/super-admin/does-not-exist"],
    ] as const) {
      const res = await h.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
        payload: {},
      });
      expect(res.statusCode, url).toBe(403);
    }
    const both = await sa(admins.owner, "GET", "/accounts", undefined, { authorization: `Bearer ${token}` });
    expect(both.statusCode).toBe(403);
    const cookie = await h.app.inject({
      method: "GET",
      url: "/v1/super-admin/accounts",
      headers: { cookie: "better-auth.session_token=abc" },
    });
    expect(cookie.statusCode).toBe(403);
  });

  it("answers 401 without any session", async () => {
    const res = await h.app.inject({ method: "GET", url: "/v1/super-admin/accounts" });
    expect(res.statusCode).toBe(401);
  });
});

describe("gate 2–3: company code", () => {
  it("suggests a free code and rejects a duplicate case-insensitively (409)", async () => {
    const suggest = await sa(
      admins.onboarding,
      "GET",
      "/accounts/suggest-code?name=Shree%20Gajanan%20Stone%20Crusher",
    );
    expect(suggest.json().company_code).toMatch(/^GAJANA|^GAJA\d\d$/);
    const created = await company(admins.onboarding, { company_code: "SHIVX" });
    expect(created).toMatchObject({
      company_code: "SHIVX",
      onboarding_stage: "company_created",
      status: "trial",
    });
    const dup = await sa(admins.onboarding, "POST", "/accounts", {
      name: "Other",
      company_code: "shivx",
      contact_phone: phone(),
      plan_code: "starter",
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe("duplicate_key");
    for (const bad of ["AB", "TOOLONG1", "ADMIN", "test"]) {
      const res = await sa(admins.onboarding, "POST", "/accounts", {
        name: "Bad",
        company_code: bad,
        contact_phone: phone(),
        plan_code: "starter",
      });
      expect(res.statusCode, bad).toBe(400);
    }
  });

  it("allows editing the code before the first trip and locks it (409) afterwards", async () => {
    const T = await createTenant(h, "Lock Crusher", phone(), "L1");
    const free = await sa(admins.billing, "PATCH", `/accounts/${T.accountId}/subscription`, {
      company_code: "LOCKA",
    });
    expect(free.statusCode, free.body).toBe(200);
    const taken = await sa(admins.billing, "PATCH", `/accounts/${T.accountId}/subscription`, {
      company_code: "shivx",
    });
    expect(taken.statusCode).toBe(409);

    const owner = await client(h, T.ownerPhone);
    const trip = await call(h, owner, "POST", "/v1/trips", {
      plant_id: T.plantId,
      vehicle_id: await seedVehicle(h, T, "MH12LK0001"),
      party_id: await seedParty(h, T, "Lock Customer"),
      items: [{ material_id: await seedMaterial(h, T, "Lock Stone"), qty_milli: 3000 }],
      pay_mode: "credit",
    });
    expect(trip.statusCode, trip.body).toBe(201);
    const locked = await sa(admins.billing, "PATCH", `/accounts/${T.accountId}/subscription`, {
      company_code: "LOCKB",
    });
    expect(locked.statusCode).toBe(409);
    expect(locked.json()).toMatchObject({ code: "locked", details: { reason: "company_code_locked" } });
    // other fields stay editable
    const notes = await sa(admins.billing, "PATCH", `/accounts/${T.accountId}/subscription`, {
      max_devices: 4,
    });
    expect(notes.statusCode).toBe(200);
  });
});

describe("gate 5 (RBAC)", () => {
  it("lets each role do only its own work", async () => {
    const { id } = await company(admins.owner);
    const cases: [SuperAdminRole, "GET" | "POST" | "PATCH", string, unknown, number][] = [
      ["support", "GET", "/accounts", undefined, 200],
      ["support", "GET", `/accounts/${id}`, undefined, 200],
      ["support", "POST", "/accounts", { name: "x", contact_phone: phone(), plan_code: "starter" }, 403],
      ["support", "GET", "/dealers", undefined, 403],
      ["billing", "POST", `/accounts/${id}/plants`, plantBody(), 403],
      ["billing", "POST", "/dealers", { name: "Pune Dealer", region: "Pune" }, 201],
      ["onboarding", "PATCH", `/accounts/${id}/subscription`, { max_devices: 3 }, 403],
      ["onboarding", "POST", "/dealers", { name: "Nope" }, 403],
      ["onboarding", "GET", "/dealers", undefined, 200],
      ["onboarding", "POST", `/accounts/${id}/plants`, plantBody(), 201],
      ["owner", "PATCH", `/accounts/${id}/subscription`, { max_devices: 3 }, 200],
      ["owner", "POST", "/dealers", { name: "Owner Dealer" }, 201],
    ];
    for (const [role, method, url, body, status] of cases) {
      const res = await sa(admins[role], method, url, body);
      expect(res.statusCode, `${role} ${method} ${url}: ${res.body}`).toBe(status);
    }
  });

  it("filters the directory by code, name, phone, status and dealer", async () => {
    const dealer = (await sa(admins.billing, "POST", "/dealers", { name: "Nashik Dealer" })).json();
    const contact = phone();
    const c = await company(admins.onboarding, {
      name: "Directory Unique Crusher",
      company_code: "DIRU1",
      contact_phone: contact,
      dealer_id: dealer.id,
    });
    const find = async (qs: string) =>
      (await sa(admins.support, "GET", `/accounts?${qs}`)).json().accounts.map((a: Json) => a.id);
    expect(await find("q=diru")).toContain(c.id);
    expect(await find("q=Directory%20Unique")).toContain(c.id);
    expect(await find(`q=${encodeURIComponent(contact.slice(3))}`)).toContain(c.id);
    expect(await find(`dealer_id=${dealer.id}`)).toEqual([c.id]);
    expect(await find("status=trial")).toContain(c.id);
    expect(await find("status=active")).not.toContain(c.id);
  });
});

describe("onboarding steps 2–3", () => {
  it("step 2 validates GSTIN + address, initializes both invoice series and enforces the plan", async () => {
    const c = await company(admins.onboarding, { plan_code: "starter" });
    const noGstin = await sa(
      admins.onboarding,
      "POST",
      `/accounts/${c.id}/plants`,
      plantBody({ gstin: undefined }),
    );
    expect(noGstin.statusCode).toBe(400);
    const badGstin = await sa(
      admins.onboarding,
      "POST",
      `/accounts/${c.id}/plants`,
      plantBody({ gstin: "27AAPFU0939F1ZX" }),
    );
    expect(badGstin.statusCode).toBe(400);
    const ok = await sa(
      admins.onboarding,
      "POST",
      `/accounts/${c.id}/plants`,
      plantBody({ challan_lang: "hi" }),
    );
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json().onboarding_stage).toBe("plants_added");
    const series = await h.admin.db
      .select()
      .from(schema.invoiceSeries)
      .where(eq(schema.invoiceSeries.plantId, ok.json().plant.id));
    expect(series.map((s) => `${s.kind}:${s.prefix}`).sort()).toEqual(["gst:A1/", "non_gst:A1-N/"]);
    const [settings] = await h.admin.db
      .select()
      .from(schema.plantSettings)
      .where(eq(schema.plantSettings.plantId, ok.json().plant.id));
    expect(settings).toMatchObject({ gstEnabled: true, challanLang: "hi" });
    const second = await sa(admins.onboarding, "POST", `/accounts/${c.id}/plants`, plantBody({ code: "B2" }));
    expect(second.statusCode).toBe(403);
    expect(second.json().code).toBe("plan_limit");
  });

  it("step 3 hashes passwords; Company Admin must change, cabin operator does not", async () => {
    const c = await company(admins.onboarding);
    await sa(admins.onboarding, "POST", `/accounts/${c.id}/plants`, plantBody());
    const opFirst = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Op",
      phone: phone(),
      role: "operator",
    });
    expect(opFirst.statusCode).toBe(409);

    const ownerPhone = phone();
    const owner = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Company Admin",
      phone: ownerPhone,
      role: "owner",
    });
    expect(owner.statusCode, owner.body).toBe(201);
    const o = owner.json();
    expect(o.onboarding_stage).toBe("team_created");
    expect(o.member.must_change_password).toBe(true);
    expect(o.credentials).toMatchObject({ company_code: c.company_code, login: ownerPhone });
    expect(o.credentials.password).toMatch(/^[A-Za-z2-9]{10}$/);
    expect(String(owner.headers["cache-control"])).toContain("no-store");

    const opPhone = phone();
    const op = (
      await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
        name: "Cabin",
        phone: opPhone,
        role: "operator",
      })
    ).json();
    expect(op.member.must_change_password).toBe(false);
    expect(op.credentials.password).toMatch(/^\d{6}$/);
    const second = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Owner 2",
      phone: phone(),
      role: "owner",
    });
    expect(second.statusCode).toBe(409);
    const explicit = (
      await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
        name: "Acct",
        phone: phone(),
        role: "accountant",
        password: "chosen-password-1",
        must_change_password: false,
      })
    ).json();
    expect(explicit.credentials.password).toBe("chosen-password-1");
    expect(explicit.member.must_change_password).toBe(false);

    // Stored only as Better Auth hashes; never re-displayed.
    const creds = await h.admin.db.select({ password: schema.authAccount.password }).from(schema.authAccount);
    expect(creds.some((r) => r.password === o.credentials.password)).toBe(false);
    const detail = await sa(admins.onboarding, "GET", `/accounts/${c.id}`);
    expect(detail.body).not.toContain(o.credentials.password);
    expect(detail.json().members.map((m: Json) => m.must_change_password)).toEqual([true, false, false]);

    // The handed-over password works; /v1/me reports the flag until the owner changes it.
    const signin = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: ownerPhone, password: o.credentials.password },
    });
    expect(signin.statusCode).toBe(200);
    const bearer = { authorization: `Bearer ${signin.headers["set-auth-token"]}` };
    const me = await h.app.inject({ method: "GET", url: "/v1/me", headers: bearer });
    expect(me.json().user.mustChangePassword).toBe(true);
    const change = await h.app.inject({
      method: "POST",
      url: "/v1/auth/change-password",
      headers: bearer,
      payload: { currentPassword: o.credentials.password, newPassword: "owner-new-password-1" },
    });
    expect(change.statusCode, change.body).toBe(200);
    const me2 = await h.app.inject({ method: "GET", url: "/v1/me", headers: bearer });
    expect(me2.json().user.mustChangePassword).toBe(false);
  });

  it("refuses a phone that already belongs to another company (one phone = one company)", async () => {
    const T = await createTenant(h, "First Co", phone(), "F1");
    const c = await company(admins.onboarding, { company_code: "SECND" });
    await sa(admins.onboarding, "POST", `/accounts/${c.id}/plants`, plantBody());
    const res = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Same Person",
      phone: T.ownerPhone,
      role: "owner",
    });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ code: "duplicate_key", details: { fields: ["body/phone"] } });
    const rows = await h.admin.db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(eq(schema.memberships.accountId, c.id));
    expect(rows).toEqual([]);

    // A removed membership still ties the phone to that company (it can be switched back on).
    const removed = phone();
    await addMember(h, T, { phone: removed, role: "operator", plantIds: [T.plantId], active: false });
    const again = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Removed Person",
      phone: removed,
      role: "owner",
    });
    expect(again.statusCode, again.body).toBe(409);

    // The original login and company are untouched and need no company code.
    const token = await signIn(h, T.ownerPhone);
    const me = await h.app.inject({
      method: "GET",
      url: "/v1/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.statusCode, me.body).toBe(200);
    expect(me.json().company.name).toBe("First Co");
  });

  it("gives a login left without any company to the new member, keeping its password", async () => {
    const c = await company(admins.onboarding, { company_code: "ORPHN" });
    await sa(admins.onboarding, "POST", `/accounts/${c.id}/plants`, plantBody());
    const orphan = phone();
    await createLogin(h.auth, { name: "Orphan", phone: orphan, password: PASSWORD });
    const res = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Orphan",
      phone: orphan,
      role: "owner",
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ credentials: null, member: { existing_login: true } });
    const token = await signIn(h, orphan);
    const me = await h.app.inject({
      method: "GET",
      url: "/v1/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.statusCode, me.body).toBe(200);
    expect(me.json().membership.role).toBe("owner");
    // A second onboarding of the same phone into the same company is a duplicate as before.
    const dup = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "Orphan",
      phone: orphan,
      role: "accountant",
    });
    expect(dup.statusCode).toBe(409);
  });
});

describe("gate 4: fresh 2FA for suspension", () => {
  it("needs a fresh unused code; five wrong codes lock the admin out", async () => {
    const T = await createTenant(h, "Suspend Co", phone(), "S1");
    const b = await makeAdmin("billing");
    const url = `/accounts/${T.accountId}/subscription`;
    const none = await sa(b, "PATCH", url, { status: "suspended" });
    expect(none.statusCode).toBe(403);
    expect(none.json()).toMatchObject({ code: "needs_2fa", details: { reason: "code_required" } });
    const good = await code(b);
    const wrong = good === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const res = await sa(b, "PATCH", url, { status: "suspended" }, { "x-totp-code": wrong });
      expect(res.json().details.reason).toBe("invalid_code");
    }
    const lockedOut = await sa(b, "PATCH", url, { status: "suspended" }, { "x-totp-code": good });
    expect(lockedOut.statusCode).toBe(429);
    await h.redis.del(`crusherdesk:sa:2fa:fail:${b.id}`);

    const ok = await sa(
      b,
      "PATCH",
      url,
      { status: "suspended", reason_note: "unpaid" },
      { "x-totp-code": good },
    );
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().status).toBe("suspended");
    const replay = await sa(b, "PATCH", url, { status: "suspended" }, { "x-totp-code": good });
    expect(replay.json().details.reason).toBe("code_used");

    // Other status changes need no step-up, and the suspended company's logins are refused.
    const token = await signIn(h, T.ownerPhone);
    const me = await h.app.inject({
      method: "GET",
      url: "/v1/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.json().details.reason).toBe("account_suspended");
    expect((await sa(b, "PATCH", url, { status: "active" })).statusCode).toBe(200);
  });
});

describe("gate 6: dual audit trail", () => {
  it("writes the console row and the tenant row (Outgrid Admin) with one trace id", async () => {
    const c = await company(admins.onboarding);
    const traceId = newId();
    const res = await sa(admins.onboarding, "POST", `/accounts/${c.id}/plants`, plantBody(), {
      "x-trace-id": traceId,
    });
    expect(res.statusCode).toBe(201);
    const [console] = await saLog({ trace: traceId });
    expect(console).toMatchObject({
      action: "plant.create",
      superAdminId: admins.onboarding.id,
      targetAccountId: c.id,
      targetCompanyCode: c.company_code,
    });
    const tenant = await h.admin.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.traceId, traceId));
    expect(tenant).toHaveLength(1);
    expect(tenant[0]).toMatchObject({
      accountId: c.id,
      entity: "plants",
      actorUserId: null,
      flags: ["outgrid_admin"],
    });
  });

  it("rolls both trails back with the mutation", async () => {
    const c = await company(admins.onboarding);
    const traceId = newId();
    const dealerId = newId();
    const ctx = {
      admin: { id: admins.owner.id, email: "", name: "", role: "owner" as const },
      traceId,
      ip: null,
      userAgent: null,
    };
    await expect(
      superAdminTx(h.dbh.db, ctx, c.id, { action: "test.rollback" }, async (tx, audit) => {
        await tx.insert(schema.dealers).values({ id: dealerId, name: "Rolled back" });
        audit.tenant({ entity: "accounts", entityId: c.id, action: "update" });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await saLog({ trace: traceId })).toHaveLength(0);
    expect(
      await h.admin.db.select().from(schema.auditLog).where(eq(schema.auditLog.traceId, traceId)),
    ).toHaveLength(0);
    expect(
      await h.admin.db.select().from(schema.dealers).where(eq(schema.dealers.id, dealerId)),
    ).toHaveLength(0);

    // Through the API: a refused member leaves no audit row and no orphan Better Auth login.
    const p = phone();
    const refused = await sa(admins.onboarding, "POST", `/accounts/${c.id}/members`, {
      name: "x",
      phone: p,
      role: "operator",
    });
    expect(refused.statusCode).toBe(409);
    const memberLogs = (await saLog({ account: c.id })).filter((r) => r.action === "member.create");
    expect(memberLogs).toHaveLength(0);
    const ctxAuth = await h.auth.$context;
    expect(await ctxAuth.internalAdapter.findUserByEmail(placeholderEmailForPhone(p))).toBeNull();
  });

  it("keeps super_admin_audit_log append-only for the app role", async () => {
    await expect(h.dbh.db.execute(sql`update super_admin_audit_log set action = 'x'`)).rejects.toThrow();
    await expect(h.dbh.db.execute(sql`delete from super_admin_audit_log`)).rejects.toThrow();
  });
});

describe("gate 7: read_only", () => {
  it("blocks new online trips and invoices but still accepts offline sync push trips", async () => {
    const T = await createTenant(h, "Read Only Co", phone(), "R1");
    const ids = {
      party: await seedParty(h, T, "RO Customer"),
      material: await seedMaterial(h, T, "RO Stone"),
      vehicle: await seedVehicle(h, T, "MH12RO0001"),
    };
    const web = await client(h, T.ownerPhone);
    const android = await client(h, T.ownerPhone, "android");
    const res = await sa(admins.billing, "PATCH", `/accounts/${T.accountId}/subscription`, {
      status: "read_only",
    });
    expect(res.statusCode).toBe(200);

    const trip = await call(h, web, "POST", "/v1/trips", {
      plant_id: T.plantId,
      vehicle_id: ids.vehicle,
      party_id: ids.party,
      items: [{ material_id: ids.material, qty_milli: 3000 }],
      pay_mode: "credit",
    });
    expect(trip.statusCode).toBe(403);
    expect(trip.json().code).toBe("read_only_account");
    const invoice = await call(h, web, "POST", "/v1/invoices", {
      party_id: ids.party,
      plant_id: T.plantId,
      trip_ids: [newId()],
      invoice_date: businessDateIST(new Date()),
      expected_total_paise: 0,
    });
    expect(invoice.statusCode).toBe(403);
    expect(invoice.json().code).toBe("read_only_account");

    const [pushed] = await push(h, android, [
      op("trips", {
        plant_id: T.plantId,
        vehicle_reg: "MH12RO0002",
        party_id: ids.party,
        items: [{ id: newId(), material_id: ids.material, qty_milli: 3000, rate_paise: 280_000 }],
        pay_mode: "credit",
        device_at: new Date().toISOString(),
        challan_no: null,
        status: "printed",
      }),
    ]);
    expect(pushed, JSON.stringify(pushed)).toMatchObject({ status: "applied" });
    const rows = await h.admin.db
      .select()
      .from(schema.trips)
      .where(and(eq(schema.trips.accountId, T.accountId)));
    expect(rows).toHaveLength(1);
    // reads keep working
    expect((await call(h, web, "GET", "/v1/trips")).statusCode).toBe(200);
  });
});
