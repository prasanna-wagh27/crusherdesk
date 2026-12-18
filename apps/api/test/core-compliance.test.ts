import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  base32Decode,
  type Client,
  call,
  client,
  createTenant,
  enrollTotp,
  type Harness,
  noonIST,
  op,
  PASSWORD,
  push,
  SUPPLIER_ADDRESS,
  SUPPLIER_GSTIN,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

let h: Harness;
let tenant: Tenant;
let owner: Client;
let operator: Client;
let operatorId: string;
let second: string;
let party: string;
let material: string;
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  tenant = await createTenant(h, "Compliance", "+919800004481", "Q1");
  second = await addPlant(h, tenant, "Q2");
  operatorId = await addMember(h, tenant, {
    phone: "+919800004482",
    role: "operator",
    plantIds: [tenant.plantId, second],
  });
  owner = await client(h, tenant.ownerPhone);
  operator = await client(h, "+919800004482");
  party = await seedParty(h, tenant, "Compliance Customer", {
    gstEnabled: true,
    stateCode: "27",
    creditDays: 10,
  });
  material = await seedMaterial(h, tenant, "Stone");
});
afterAll(async () => h.close());

const draft = (plant = tenant.plantId, device_at = new Date().toISOString()) => ({
  plant_id: plant,
  device_at,
  vehicle_reg: "MH12QR1441",
  party_id: party,
  items: [{ material_id: material, qty_milli: 2000 }],
  pay_mode: "credit",
});

it("enrolls the owner via the real browser auth routes, then accepts a fresh code for an owner action", async () => {
  const org = await createTenant(h, "Authenticator", "+919800004483", "Q3");
  const device = await client(h, org.ownerPhone);
  const login = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: org.ownerPhone, password: PASSWORD },
  });
  const cookies = (res: typeof login) => {
    const c = res.headers["set-cookie"];
    return (Array.isArray(c) ? c : [c])
      .map((v) => v?.split(";")[0])
      .filter(Boolean)
      .join("; ");
  };
  const cookie = cookies(login);
  expect(cookie).toBeTruthy();
  // A browser sends its Origin on every POST; Better Auth checks it against the cookie (CSRF).
  const browser = "http://localhost:3000";
  const enroll = await h.app.inject({
    method: "POST",
    url: "/v1/auth/two-factor/enable",
    headers: { cookie, origin: browser },
    payload: { password: PASSWORD },
  });
  expect(enroll.statusCode).toBe(200);
  const { totpURI, backupCodes } = enroll.json();
  expect(backupCodes.length).toBeGreaterThan(0);
  const secret = base32Decode(new URL(totpURI).searchParams.get("secret")!);
  const { code } = await h.auth.api.generateTOTP({ body: { secret } });
  const verify = await h.app.inject({
    method: "POST",
    url: "/v1/auth/two-factor/verify-totp",
    headers: { cookie, origin: browser },
    payload: { code },
  });
  expect(verify.statusCode).toBe(200);
  const headers = { cookie: cookies(verify), "x-device-id": device.deviceId };
  const me = await h.app.inject({ method: "GET", url: "/v1/me", headers });
  expect(me.json()).toMatchObject({ twoFactorEnabled: true });
  const close = await h.app.inject({
    method: "POST",
    url: "/v1/day-closings",
    headers,
    payload: { plant_id: org.plantId, counted_cash_paise: 0 },
  });
  expect(close.statusCode).toBe(201);
  const reopen = await h.app.inject({
    method: "POST",
    url: `/v1/day-closings/${close.json().id}/reopen`,
    headers: { ...headers, "x-totp-code": code },
  });
  expect(reopen.statusCode).toBe(200);

  const challenge = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: org.ownerPhone, password: PASSWORD },
  });
  expect(challenge.json()).toMatchObject({ twoFactorRedirect: true });
  const recovery = await h.app.inject({
    method: "POST",
    url: "/v1/auth/two-factor/verify-backup-code",
    headers: { cookie: cookies(challenge), origin: browser },
    payload: { code: backupCodes[0] },
  });
  expect(recovery.statusCode).toBe(200);
  expect(recovery.headers["cache-control"]).toBe("no-store");

  // The Android app: its HTTP stack replays the two-factor cookie without an Origin, and it reads the
  // bearer token from set-auth-token.
  const appChallenge = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: org.ownerPhone, password: PASSWORD },
  });
  expect(appChallenge.json()).toMatchObject({ twoFactorRedirect: true });
  const fresh = await h.auth.api.generateTOTP({ body: { secret } });
  const app = await h.app.inject({
    method: "POST",
    url: "/v1/auth/two-factor/verify-totp",
    headers: { cookie: cookies(appChallenge) },
    payload: { code: fresh.code },
  });
  expect(app.statusCode).toBe(200);
  expect(app.headers["set-auth-token"]).toBeTruthy();
});

