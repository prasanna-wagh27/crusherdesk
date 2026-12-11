import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { schema } from "@crusherdesk/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runDiagRetention } from "../../worker/src/jobs/diag-retention.ts";
import type { SuperAdminRole } from "../src/super-admin/session.ts";
import { type Admin, adminKit } from "./admin-support.ts";
import {
  addMember,
  type Client,
  call,
  client,
  createTenant,
  enrollTotp,
  type Harness,
  type Json,
  PASSWORD,
  startHarness,
  type Tenant,
} from "./support.ts";

// Outgrid console, slice 3 (docs/spec/admin-panel.md §8): onboarding lock after go-live, owner 2FA
// reset (scenario 64), password reset, forced device revoke, support cases, diag_logs, bundles.

let h: Harness;
let kit: ReturnType<typeof adminKit>;
const admins = {} as Record<SuperAdminRole, Admin>;
const sa = (...a: Parameters<ReturnType<typeof adminKit>["sa"]>) => kit.sa(...a);
const totp = async (a: Admin) => ({ "x-totp-code": await kit.code(a) });
const db = () => h.admin.db;

let seq = 0;
const nextPhone = () => `+919820${String(++seq).padStart(6, "0")}`;
const q = async <T extends Json = Json>(query: ReturnType<typeof sql>) => (await db().execute<T>(query)).rows;
const codeOf = async (t: Tenant) =>
  (await q<{ c: string }>(sql`select company_code as c from accounts where id = ${t.accountId}::uuid`))[0]!.c;

/** A company with an owner who has enrolled an authenticator, plus an operator. */
async function company() {
  const t = await createTenant(h, `Support Co ${seq}`, nextPhone(), `S${seq % 100}`.slice(0, 3));
  const owner = await client(h, t.ownerPhone, "android");
  const ownerCodes = await enrollTotp(h, owner, t.ownerUserId);
  const opPhone = nextPhone();
  const opId = await addMember(h, t, { phone: opPhone, role: "operator", plantIds: [t.plantId] });
  return { t, owner, ownerCodes, opPhone, opId, code: await codeOf(t) };
}

const meStatus = (c: Client) =>
  h.app.inject({ method: "GET", url: "/v1/me", headers: c.headers }).then((r) => r.statusCode);

beforeAll(async () => {
  h = await startHarness();
  kit = adminKit(h);
  for (const role of ["owner", "onboarding", "support", "billing"] as const)
    admins[role] = await kit.makeAdmin(role);
});
afterAll(() => h.close());

