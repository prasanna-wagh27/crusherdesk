import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  enrollTotp,
  type Harness,
  type Json,
  PASSWORD,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 5: plant settings, members, the operator password reset and web mark-printed
// (docs/spec/logging-security.md §14, ux-print.md rule 5).

let h: Harness;
let T: Tenant;
let B: Tenant;
let P2: string;
let owner: Client;
let partner: Client; // may manage members and settings
let partnerNo: Client; // partner without those permissions
let acct: Client;
let operator: Client;
let opHM: Client;
let otherOwner: Client;
let totp: Awaited<ReturnType<typeof enrollTotp>>;
const ids = { cust: "", mat: "", operatorUser: "", partnerUser: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Members Co", "+919800002001", "M1");
  B = await createTenant(h, "Other Members Co", "+919800002099", "M9");
  P2 = await addPlant(h, T, "M2");
  ids.cust = await seedParty(h, T, "Member Customer");
  ids.mat = await seedMaterial(h, T, "Stone");
  ids.partnerUser = await addMember(h, T, {
    phone: "+919800002002",
    role: "partner",
    plantIds: [T.plantId],
    permissions: { members: true, settings: true },
  });
  await addMember(h, T, { phone: "+919800002003", role: "partner", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800002004", role: "accountant", plantIds: [T.plantId, P2] });
  ids.operatorUser = await addMember(h, T, {
    phone: "+919800002005",
    role: "operator",
    plantIds: [T.plantId],
    historyDays: 2,
  });
  await addMember(h, T, { phone: "+919800002006", role: "operator", plantIds: [T.plantId], hideMoney: true });
  partner = await client(h, "+919800002002");
  partnerNo = await client(h, "+919800002003");
  acct = await client(h, "+919800002004");
  operator = await client(h, "+919800002005", "android");
  opHM = await client(h, "+919800002006");
  otherOwner = await client(h, B.ownerPhone);
  owner = await client(h, T.ownerPhone);
  totp = await enrollTotp(h, owner, T.ownerUserId); // last: 2FA is asked at sign-in afterwards
});
afterAll(() => h.close());

const code = async () => ({ "x-totp-code": await totp.fresh() });
const audit = (entity: string, action: string) =>
  as(h, T, (tx) =>
    tx
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, entity), eq(schema.auditLog.action, action))),
  );

