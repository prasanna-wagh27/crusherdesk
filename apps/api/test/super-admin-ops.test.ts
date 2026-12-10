import { createHmac } from "node:crypto";
import { newId } from "@crusherdesk/shared";
import { Queue, Worker } from "bullmq";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { csvCell } from "../src/super-admin/ops.ts";
import type { SuperAdminRole } from "../src/super-admin/session.ts";
import { type Admin, adminKit } from "./admin-support.ts";
import { call, client, createTenant, type Harness, type Json, startHarness, type Tenant } from "./support.ts";

// Outgrid console, slice 4 (docs/spec/admin-panel.md §8): executive overview, DR drills, fleet and
// APK policy, BullMQ monitor, super-admin team, audit explorer and the WhatsApp webhook signature.
// The test database is shared with other files, so counts are asserted as "at least" or on rows
// this file created (unique app versions, company codes, job ids).

let h: Harness;
let kit: ReturnType<typeof adminKit>;
const admins = {} as Record<SuperAdminRole, Admin>;
const sa = (...a: Parameters<ReturnType<typeof adminKit>["sa"]>) => kit.sa(...a);
const totp = async (a: Admin) => ({ "x-totp-code": await kit.code(a) });
const db = () => h.admin.db;
const q = async <T extends Json = Json>(query: ReturnType<typeof sql>) => (await db().execute<T>(query)).rows;

let seq = 0;
const nextPhone = () => `+919830${String(++seq).padStart(6, "0")}`;
const ROLES: SuperAdminRole[] = ["owner", "onboarding", "support", "billing"];

async function company(status = "active") {
  const t: Tenant = await createTenant(h, `Ops Co ${seq}`, nextPhone(), `O${seq % 100}`.slice(0, 3));
  const owner = await client(h, t.ownerPhone, "android");
  const code = (
    await q<{ c: string }>(sql`select company_code as c from accounts where id = ${t.accountId}::uuid`)
  )[0]!.c;
  await db().execute(sql`update accounts set status = ${status} where id = ${t.accountId}::uuid`);
  return { t, owner, code };
}

beforeAll(async () => {
  h = await startHarness();
  kit = adminKit(h);
  for (const role of ROLES) admins[role] = await kit.makeAdmin(role);
});
afterAll(() => h.close());

describe("access", () => {
  it("needs a session, refuses tenant tokens, and applies the role table", async () => {
    const paths = ["/overview", "/fleet", "/jobs", "/team", "/audit-logs", "/search?q=abc"];
    for (const p of paths) expect((await sa(null, "GET", p)).statusCode, p).toBe(401);
    const c = await company();
    const tenant = await h.app.inject({
      method: "GET",
      url: "/v1/super-admin/overview",
      headers: c.owner.headers,
    });
    expect(tenant.statusCode).toBe(403);

    const allowed: Record<string, SuperAdminRole[]> = {
      "/overview": ROLES,
      "/search?q=abc": ROLES,
      "/fleet": ["owner", "support"],
      "/jobs": ["owner", "support"],
      "/team": ["owner", "support"],
      "/audit-logs": ["owner"],
      "/audit-logs/export.csv": ["owner"],
    };
    for (const [path, roles] of Object.entries(allowed))
      for (const role of ROLES)
        expect((await sa(admins[role], "GET", path)).statusCode, `${role} ${path}`).toBe(
          roles.includes(role) ? 200 : 403,
        );
  });
});