describe("slice 1 routes after go-live", () => {
  it("blocks the onboarding role once the company is live; the owner role is unaffected", async () => {
    const created = await sa(admins.onboarding, "POST", "/accounts", {
      name: "Live Soon Co",
      contact_phone: nextPhone(),
      plan_code: "growth",
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().id;
    const plant = {
      name: "Main",
      code: "L1",
      gstin: "27AAPFU0939F1ZV",
      address: "Plot 4, Pune, Maharashtra",
      gst_enabled: true,
    };
    const added = await sa(admins.onboarding, "POST", `/accounts/${id}/plants`, plant);
    expect(added.statusCode).toBe(201);
    await db().execute(sql`update accounts set onboarding_stage = 'live' where id = ${id}::uuid`);
    const second = { ...plant, code: "L2" };
    const blocked = await sa(admins.onboarding, "POST", `/accounts/${id}/plants`, second);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().details.reason).toBe("account_live");
    const member = {
      name: "Late Joiner",
      phone: nextPhone(),
      role: "owner",
      plant_ids: [added.json().plant.id],
    };
    expect((await sa(admins.onboarding, "POST", `/accounts/${id}/members`, member)).statusCode).toBe(403);
    expect((await sa(admins.owner, "POST", `/accounts/${id}/plants`, second)).statusCode).toBe(201);
  });
});

describe("scenario 64: owner 2FA reset", () => {
  const body = { verification_method: "owner_callback", reason_note: "Called back on the registered number" };

  it("is owner-role only, needs a fresh authenticator code, a method and a reason", async () => {
    const c = await company();
    const url = `/accounts/${c.t.accountId}/owner/reset-2fa`;
    for (const role of ["onboarding", "support", "billing"] as const)
      expect((await sa(admins[role], "POST", url, body, await totp(admins[role]))).statusCode, role).toBe(
        403,
      );
    const noCode = await sa(admins.owner, "POST", url, body);
    expect(noCode.statusCode).toBe(403);
    expect(noCode.json().code).toBe("needs_2fa");
    const t = await totp(admins.owner);
    expect(
      (await sa(admins.owner, "POST", url, { ...body, verification_method: "phone_call" }, t)).statusCode,
    ).toBe(400);
    expect((await sa(admins.owner, "POST", url, { ...body, reason_note: "  " }, t)).statusCode).toBe(400);
    expect(
      (await sa(admins.owner, "POST", url, { verification_method: "owner_callback" }, t)).statusCode,
    ).toBe(400);
    // nothing changed
    expect(
      (
        await q(
          sql`select 1 from auth_two_factor where user_id = (select auth_user_id from users where id = ${c.t.ownerUserId}::uuid)`,
        )
      ).length,
    ).toBe(1);
    expect(await meStatus(c.owner)).toBe(200);
  });

  it("clears the authenticator and backup codes, kills sessions and writes both audit rows together", async () => {
    const c = await company();

    const before = await q(
      sql`select u.auth_user_id as a from users u where u.id = ${c.t.ownerUserId}::uuid`,
    );
    const authId = before[0]!.a as string;
    expect(
      (await q(sql`select 1 from auth_session where user_id = ${authId}`)).length,
    ).toBeGreaterThanOrEqual(1);

    const res = await sa(
      admins.owner,
      "POST",
      `/accounts/${c.t.accountId}/owner/reset-2fa`,
      body_(),
      await totp(admins.owner),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ user_id: c.t.ownerUserId, factors_removed: 1 });

    expect(await q(sql`select 1 from auth_two_factor where user_id = ${authId}`)).toEqual([]);
    expect((await q(sql`select two_factor_enabled as t from auth_user where id = ${authId}`))[0]!.t).toBe(
      false,
    );
    expect(await q(sql`select 1 from auth_session where user_id = ${authId}`)).toEqual([]);
    expect(await meStatus(c.owner)).toBe(401);

    // signing in again works, and sensitive actions now ask to enrol an authenticator
    const again = await client(h, c.t.ownerPhone, "web");
    expect(await meStatus(again)).toBe(200);
    const sensitive = await call(h, again, "POST", `/v1/devices/${c.owner.deviceId}/revoke`, undefined, {
      "x-totp-code": "123456",
    });
    expect(sensitive.statusCode).toBe(403);
    expect(sensitive.json().details.reason).toBe("not_enrolled");

    const [log] = await db()
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.action, "owner.reset_2fa"),
          eq(schema.superAdminAuditLog.targetAccountId, c.t.accountId),
        ),
      );
    expect(log).toMatchObject({
      reasonCode: "owner_callback",
      reasonNote: body.reason_note,
      targetCompanyCode: c.code,
      targetUserId: c.t.ownerUserId,
      superAdminId: admins.owner.id,
    });
    const tenant = await db()
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.accountId, c.t.accountId), eq(schema.auditLog.traceId, log!.traceId!)));
    expect(tenant.map((r) => r.action).sort()).toEqual(
      ["two_factor_reset", "workspace.noop"].filter((a) => a !== "workspace.noop"),
    );
    expect(tenant[0]!.flags).toContain("outgrid_admin");
    expect(JSON.stringify(log!.metadataJson)).not.toMatch(/secret|backup_code/);
  });

  it("refuses a company that has no Company Admin yet", async () => {
    const created = await sa(admins.onboarding, "POST", "/accounts", {
      name: "Ownerless Co",
      contact_phone: nextPhone(),
      plan_code: "starter",
    });
    const res = await sa(
      admins.owner,
      "POST",
      `/accounts/${created.json().id}/owner/reset-2fa`,
      body,
      await totp(admins.owner),
    );
    expect(res.statusCode).toBe(409);
  });

  function body_() {
    return body;
  }
});