describe("plant settings", () => {
  it("makes newly enabled GST and royalty series available to existing handsets", async () => {
    const updated = await call(h, owner, "PUT", `/v1/plants/${P2}/settings`, {
      gst_enabled: true,
      royalty_mode: "per_trip",
    });
    expect(updated.statusCode).toBe(200);
    const pull = await call(h, owner, "GET", "/v1/sync/pull?cursor=0");
    expect(pull.statusCode).toBe(200);
    const rows = (pull.json().rows.challan_series as Json[]).filter((row) => row.plantId === P2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ gst: true, royalty: true }),
        expect.objectContaining({ gst: false, royalty: true }),
      ]),
    );
  });

  it("GET returns the plant's settings to its members; PUT changes only what is sent and audits old and new", async () => {
    const got = await call(h, opHM, "GET", `/v1/plants/${T.plantId}/settings`);
    expect(got.statusCode).toBe(200);
    expect(got.json()).toMatchObject({
      plant_id: T.plantId,
      paper: "80mm",
      copies: 1,
      print_amounts: false,
    });

    const put = await call(h, owner, "PUT", `/v1/plants/${T.plantId}/settings`, {
      paper: "58mm",
      copies: 2,
      print_amounts: true,
      photo_required: { expense: true },
      day_close_roles: ["owner"],
      low_royalty_alert_milli: 5000,
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      paper: "58mm",
      copies: 2,
      print_amounts: true,
      photo_required: { expense: true },
      day_close_roles: ["owner"],
      low_royalty_alert_milli: 5000,
      gst_enabled: false, // untouched
    });
    expect(put.json().version).toBeGreaterThan(got.json().version);

    const a = (await audit("plant_settings", "update")).find((row) => row.entityId === T.plantId);
    expect(a?.old).toMatchObject({ paper: "80mm", copies: 1 });
    expect(a?.new).toMatchObject({ paper: "58mm", copies: 2 });
    expect(a?.entityId).toBe(T.plantId);

    // nullable threshold can be cleared
    const cleared = await call(h, owner, "PUT", `/v1/plants/${T.plantId}/settings`, {
      low_royalty_alert_milli: null,
    });
    expect(cleared.json().low_royalty_alert_milli).toBeNull();
  });

  it("rejects empty, unknown and out-of-range fields", async () => {
    const url = `/v1/plants/${T.plantId}/settings`;
    for (const body of [
      {},
      { nope: 1 },
      { copies: 9 },
      { paper: "a3" },
      { default_gst_bp: 9999 },
      { day_close_roles: [] },
    ]) {
      const res = await call(h, owner, "PUT", url, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().code).toBe("validation");
    }
  });

  it("needs the settings permission to change, a plant of your own to read, and a plant of this account", async () => {
    const url = `/v1/plants/${T.plantId}/settings`;
    expect((await call(h, operator, "PUT", url, { copies: 1 })).statusCode).toBe(403);
    expect((await call(h, acct, "PUT", url, { copies: 1 })).statusCode).toBe(403);
    expect((await call(h, partnerNo, "PUT", url, { copies: 1 })).statusCode).toBe(403);
    expect((await call(h, partner, "PUT", url, { copies: 1 })).statusCode).toBe(200);
    // plant P2 exists in the account but the partner does not work there
    expect((await call(h, partner, "GET", `/v1/plants/${P2}/settings`)).statusCode).toBe(403);
    expect((await call(h, acct, "GET", `/v1/plants/${P2}/settings`)).statusCode).toBe(200);
    // another account's plant, and an unknown one: 404
    expect((await call(h, otherOwner, "GET", url)).statusCode).toBe(404);
    expect((await call(h, otherOwner, "PUT", url, { copies: 3 })).statusCode).toBe(404);
    expect((await call(h, owner, "GET", `/v1/plants/${newId()}/settings`)).statusCode).toBe(404);
  });
});

