import { schema } from "@crusherdesk/db";
import { businessDateIST, financialYearCode, newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildXlsx } from "../../worker/src/jobs/xlsx.ts";
import { OUTGRID_ACTOR } from "../src/member.ts";
import type { SuperAdminRole } from "../src/super-admin/session.ts";
import { type Admin, adminKit } from "./admin-support.ts";
import { as, type Harness, type Json, SUPPLIER_ADDRESS, SUPPLIER_GSTIN, startHarness } from "./support.ts";

// Outgrid console, slice 2 (docs/spec/admin-panel.md §8): the target lock, the workspace proxy onto
// Phase 1 services (server_seq convergence, dual audit), steps 4 and 6, workspace RBAC, exports.

let h: Harness;
let kit: ReturnType<typeof adminKit>;
const admins = {} as Record<SuperAdminRole, Admin>;

const sa = (...args: Parameters<ReturnType<typeof adminKit>["sa"]>) => kit.sa(...args);
const ws = (
  a: Admin,
  method: "GET" | "POST" | "PUT" | "PATCH",
  id: string,
  path: string,
  body?: unknown,
  headers: Json = {},
) => sa(a, method, `/accounts/${id}/workspace${path}`, body, headers);

let seq = 0;
const phone = () => `+9198660${String(++seq).padStart(5, "0")}`;
const today = businessDateIST(new Date());

interface Co {
  id: string;
  code: string;
  plantId: string;
  ownerPhone: string;
  password: string;
}

/** Steps 1–3 through the console: company, one GST plant, the Company Admin. */
async function onboard(gst = true): Promise<Co> {
  const created = await sa(admins.onboarding, "POST", "/accounts", {
    name: `WS Crusher ${newId().slice(-8)}`,
    contact_phone: phone(),
    plan_code: "growth",
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, company_code: code } = created.json();
  const plant = await sa(admins.onboarding, "POST", `/accounts/${id}/plants`, {
    name: "Main",
    code: "W1",
    ...(gst && { gstin: SUPPLIER_GSTIN, address: SUPPLIER_ADDRESS }),
    gst_enabled: gst,
  });
  expect(plant.statusCode, plant.body).toBe(201);
  const ownerPhone = phone();
  const owner = await sa(admins.onboarding, "POST", `/accounts/${id}/members`, {
    name: "Company Admin",
    phone: ownerPhone,
    role: "owner",
    plant_ids: [plant.json().plant.id],
  });
  expect(owner.statusCode, owner.body).toBe(201);
  return {
    id,
    code,
    plantId: plant.json().plant.id,
    ownerPhone,
    password: owner.json().credentials.password,
  };
}

/** What the cabin Android app does: sign in with the handed-over password, register, pull. */
async function androidFor(co: Co) {
  const sign = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: co.ownerPhone, password: co.password },
  });
  expect(sign.statusCode, sign.body).toBe(200);
  const token = sign.headers["set-auth-token"] as string;
  const reg = await h.app.inject({
    method: "POST",
    url: "/v1/devices/register",
    headers: { authorization: `Bearer ${token}` },
    payload: { platform: "android" },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const headers = { authorization: `Bearer ${token}`, "x-device-id": reg.json().id };
  return {
    headers,
    async pull(cursor: number) {
      const rows: Record<string, Json[]> = {};
      const graves: Json[] = [];
      for (;;) {
        const res = await h.app.inject({
          method: "GET",
          url: `/v1/sync/pull?cursor=${cursor}&limit=500`,
          headers,
        });
        expect(res.statusCode, res.body).toBe(200);
        const page = res.json();
        for (const [entity, list] of Object.entries(page.rows as Record<string, Json[]>))
          rows[entity] = [...(rows[entity] ?? []), ...list];
        graves.push(...page.tombstones);
        cursor = page.next_cursor;
        if (!page.has_more) return { rows, graves, cursor };
      }
    },
  };
}

const tenantLog = (accountId: string, trace: string) =>
  h.admin.db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.accountId, accountId), eq(schema.auditLog.traceId, trace)));

beforeAll(async () => {
  h = await startHarness();
  kit = adminKit(h);
  for (const role of ["owner", "onboarding", "support", "billing"] as const)
    admins[role] = await kit.makeAdmin(role);
});
afterAll(() => h.close());