it("uses the plant role setting for closing and a scoped override for trip creation", async () => {
  const day = (plant: string) => call(h, operator, "GET", `/v1/day-closings?plant=${plant}`);
  expect((await day(tenant.plantId)).statusCode).toBe(403);
  expect(
    (
      await call(h, owner, "PUT", `/v1/plants/${tenant.plantId}/settings`, {
        day_close_roles: ["owner", "operator"],
      })
    ).statusCode,
  ).toBe(200);
  expect((await day(tenant.plantId)).statusCode).toBe(200);
  expect((await day(second)).statusCode).toBe(403);
  expect(
    (
      await call(h, operator, "POST", "/v1/day-closings", {
        plant_id: tenant.plantId,
        counted_cash_paise: 0,
        business_date: addDays(today, -2),
      })
    ).statusCode,
  ).toBe(201);

  const url = `/v1/members/${operatorId}`;
  expect(
    (await call(h, owner, "PUT", url, { plant_permissions: { [second]: { "trip.create": false } } }))
      .statusCode,
  ).toBe(200);
  expect((await call(h, operator, "POST", "/v1/trips", draft(second))).statusCode).toBe(403);
  expect((await call(h, operator, "POST", "/v1/trips", draft())).statusCode).toBe(201);
  expect((await call(h, owner, "PUT", url, { plant_permissions: {} })).json().code).toBe("needs_2fa");
  const totp = await enrollTotp(h, owner, tenant.ownerUserId);
  expect(
    (await call(h, owner, "PUT", url, { plant_permissions: {} }, { "x-totp-code": await totp.fresh() }))
      .statusCode,
  ).toBe(200);
});

it("blocks tax invoices without supplier details and ages billed trips from the invoice date until cancelled", async () => {
  await updateSettings(h, tenant, tenant.plantId, { gstEnabled: true, signedSlipTracking: true });
  const url = `/v1/plants/${tenant.plantId}/settings`;
  expect((await call(h, owner, "PUT", url, { gstin: "27AAPFU0939F1ZZ" })).statusCode).toBe(400);
  expect((await call(h, owner, "PUT", url, { address: null })).statusCode).toBe(200);
  const draftResponse = await call(h, owner, "POST", "/v1/trips", draft(tenant.plantId, noonIST(45)));
  expect(draftResponse.statusCode).toBe(201);
  const { trip } = draftResponse.json();
  expect((await call(h, owner, "POST", `/v1/trips/${trip.id}/mark-printed`)).statusCode).toBe(200);
  const invoiceBody = {
    plant_id: tenant.plantId,
    party_id: party,
    trip_ids: [trip.id],
    invoice_date: today,
    expected_total_paise: trip.totalPaise,
  };
  const missing = await call(h, owner, "POST", "/v1/invoices", invoiceBody);
  expect(missing.json()).toMatchObject({
    code: "validation",
    details: { keys: ["supplier_tax_details_required"] },
  });
  expect(
    (
      await call(h, owner, "PUT", url, { address: SUPPLIER_ADDRESS, gstin: SUPPLIER_GSTIN.toLowerCase() })
    ).json(),
  ).toMatchObject({ address: SUPPLIER_ADDRESS, gstin: SUPPLIER_GSTIN });
  const overdue = async () => {
    const res = await call(
      h,
      owner,
      "GET",
      `/v1/reports/dues-ageing?plant=${tenant.plantId}&party=${party}&as_of=${today}`,
    );
    return res.json().rows[0].buckets_paise as number[];
  };
  expect((await overdue())[1]).toBe(trip.totalPaise);
  const invoice = await call(h, owner, "POST", "/v1/invoices", invoiceBody);
  expect(invoice.statusCode).toBe(201);
  expect((await overdue())[1]).toBe(0);
  expect((await overdue())[0]).toBeGreaterThanOrEqual(trip.totalPaise);
  const dashboard = await call(h, owner, "GET", `/v1/dashboard?plant=${tenant.plantId}&date=${today}`);
  expect(dashboard.json().top_overdue).toContainEqual(
    expect.objectContaining({ party_id: party, overdue_days: 0 }),
  );
  const attention = await call(h, owner, "GET", `/v1/attention?plant=${tenant.plantId}`);
  expect(attention.json().items).toContainEqual(
    expect.objectContaining({ entity_id: trip.id, code: "unsigned_slip" }),
  );
  expect(
    (
      await call(h, owner, "POST", `/v1/invoices/${invoice.json().id}/cancel`, {
        reason: "Test cancellation",
      })
    ).statusCode,
  ).toBe(200);
  expect((await overdue())[1]).toBe(trip.totalPaise);
});