describe("members: create and list", () => {
  it("creates an operator with a 6-digit password, default 2-day window, who can sign in", async () => {
    const res = await call(h, owner, "POST", "/v1/members", {
      name: "Ramesh",
      phone: "+919800002101",
      role: "operator",
      password: "123456",
      plant_ids: [T.plantId],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      name: "Ramesh",
      phone: "+919800002101",
      role: "operator",
      plant_ids: [T.plantId],
      hide_money: false,
      history_days: 2,
      active: true,
    });
    const login = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: "+919800002101", password: "123456" },
    });
    expect(login.statusCode).toBe(200);
    expect((await audit("memberships", "create")).length).toBeGreaterThan(0);
  });

  it("holds the password rules per role, and refuses duplicates, foreign plants and unknown permissions", async () => {
    const base = {
      name: "X",
      phone: "+919800002102",
      role: "accountant",
      password: "abc12345",
      plant_ids: [T.plantId],
    };
    const six = await call(h, owner, "POST", "/v1/members", { ...base, password: "123456" });
    expect(six.statusCode).toBe(400); // only operators may use six digits
    expect(six.json().details.fields).toContain("body/password");
    expect(
      (await call(h, owner, "POST", "/v1/members", { ...base, role: "operator", password: "12ab" }))
        .statusCode,
    ).toBe(400);
    expect((await call(h, owner, "POST", "/v1/members", { ...base, role: "owner" })).statusCode).toBe(400);
    expect((await call(h, owner, "POST", "/v1/members", { ...base, phone: "98000" })).statusCode).toBe(400);
    expect(
      (await call(h, owner, "POST", "/v1/members", { ...base, permissions: { fly: true } })).statusCode,
    ).toBe(400);

    expect(
      (await call(h, owner, "POST", "/v1/members", { ...base, plant_ids: [B.plantId] })).statusCode,
    ).toBe(404);
    expect((await call(h, owner, "POST", "/v1/members", { ...base, plant_ids: [] })).statusCode).toBe(400);

    const ok = await call(h, owner, "POST", "/v1/members", base);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().history_days).toBeNull(); // only operators default to a window
    const dup = await call(h, owner, "POST", "/v1/members", { ...base, name: "Y" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe("duplicate_key");
  });

  it("a partner with the members permission manages operators in their own plants only", async () => {
    const mk = (over: Json) =>
      call(h, partner, "POST", "/v1/members", {
        name: "P-made",
        phone: "+919800002103",
        role: "operator",
        password: "654321",
        plant_ids: [T.plantId],
        ...over,
      });
    expect((await mk({ role: "partner", password: "abc12345" })).statusCode).toBe(403);
    expect((await mk({ plant_ids: [P2] })).statusCode).toBe(403); // not their plant
    expect((await mk({ permissions: { "record.purge": true } })).statusCode).toBe(403);
    // Even a permission the partner holds cannot be added through an override without an owner.
    expect((await mk({ permissions: { "day.close": true } })).statusCode).toBe(403);
    expect((await mk({})).statusCode).toBe(201);
    // without the permission, no access at all
    const asNo = await call(h, partnerNo, "POST", "/v1/members", {
      name: "N",
      phone: "+919800002105",
      role: "operator",
      password: "654321",
      plant_ids: [T.plantId],
    });
    expect(asNo.statusCode).toBe(403);
    expect((await call(h, operator, "GET", "/v1/members")).statusCode).toBe(403);
  });

  it("lists the account's members to the owner and plant-sharing members to a partner", async () => {
    const all = (await call(h, owner, "GET", "/v1/members")).json().members as Json[];
    expect(all.length).toBeGreaterThanOrEqual(7);
    expect(all.find((m) => m.role === "owner")).toBeTruthy();
    const mine = (await call(h, partner, "GET", "/v1/members")).json().members as Json[];
    expect(mine.length).toBeLessThanOrEqual(all.length);
    expect(mine.every((m) => m.plant_ids.includes(T.plantId))).toBe(true);
    // another account's members never appear
    const other = (await call(h, otherOwner, "GET", "/v1/members")).json().members as Json[];
    expect(other).toHaveLength(1);
  });
});