describe("member password reset", () => {
  it("lets support reset an operator: new password once, sessions killed, no forced change", async () => {
    const c = await company();
    const op = await client(h, c.opPhone, "android");
    expect(await meStatus(op)).toBe(200);
    const url = `/accounts/${c.t.accountId}/members/${c.opId}/reset-password`;
    const res = await sa(admins.support, "POST", url, { reason_note: "Operator forgot PIN" });
    expect(res.statusCode, res.body).toBe(200);
    const out = res.json();
    expect(out.password).toMatch(/^\d{6}$/);
    expect(out).toMatchObject({ must_change_password: false });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(await meStatus(op)).toBe(401);
    const old = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: c.opPhone, password: PASSWORD },
    });
    expect(old.statusCode).not.toBe(200);
    const fresh = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: c.opPhone, password: out.password },
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
    const [log] = await db()
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.action, "member.reset_password"),
          eq(schema.superAdminAuditLog.targetUserId, c.opId),
        ),
      );
    expect(JSON.stringify(log)).not.toContain(out.password);
    expect(log!.reasonNote).toBe("Operator forgot PIN");
  });

  it("keeps billing out, support away from the Company Admin, and onboarding to pre-live companies", async () => {
    const c = await company();
    const op = `/accounts/${c.t.accountId}/members/${c.opId}/reset-password`;
    const owner = `/accounts/${c.t.accountId}/members/${c.t.ownerUserId}/reset-password`;
    expect((await sa(admins.billing, "POST", op, {})).statusCode).toBe(403);
    const forbidden = await sa(admins.support, "POST", owner, {}, await totp(admins.support));
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().details.reason).toBe("owner_target");
    await db().execute(
      sql`update accounts set onboarding_stage = 'team_created' where id = ${c.t.accountId}::uuid`,
    );
    expect((await sa(admins.onboarding, "POST", op, {})).statusCode).toBe(200);
    await db().execute(sql`update accounts set onboarding_stage = 'live' where id = ${c.t.accountId}::uuid`);
    const live = await sa(admins.onboarding, "POST", op, {});
    expect(live.statusCode).toBe(403);
    expect(live.json().details.reason).toBe("account_live");
    expect(
      (await sa(admins.owner, "POST", `/accounts/${c.t.accountId}/members/${newUuid()}/reset-password`, {}))
        .statusCode,
    ).toBe(404);
  });

  it("needs a fresh code when the target is the Company Admin, who then must change the password", async () => {
    const c = await company();
    const url = `/accounts/${c.t.accountId}/members/${c.t.ownerUserId}/reset-password`;
    const noCode = await sa(admins.owner, "POST", url, {});
    expect(noCode.statusCode).toBe(403);
    expect(noCode.json().code).toBe("needs_2fa");
    expect(await meStatus(c.owner)).toBe(200); // nothing happened
    const short = await sa(admins.owner, "POST", url, { password: "abc" }, await totp(admins.owner));
    expect(short.statusCode).toBe(400);
    const res = await sa(
      admins.owner,
      "POST",
      url,
      { password: "Fresh-Pass-2026" },
      await totp(admins.owner),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ password: "Fresh-Pass-2026", must_change_password: true });
    expect(await meStatus(c.owner)).toBe(401);
    // the owner has an authenticator: the new password is accepted and Better Auth asks for the code
    const sign = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: c.t.ownerPhone, password: "Fresh-Pass-2026" },
    });
    expect(sign.json().twoFactorRedirect).toBe(true);
    expect(
      (await q(sql`select must_change_password as m from users where id = ${c.t.ownerUserId}::uuid`))[0]?.m,
    ).toBe(true);
    const tenantRows = await db()
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.accountId, c.t.accountId), eq(schema.auditLog.action, "password_reset")));
    expect(tenantRows[0]!.flags).toContain("outgrid_admin");
  });
});