describe("gate 2: X-Target-Account-Id", () => {
  it("fails fast (400 missing, 403 mismatched) before the session, Valkey or Postgres is touched", async () => {
    const co = await onboard();
    const other = newId();
    const spies = (["select", "insert", "update", "execute", "transaction"] as const).map((m) =>
      vi.spyOn(h.dbh.db, m),
    );
    const redisGet = vi.spyOn(h.redis, "get");
    const targets: [string, string][] = [
      ["GET", `/accounts/${co.id}`],
      ["PATCH", `/accounts/${co.id}/subscription`],
      ["POST", `/accounts/${co.id}/plants`],
      ["POST", `/accounts/${co.id}/members`],
      ["POST", `/accounts/${co.id}/import/dry-run`],
      ["POST", `/accounts/${co.id}/mark-live`],
      ["GET", `/accounts/${co.id}/workspace/members`],
      ["POST", `/accounts/${co.id}/workspace/ops`],
    ];
    for (const [method, path] of targets) {
      const url = `/v1/super-admin${path}`;
      // No cookie at all: a 400/403 here (not 401) proves the lock runs before the session lookup.
      const missing = await h.app.inject({ method: method as "GET", url });
      expect(missing.statusCode, `${method} ${path}`).toBe(400);
      expect(missing.json().details.fields).toEqual(["header/x-target-account-id"]);
      const wrong = await h.app.inject({
        method: method as "GET",
        url,
        headers: { "x-target-account-id": other },
      });
      expect(wrong.statusCode, `${method} ${path}`).toBe(403);
      expect(wrong.json().details.reason).toBe("target_mismatch");
      const junk = await h.app.inject({
        method: method as "GET",
        url,
        headers: { "x-target-account-id": "nope" },
      });
      expect(junk.statusCode).toBe(403);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(redisGet).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    // With the right header the same route is served.
    expect((await sa(admins.owner, "GET", `/accounts/${co.id}/workspace/members`)).statusCode).toBe(200);
    // A valid cookie does not help a mismatched header.
    const stale = await sa(admins.owner, "GET", `/accounts/${co.id}/workspace/members`, undefined, {
      "x-target-account-id": other,
    });
    expect(stale.statusCode).toBe(403);
  });

  it("leaves the directory routes (no :id) alone", async () => {
    expect((await sa(admins.support, "GET", "/accounts")).statusCode).toBe(200);
    expect((await sa(admins.onboarding, "GET", "/accounts/suggest-code?name=Shiv%20Stone")).statusCode).toBe(
      200,
    );
  });
});

describe("gate 4: workspace edits go through Phase 1 services", () => {
  it("masters and trips created or edited in the workspace converge in GET /v1/sync/pull with server_seq", async () => {
    const co = await onboard();
    const android = await androidFor(co);
    const base = await android.pull(0);

    const partyId = newId();
    const materialId = newId();
    const vehicleId = newId();
    const saved = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [
        {
          entity: "parties",
          entity_id: partyId,
          payload: { type: "customer", name: "Patil Builders", credit_policy: "off" },
        },
        {
          entity: "materials",
          entity_id: materialId,
          payload: { name_mr: "खडी 20mm", tons_per_brass_milli: 4500, default_rate_paise: 280000 },
        },
        { entity: "vehicles", entity_id: vehicleId, payload: { reg_no: "MH12AB1234", owner_type: "own" } },
      ],
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().results.map((r: Json) => r.version)).toEqual([1, 1, 1]);

    const trip = await ws(
      admins.owner,
      "POST",
      co.id,
      "/trips",
      {
        plant_id: co.plantId,
        vehicle_reg: "MH12AB1234",
        party_id: partyId,
        items: [{ material_id: materialId, qty_milli: 3000 }],
        pay_mode: "credit",
      },
      { "x-reason-note": "back-entry for the cabin" },
    );
    expect(trip.statusCode, trip.body).toBe(201);
    const tripId = trip.json().trip.id;

    const renamed = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [
        {
          entity: "parties",
          entity_id: partyId,
          base_version: 1,
          payload: { type: "customer", name: "Patil Builders & Sons", credit_policy: "off" },
        },
      ],
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json().results[0].version).toBe(2);

    // The cabin phone pulls from its old cursor and sees all of it, in server_seq order.
    const after = await android.pull(base.cursor);
    const byId = (entity: string, id: string) => after.rows[entity]?.find((r) => r.id === id);
    expect(byId("parties", partyId)).toMatchObject({ name: "Patil Builders & Sons", version: 2 });
    expect(byId("materials", materialId)).toBeDefined();
    expect(byId("vehicles", vehicleId)).toBeDefined();
    expect(byId("trips", tripId)).toBeDefined();
    for (const entity of ["parties", "materials", "vehicles", "trips"])
      for (const row of after.rows[entity] ?? []) expect(row.serverSeq).toBeGreaterThan(base.cursor);
    expect(after.cursor).toBeGreaterThan(base.cursor);
    // The trip's postings (derived by the Phase 1 service) arrive too, so ledgers match the web.
    expect((after.rows.party_postings ?? []).length).toBeGreaterThan(0);

    // A fresh device and an incremental one end up with the same party.
    const full = await android.pull(0);
    expect(full.rows.parties?.find((r) => r.id === partyId)).toMatchObject({ name: "Patil Builders & Sons" });
    expect(full.rows.trips?.find((r) => r.id === tripId)?.challanNo).toMatch(/WEB/);

    // A dated opening due goes through the same service as the Excel import: row + posting, both pulled.
    const before = await android.pull(after.cursor);
    const due = await ws(
      admins.owner,
      "POST",
      co.id,
      "/opening-dues",
      { party_id: partyId, due_date: "2026-04-01", amount_paise: 1250000, note: "carried forward" },
      { "x-reason-note": "opening balance from the old register" },
    );
    expect(due.statusCode, due.body).toBe(201);
    const pulled = await android.pull(before.cursor);
    const posted = (pulled.rows.party_postings ?? []).filter((r) => r.partyId === partyId);
    expect(posted.length).toBeGreaterThan(0);
    for (const row of posted) expect(row.serverSeq).toBeGreaterThan(before.cursor);
    const zero = await ws(admins.owner, "POST", co.id, "/opening-dues", {
      party_id: partyId,
      due_date: "2026-04-01",
      amount_paise: 0,
    });
    expect(zero.statusCode).toBe(400);
  });

  it("writes Outgrid's super_admin_audit_log and the tenant audit_log in one transaction, and rolls both back together", async () => {
    const co = await onboard();
    const partyId = newId();
    const res = await ws(
      admins.owner,
      "POST",
      co.id,
      "/ops",
      {
        ops: [{ entity: "parties", entity_id: partyId, payload: { type: "customer", name: "Audited Co" } }],
      },
      { "x-reason-note": "customer asked on phone" },
    );
    expect(res.statusCode, res.body).toBe(200);
    const trace = String(res.headers["x-trace-id"] ?? res.headers["x-request-id"] ?? "");

    const [log] = (await h.admin.db
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.targetAccountId, co.id),
          eq(schema.superAdminAuditLog.action, "workspace.ops"),
        ),
      )) as (typeof schema.superAdminAuditLog.$inferSelect)[];
    expect(log).toMatchObject({
      superAdminId: admins.owner.id,
      targetCompanyCode: co.code,
      reasonNote: "customer asked on phone",
    });
    expect(JSON.stringify(log!.metadataJson)).not.toContain("Audited Co");
    void trace;

    const rows = await tenantLog(co.id, log!.traceId!);
    // the service's own row (actor is the Outgrid actor, never a member) + the console's marker
    expect(rows.find((r) => r.entity === "parties")).toMatchObject({
      action: "create",
      actorUserId: OUTGRID_ACTOR,
    });
    expect(rows.find((r) => r.entity === "outgrid_admin")).toMatchObject({
      flags: ["outgrid_admin"],
      actorUserId: null,
    });
    const [party] = await h.admin.db.select().from(schema.parties).where(eq(schema.parties.id, partyId));
    expect(party!.createdBy).toBe(OUTGRID_ACTOR);

    // A failing second op rolls back the first op, the tenant rows and the Outgrid row.
    const before = (
      await h.admin.db
        .select()
        .from(schema.superAdminAuditLog)
        .where(eq(schema.superAdminAuditLog.targetAccountId, co.id))
    ).length;
    const goodId = newId();
    const failed = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [
        { entity: "parties", entity_id: goodId, payload: { type: "customer", name: "Rolled Back" } },
        { entity: "parties", entity_id: newId(), payload: { type: "customer" } },
      ],
    });
    expect(failed.statusCode).toBe(400);
    expect(await h.admin.db.select().from(schema.parties).where(eq(schema.parties.id, goodId))).toEqual([]);
    expect(
      (
        await h.admin.db
          .select()
          .from(schema.superAdminAuditLog)
          .where(eq(schema.superAdminAuditLog.targetAccountId, co.id))
      ).length,
    ).toBe(before);
  });

  it("changes plant settings and team members through the same services", async () => {
    const co = await onboard();
    const set = await ws(admins.owner, "PUT", co.id, `/plants/${co.plantId}/settings`, {
      mode: "brass_only",
      royalty_as_bill_line: true,
      photo_required: { trip: true },
      day_close_roles: ["owner", "partner"],
      challan_lang: "mr",
    });
    expect(set.statusCode, set.body).toBe(200);
    const got = await ws(admins.support, "GET", co.id, `/plants/${co.plantId}/settings`);
    expect(got.json()).toMatchObject({ mode: "brass_only", royalty_as_bill_line: true, challan_lang: "mr" });

    const member = await sa(admins.owner, "POST", `/accounts/${co.id}/members`, {
      name: "Gate Operator",
      phone: phone(),
      role: "operator",
      plant_ids: [co.plantId],
    });
    const uid = member.json().member.user_id;
    // role changes need the super admin's fresh authenticator code, like the owner's own screen
    const noCode = await ws(admins.owner, "PUT", co.id, `/members/${uid}`, {
      hide_money: true,
      role: "accountant",
    });
    expect(noCode.statusCode).toBe(403);
    expect(noCode.json().details.reason).toBe("code_required");
    const hide = await ws(admins.owner, "PUT", co.id, `/members/${uid}`, {
      hide_money: true,
      history_days: 5,
    });
    expect(hide.statusCode, hide.body).toBe(200);
    const list = (await ws(admins.owner, "GET", co.id, "/members")).json();
    const row = (list.members ?? list).find((m: Json) => (m.user_id ?? m.id) === uid);
    expect(row).toMatchObject({ hide_money: true, history_days: 5 });
  });
});