describe("members: update, role changes and removal", () => {
  it("steps up for actual permission increases, including removing an explicit denial", async () => {
    const url = `/v1/members/${ids.operatorUser}`;
    const patch = {
      name: "Renamed",
      plant_ids: [T.plantId, P2],
      hide_money: true,
      history_days: 5,
      permissions: { "day.close": true },
    };
    expect((await call(h, owner, "PUT", url, patch)).json().code).toBe("needs_2fa");
    const res = await call(h, owner, "PUT", url, patch, await code());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: "Renamed",
      plant_ids: [T.plantId, P2],
      hide_money: true,
      history_days: 5,
      permissions: { "day.close": true },
      revoked_devices: 0,
    });
    expect((await call(h, partner, "PUT", url, { name: "Out of scope" })).statusCode).toBe(403);
    expect(
      (
        await call(h, owner, "PUT", url, {
          plant_ids: [T.plantId],
          hide_money: false,
          history_days: 2,
          permissions: { "trip.create": false },
        })
      ).statusCode,
    ).toBe(200);
    expect((await call(h, owner, "PUT", url, { permissions: {} })).json().code).toBe("needs_2fa");
    expect((await call(h, owner, "PUT", url, { permissions: {} }, await code())).statusCode).toBe(200);
  });

  it("a role change needs a fresh authenticator code, and the code is single use", async () => {
    const url = `/v1/members/${ids.operatorUser}`;
    const none = await call(h, owner, "PUT", url, { role: "accountant" });
    expect(none.statusCode).toBe(403);
    expect(none.json()).toMatchObject({ code: "needs_2fa", details: { reason: "code_required" } });
    expect(
      (await call(h, owner, "PUT", url, { role: "accountant" }, { "x-totp-code": "000000" })).json().code,
    ).toBe("needs_2fa");
    const c = await code();
    const ok = await call(h, owner, "PUT", url, { role: "accountant" }, c);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().role).toBe("accountant");
    expect((await call(h, owner, "PUT", url, { role: "operator" }, c)).json().details.reason).toBe(
      "code_used",
    );
    const back = await call(h, owner, "PUT", url, { role: "operator" }, await code());
    expect(back.json().role).toBe("operator");
    const rows = await audit("memberships", "role_change");
    expect(rows).toHaveLength(2);
    const first = rows.find((r) => (r.new as Json).role === "accountant");
    expect(first?.old).toMatchObject({ role: "operator" });
  });

  it("only the owner changes roles; nobody edits the owner, a partner, or themselves", async () => {
    expect(
      (await call(h, partner, "PUT", `/v1/members/${ids.operatorUser}`, { role: "accountant" }, await code()))
        .statusCode,
    ).toBe(403);
    expect(
      (await call(h, partner, "PUT", `/v1/members/${T.ownerUserId}`, { hide_money: true })).statusCode,
    ).toBe(403);
    expect(
      (await call(h, partner, "PUT", `/v1/members/${ids.partnerUser}`, { hide_money: true })).statusCode,
    ).toBe(403);
    expect(
      (await call(h, owner, "PUT", `/v1/members/${T.ownerUserId}`, { hide_money: true })).statusCode,
    ).toBe(403);
    expect((await call(h, owner, "PUT", `/v1/members/${newId()}`, { hide_money: true })).statusCode).toBe(
      404,
    );
    expect(
      (await call(h, otherOwner, "PUT", `/v1/members/${ids.operatorUser}`, { hide_money: true })).statusCode,
    ).toBe(404);
    expect((await call(h, owner, "PUT", `/v1/members/${ids.operatorUser}`, {})).statusCode).toBe(400);
    expect(
      (await call(h, owner, "PUT", `/v1/members/${ids.operatorUser}`, { role: "owner" })).statusCode,
    ).toBe(400);
  });

  it("removing a member needs a code, revokes their devices, and their next call is device_revoked (52)", async () => {
    const made = await call(h, owner, "POST", "/v1/members", {
      name: "Leaver",
      phone: "+919800002201",
      role: "operator",
      password: PASSWORD,
      plant_ids: [T.plantId],
    });
    const leaver = await client(h, "+919800002201", "android");
    expect((await call(h, leaver, "GET", `/v1/trips`)).statusCode).toBe(200);

    const url = `/v1/members/${made.json().id}`;
    expect((await call(h, owner, "PUT", url, { active: false })).json().code).toBe("needs_2fa");
    const res = await call(h, owner, "PUT", url, { active: false }, await code());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ active: false, revoked_devices: 1 });
    const gone = await call(h, leaver, "GET", `/v1/trips`);
    expect(gone.statusCode).toBe(401);
    expect(gone.json().code).toBe("device_revoked");
    const [dev] = await as(h, T, (tx) =>
      tx.select().from(schema.devices).where(eq(schema.devices.id, leaver.deviceId)),
    );
    expect(dev?.revokedAt).toBeTruthy();
    expect((await audit("memberships", "deactivate")).length).toBe(1);
  });
});