describe("executive overview", () => {
  it("counts companies, renewals, cases, offline devices, jobs, OTP and infra", async () => {
    const before = (await sa(admins.support, "GET", "/overview")).json();
    const trial = await company("trial");
    const active = await company("active");
    const soon = await company("active");
    const later = await company("active");
    await db().execute(
      sql`update accounts set trial_ends_at = (now() at time zone 'Asia/Kolkata')::date + 3 where id = ${trial.t.accountId}::uuid`,
    );
    await db().execute(
      sql`update accounts set renews_on = (now() at time zone 'Asia/Kolkata')::date - 2 where id = ${active.t.accountId}::uuid`,
    );
    await db().execute(
      sql`update accounts set renews_on = (now() at time zone 'Asia/Kolkata')::date + 5 where id = ${soon.t.accountId}::uuid`,
    );
    await db().execute(
      sql`update accounts set renews_on = (now() at time zone 'Asia/Kolkata')::date + 12 where id = ${later.t.accountId}::uuid`,
    );
    // a cabin device silent for two days, one that just synced
    await db().execute(
      sql`update devices set last_seen_at = now() - interval '2 days' where id = ${active.owner.deviceId}::uuid`,
    );
    await db().execute(sql`update devices set last_seen_at = now() where id = ${soon.owner.deviceId}::uuid`);
    const opened = await call(h, trial.owner, "POST", "/v1/support/cases", {
      id: newId(),
      category: "print",
      severity: "blocking",
    });
    expect(opened.statusCode).toBe(201);

    const o = (await sa(admins.billing, "GET", "/overview")).json();
    expect(o.accounts.trial).toBeGreaterThanOrEqual(before.accounts.trial + 1);
    expect(o.accounts.active).toBeGreaterThanOrEqual(before.accounts.active + 3);
    expect(o.renewals.overdue).toBeGreaterThanOrEqual(before.renewals.overdue + 1);
    expect(o.renewals.due_7d).toBeGreaterThanOrEqual(before.renewals.due_7d + 2); // trial end + soon
    expect(o.renewals.due_14d).toBeGreaterThanOrEqual(before.renewals.due_14d + 3);
    const upcoming = Object.fromEntries(o.renewals.upcoming.map((r: Json) => [r.company_code, r.days_left]));
    expect(upcoming[trial.code]).toBe(3);
    expect(upcoming[active.code]).toBe(-2);
    expect(upcoming[soon.code]).toBe(5);
    expect(upcoming[later.code]).toBe(12);
    expect(o.support_cases.by_priority.blocking).toBeGreaterThanOrEqual(1);
    expect(o.support_cases.open).toBeGreaterThanOrEqual(1);
    expect(o.devices_offline_24h).toBeGreaterThanOrEqual(before.devices_offline_24h + 1);
    expect(o.jobs.failed_24h).toEqual(expect.any(Number));
    expect(o.otp).toMatchObject({ limit: 250, configured: true });
    expect(o.infra.postgres.ok).toBe(true);
    expect(o.infra.valkey.ok).toBe(true);
    expect(o.infra.queues.map((x: Json) => x.queue)).toEqual(
      expect.arrayContaining(["pdf", "ocr", "nightly", "diag-retention"]),
    );
    expect(o.infra.backup.last_drill === null || o.infra.backup.overdue === false).toBe(true);
  });

  it("jumps to a company by code, name or phone, and to a case by number", async () => {
    const c = await company();
    const owner = await q<{ phone: string }>(
      sql`select u.phone from users u where u.id = ${c.t.ownerUserId}::uuid`,
    );
    const byCode = (await sa(admins.billing, "GET", `/search?q=${c.code.toLowerCase()}`)).json();
    expect(byCode.accounts.map((a: Json) => a.company_code)).toContain(c.code);
    const byPhone = (await sa(admins.billing, "GET", `/search?q=${owner[0]!.phone.slice(-8)}`)).json();
    expect(byPhone.accounts.map((a: Json) => a.company_code)).toContain(c.code);

    const opened = (
      await call(h, c.owner, "POST", "/v1/support/cases", { id: newId(), category: "stuck" })
    ).json();
    const found = (await sa(admins.support, "GET", `/search?q=${opened.case_no}`)).json();
    expect(found.cases).toEqual([expect.objectContaining({ case_no: opened.case_no, company_code: c.code })]);
    // numeric shorthand without the dash works; roles without support access get no cases
    const noDash = (await sa(admins.support, "GET", `/search?q=${opened.case_no.replace("-", "")}`)).json();
    expect(noDash.cases).toHaveLength(1);
    expect((await sa(admins.billing, "GET", `/search?q=${opened.case_no}`)).json().cases).toEqual([]);
    expect((await sa(admins.support, "GET", "/search?q=a")).statusCode).toBe(400);
  });
});