it("requires an active recipient of the same plant and returns their name on cash postings", async () => {
  const other = await addMember(h, tenant, { phone: "+919800004484", role: "operator", plantIds: [second] });
  const inactive = await addMember(h, tenant, {
    phone: "+919800004485",
    role: "operator",
    plantIds: [tenant.plantId],
    active: false,
  });
  const transfer = (recipient?: string) =>
    op("cash_transfers", {
      plant_id: tenant.plantId,
      to_user_id: recipient,
      kind: "handover",
      amount_paise: 100,
      device_at: new Date().toISOString(),
    });
  const good = transfer(tenant.ownerUserId);
  const results = await push(h, operator, [transfer(), transfer(other), transfer(inactive), good]);
  expect(results.map((r) => r.code ?? r.status)).toEqual(["validation", "not_found", "not_found", "applied"]);
  const book = await call(h, owner, "GET", `/v1/cashbook?plant=${tenant.plantId}`);
  expect(book.json().postings).toContainEqual(
    expect.objectContaining({ source_id: good.entity_id, recipient_name: "Owner" }),
  );
  const profile = await call(h, operator, "GET", "/v1/me");
  const names = profile.json().plants.find((p: { id: string }) => p.id === tenant.plantId).handoverRecipients;
  expect(names.map((r: { id: string }) => r.id)).toEqual(
    expect.arrayContaining([tenant.ownerUserId, operatorId]),
  );
  expect(names.map((r: { id: string }) => r.id)).not.toContain(other);
  expect(names.map((r: { id: string }) => r.id)).not.toContain(inactive);
});

it("edits a printed trip with one audited, replay-safe reprint and links a diversion", async () => {
  const created = (await call(h, owner, "POST", "/v1/trips", draft())).json();
  const diverted = (await call(h, owner, "POST", "/v1/trips", draft())).json().trip;
  const id = created.trip.id as string;
  const printed = (await call(h, owner, "POST", `/v1/trips/${id}/mark-printed`)).json();
  const edit = op(
    "trips",
    {
      web_edit: { items: [{ id: created.items[0].id, qty_milli: 3000 }] },
    },
    { entity_id: id, base_version: printed.version },
  );
  expect((await push(h, owner, [edit]))[0]).toMatchObject({ status: "applied" });
  expect((await push(h, owner, [{ ...edit, op_id: op("trips", {}).op_id }]))[0]).toMatchObject({
    code: "stale_preview",
  });
  const reprint = op("trips", { print_only: true }, { entity_id: id });
  expect((await push(h, owner, [reprint]))[0]).toMatchObject({ status: "applied" });
  expect((await push(h, owner, [reprint]))[0]).toMatchObject({ status: "duplicate" });
  const [current] = await as(h, tenant, (tx) =>
    tx.select().from(schema.trips).where(eq(schema.trips.id, id)),
  );
  expect(current).toMatchObject({ status: "printed", reprintCount: 1 });
  const audit = await as(h, tenant, (tx) =>
    tx
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.entity, "trips"))),
  );
  expect(audit.filter((r) => r.action === "reprint")).toHaveLength(1);
  expect(audit.find((r) => r.action === "trip.edited")?.flags).toContain("edited_after_print");
  const rejected = await call(h, owner, "POST", `/v1/trips/${id}/reject`, {
    reason: "Returned",
    diverted_trip_id: diverted.id,
  });
  expect(rejected.json().trip).toMatchObject({ status: "rejected", divertedTripId: diverted.id });
});