describe("steps 4 and 6", () => {
  const book = (header: string[], rows: (string | number | null)[][]) =>
    Buffer.from(buildXlsx([{ name: "Sheet1", header, rows }]));
  const CUSTOMER_HEADER = [
    "Name",
    "Phone",
    "GSTIN",
    "Credit Limit",
    "Credit Days",
    "GST Enabled",
    "Credit Policy",
  ];
  const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const upload = (a: Admin, id: string, entity: string, body: Buffer) =>
    h.app.inject({
      method: "POST",
      url: `/v1/super-admin/accounts/${id}/import/dry-run?entity=${entity}`,
      headers: { cookie: a.cookie, "x-target-account-id": id, "content-type": XLSX },
      payload: body,
    });

  it("dry run lists errors without writing; commit is all-or-nothing and moves the stage to masters_imported", async () => {
    const co = await onboard();
    const bad = await upload(
      admins.onboarding,
      co.id,
      "customers",
      book(CUSTOMER_HEADER, [
        ["Good One", "9876543210", null, null, null, null, null],
        ["", "123", null, null, null, null, null],
      ]),
    );
    expect(bad.statusCode, bad.body).toBe(201);
    expect(bad.json()).toMatchObject({ can_commit: false, error_count: expect.any(Number) });
    expect(bad.json().error_count).toBeGreaterThan(0);
    const refused = await sa(admins.onboarding, "POST", `/accounts/${co.id}/import/commit`, {
      import_id: bad.json().id,
    });
    expect(refused.statusCode).toBe(400);
    expect(await h.admin.db.select().from(schema.parties).where(eq(schema.parties.accountId, co.id))).toEqual(
      [],
    );

    const ok = await upload(
      admins.onboarding,
      co.id,
      "customers",
      book(CUSTOMER_HEADER, [
        ["Kale & Sons", "9876543211", null, null, null, null, null],
        ["Jadhav Infra", "9876543212", null, 500000, 30, null, "warn"],
      ]),
    );
    expect(ok.json()).toMatchObject({ can_commit: true, valid_rows: 2 });
    const done = await sa(admins.onboarding, "POST", `/accounts/${co.id}/import/commit`, {
      import_id: ok.json().id,
    });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({
      status: "committed",
      created: 2,
      onboarding_stage: "masters_imported",
    });
    const parties = await h.admin.db.select().from(schema.parties).where(eq(schema.parties.accountId, co.id));
    expect(parties.map((p) => p.name).sort()).toEqual(["Jadhav Infra", "Kale & Sons"]);
    expect(parties.every((p) => p.serverSeq > 0)).toBe(true);
    const [acct] = await h.admin.db.select().from(schema.accounts).where(eq(schema.accounts.id, co.id));
    expect(acct!.onboardingStage).toBe("masters_imported");
    // the same file cannot be applied twice
    const again = await sa(admins.onboarding, "POST", `/accounts/${co.id}/import/commit`, {
      import_id: ok.json().id,
    });
    expect(again.statusCode).toBe(409);

    const actions = (
      await h.admin.db
        .select()
        .from(schema.superAdminAuditLog)
        .where(eq(schema.superAdminAuditLog.targetAccountId, co.id))
    ).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["workspace.import.dry_run", "workspace.import.commit"]));
  });

  it("mark-live checks the company code, a non-GST plant without tax details, the Company Admin, a material and a customer", async () => {
    const co = await onboard(false);
    const check = async () => (await sa(admins.onboarding, "GET", `/accounts/${co.id}/readiness`)).json();
    const first = await check();
    expect(first.ready).toBe(false);
    const state = Object.fromEntries(first.checks.map((c: Json) => [c.key, c.ok]));
    expect(state).toMatchObject({
      company_code: true,
      plant: true,
      company_admin: true,
      material: false,
      customer: false,
      device: false,
    });

    const blocked = await sa(admins.onboarding, "POST", `/accounts/${co.id}/mark-live`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().details).toMatchObject({ reason: "not_ready", failing: ["material", "customer"] });

    await ws(admins.onboarding, "POST", co.id, "/ops", {
      ops: [
        { entity: "parties", payload: { type: "customer", name: "First Customer" } },
        {
          entity: "materials",
          payload: { name_mr: "वाळू" },
        },
      ],
    });
    // support cannot take a company live; the cabin device is informational only
    expect((await sa(admins.support, "POST", `/accounts/${co.id}/mark-live`)).statusCode).toBe(403);
    expect((await sa(admins.billing, "POST", `/accounts/${co.id}/mark-live`)).statusCode).toBe(403);
    const live = await sa(admins.onboarding, "POST", `/accounts/${co.id}/mark-live`);
    expect(live.statusCode, live.body).toBe(200);
    expect(live.json().onboarding_stage).toBe("live");
    const [acct] = await h.admin.db.select().from(schema.accounts).where(eq(schema.accounts.id, co.id));
    expect(acct!.onboardingStage).toBe("live");
    expect((await sa(admins.owner, "POST", `/accounts/${co.id}/mark-live`)).statusCode).toBe(200); // idempotent

    // a GST-enabled plant without GSTIN/address fails the check
    const bare = await onboard();
    await h.admin.db.update(schema.plants).set({ gstin: null }).where(eq(schema.plants.accountId, bare.id));
    const checks = (await sa(admins.owner, "GET", `/accounts/${bare.id}/readiness`)).json().checks;
    expect(checks.find((c: Json) => c.key === "plant").ok).toBe(false);
  });
});