describe("force device revoke", () => {
  it("needs support or owner, a fresh code and a reason; the device then gets device_revoked", async () => {
    const c = await company();
    const url = `/accounts/${c.t.accountId}/devices/${c.owner.deviceId}/revoke`;
    expect(
      (await sa(admins.billing, "POST", url, { reason_note: "lost phone" }, await totp(admins.billing)))
        .statusCode,
    ).toBe(403);
    expect(
      (await sa(admins.onboarding, "POST", url, { reason_note: "lost phone" }, await totp(admins.onboarding)))
        .statusCode,
    ).toBe(403);
    expect((await sa(admins.support, "POST", url, {}, await totp(admins.support))).statusCode).toBe(400);
    const noCode = await sa(admins.support, "POST", url, { reason_note: "lost phone" });
    expect(noCode.statusCode).toBe(403);
    expect(noCode.json().code).toBe("needs_2fa");
    expect(await meStatus(c.owner)).toBe(200);

    const res = await sa(
      admins.support,
      "POST",
      url,
      { reason_note: "Phone stolen, owner called" },
      await totp(admins.support),
    );
    expect(res.statusCode, res.body).toBe(200);
    const device = await call(h, c.owner, "GET", "/v1/me");
    expect(device.statusCode).toBe(401);
    expect(device.json().code).toBe("device_revoked");
    expect(
      (await q(sql`select revoked_at from devices where id = ${c.owner.deviceId}::uuid`))[0]!.revoked_at,
    ).not.toBeNull();

    const [log] = await db()
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.action, "workspace.device.revoke"),
          eq(schema.superAdminAuditLog.targetAccountId, c.t.accountId),
        ),
      );
    expect(log).toMatchObject({ reasonNote: "Phone stolen, owner called", superAdminId: admins.support.id });
    const tenant = await db()
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.accountId, c.t.accountId), eq(schema.auditLog.traceId, log!.traceId!)));
    expect(tenant.some((r) => r.entity === "outgrid_admin" && r.flags?.includes("outgrid_admin"))).toBe(true);
    expect(tenant.some((r) => r.entity === "devices" && r.action === "revoke")).toBe(true);
    // a second revoke finds nothing left to revoke
    const again = await sa(admins.owner, "POST", url, { reason_note: "again" }, await totp(admins.owner));
    expect(again.statusCode).toBe(404);
  });
});

const newUuid = () => crypto.randomUUID();