describe("backup DR drills", () => {
  it("is owner only, validated, audited, and shown on the overview", async () => {
    const body = { restore_duration_sec: 1260, notes: "pgBackRest restore to scratch VM, row counts match" };
    for (const role of ["onboarding", "support", "billing"] as const)
      expect((await sa(admins[role], "POST", "/backups/dr-drill", body)).statusCode, role).toBe(403);
    expect((await sa(null, "POST", "/backups/dr-drill", body)).statusCode).toBe(401);
    for (const bad of [
      { restore_duration_sec: 0 },
      { restore_duration_sec: 12.5 },
      { restore_duration_sec: 60, verified_at: new Date(Date.now() + 86_400_000).toISOString() },
      { restore_duration_sec: 60, extra: 1 },
    ])
      expect((await sa(admins.owner, "POST", "/backups/dr-drill", bad)).statusCode, JSON.stringify(bad)).toBe(
        400,
      );

    const r = await sa(admins.owner, "POST", "/backups/dr-drill", body);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({
      restore_duration_sec: 1260,
      notes: body.notes,
      verified_by: admins.owner.id,
    });
    const o = (await sa(admins.billing, "GET", "/overview")).json();
    expect(o.infra.backup.last_drill.id).toBe(r.json().id);
    expect(o.infra.backup.overdue).toBe(false);
    expect(o.infra.backup.days_since_drill).toBe(0);
    const audit = await q<{ metadata_json: Json }>(
      sql`select metadata_json from super_admin_audit_log where action = 'backup.dr_drill' and super_admin_id = ${admins.owner.id}::uuid`,
    );
    expect(audit[0]!.metadata_json).toMatchObject({ drill_id: r.json().id, restore_duration_sec: 1260 });

    // an old drill flags the card as overdue; the table is append-only for the app role
    await db().execute(sql`update backup_dr_drills set verified_at = now() - interval '40 days'`);
    const stale = (await sa(admins.owner, "GET", "/overview")).json();
    expect(stale.infra.backup.overdue).toBe(true);
    await expect(h.dbh.db.execute(sql`delete from backup_dr_drills`)).rejects.toThrow();
  });
});