describe("gate 5: workspace RBAC", () => {
  it("owner everywhere; billing never; onboarding only before go-live", async () => {
    const co = await onboard();
    expect((await ws(admins.billing, "GET", co.id, "/members")).statusCode).toBe(403);
    expect(
      (
        await ws(admins.billing, "POST", co.id, "/ops", {
          ops: [{ entity: "vehicles", payload: { reg_no: "MH01AA0001", owner_type: "own" } }],
        })
      ).statusCode,
    ).toBe(403);
    expect((await ws(admins.onboarding, "GET", co.id, "/members")).statusCode).toBe(200);
    expect((await ws(admins.onboarding, "GET", co.id, `/trips?plant=${co.plantId}`)).statusCode).toBe(200);

    await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [
        { entity: "parties", payload: { type: "customer", name: "Live Customer" } },
        {
          entity: "materials",
          payload: { name_mr: "खडी", tons_per_brass_milli: 4500, default_rate_paise: 280000 },
        },
      ],
    });
    expect((await sa(admins.onboarding, "POST", `/accounts/${co.id}/mark-live`)).statusCode).toBe(200);

    const blocked = await ws(admins.onboarding, "GET", co.id, "/members");
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().details.reason).toBe("account_live");
    expect(
      (
        await ws(admins.onboarding, "POST", co.id, "/ops", {
          ops: [{ entity: "vehicles", payload: { reg_no: "MH01AA0002", owner_type: "own" } }],
        })
      ).statusCode,
    ).toBe(403);
    expect((await ws(admins.owner, "GET", co.id, "/members")).statusCode).toBe(200);
    expect((await ws(admins.support, "GET", co.id, "/members")).statusCode).toBe(200);
  });

  it("support edits need a reason note or case id when they touch money, and the reason is audited", async () => {
    const co = await onboard();
    const money = { ops: [{ entity: "parties", payload: { type: "customer", name: "Support Edit" } }] };
    const noReason = await ws(admins.support, "POST", co.id, "/ops", money);
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().details.fields).toEqual(["header/x-reason-note"]);
    expect(
      (await ws(admins.support, "POST", co.id, "/ops", money, { "x-reason-note": "   " })).statusCode,
    ).toBe(400);
    expect(await h.admin.db.select().from(schema.parties).where(eq(schema.parties.accountId, co.id))).toEqual(
      [],
    );

    const note = await ws(admins.support, "POST", co.id, "/ops", money, {
      "x-reason-note": "wrong customer name, per call",
    });
    expect(note.statusCode, note.body).toBe(200);
    const caseId = await ws(
      admins.support,
      "POST",
      co.id,
      "/ops",
      {
        ops: [{ entity: "parties", payload: { type: "customer", name: "Case Edit" } }],
      },
      { "x-case-id": "CD-10042" },
    );
    expect(caseId.statusCode, caseId.body).toBe(200);
    // a vehicle is not a financial record: no reason needed
    const vehicle = await ws(admins.support, "POST", co.id, "/ops", {
      ops: [{ entity: "vehicles", payload: { reg_no: "MH09ZZ0009", owner_type: "own" } }],
    });
    expect(vehicle.statusCode, vehicle.body).toBe(200);
    // reads never need one
    expect((await ws(admins.support, "GET", co.id, "/members")).statusCode).toBe(200);

    const rows = await h.admin.db
      .select()
      .from(schema.superAdminAuditLog)
      .where(
        and(
          eq(schema.superAdminAuditLog.targetAccountId, co.id),
          eq(schema.superAdminAuditLog.action, "workspace.ops"),
        ),
      );
    expect(rows.map((r) => [r.reasonCode, r.reasonNote]).sort()).toEqual(
      [
        [null, "wrong customer name, per call"],
        ["CD-10042", null],
        [null, null],
      ].sort(),
    );
  });

  it("purging the Recycle Bin is owner-only and needs a fresh authenticator code", async () => {
    const co = await onboard();
    const expense = (id: string) => ({
      entity: "expenses",
      entity_id: id,
      payload: {
        plant_id: co.plantId,
        category: "diesel",
        method: "cash",
        amount_paise: 150000,
        device_at: new Date().toISOString(),
      },
    });
    const expenseId = newId();
    const reason = { "x-reason-note": "owner asked for a purge" };
    const made = await ws(admins.owner, "POST", co.id, "/ops", { ops: [expense(expenseId)] });
    expect(made.statusCode, made.body).toBe(200);
    const del = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [{ entity: "expenses", entity_id: expenseId, action: "delete" }],
    });
    expect(del.statusCode, del.body).toBe(200);
    const bin = await ws(admins.support, "GET", co.id, "/recycle-bin");
    expect(JSON.stringify(bin.json())).toContain(expenseId);

    const body = { ids: [expenseId] };
    expect((await ws(admins.support, "POST", co.id, "/recycle-bin/purge", body, reason)).statusCode).toBe(
      403,
    );
    const noCode = await ws(admins.owner, "POST", co.id, "/recycle-bin/purge", body);
    expect(noCode.statusCode).toBe(403);
    expect(noCode.json().details.reason).toBe("code_required");
    const purged = await ws(admins.owner, "POST", co.id, "/recycle-bin/purge", body, {
      "x-totp-code": await kit.code(admins.owner),
    });
    expect(purged.statusCode, purged.body).toBe(200);
    expect(purged.json().purged).toBe(1);
    expect(await h.admin.db.select().from(schema.expenses).where(eq(schema.expenses.id, expenseId))).toEqual(
      [],
    );

    // restore needs no code: support with a reason may do it, without one it is refused
    const other = newId();
    await ws(admins.owner, "POST", co.id, "/ops", { ops: [expense(other)] });
    await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [{ entity: "expenses", entity_id: other, action: "delete" }],
    });
    expect(
      (await ws(admins.support, "POST", co.id, "/recycle-bin/restore", { ids: [other] })).statusCode,
    ).toBe(400);
    expect(
      (await ws(admins.support, "POST", co.id, "/recycle-bin/restore", { ids: [other] }, reason)).statusCode,
    ).toBe(200);
  });
});