describe("support cases", () => {
  it("lists with filters, and updates status, assignee and resolution notes", async () => {
    const a = await company();
    const b = await company();
    const open = (c: Client, severity: string, note?: string) =>
      call(h, c, "POST", "/v1/support/cases", {
        id: newUuid(),
        category: "print",
        severity,
        ...(note ? { note } : {}),
      }).then((r) => r.json());
    const c1 = await open(a.owner, "blocking", "printer stuck");
    const c2 = await open(a.owner, "low");
    const c3 = await open(b.owner, "normal");
    expect(c1.case_no).toMatch(/^CD-\d{4,}$/);

    const list = (qs: string) =>
      sa(admins.support, "GET", `/support-cases${qs}`).then((r) => r.json().cases as Json[]);
    expect((await list(`?company_code=${a.code}`)).map((x) => x.case_no).sort()).toEqual(
      [c1.case_no, c2.case_no].sort(),
    );
    expect((await list(`?company_code=${b.code.toLowerCase()}`)).map((x) => x.case_no)).toEqual([c3.case_no]);
    expect((await list(`?company_code=${a.code}&priority=blocking`)).map((x) => x.case_no)).toEqual([
      c1.case_no,
    ]);
    expect(await list(`?company_code=${a.code}&status=resolved`)).toEqual([]);

    const patch = (id: string, body: Json, as = admins.support) =>
      sa(as, "PATCH", `/support-cases/${id}`, body);
    const upd = await patch(c1.id, {
      status: "investigating",
      assigned_super_admin_id: admins.support.id,
      resolution_notes: "Printer driver reset",
    });
    expect(upd.statusCode, upd.body).toBe(200);
    expect(upd.json()).toMatchObject({
      status: "investigating",
      assigned_super_admin_id: admins.support.id,
      resolution_notes: "Printer driver reset",
      company_code: a.code,
    });
    expect((await list(`?assigned_super_admin_id=${admins.support.id}`)).map((x) => x.case_no)).toContain(
      c1.case_no,
    );
    expect((await list(`?status=investigating&company_code=${a.code}`)).map((x) => x.case_no)).toEqual([
      c1.case_no,
    ]);

    expect((await patch(c1.id, { assigned_super_admin_id: newUuid() })).statusCode).toBe(400);
    expect((await patch(c1.id, {})).statusCode).toBe(400);
    expect((await patch(c1.id, { status: "done" })).statusCode).toBe(400);
    expect((await patch(newUuid(), { status: "open" })).statusCode).toBe(404);
    for (const role of ["billing", "onboarding"] as const) {
      expect((await sa(admins[role], "GET", "/support-cases")).statusCode).toBe(403);
      expect((await patch(c1.id, { status: "open" }, admins[role])).statusCode).toBe(403);
    }

    const closed = await patch(c1.id, { status: "closed" });
    expect(closed.json()).toMatchObject({ status: "closed", note: null });
    const hold = new Date(closed.json().hold_until).getTime() - new Date(closed.json().closed_at).getTime();
    expect(Math.round(hold / 86_400_000)).toBe(30);
    const reopened = await patch(c1.id, { status: "open" });
    expect(reopened.json()).toMatchObject({ status: "open", closed_at: null, hold_until: null });

    const [log] = await db()
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.action, "support_case.update"),
          eq(schema.superAdminAuditLog.targetCompanyCode, a.code),
        ),
      );
    expect(log).toBeDefined();
    expect((await sa(admins.support, "GET", `/support-cases/${c1.id}`)).json().case_no).toBe(c1.case_no);
  });
});