describe("operator password reset (UX rule 5)", () => {
  it("sets a temporary 6-digit password shown once, signs the operator out, audits without the password", async () => {
    const made = await call(h, owner, "POST", "/v1/members", {
      name: "Forgetful",
      phone: "+919800002301",
      role: "operator",
      password: PASSWORD,
      plant_ids: [T.plantId],
    });
    const id = made.json().id;
    const phone = await client(h, "+919800002301", "android");
    expect((await call(h, phone, "GET", "/v1/trips")).statusCode).toBe(200);
    const login = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: "+919800002301", password: PASSWORD },
    });
    const cookies = login.headers["set-cookie"];
    const cookie = (Array.isArray(cookies) ? cookies : [cookies]).map((c) => c?.split(";")[0]).join("; ");
    const useBrowser = () => h.app.inject({ method: "GET", url: "/v1/me", headers: { cookie } });
    expect((await useBrowser()).statusCode).toBe(200);

    const res = await call(h, owner, "POST", `/v1/members/${id}/reset-password`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const temp = res.json().temporary_password as string;
    expect(temp).toMatch(/^\d{6}$/);
    expect(res.json().id).toBe(id);

    // old sessions are gone; the old password no longer works; the temporary one does
    expect((await call(h, phone, "GET", "/v1/trips")).statusCode).toBe(401);
    expect((await useBrowser()).statusCode).toBe(401);
    const old = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: "+919800002301", password: PASSWORD },
    });
    expect(old.statusCode).not.toBe(200);
    const fresh = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      payload: { phoneNumber: "+919800002301", password: temp },
    });
    expect(fresh.statusCode).toBe(200);
    // the device row survives: the same phone signs in again and keeps its number block
    const token = fresh.headers["set-auth-token"] as string;
    const again = await h.app.inject({
      method: "GET",
      url: "/v1/trips",
      headers: { authorization: `Bearer ${token}`, "x-device-id": phone.deviceId },
    });
    expect(again.statusCode).toBe(200);

    const rows = await audit("memberships", "password_reset");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorUserId).toBe(T.ownerUserId);
    expect(JSON.stringify(rows[0])).not.toContain(temp);
  });

  it("is the owner's alone, and only for an active operator of this account", async () => {
    expect(
      (await call(h, partner, "POST", `/v1/members/${ids.operatorUser}/reset-password`)).statusCode,
    ).toBe(403);
    expect(
      (await call(h, operator, "POST", `/v1/members/${ids.operatorUser}/reset-password`)).statusCode,
    ).toBe(403);
    expect((await call(h, owner, "POST", `/v1/members/${ids.partnerUser}/reset-password`)).statusCode).toBe(
      403,
    );
    expect((await call(h, owner, "POST", `/v1/members/${T.ownerUserId}/reset-password`)).statusCode).toBe(
      403,
    );
    expect((await call(h, owner, "POST", `/v1/members/${newId()}/reset-password`)).statusCode).toBe(404);
    expect(
      (await call(h, otherOwner, "POST", `/v1/members/${ids.operatorUser}/reset-password`)).statusCode,
    ).toBe(404);
  });
});

describe("one login in two companies (rows from before the one-phone rule)", () => {
  it("neither resets the shared password nor renames the person from one company", async () => {
    const shared = "+919800002401";
    const userId = await addMember(h, T, { phone: shared, role: "operator", plantIds: [T.plantId] });
    const otherId = newId();
    await as(h, B, (tx) =>
      tx.insert(schema.memberships).values({
        id: otherId,
        accountId: B.accountId,
        userId,
        role: "accountant",
        plantIds: [B.plantId],
      }),
    );
    const reset = await call(h, owner, "POST", `/v1/members/${userId}/reset-password`);
    expect(reset.statusCode, reset.body).toBe(403);
    expect(reset.json().details.reason).toBe("member_of_another_company");
    const signin = (password: string) =>
      h.app.inject({
        method: "POST",
        url: "/v1/auth/sign-in/phone-number",
        payload: { phoneNumber: shared, password },
      });
    expect((await signin(PASSWORD)).statusCode).toBe(200); // password untouched

    const url = `/v1/members/${userId}`;
    const rename = await call(h, owner, "PUT", url, { name: "Taken Over" });
    expect(rename.statusCode).toBe(403);
    expect(rename.json().details.reason).toBe("member_of_another_company");
    // The web form always sends the name: an unchanged name still saves the other fields.
    const same = await call(h, owner, "PUT", url, { name: "operator", hide_money: true });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json()).toMatchObject({ name: "operator", hide_money: true });

    // Once removed from the other company, this company may reset and rename again.
    await as(h, B, (tx) =>
      tx.update(schema.memberships).set({ active: false }).where(eq(schema.memberships.id, otherId)),
    );
    expect((await call(h, owner, "PUT", url, { name: "Renamed Here" })).statusCode).toBe(200);
    const ok = await call(h, owner, "POST", `/v1/members/${userId}/reset-password`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await signin(ok.json().temporary_password)).statusCode).toBe(200);
  });
});