describe("reports, exports and devices", () => {
  it("runs the live reports and lists cabin devices with challan block usage", async () => {
    const co = await onboard();
    const android = await androidFor(co);
    void android;
    const q = `plant=${co.plantId}&from=${today}&to=${today}`;
    for (const path of [
      `/reports/daily-sales?${q}`,
      `/reports/material-sales?${q}`,
      `/reports/dues-ageing?plant=${co.plantId}`,
      `/reports/expenses?${q}`,
      `/reports/vehicle-freight?${q}`,
      `/dashboard?plant=${co.plantId}`,
      `/attention?`,
    ]) {
      const r = await ws(admins.support, "GET", co.id, path);
      expect(r.statusCode, `${path}: ${r.body}`).toBe(200);
    }
    const devices = (await ws(admins.support, "GET", co.id, "/devices")).json().devices;
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ platform: "android", revoked_at: null });
    expect(devices[0].code).toMatch(/^[0-9A-Z]{3}$/);
    expect(devices[0].challan_numbers).toBeGreaterThan(0);
    expect(devices[0].challan_used).toBe(0);
  });

  it("names downloads {company_code}_… (CA workbook: {company_code}_{plant}_{fy}_CA.xlsx)", async () => {
    const co = await onboard();
    const make = async (report: string, extra: Json = {}) => {
      const res = await ws(admins.owner, "POST", co.id, "/exports", {
        report,
        plant: co.plantId,
        from: today,
        to: today,
        ...extra,
      });
      expect(res.statusCode, res.body).toBe(202);
      const jobId = res.json().job_id as string;
      // the worker's part: the file and its attachment
      const key = `${co.id}/exports/${jobId}.${report === "ca_export" ? "xlsx" : "pdf"}`;
      const { mkdir, writeFile } = await import("node:fs/promises");
      const { dirname, join } = await import("node:path");
      await mkdir(dirname(join(h.filesRoot, key)), { recursive: true });
      await writeFile(join(h.filesRoot, key), "file-bytes");
      const attachmentId = newId();
      await as(h, { accountId: co.id } as never, async (tx) => {
        await tx.insert(schema.attachments).values({
          id: attachmentId,
          accountId: co.id,
          ownerType: "export",
          ownerId: jobId,
          kind: "export",
          storageKey: key,
          bytes: 10,
          mime: report === "ca_export" ? "application/octet-stream" : "application/pdf",
          status: "uploaded",
        });
        await tx
          .update(schema.exportJobs)
          .set({ status: "done", attachmentId })
          .where(eq(schema.exportJobs.id, jobId));
      });
      return jobId;
    };

    const ca = await make("ca_export");
    const pre = await ws(admins.support, "GET", co.id, `/exports/${ca}`);
    expect(pre.json()).toMatchObject({ status: "done" });
    const res = await ws(admins.support, "GET", co.id, `/exports/${ca}/download`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("file-bytes");
    expect(String(res.headers["content-disposition"])).toBe(
      `attachment; filename="${co.code}_W1_${financialYearCode(today)}_CA.xlsx"`,
    );
    const pdf = await make("daily_sales");
    const pdfRes = await ws(admins.support, "GET", co.id, `/exports/${pdf}/download`);
    expect(String(pdfRes.headers["content-disposition"])).toBe(
      `attachment; filename="${co.code}_daily_sales_${today}_${today}.pdf"`,
    );
    // billing has no workspace access, so no download either
    expect((await ws(admins.billing, "GET", co.id, `/exports/${ca}/download`)).statusCode).toBe(403);
    expect(h.jobs.some((j) => j.data.job_id === ca)).toBe(true);
  });
});