describe("fleet, APK policy and printer telemetry", () => {
  it("shows the version distribution, offline devices, policy and 80 mm printer health", async () => {
    const a = await company();
    const b = await company();
    await db().execute(
      sql`update devices set app_version = '9.9.1', last_seen_at = now() - interval '30 hours' where id = ${a.owner.deviceId}::uuid`,
    );
    await db().execute(
      sql`update devices set app_version = '9.9.1', last_seen_at = now() where id = ${b.owner.deviceId}::uuid`,
    );
    await db().execute(sql`select diag_ensure_partitions(2)`);
    const print = (c: typeof a, ok: boolean, code: string | null, ms: number) =>
      db().execute(sql`insert into diag_logs (received_at, account_id, device_id, src, lvl, evt, app_version, data)
        values (now(), ${c.t.accountId}::uuid, ${c.owner.deviceId}::uuid, 'android', 'info', 'print.result', '9.9.1',
          ${JSON.stringify({ ok, ...(code ? { code } : {}), bytes: 900, ms })}::jsonb)`);
    await print(a, true, null, 400);
    await print(a, true, null, 600);
    await print(a, false, "bt_disconnected", 3000);
    await print(b, false, "bt_disconnected", 2500);

    const f = (await sa(admins.support, "GET", "/fleet?printer_days=3")).json();
    expect(f.versions.find((v: Json) => v.app_version === "9.9.1")).toMatchObject({
      platform: "android",
      devices: 2,
      companies: 2,
    });
    expect(f.offline_24h.find((d: Json) => d.company_code === a.code)).toMatchObject({
      app_version: "9.9.1",
      platform: "android",
    });
    expect(f.offline_24h.some((d: Json) => d.company_code === b.code)).toBe(false);
    expect(f.printers.window_days).toBe(3);
    expect(f.printers.results).toBeGreaterThanOrEqual(4);
    expect(f.printers.failed).toBeGreaterThanOrEqual(2);
    expect(
      f.printers.failure_codes.find((c: Json) => c.code === "bt_disconnected").count,
    ).toBeGreaterThanOrEqual(2);
    const v991 = f.printers.by_version.find((v: Json) => v.app_version === "9.9.1");
    expect(v991).toEqual({ app_version: "9.9.1", results: 4, failed: 2 });
    expect(f.printers.success_pct).toEqual(expect.any(Number));
    expect(f.printers.avg_ms).toEqual(expect.any(Number));
    expect(f.printers.p95_ms).toEqual(expect.any(Number));
    // diag rows carry no names or amounts, and neither does the response
    expect(JSON.stringify(f)).not.toContain(a.t.ownerPhone);
    expect((await sa(admins.support, "GET", "/fleet?printer_days=30")).statusCode).toBe(400);
  });

  it("changes the version policy only with a fresh code, and exposes it on /v1/me", async () => {
    const c = await company();
    const before = (await h.app.inject({ method: "GET", url: "/v1/me", headers: c.owner.headers })).json();
    const patch = (a: Admin | null, body: Json, withCode = true) =>
      withCode && a
        ? totp(a).then((hd) => sa(a, "PATCH", "/fleet/version-policy", body, hd))
        : sa(a, "PATCH", "/fleet/version-policy", body);

    expect((await patch(admins.support, { recommended_apk_version: "1.4.0" }, false)).statusCode).toBe(403);
    for (const role of ["onboarding", "billing"] as const)
      expect((await patch(admins[role], { recommended_apk_version: "1.4.0" })).statusCode, role).toBe(403);
    expect((await patch(null, { recommended_apk_version: "1.4.0" })).statusCode).toBe(401);
    for (const bad of [{}, { recommended_apk_version: "v1.4" }, { extra: 1 }])
      expect((await patch(admins.support, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    // minimum above recommended is refused
    const bad = await patch(admins.support, {
      recommended_apk_version: "1.2.0",
      min_supported_apk_version: "1.3.0",
    });
    expect(bad.statusCode).toBe(400);

    const ok = await patch(admins.support, {
      recommended_apk_version: "1.4.0",
      min_supported_apk_version: "1.2.0",
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toEqual({ recommended_apk_version: "1.4.0", min_supported_apk_version: "1.2.0" });
    // one key at a time keeps the other
    const only = await patch(admins.owner, { recommended_apk_version: "1.5.0" });
    expect(only.json()).toEqual({ recommended_apk_version: "1.5.0", min_supported_apk_version: "1.2.0" });

    const me = (await h.app.inject({ method: "GET", url: "/v1/me", headers: c.owner.headers })).json();
    expect(before.appPolicy).toEqual({ recommendedApkVersion: null, minSupportedApkVersion: null });
    expect(me.appPolicy).toEqual({ recommendedApkVersion: "1.5.0", minSupportedApkVersion: "1.2.0" });

    await db().execute(
      sql`update devices set app_version = '1.1.9 (build 4)' where id = ${c.owner.deviceId}::uuid`,
    );
    const f = (await sa(admins.support, "GET", "/fleet")).json();
    expect(f.policy).toMatchObject({ recommended_apk_version: "1.5.0", min_supported_apk_version: "1.2.0" });
    expect(f.below_min_supported).toBeGreaterThanOrEqual(1);
    expect(f.below_recommended).toBeGreaterThanOrEqual(f.below_min_supported);

    // clearing a key
    const cleared = await patch(admins.support, { min_supported_apk_version: null });
    expect(cleared.json().min_supported_apk_version).toBeNull();
    const audit = await q<{ n: number }>(
      sql`select count(*)::int as n from super_admin_audit_log where action = 'fleet.version_policy'`,
    );
    expect(audit[0]!.n).toBeGreaterThanOrEqual(3);
  });
});

describe("BullMQ jobs and OCR monitor", () => {
  const QUEUE = "postings-rebuild";
  let queue: Queue;
  let worker: Worker;

  beforeAll(async () => {
    queue = new Queue(QUEUE, { connection: h.redis });
    await queue.obliterate({ force: true }); // only this file uses the queue; start from nothing
    worker = new Worker(QUEUE, null, {
      connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
      autorun: false,
    });
  });
  afterAll(async () => {
    await worker.close();
    await queue.close();
  });

  async function failedJob(id: string) {
    await queue.add(
      "rebuild",
      { account_id: "tenant-reference-xyz", name: "Patil Builders" },
      { jobId: id, attempts: 1 },
    );
    const token = `t-${id}`;
    // Jobs left by an aborted earlier run come first; fail them too until ours is active.
    for (let i = 0; i < 20; i++) {
      const job = await worker.getNextJob(token, { block: false });
      if (!job) continue;
      await job.moveToFailed(new Error("pdf render failed: boom"), token, false);
      if (job.id === id) return;
    }
    throw new Error(`job ${id} never became active`);
  }

  it("shows queue counts, failed jobs without their payload, and OCR stats", async () => {
    const id = `ops-failed-${newId().slice(0, 8)}`;
    await failedJob(id);
    const r = await sa(admins.support, "GET", "/jobs");
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.queues.map((x: Json) => x.queue)).toEqual(
      expect.arrayContaining(["pdf", "ocr", "nightly", "diag-retention"]),
    );
    expect(body.queues.find((x: Json) => x.queue === QUEUE).failed).toBeGreaterThanOrEqual(1);
    const job = body.failed.find((j: Json) => j.id === id);
    expect(job).toMatchObject({
      queue: QUEUE,
      name: "rebuild",
      attempts: 1,
      error: "pdf render failed: boom",
    });
    expect(Object.keys(job).sort()).toEqual([
      "attempts",
      "created_at",
      "error",
      "failed_at",
      "id",
      "name",
      "queue",
    ]);
    expect(r.body).not.toContain("tenant-reference-xyz");
    expect(r.body).not.toContain("Patil");
    // queue filter
    const only = (await sa(admins.support, "GET", "/jobs?queue=pdf&limit=5")).json();
    expect(only.failed.every((j: Json) => j.queue === "pdf")).toBe(true);
    expect((await sa(admins.support, "GET", "/jobs?queue=nope")).statusCode).toBe(400);
    expect((await sa(admins.support, "GET", "/overview")).json().jobs.failed_24h).toBeGreaterThanOrEqual(1);

    // OCR: one done, one failed today
    const c = await company();
    const at = (status: string) =>
      db().execute(sql`insert into ocr_results (id, account_id, attachment_id, kind, status, latency_ms)
        values (${newId()}::uuid, ${c.t.accountId}::uuid, ${newId()}::uuid, 'weighbridge_slip', ${status}, 800)`);
    await at("done");
    await at("failed");
    const ocr = body.ocr;
    expect(ocr.days).toBe(7);
    const fresh = (await sa(admins.support, "GET", "/jobs")).json().ocr;
    expect(fresh.total).toBeGreaterThanOrEqual(2);
    expect(fresh.failed).toBeGreaterThanOrEqual(1);
    expect(fresh.failure_pct).toEqual(expect.any(Number));
    expect(fresh.daily[0]).toMatchObject({ day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  });

  it("retries a single failed job, audited; unknown, healthy and foreign queues are refused", async () => {
    const id = `ops-retry-${newId().slice(0, 8)}`;
    await failedJob(id);
    const url = `/jobs/${QUEUE}/${id}/retry`;
    for (const role of ["onboarding", "billing"] as const)
      expect((await sa(admins[role], "POST", url)).statusCode, role).toBe(403);
    expect((await sa(null, "POST", url)).statusCode).toBe(401);
    const r = await sa(admins.support, "POST", url);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ retried: true, job: { id, queue: QUEUE } });
    expect(await (await queue.getJob(id))!.getState()).toBe("waiting");
    // now it is not failed any more
    expect((await sa(admins.support, "POST", url)).statusCode).toBe(409);
    expect((await sa(admins.support, "POST", `/jobs/${QUEUE}/does-not-exist/retry`)).statusCode).toBe(404);
    expect((await sa(admins.support, "POST", `/jobs/not-a-queue/${id}/retry`)).statusCode).toBe(400);
    const audit = await q<{ metadata_json: Json }>(
      sql`select metadata_json from super_admin_audit_log where action = 'job.retry' and metadata_json->>'job_id' = ${id}`,
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata_json).toEqual({ queue: QUEUE, job_id: id });
    await (await queue.getJob(id))!.remove();
  });
});

describe("super-admin team", () => {
  it("lists the active roster for owner and support only", async () => {
    const r = await sa(admins.support, "GET", "/team");
    expect(r.statusCode).toBe(200);
    const team = r.json().team;
    expect(team.map((a: Json) => a.id)).toEqual(expect.arrayContaining(ROLES.map((x) => admins[x].id)));
    expect(team.every((a: Json) => a.is_active)).toBe(true);
    expect(Object.keys(team[0]).sort()).not.toContain("password_hash");
    expect((await sa(admins.billing, "GET", "/team")).statusCode).toBe(403);
  });

  it("creates and edits admins: owner only, fresh 2FA, one-time credentials, guarded owner role", async () => {
    const body = {
      email: `New.Eng-${newId().slice(-8)}@outgrid.test`,
      name: "New Engineer",
      role: "support",
    };
    expect((await sa(admins.owner, "POST", "/team", body)).statusCode).toBe(403); // no code
    for (const role of ["onboarding", "support", "billing"] as const)
      expect((await sa(admins[role], "POST", "/team", body, await totp(admins[role]))).statusCode, role).toBe(
        403,
      );
    expect(
      (await sa(admins.owner, "POST", "/team", { ...body, role: "root" }, await totp(admins.owner)))
        .statusCode,
    ).toBe(400);
    expect(
      (await sa(admins.owner, "POST", "/team", { ...body, password: "short" }, await totp(admins.owner)))
        .statusCode,
    ).toBe(400);

    const created = await sa(admins.owner, "POST", "/team", body, await totp(admins.owner));
    expect(created.statusCode, created.body).toBe(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    const c = created.json();
    expect(c.admin).toMatchObject({ email: body.email.toLowerCase(), role: "support", is_active: true });
    expect(c.otpauth).toMatch(/^otpauth:\/\/totp\//);
    expect(c.password).toMatch(/^.{16}$/); // generated, shown once
    expect(JSON.stringify(c.admin)).not.toContain("hash");
    expect((await sa(admins.owner, "POST", "/team", body, await totp(admins.owner))).statusCode).toBe(409);
    const explicit = await sa(
      admins.owner,
      "POST",
      "/team",
      { ...body, email: `x-${body.email}`, password: "an-explicit-passphrase-1" },
      await totp(admins.owner),
    );
    expect(explicit.json().password).toBeNull();

    // the new admin can sign in with the credentials and the enrolled authenticator
    const login = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/login",
      payload: { email: body.email, password: c.password },
    });
    expect(login.statusCode, login.body).toBe(200);

    const id = c.admin.id;
    const patch = async (who: Admin, payload: Json, withCode = true, target = id) =>
      sa(who, "PATCH", `/team/${target}`, payload, withCode ? await totp(who) : {});
    expect((await patch(admins.owner, { role: "billing" }, false)).statusCode).toBe(403);
    expect((await patch(admins.support, { role: "owner" })).statusCode).toBe(403);
    expect((await patch(admins.owner, {})).statusCode).toBe(400);
    expect((await patch(admins.owner, { name: "x" }, true, newId())).statusCode).toBe(404);
    const upd = await patch(admins.owner, { role: "billing", name: "Renamed" });
    expect(upd.json()).toMatchObject({ role: "billing", name: "Renamed" });

    // deactivation kills the session at once and hides them from the default roster
    const off = await patch(admins.owner, { is_active: false });
    expect(off.json().is_active).toBe(false);
    const roster = (await sa(admins.support, "GET", "/team?include_inactive=true")).json().team;
    expect(roster.map((a: Json) => a.id)).not.toContain(id); // only the owner role sees inactive
    const withInactive = (await sa(admins.owner, "GET", "/team?include_inactive=true")).json().team;
    expect(withInactive.find((a: Json) => a.id === id).is_active).toBe(false);
    expect((await sa(admins.owner, "GET", "/team")).json().team.map((a: Json) => a.id)).not.toContain(id);
    expect(
      (
        await h.app.inject({
          method: "POST",
          url: "/v1/super-admin/auth/login",
          payload: { email: body.email, password: c.password },
        })
      ).statusCode,
    ).toBe(401);
  });

  it("never lets the owner lock themselves or the last owner out", async () => {
    const self = (payload: Json) =>
      totp(admins.owner).then((hd) => sa(admins.owner, "PATCH", `/team/${admins.owner.id}`, payload, hd));
    expect((await self({ is_active: false })).statusCode).toBe(409);
    expect((await self({ role: "support" })).statusCode).toBe(409);
    expect((await self({ name: "Owner Renamed" })).statusCode).toBe(200);

    // a second owner may demote the first, but not once they are the last owner standing
    const second = await kit.makeAdmin("owner");
    const demote = async (by: Admin, target: Admin) =>
      sa(by, "PATCH", `/team/${target.id}`, { role: "support" }, await totp(by));
    const others = await q<{ id: string }>(
      sql`select id from super_admins where role = 'owner' and is_active and id not in (${admins.owner.id}::uuid, ${second.id}::uuid)`,
    );
    for (const o of others)
      await db().execute(sql`update super_admins set role = 'support' where id = ${o.id}::uuid`);
    const r = await demote(second, admins.owner);
    expect(r.statusCode, r.body).toBe(200);
    const last = await demote(second, { ...second });
    expect(last.statusCode).toBe(409); // self
    await db().execute(sql`update super_admins set role = 'owner' where id = ${admins.owner.id}::uuid`);
    // two owners again: demoting the other one by an owner that is not them is fine, then a lone owner is protected
    await db().execute(sql`update super_admins set role = 'support' where id = ${second.id}::uuid`);
    const lone = await sa(
      admins.owner,
      "PATCH",
      `/team/${admins.owner.id}`,
      { role: "support" },
      await totp(admins.owner),
    );
    expect(lone.statusCode).toBe(409);
    await db().execute(sql`update super_admins set role = 'owner' where id = ${second.id}::uuid`);
    const viaSecond = await sa(
      second,
      "PATCH",
      `/team/${admins.owner.id}`,
      { is_active: false },
      await totp(second),
    );
    expect(viaSecond.statusCode, viaSecond.body).toBe(200);
    await db().execute(sql`update super_admins set is_active = true where id = ${admins.owner.id}::uuid`);
    const lastOwner = await sa(
      admins.owner,
      "PATCH",
      `/team/${second.id}`,
      { is_active: false },
      await totp(admins.owner),
    );
    expect(lastOwner.statusCode).toBe(200); // owner + second: two active owners, so one may go
    const lastOwner2 = await sa(
      second,
      "PATCH",
      `/team/${admins.owner.id}`,
      { is_active: false },
      await totp(second),
    );
    expect(lastOwner2.statusCode).toBe(401); // second was deactivated: the session is gone
  });
});

describe("dealers with referred companies", () => {
  it("counts referred companies by status and lists their codes", async () => {
    const d = await sa(admins.billing, "POST", "/dealers", { name: `Ops Dealer ${newId().slice(-6)}` });
    const dealerId = d.json().id;
    const a = await company("active");
    const t = await company("trial");
    const s = await company("suspended");
    for (const c of [a, t, s])
      await db().execute(
        sql`update accounts set dealer_id = ${dealerId}::uuid where id = ${c.t.accountId}::uuid`,
      );
    const empty = (
      await sa(admins.billing, "POST", "/dealers", { name: `Empty Dealer ${newId().slice(-6)}` })
    ).json();
    const list = (await sa(admins.billing, "GET", "/dealers")).json().dealers;
    const mine = list.find((x: Json) => x.id === dealerId);
    expect(mine.referred).toEqual({ total: 3, active: 1, trial: 1, suspended: 1 });
    expect(mine.company_codes.sort()).toEqual([a.code, t.code, s.code].sort());
    expect(list.find((x: Json) => x.id === empty.id)).toMatchObject({
      referred: { total: 0, active: 0, trial: 0, suspended: 0 },
      company_codes: [],
    });
  });
});

describe("audit log explorer", () => {
  it("filters by admin, action, company, trace and date, paginates, and exports CSV", async () => {
    const c = await company();
    const sub = await sa(admins.billing, "PATCH", `/accounts/${c.t.accountId}/subscription`, {
      internal_notes: "=HYPERLINK(1)",
      reason_note: 'renewed, "paid" in cash',
    });
    expect(sub.statusCode, sub.body).toBe(200);
    await sa(admins.billing, "PATCH", `/accounts/${c.t.accountId}/subscription`, { max_plants: 2 });
    const trace = String(sub.headers["x-trace-id"] ?? "");

    expect((await sa(admins.billing, "GET", "/audit-logs")).statusCode).toBe(403);
    const get = async (qs: string) => (await sa(admins.owner, "GET", `/audit-logs${qs}`)).json();
    const byCompany = await get(`?target_company_code=${c.code.toLowerCase()}`);
    expect(byCompany.total).toBe(2);
    expect(byCompany.entries[1]).toMatchObject({
      action: "account.subscription",
      admin_name: "billing",
      admin_email: admins.billing.email,
      target_company_code: c.code,
      reason_note: 'renewed, "paid" in cash',
    });
    expect(byCompany.entries[0].created_at >= byCompany.entries[1].created_at).toBe(true); // newest first
    expect((await get(`?target_company_code=${c.code}&super_admin_id=${admins.billing.id}`)).total).toBe(2);
    expect((await get(`?target_company_code=${c.code}&super_admin_id=${admins.support.id}`)).total).toBe(0);
    expect((await get(`?target_company_code=${c.code}&action=account.subscription`)).total).toBe(2);
    expect((await get(`?target_company_code=${c.code}&action=account.*`)).total).toBe(2);
    expect((await get(`?target_company_code=${c.code}&action=account.sub%25`)).total).toBe(0); // wildcards are literal
    expect((await get(`?target_company_code=${c.code}&action=team.*`)).total).toBe(0);
    expect(trace).toMatch(/^[0-9a-f-]{36}$/);
    expect((await get(`?trace_id=${trace}`)).entries.map((e: Json) => e.trace_id)).toEqual([trace]);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const past = new Date(Date.now() - 3_600_000).toISOString();
    expect((await get(`?target_company_code=${c.code}&from=${encodeURIComponent(future)}`)).total).toBe(0);
    expect((await get(`?target_company_code=${c.code}&to=${encodeURIComponent(past)}`)).total).toBe(0);
    expect(
      (
        await get(
          `?target_company_code=${c.code}&from=${encodeURIComponent(past)}&to=${encodeURIComponent(future)}`,
        )
      ).total,
    ).toBe(2);
    const page1 = await get(`?target_company_code=${c.code}&limit=1&page=1`);
    const page2 = await get(`?target_company_code=${c.code}&limit=1&page=2`);
    expect([page1.entries.length, page2.entries.length, page1.total]).toEqual([1, 1, 2]);
    expect(page1.entries[0].id).not.toBe(page2.entries[0].id);
    expect((await sa(admins.owner, "GET", "/audit-logs?limit=500")).statusCode).toBe(400);
    expect((await sa(admins.owner, "GET", "/audit-logs?trace_id=nope")).statusCode).toBe(400);

    // CSV: same filters, quoted, formula-safe, and the export itself is audited
    const csv = await sa(admins.owner, "GET", `/audit-logs/export.csv?target_company_code=${c.code}`);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toMatch(
      /^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const lines = csv.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "created_at,admin_email,action,target_company_code,reason_code,reason_note,ip_address,trace_id,metadata",
    );
    expect(lines).toHaveLength(3);
    expect(csv.body).toContain('"renewed, ""paid"" in cash"');
    expect(csv.body).toContain(admins.billing.email);
    expect(csv.body).not.toContain("HYPERLINK"); // notes text never reaches either trail
    const exported = await q<{ metadata_json: Json }>(
      sql`select metadata_json from super_admin_audit_log where action = 'audit.export' order by created_at desc limit 1`,
    );
    expect(exported[0]!.metadata_json).toMatchObject({ rows: 2 });
    expect((await sa(admins.support, "GET", "/audit-logs/export.csv")).statusCode).toBe(403);
  });

  it("neutralises spreadsheet formulas and quotes separators", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+91")).toBe("'+91");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell(7)).toBe("7");
  });
});

describe("WHATSAPP_APP_SECRET", () => {
  const SECRET = "meta-app-secret-for-tests";
  const payload = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [{ status: "failed", recipient_id: "9198", errors: [{ code: 1, title: "x" }] }],
            },
          },
        ],
      },
    ],
  });
  const sign = (raw: string, secret = SECRET) =>
    `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

  it("refuses unsigned and wrongly signed callbacks only when the secret is set", async () => {
    const signed = await startHarness({ env: { WHATSAPP_APP_SECRET: SECRET } });
    try {
      const post = (headers: Record<string, string>, body = payload) =>
        signed.app.inject({
          method: "POST",
          url: "/v1/webhooks/whatsapp",
          headers: { "content-type": "application/json", ...headers },
          payload: body,
        });
      const health = async () =>
        (await adminKit(signed).sa(await adminKit(signed).makeAdmin("support"), "GET", "/otp/health")).json();
      const failed0 = (await health()).month.failed;
      expect((await post({})).statusCode).toBe(401);
      expect((await post({ "x-hub-signature-256": sign(payload, "other-secret-value") })).statusCode).toBe(
        401,
      );
      expect((await post({ "x-hub-signature-256": sign(payload).replace("sha256=", "") })).statusCode).toBe(
        401,
      );
      expect((await post({ "x-hub-signature-256": sign(`${payload} `) })).statusCode).toBe(401);
      expect((await health()).month.failed).toBe(failed0); // nothing was counted
      const ok = await post({ "x-hub-signature-256": sign(payload) });
      expect(ok.statusCode, ok.body).toBe(200);
      expect((await health()).month.failed).toBe(failed0 + 1);
      // a signed body that is not JSON is a 400, an empty signed body is accepted and ignored
      expect((await post({ "x-hub-signature-256": sign("{nope") }, "{nope")).statusCode).toBe(400);
      expect((await post({ "x-hub-signature-256": sign("") }, "")).statusCode).toBe(200);
      // other JSON routes keep the normal parser
      expect(
        (
          await signed.app.inject({
            method: "POST",
            url: "/v1/super-admin/auth/login",
            payload: { email: `nobody-${newId()}@outgrid.test`, password: "x" },
          })
        ).statusCode,
      ).toBe(401);
    } finally {
      await signed.close();
    }
  });

  it("keeps accepting unsigned callbacks when no secret is configured", async () => {
    const res = await h.app.inject({
      method: "POST",
      url: "/v1/webhooks/whatsapp",
      headers: { "content-type": "application/json" },
      payload,
    });
    expect(res.statusCode).toBe(200);
  });
});