describe("POST /v1/trips/:id/mark-printed", () => {
  const web = async (c: Client = owner, over: Json = {}): Promise<Json> => {
    const res = await call(h, c, "POST", "/v1/trips", {
      plant_id: T.plantId,
      vehicle_reg: "MH12AB1234",
      party_id: ids.cust,
      items: [{ material_id: ids.mat, qty_milli: 2000 }],
      pay_mode: "credit",
      ...over,
    });
    expect(res.statusCode).toBe(201);
    return res.json().trip;
  };

  it("moves an entered web trip to printed so it can be billed; repeating it changes nothing", async () => {
    const t = await web();
    expect(t.status).toBe("entered");
    const before = await call(h, owner, "POST", "/v1/invoices/preview", {
      party_id: ids.cust,
      plant_id: T.plantId,
    });
    expect(JSON.stringify(before.json())).not.toContain(t.id);

    const res = await call(h, owner, "POST", `/v1/trips/${t.id}/mark-printed`);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("printed");
    expect(res.json().version).toBeGreaterThan(t.version);
    const again = await call(h, owner, "POST", `/v1/trips/${t.id}/mark-printed`);
    expect(again.json().version).toBe(res.json().version);
    expect((await audit("trips", "print")).filter((a) => a.entityId === t.id)).toHaveLength(1);

    const after = await call(h, owner, "POST", "/v1/invoices/preview", {
      party_id: ids.cust,
      plant_id: T.plantId,
    });
    expect(after.statusCode).toBe(200);
    expect(JSON.stringify(after.json())).toContain(t.id);
  });

  it("is refused for cancelled trips, kept for signed ones, and hides money from Hide Money members", async () => {
    const t = await web();
    expect((await call(h, owner, "POST", `/v1/trips/${t.id}/cancel`, { reason: "oops" })).statusCode).toBe(
      200,
    );
    const locked = await call(h, owner, "POST", `/v1/trips/${t.id}/mark-printed`);
    expect(locked.statusCode).toBe(409);
    expect(locked.json().code).toBe("locked");

    const s = await web();
    await call(h, owner, "POST", `/v1/trips/${s.id}/sign`, {});
    expect((await call(h, owner, "POST", `/v1/trips/${s.id}/mark-printed`)).json().status).toBe("signed");

    const h2 = await web();
    const hm = await call(h, opHM, "POST", `/v1/trips/${h2.id}/mark-printed`);
    expect(hm.statusCode).toBe(200);
    expect(hm.json()).not.toHaveProperty("totalPaise");
  });

  it("needs trip.create or invoice.create, the trip's plant, and this account", async () => {
    const t = await web();
    expect((await call(h, partnerNo, "POST", `/v1/trips/${t.id}/mark-printed`)).statusCode).toBe(200);
    const t2 = await web();
    expect((await call(h, acct, "POST", `/v1/trips/${t2.id}/mark-printed`)).statusCode).toBe(200); // invoice.create
    const t3 = await web();
    expect((await call(h, otherOwner, "POST", `/v1/trips/${t3.id}/mark-printed`)).statusCode).toBe(404);
    expect((await call(h, owner, "POST", `/v1/trips/${newId()}/mark-printed`)).statusCode).toBe(404);
  });
});