describe("diag_logs explorer", () => {
  it("queries a received_at range by company, device, trace and event, technical fields only", async () => {
    const a = await company();
    const b = await company();
    const trace = newUuid();
    const stamp = (day: number) => new Date(Date.now() - day * 86_400_000).toISOString();
    const insert = (
      c: typeof a,
      device: string,
      evt: string,
      lvl: string,
      at: string,
      traceId: string | null,
    ) =>
      db().execute(sql`insert into diag_logs (received_at, device_at, account_id, device_id, src, lvl, evt, trace_id, app_version, data)
        values (${at}::timestamptz, ${at}::timestamptz, ${c.t.accountId}::uuid, ${device}::uuid, 'android', ${lvl}, ${evt}, ${traceId}::uuid, '1.2.3', '{"ms": 42}'::jsonb)`);
    await insert(a, a.owner.deviceId, "sync.push", "info", stamp(0), trace);
    await insert(a, a.owner.deviceId, "print.failed", "error", stamp(0), null);
    await insert(a, a.owner.deviceId, "sync.pull", "info", stamp(1), null); // yesterday's partition
    await insert(b, b.owner.deviceId, "sync.push", "info", stamp(0), null);

    const get = (qs: string) => sa(admins.support, "GET", `/diag-logs${qs}`);
    const day = (await get(`?company_code=${a.code}`)).json();
    expect(day.lines.map((l: Json) => l.evt).sort()).toEqual(["print.failed", "sync.push"]); // last 24 h
    expect(day.lines.every((l: Json) => l.company_code === a.code)).toBe(true);
    expect(Object.keys(day.lines[0]).sort()).toEqual([
      "account_id",
      "app_version",
      "company_code",
      "data",
      "device_at",
      "device_id",
      "entity",
      "evt",
      "id",
      "lvl",
      "plant_id",
      "received_at",
      "src",
      "trace_id",
    ]);

    const from = stamp(2);
    const wide = (
      await get(
        `?company_code=${a.code}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date().toISOString())}`,
      )
    ).json();
    expect(wide.lines).toHaveLength(3);
    expect(
      (await get(`?device_id=${a.owner.deviceId}&trace_id=${trace}&company_code=${a.code}`)).json().lines,
    ).toHaveLength(1);
    expect((await get(`?account_id=${b.t.accountId}&event_type=sync.push`)).json().lines).toHaveLength(1);
    expect((await get(`?company_code=${a.code}&level=error`)).json().lines.map((l: Json) => l.evt)).toEqual([
      "print.failed",
    ]);

    expect(
      (await get(`?from=${encodeURIComponent(stamp(9))}&to=${encodeURIComponent(stamp(0))}`)).statusCode,
    ).toBe(400);
    expect((await get("?event_type=Bad Event!")).statusCode).toBe(400);
    expect(
      (await get(`?from=${encodeURIComponent(stamp(0))}&to=${encodeURIComponent(stamp(1))}`)).statusCode,
    ).toBe(400);
    expect((await sa(admins.billing, "GET", "/diag-logs")).statusCode).toBe(403);
    expect((await sa(admins.onboarding, "GET", "/diag-logs")).statusCode).toBe(403);
  });

  it("scans only the day partitions inside the range", async () => {
    const [part] = await q<{
      b: string;
    }>(sql`select pg_get_expr(c.relpartbound, c.oid) as b from pg_inherits i
      join pg_class c on c.oid = i.inhrelid where i.inhparent = 'diag_logs'::regclass order by c.relname desc limit 1`);
    const [lo, hi] = [...part!.b.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const plan = await q(
      sql.raw(
        `explain (format json) select id from diag_logs where received_at >= '${lo}' and received_at < '${hi}'`,
      ),
    );
    const parts = new Set(JSON.stringify(plan).match(/diag_logs_\d{8}/g));
    expect(parts.size).toBe(1);
  });
});

describe("support bundles", () => {
  it("builds /srv/support/{company_code}/{case}/ behind a fresh code, serves it by signed link, and diag-retention removes it", async () => {
    const c = await company();
    const at = new Date().toISOString();
    for (const evt of ["sync.push", "print.failed", "sync.pull"])
      await db().execute(sql`insert into diag_logs (received_at, device_at, account_id, device_id, src, lvl, evt, data)
        values (${at}::timestamptz, ${at}::timestamptz, ${c.t.accountId}::uuid, ${c.owner.deviceId}::uuid, 'android', 'info', ${evt}, '{}'::jsonb)`);
    const opened = (
      await call(h, c.owner, "POST", "/v1/support/cases", { id: newUuid(), category: "stuck" })
    ).json();
    expect(opened.copied_lines).toBe(3);

    const url = `/support-cases/${opened.id}/bundle`;
    expect((await sa(admins.support, "POST", url)).statusCode).toBe(403); // no code
    expect((await sa(admins.billing, "POST", url, undefined, await totp(admins.billing))).statusCode).toBe(
      403,
    );
    const built = await sa(admins.support, "POST", url, undefined, await totp(admins.support));
    expect(built.statusCode, built.body).toBe(201);
    const out = built.json();
    expect(out).toMatchObject({ case_no: opened.case_no, path: `${c.code}/${opened.case_no}`, lines: 3 });
    const dir = join(h.supportRoot, c.code, opened.case_no);
    for (const f of ["manifest.json", "case.json", "logs.ndjson"])
      expect(existsSync(join(dir, f))).toBe(true);
    expect((await readFile(join(dir, "logs.ndjson"), "utf8")).trim().split("\n")).toHaveLength(3);
    expect(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"))).toMatchObject({
      entities_included: false,
      lines: 3,
    });
    expect(existsSync(join(dir, "entities"))).toBe(false);

    const expiry = new Date(out.expires_at).getTime() - Date.now();
    expect(expiry).toBeGreaterThan(23.9 * 3_600_000);
    expect(expiry).toBeLessThanOrEqual(24 * 3_600_000);
    expect(
      (await q(sql`select bundle_expires_at from support_cases where id = ${opened.id}::uuid`))[0]!
        .bundle_expires_at,
    ).not.toBeNull();
    const access = await q(
      sql`select actor, action, params from support_access_log where case_id = ${opened.id}::uuid`,
    );
    expect(access.map((r) => r.action)).toEqual(["bundle_build"]);
    expect(access[0]!.actor).toBe(`super_admin:${admins.support.id}`);

    // signed link: needs the admin cookie too, and any change to it fails
    const logs = out.files.find((f: Json) => f.file === "logs.ndjson").url as string;
    const got = await h.app.inject({ method: "GET", url: logs, headers: { cookie: admins.support.cookie } });
    expect(got.statusCode, got.body).toBe(200);
    expect(got.headers["content-disposition"]).toContain(`${c.code}_${opened.case_no}_logs.ndjson`);
    expect(got.body.trim().split("\n")).toHaveLength(3);
    expect((await h.app.inject({ method: "GET", url: logs })).statusCode).toBe(401);
    expect(
      (
        await h.app.inject({
          method: "GET",
          url: logs.replace(/sig=(.)/, (_m, c: string) => `sig=${c === "0" ? "1" : "0"}`),
          headers: { cookie: admins.support.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await h.app.inject({
          method: "GET",
          url: logs.replace(/exp=\d+/, "exp=1"),
          headers: { cookie: admins.support.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await q(sql`select action from support_access_log where case_id = ${opened.id}::uuid order by at`)
      ).map((r) => r.action),
    ).toEqual(["bundle_build", "export"]);

    // retention: nothing before the 24 h are up, then the folder and bundle_expires go
    const keep = await runDiagRetention(h.dbh.db, { files: h.filesRoot, support: h.supportRoot });
    expect(keep.expiredBundles).toBe(0);
    expect(existsSync(dir)).toBe(true);
    await db().execute(
      sql`update support_cases set bundle_expires_at = now() - interval '1 minute' where id = ${opened.id}::uuid`,
    );
    const swept = await runDiagRetention(h.dbh.db, { files: h.filesRoot, support: h.supportRoot });
    expect(swept.expiredBundles).toBe(1);
    expect(existsSync(dir)).toBe(false);
    expect(
      (await q(sql`select bundle_deleted_at from support_cases where id = ${opened.id}::uuid`))[0]!
        .bundle_deleted_at,
    ).not.toBeNull();
    const gone = await h.app.inject({ method: "GET", url: logs, headers: { cookie: admins.support.cookie } });
    expect(gone.statusCode).toBe(404); // the signed link is still valid, but the bundle is gone
  });

  it("expires the bundle of a case when it is closed", async () => {
    const c = await company();
    const opened = (
      await call(h, c.owner, "POST", "/v1/support/cases", { id: newUuid(), category: "other" })
    ).json();
    expect(
      (
        await sa(
          admins.owner,
          "POST",
          `/support-cases/${opened.id}/bundle`,
          undefined,
          await totp(admins.owner),
        )
      ).statusCode,
    ).toBe(201);
    const dir = join(h.supportRoot, c.code, opened.case_no);
    expect(existsSync(dir)).toBe(true);
    await sa(admins.support, "PATCH", `/support-cases/${opened.id}`, { status: "closed" });
    const r = await runDiagRetention(h.dbh.db, { files: h.filesRoot, support: h.supportRoot });
    expect(r.expiredBundles).toBeGreaterThanOrEqual(1);
    expect(existsSync(dir)).toBe(false);
  });
});