describe("boulder intake in the workspace (Fuel & Boulder spec v1.5, Slice 1)", () => {
  it("rates, entries, cancel and the report run as the company, locked to the target account", async () => {
    const co = await onboard();
    const supplier = newId();
    const vehicle = newId();
    expect(
      (
        await ws(admins.owner, "PUT", co.id, `/plants/${co.plantId}/settings`, {
          boulder_intake: true,
          boulder_slip_print: true,
        })
      ).statusCode,
    ).toBe(200);
    const masters = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [
        { entity: "parties", entity_id: supplier, payload: { type: "supplier", name: "Quarry Supplier" } },
        { entity: "vehicles", entity_id: vehicle, payload: { reg_no: "MH12BB0001", owner_type: "hired" } },
      ],
    });
    expect(masters.statusCode, masters.body).toBe(200);

    // No rate yet: the entry is saved at ₹0 and flagged, never rejected.
    const entry = (extra: Json = {}) => ({
      plant_id: co.plantId,
      supplier_id: supplier,
      vehicle_id: vehicle,
      billing: "per_trip",
      ...extra,
    });
    const early = await ws(admins.owner, "POST", co.id, "/boulder-entries", entry());
    expect(early.statusCode, early.body).toBe(201);
    const first = early.json().entries[0];
    expect(first).toMatchObject({ pricingSource: "rate_missing", amountPaise: 0 });
    expect(first.entryNo).toMatch(/^W1IN-WEB-\d{6}$/); // the console has no device: the WEB series

    // The rate arrives: the active rate_missing entry is re-priced.
    const rate = await ws(admins.owner, "POST", co.id, "/boulder-rates", {
      supplier_id: supplier,
      billing: "per_trip",
      rate_paise: 400_000,
      effective_from: "2026-01-01",
    });
    expect(rate.statusCode, rate.body).toBe(201);
    const list = await ws(admins.support, "GET", co.id, `/boulder-entries?plant=${co.plantId}`);
    expect(list.json().entries.find((e: Json) => e.id === first.id)).toMatchObject({
      pricingSource: "server",
      amountPaise: 400_000,
    });
    const patched = await ws(admins.owner, "PATCH", co.id, `/boulder-rates/${rate.json().id}`, {
      rate_paise: 450_000,
    });
    expect(patched.statusCode, patched.body).toBe(200);
    const priced = await ws(admins.owner, "POST", co.id, "/boulder-entries", entry());
    expect(priced.json().entries[0].amountPaise).toBe(450_000);

    const cancelled = await ws(admins.owner, "POST", co.id, `/boulder-entries/${first.id}/cancel`, {
      reason: "duplicate",
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const report = await ws(admins.owner, "GET", co.id, `/reports/boulder-yield?from=2026-01-01&to=${today}`);
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json().intake.loads).toBe(1);
    expect((await ws(admins.owner, "GET", co.id, "/boulder-rates")).json().rates).toHaveLength(1);

    // The target lock covers the new routes too.
    const other = newId();
    for (const [method, path] of [
      ["GET", "/boulder-entries"],
      ["POST", "/boulder-entries"],
      ["PATCH", `/boulder-entries/${first.id}`],
      ["POST", `/boulder-entries/${first.id}/cancel`],
      ["GET", "/boulder-rates"],
      ["POST", "/boulder-rates"],
      ["PATCH", `/boulder-rates/${rate.json().id}`],
      ["GET", "/reports/boulder-yield"],
    ] as const) {
      const missing = await h.app.inject({
        method,
        url: `/v1/super-admin/accounts/${co.id}/workspace${path}`,
      });
      expect(missing.statusCode, `${method} ${path}`).toBe(400);
      const wrong = await ws(admins.owner, method, co.id, path, undefined, { "x-target-account-id": other });
      expect(wrong.statusCode, `${method} ${path}`).toBe(403);
    }
    // Billing staff cannot touch the workspace; support needs a reason for money edits.
    expect((await ws(admins.billing, "GET", co.id, "/boulder-rates")).statusCode).toBe(403);
    expect(
      (
        await ws(admins.support, "POST", co.id, "/boulder-rates", {
          supplier_id: supplier,
          billing: "per_ton",
          rate_paise: 1,
          effective_from: "2026-02-01",
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe("machinery and the diesel log in the workspace (Fuel & Boulder spec v1.5, Slice 2)", () => {
  it("machinery, diesel entries, cancel and the report run as the company, locked to the target account", async () => {
    const co = await onboard();
    const vehicle = newId();
    const veh = await ws(admins.owner, "POST", co.id, "/ops", {
      ops: [{ entity: "vehicles", entity_id: vehicle, payload: { reg_no: "MH12DD0001", owner_type: "own" } }],
    });
    expect(veh.statusCode, veh.body).toBe(200);

    const made = await ws(admins.owner, "POST", co.id, "/machinery", {
      name: "Console JCB",
      category: "loader",
    });
    expect(made.statusCode, made.body).toBe(201);
    const mid = made.json().id;
    expect(
      (await ws(admins.owner, "POST", co.id, "/machinery", { name: "console jcb", category: "other" }))
        .statusCode,
    ).toBe(409);
    expect((await ws(admins.support, "GET", co.id, "/machinery")).json().machinery).toHaveLength(1);
    const renamed = await ws(admins.owner, "PATCH", co.id, `/machinery/${mid}`, { name: "Console JCB 2" });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json().name).toBe("Console JCB 2");

    const truck = await ws(admins.owner, "POST", co.id, "/fuel/entries", {
      plant_id: co.plantId,
      vehicle_id: vehicle,
      litres_milli: 40_000,
      odometer_km: 1000,
      amount_paise: 380_000,
      pay_method: "cash",
    });
    expect(truck.statusCode, truck.body).toBe(201);
    const machine = await ws(admins.owner, "POST", co.id, "/fuel/entries", {
      plant_id: co.plantId,
      machinery_id: mid,
      litres_milli: 60_000,
      hour_meter_tenth: 250,
    });
    expect(machine.statusCode, machine.body).toBe(201);
    const typed = await ws(admins.owner, "POST", co.id, "/fuel/entries", {
      plant_id: co.plantId,
      vehicle_reg: "MH 12 ZZ 9999",
      litres_milli: 10_000,
    });
    expect(typed.statusCode, typed.body).toBe(201);
    const listed = await ws(admins.support, "GET", co.id, `/fuel/entries?plant=${co.plantId}`);
    expect(listed.json().entries).toHaveLength(3);
    const patched = await ws(admins.owner, "PATCH", co.id, `/fuel/entries/${truck.json().entry.id}`, {
      litres_milli: 45_000,
    });
    expect(patched.json().entry.litresMilli).toBe(45_000);
    const cancelled = await ws(admins.owner, "POST", co.id, `/fuel/entries/${typed.json().entry.id}/cancel`, {
      reason: "wrong plate",
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json().entry.status).toBe("cancelled");

    const report = await ws(admins.owner, "GET", co.id, `/reports/fuel?from=${today}&to=${today}`);
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json().totals).toEqual({ litres_milli: 105_000, amount_paise: 380_000 });
    expect(report.json().rows.map((r: Json) => r.name)).toEqual(["MH12DD0001", "Console JCB 2"]);

    // The target lock covers the new routes too.
    const other = newId();
    for (const [method, path] of [
      ["GET", "/machinery"],
      ["POST", "/machinery"],
      ["PATCH", `/machinery/${mid}`],
      ["GET", "/fuel/entries"],
      ["POST", "/fuel/entries"],
      ["PATCH", `/fuel/entries/${truck.json().entry.id}`],
      ["POST", `/fuel/entries/${truck.json().entry.id}/cancel`],
      ["GET", "/reports/fuel"],
    ] as const) {
      const missing = await h.app.inject({
        method,
        url: `/v1/super-admin/accounts/${co.id}/workspace${path}`,
      });
      expect(missing.statusCode, `${method} ${path}`).toBe(400);
      const wrong = await ws(admins.owner, method, co.id, path, undefined, { "x-target-account-id": other });
      expect(wrong.statusCode, `${method} ${path}`).toBe(403);
    }
    // Billing staff cannot touch the workspace; support needs a reason for money edits.
    expect((await ws(admins.billing, "GET", co.id, "/machinery")).statusCode).toBe(403);
    expect((await ws(admins.billing, "GET", co.id, "/fuel/entries")).statusCode).toBe(403);
    expect(
      (
        await ws(admins.support, "POST", co.id, "/fuel/entries", {
          plant_id: co.plantId,
          vehicle_id: vehicle,
          litres_milli: 1000,
          amount_paise: 100,
          pay_method: "upi",
        })
      ).statusCode,
    ).toBe(400);
  });
});