it("uses the signed-in user's saved language and rejects unknown locales", async () => {
  expect((await call(h, operator, "PUT", "/v1/me/language", { language: "hi" })).statusCode).toBe(200);
  expect((await call(h, operator, "GET", "/v1/me")).json()).toMatchObject({
    user: { id: operatorId, language: "hi" },
  });
  expect((await call(h, owner, "GET", "/v1/me")).json().user.language).toBe("mr");
  expect((await call(h, operator, "PUT", "/v1/me/language", { language: "fr" })).statusCode).toBe(400);
});

it("enforces trip photo proof and returns the plant's stock warning on REST and sync", async () => {
  await updateSettings(h, tenant, second, { photoRequired: { trip: true }, oversell: "warn" });
  // Stock is kept for this material at the second plant: one brass counted, less than each sale.
  await as(h, tenant, (tx) =>
    tx.insert(schema.stockPostings).values({
      id: op("trips", {}).entity_id,
      accountId: tenant.accountId,
      plantId: second,
      materialId: material,
      sourceType: "opening",
      sourceId: material,
      businessDate: businessDateIST(new Date()),
      deltaBrassMilli: 1000,
    }),
  );
  try {
    const blocked = await call(h, owner, "POST", "/v1/trips", draft(second));
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().details.keys).toContain("photo_required");
    const online = { ...draft(second), id: op("trips", {}).entity_id };
    const proof = (plantId: string) =>
      as(h, tenant, (tx) =>
        tx.insert(schema.attachments).values({
          id: op("trips", {}).entity_id,
          accountId: tenant.accountId,
          plantId,
          ownerId: online.id,
          ownerType: "trip",
          status: "uploaded",
          kind: "proof",
          mime: "image/jpeg",
          storageKey: "test-proof.jpg",
          createdBy: tenant.ownerUserId,
          updatedBy: tenant.ownerUserId,
        }),
      );
    await proof(tenant.plantId);
    expect((await call(h, owner, "POST", "/v1/trips", online)).statusCode).toBe(400);
    await proof(second);
    const created = await call(h, owner, "POST", "/v1/trips", online);
    const replay = await call(h, owner, "POST", "/v1/trips", online);
    expect(replay.statusCode).toBe(201);
    expect(replay.json().trip.challanNo).toBe(created.json().trip.challanNo);
    expect(created.statusCode).toBe(201);
    expect(created.json().flags).toContain("oversell_warning");
    const android = await client(h, operator.phone, "android");
    const pending = op("trips", { ...draft(second), challan_no: null });
    expect((await push(h, android, [pending]))[0]).toMatchObject({ status: "rejected", code: "validation" });
    await updateSettings(h, tenant, second, { photoRequired: {} });
    const offline = await push(h, android, [op("trips", { ...draft(second), challan_no: null })]);
    expect(offline[0]).toMatchObject({ status: "applied", flags: ["oversell_warning"] });
  } finally {
    await updateSettings(h, tenant, second, { photoRequired: {}, oversell: "warn" });
  }
});

it("applies the boulder and rejected-load switches to REST and sync", async () => {
  await updateSettings(h, tenant, second, { boulderIntake: false, rejectedLoadTracking: false });
  try {
    const trip = (await call(h, owner, "POST", "/v1/trips", draft(second))).json().trip;
    const reject = { reason: "Wrong site" };
    expect((await call(h, owner, "POST", `/v1/trips/${trip.id}/reject`, reject)).statusCode).toBe(403);
    const supplier = await seedParty(h, tenant, "Boulder Source", { type: "supplier" });
    const expense = op("boulder_entries", {
      plant_id: second,
      supplier_id: supplier,
      billing: "per_ton",
      tons_milli: 2000,
      rate_paise: 500,
      vehicle_reg: "MH12QR1441",
      device_at: new Date().toISOString(),
    });
    const result = await push(h, owner, [
      op("trips", { trip_end: { kind: "reject", ...reject } }, { entity_id: trip.id }),
      expense,
    ]);
    expect(result.map((row) => row.code)).toEqual(["forbidden", "forbidden"]);
    const proof = {
      plant_id: second,
      owner_type: "boulder",
      owner_id: expense.entity_id,
      kind: "proof",
      mime: "image/jpeg",
      bytes: 128,
    };
    expect((await call(h, owner, "POST", "/v1/uploads", proof)).statusCode).toBe(403);
  } finally {
    await updateSettings(h, tenant, second, { boulderIntake: true, rejectedLoadTracking: true });
  }
});
