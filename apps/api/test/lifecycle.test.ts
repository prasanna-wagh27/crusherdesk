import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  MONEY_KEYS,
  minutesAgo,
  noonIST,
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 3: trip lifecycle and online search. Scenario numbers are Tech Doc §21 (calc-posting.md).

let h: Harness;
let T: Tenant;
let P2: string; // a second plant, so day-close and plant-scope cases stay out of each other's way
let owner: Client; // web
let acct: Client; // web, accountant
let opA: Client; // phones, operators with a 2-day window
let opB: Client;
let opHM: Client; // Hide Money
let partnerP1: Client; // partner restricted to plant 1
const ids = { c1: "", m1: "", m2: "", v1: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Lifecycle Co", "+919800000101", "L1");
  P2 = await addPlant(h, T, "L2");
  ids.c1 = await seedParty(h, T, "Patil Builders", { phone: "+919876543210" });
  ids.m1 = await seedMaterial(h, T, "खडी 20mm");
  ids.m2 = await seedMaterial(h, T, "M-Sand", { tonsPerBrassMilli: 4000, defaultRatePaise: 350_000 });
  ids.v1 = await seedVehicle(h, T, "MH12AB1234");
  const both = [T.plantId, P2];
  await addMember(h, T, { phone: "+919800000102", role: "operator", plantIds: both, historyDays: 2 });
  await addMember(h, T, { phone: "+919800000103", role: "operator", plantIds: both, historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800000104",
    role: "operator",
    plantIds: both,
    historyDays: 2,
    hideMoney: true,
  });
  await addMember(h, T, { phone: "+919800000105", role: "accountant", plantIds: both });
  await addMember(h, T, { phone: "+919800000106", role: "partner", plantIds: [T.plantId] });
  owner = await client(h, T.ownerPhone);
  acct = await client(h, "+919800000105");
  opA = await client(h, "+919800000102", "android");
  opB = await client(h, "+919800000103", "android");
  opHM = await client(h, "+919800000104", "android");
  partnerP1 = await client(h, "+919800000106");
});
afterAll(async () => h.close());

const tripPayload = (over: Json = {}) => ({
  plant_id: T.plantId,
  vehicle_reg: "MH12AB1234",
  party_id: ids.c1,
  items: [{ id: newId(), material_id: ids.m1, qty_milli: 3000, rate_paise: 280_000 }],
  pay_mode: "credit",
  device_at: new Date().toISOString(),
  challan_no: null,
  status: "printed",
  ...over,
});
const tripOp = (over: Json = {}, opOver: Json = {}) => op("trips", tripPayload(over), opOver);
const gateCash = (tripId: string, partyId: string, amount: number, over: Json = {}) =>
  op("payments", {
    plant_id: T.plantId,
    party_id: partyId,
    direction: "in",
    method: "cash",
    amount_paise: amount,
    trip_id: tripId,
    device_at: new Date().toISOString(),
    ...over,
  });
const webTrip = (c: Client, over: Json = {}) =>
  call(h, c, "POST", "/v1/trips", {
    plant_id: T.plantId,
    vehicle_reg: "MH12AB1234",
    party_id: ids.c1,
    items: [{ material_id: ids.m1, qty_milli: 1000 }],
    pay_mode: "credit",
    ...over,
  });

const tripRow = (id: string) =>
  as(h, T, async (tx) => (await tx.select().from(schema.trips).where(eq(schema.trips.id, id)))[0]!);
const balance = (partyId: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql`select coalesce(sum(debit_paise - credit_paise), 0) as n from party_postings where party_id = ${partyId} and deleted_at is null`,
    );
    return Number(r.rows[0]!.n);
  });
/** Postings are retired (deleted_at), never removed: only live ones count. */
const livePostings = (table: string) => (table.endsWith("_postings") ? " and deleted_at is null" : "");
const count = (table: string, where: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql.raw(`select count(*) as n from ${table} where (${where})${livePostings(table)}`),
    );
    return Number(r.rows[0]!.n);
  });
const auditFlags = (entity: string, id: string, action?: string) =>
  as(h, T, async (tx) => {
    const rows = await tx
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, entity), eq(schema.auditLog.entityId, id)));
    return rows.filter((r) => !action || r.action === action).flatMap((r) => r.flags ?? []);
  });

describe("1: a new vehicle typed at the gate", () => {
  it("is normalized, created as a master once, linked to the trip and findable online", async () => {
    const res = await webTrip(owner, {
      vehicle_reg: "mh 14-cd 5678",
      vehicle_id: undefined,
      items: [{ material_id: ids.m2, qty_milli: 2000 }],
    });
    expect(res.statusCode).toBe(201);
    const { trip } = res.json();
    expect(trip.vehicleReg).toBe("MH14CD5678");
    const vehicles = await as(h, T, (tx) =>
      tx.select().from(schema.vehicles).where(eq(schema.vehicles.regNo, "MH14CD5678")),
    );
    expect(vehicles).toHaveLength(1);
    expect(vehicles[0]).toMatchObject({ id: trip.vehicleId, ownerType: "customer", regNo: "MH14CD5678" });
    expect(await auditFlags("vehicles", vehicles[0]!.id, "create")).toEqual(["created_inline"]);

    // The same plate typed differently reuses the master; no second row.
    const again = await webTrip(owner, {
      vehicle_reg: "MH 14 CD 5678",
      items: [{ material_id: ids.m2, qty_milli: 2000 }],
    });
    expect(again.json().trip.vehicleId).toBe(vehicles[0]!.id);
    expect(await count("vehicles", "reg_no = 'MH14CD5678'")).toBe(1);

    const found = await call(h, owner, "GET", "/v1/masters/vehicles?q=mh14%20cd");
    expect(found.json().rows.map((v: Json) => v.regNo)).toEqual(["MH14CD5678"]);
  });

  it("an offline device that only sends the typed plate gets the same master", async () => {
    const [r] = await push(h, opA, [tripOp({ vehicle_reg: "ka 01 zz 9999" })]);
    expect(r!.status).toBe("applied");
    expect(await count("vehicles", "reg_no = 'KA01ZZ9999'")).toBe(1);
  });

  it("uses the offline ownership choice once and never reclassifies an existing plate", async () => {
    for (const vehicle_owner of ["own", "customer"]) {
      const [result] = await push(h, opA, [tripOp({ vehicle_reg: "MH 12 ZZ 8123", vehicle_owner })]);
      expect(result!.status).toBe("applied");
      expect(await count("vehicles", "reg_no = 'MH12ZZ8123' AND owner_type = 'own'")).toBe(1);
    }
  });

  it("an edit never mints a vehicle", async () => {
    const create = tripOp({ vehicle_reg: "MH12AB1234" });
    const [c] = await push(h, opA, [create]);
    await push(h, opA, [
      {
        ...create,
        op_id: newId(),
        base_version: c!.version,
        payload: { ...create.payload, vehicle_reg: "MH99XX0000" },
      },
    ]);
    expect(await count("vehicles", "reg_no = 'MH99XX0000'")).toBe(0);
  });
});

describe("customer's own vehicle", () => {
  it("saves a trip with no vehicle number, online and offline; one without either is refused", async () => {
    const vehicles = await count("vehicles", "true");
    const res = await webTrip(owner, { vehicle_reg: undefined, customer_vehicle: true });
    expect(res.statusCode).toBe(201);
    expect(res.json().trip).toMatchObject({ vehicleReg: null, vehicleId: null });
    const own = tripOp({ vehicle_reg: undefined, customer_vehicle: true });
    const [r] = await push(h, opA, [own]);
    expect(r!.status).toBe("applied");
    expect((await tripRow(own.entity_id))!.vehicleReg).toBeNull();
    expect(await count("vehicles", "true")).toBe(vehicles);
    expect((await webTrip(owner, { vehicle_reg: undefined })).statusCode).toBe(400);
  });
});

describe("17: duplicate trip warning (same vehicle + customer + material within 20 min)", () => {
  const plate = (n: number) => `MH20DU${String(n).padStart(4, "0")}`;
  const web = (reg: string, atMinutesAgo: number, material = ids.m1) =>
    webTrip(owner, {
      vehicle_reg: reg,
      device_at: minutesAgo(atMinutesAgo),
      items: [{ material_id: material, qty_milli: 1000 }],
    });
  const flags = (r: { json: () => Json }) =>
    (r.json().flags as string[]).filter((f) => f === "duplicate_trip_warning");

  it("saves the second trip and flags it; the flag is in the audit log", async () => {
    expect(flags(await web(plate(1), 30))).toEqual([]);
    const second = await web(plate(1), 25);
    expect(second.statusCode).toBe(201);
    expect(flags(second)).toEqual(["duplicate_trip_warning"]);
    expect(await auditFlags("trips", second.json().trip.id)).toContain("duplicate_trip_warning");
  });

  it("the window is 20 minutes either side: 19 minutes apart is flagged, 21 is not", async () => {
    await web(plate(3), 100);
    expect(flags(await web(plate(3), 81))).toEqual(["duplicate_trip_warning"]);
    await web(plate(4), 100);
    expect(flags(await web(plate(4), 79))).toEqual([]);
  });

  it("different material, different customer or a cancelled first trip: no warning", async () => {
    await web(plate(5), 10);
    expect(flags(await web(plate(5), 9, ids.m2))).toEqual([]);
    const other = await seedParty(h, T, "Other Customer");
    expect(
      flags(await webTrip(owner, { vehicle_reg: plate(5), party_id: other, device_at: minutesAgo(8) })),
    ).toEqual([]);

    const first = await web(plate(6), 10);
    const cancel = await call(h, owner, "POST", `/v1/trips/${first.json().trip.id}/cancel`, {
      reason: "wrong truck",
    });
    expect(cancel.statusCode).toBe(200);
    expect(flags(await web(plate(6), 9))).toEqual([]);
  });

  it("offline pushes are flagged too, and an edit of the same trip does not flag itself", async () => {
    const first = tripOp({ vehicle_reg: plate(7), device_at: minutesAgo(15) });
    const second = tripOp({ vehicle_reg: plate(7), device_at: minutesAgo(10) });
    const [a, b] = await push(h, opA, [first, second]);
    expect(await auditFlags("trips", first.entity_id)).not.toContain("duplicate_trip_warning");
    expect(await auditFlags("trips", second.entity_id)).toContain("duplicate_trip_warning");
    await push(h, opA, [
      { ...first, op_id: newId(), base_version: a!.version, payload: { ...first.payload, status: "signed" } },
    ]);
    expect(await auditFlags("trips", first.entity_id, "update")).not.toContain("duplicate_trip_warning");
    expect(b!.status).toBe("applied");
  });
});

describe("13: edit after print", () => {
  it("creator edits before day close: saved, flagged edited_after_print; reprint is counted; others are refused; a counted day stays editable", async () => {
    const create = tripOp({ plant_id: P2, status: "printed" });
    const [c] = await push(h, opA, [create]);
    expect(c!.status).toBe("applied");
    const edit = (client: Client, payload: Json, version = c!.version) =>
      push(h, client, [
        {
          ...create,
          op_id: newId(),
          base_version: version,
          payload: { ...create.payload, plant_id: P2, ...payload },
        },
      ]);

    const [ok] = await edit(opA, {
      items: [{ ...(create.payload.items as Json[])[0], qty_milli: 3500 }],
      reprint_count: 1,
    });
    expect(ok!.status).toBe("applied");
    expect(await auditFlags("trips", create.entity_id, "update")).toContain("edited_after_print");
    expect(await auditFlags("trips", create.entity_id, "reprint")).toEqual([]); // action recorded, no flags
    const row = await tripRow(create.entity_id);
    expect(row.reprintCount).toBe(1); // the slip is stamped DUPLICATE from now on
    expect(row.totalPaise).toBe(980_000); // 3.5 brass × ₹2,800

    // a stale reprint count never lowers it
    await edit(opA, { reprint_count: 0 }, ok!.version);
    expect((await tripRow(create.entity_id)).reprintCount).toBe(1);

    // another operator of the plant may correct it too (trips are entered across phones and shifts,
    // decision 4); an accountant enters no trips and may not
    const [other] = await edit(acct, { reprint_count: 1 }, ok!.version);
    expect(other).toMatchObject({ status: "rejected", code: "forbidden" });
    const [colleague] = await edit(opB, { reprint_count: 1 }, ok!.version);
    expect(colleague).toMatchObject({ status: "applied" });

    // the owner counts the day; the creator can still correct the trip (count only, no lock)
    const close = await call(h, owner, "POST", "/v1/day-closings", { plant_id: P2, counted_cash_paise: 0 });
    expect(close.statusCode).toBe(201);
    const [late] = await edit(opA, { reprint_count: 2 }, ok!.version);
    expect(late).toMatchObject({ status: "applied" });
  });
});

describe("14: load rejected", () => {
  it("status rejected with reason, postings removed, number kept, gate payment stays as advance, diversion linked", async () => {
    const c = await seedParty(h, T, "Rejecting Customer");
    const d = await seedParty(h, T, "Diverted-To Customer");
    const t1 = tripOp({ party_id: c, pay_mode: "partial", paid_now_paise: 100_000 });
    const t2 = tripOp({ party_id: d });
    const pay = gateCash(t1.entity_id, c, 100_000);
    const results = await push(h, opA, [t1, pay, t2]);
    expect(results.map((r) => r.status)).toEqual(["applied", "applied", "applied"]);
    expect(await balance(c)).toBe(840_000 - 100_000);
    const before = await tripRow(t1.entity_id);

    expect((await call(h, owner, "POST", `/v1/trips/${t1.entity_id}/reject`, {})).statusCode).toBe(400); // reason required
    const res = await call(h, owner, "POST", `/v1/trips/${t1.entity_id}/reject`, {
      reason: "customer site closed",
      diverted_trip_id: t2.entity_id,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().gate_payment_ids).toEqual([pay.entity_id]);
    expect(res.json().trip).toMatchObject({
      status: "rejected",
      rejectedReason: "customer site closed",
      challanNo: before.challanNo,
      divertedTripId: t2.entity_id,
      divertedPartyId: d,
    });
    expect(await count("party_postings", `source_type = 'trip' and source_id = '${t1.entity_id}'`)).toBe(0);
    expect(await count("stock_postings", `source_type = 'sold' and source_id = '${t1.entity_id}'`)).toBe(0);
    // the gate cash is still credited: the customer has an advance until it is refunded
    expect(await balance(c)).toBe(-100_000);
    expect(await count("cash_postings", `source_id = '${pay.entity_id}'`)).toBe(1);

    const again = await call(h, owner, "POST", `/v1/trips/${t1.entity_id}/reject`, { reason: "again" });
    expect(again.json().code).toBe("locked");
    // a diversion to the same trip, or to nowhere, is refused
    const t3 = tripOp({ party_id: d });
    await push(h, opA, [t3]);
    const self = await call(h, owner, "POST", `/v1/trips/${t3.entity_id}/reject`, {
      reason: "x",
      diverted_trip_id: t3.entity_id,
    });
    expect(self.json().code).toBe("validation");
    const nowhere = await call(h, owner, "POST", `/v1/trips/${t3.entity_id}/reject`, {
      reason: "x",
      diverted_trip_id: newId(),
    });
    expect(nowhere.json().code).toBe("not_found");
  });
});

describe("15: cancel", () => {
  it("needs a reason, keeps the number, removes postings; the gate payment stays as advance until a refund is recorded", async () => {
    const c = await seedParty(h, T, "Cancelling Customer");
    const t = tripOp({ party_id: c, pay_mode: "partial", paid_now_paise: 200_000 });
    const pay = gateCash(t.entity_id, c, 200_000);
    await push(h, opA, [t, pay]);
    const before = await tripRow(t.entity_id);

    expect((await call(h, opA, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "  " })).statusCode).toBe(
      400,
    );
    const stranger = await call(h, acct, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "not mine" });
    expect(stranger.json().code).toBe("forbidden"); // no trip rights (any operator of the plant may)
    const res = await call(h, opA, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "wrong customer" });
    expect(res.statusCode).toBe(200);
    expect(res.json().trip).toMatchObject({
      status: "cancelled",
      cancelledReason: "wrong customer",
      challanNo: before.challanNo,
    });
    expect(await count("party_postings", `source_type = 'trip' and source_id = '${t.entity_id}'`)).toBe(0);
    expect(await count("stock_postings", `source_type = 'sold' and source_id = '${t.entity_id}'`)).toBe(0);
    expect(await balance(c)).toBe(-200_000); // advance
    expect(
      (await call(h, opA, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "twice" })).json().code,
    ).toBe("locked");

    // the refund is an ordinary payment out; it nets the advance to zero and the drawer too
    const refund = op("payments", {
      plant_id: T.plantId,
      party_id: c,
      direction: "out",
      method: "cash",
      amount_paise: 200_000,
      device_at: new Date().toISOString(),
    });
    expect((await push(h, owner, [refund]))[0]!.status).toBe("applied");
    expect(await balance(c)).toBe(0);
    expect(await auditFlags("trips", t.entity_id, "cancel")).toEqual([]);
    expect(await count("audit_log", `entity_id = '${t.entity_id}' and action = 'cancel'`)).toBe(1);
  });

  it("a billed trip is locked", async () => {
    const t = tripOp();
    await push(h, opA, [t]);
    await as(h, T, (tx) =>
      tx.execute(sql`update trips set status = 'billed', invoice_id = ${newId()} where id = ${t.entity_id}`),
    );
    expect(
      (await call(h, owner, "POST", `/v1/trips/${t.entity_id}/cancel`, { reason: "late" })).json().code,
    ).toBe("locked");
  });
});

describe("16: unsigned slip back after 5 days", () => {
  it("lookup by challan no. finds it beyond the operator's 2-day window; sign with photo; then it is no longer unsigned", async () => {
    const old = tripOp({ device_at: noonIST(5) });
    const [r] = await push(h, opA, [old]);
    const challanNo = r!.assigned.challan_no as string;

    // outside the operator's window: not in the online list …
    const list = await call(h, opA, "GET", `/v1/trips?challan_no=${challanNo}`);
    expect(list.json().trips).toEqual([]);
    // … but the lookup reaches it, with minimal fields and no money
    const found = await call(h, opA, "GET", `/v1/trips/lookup?challan_no=${challanNo.toLowerCase()}`);
    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual({
      id: old.entity_id,
      challan_no: challanNo,
      plant_id: T.plantId,
      business_date: noonIST(5).slice(0, 10),
      status: "printed",
      vehicle_reg: "MH12AB1234",
      party_name: "Patil Builders",
      site_name: null,
      items: [{ material_name: "खडी 20mm", qty_milli: 3000, unit: "brass" }],
    });

    const photo = newId();
    const signed = await call(h, opA, "POST", `/v1/trips/${old.entity_id}/sign`, {
      photo_attachment_id: photo,
    });
    expect(signed.statusCode).toBe(200);
    expect(signed.json()).toMatchObject({
      status: "signed",
      signedBy: expect.any(String),
      signedPhotoId: photo,
    });
    const again = await call(h, opB, "POST", `/v1/trips/${old.entity_id}/sign`, {});
    expect(again.json().signedPhotoId).toBe(photo); // second sign changes nothing
    expect(await count("audit_log", `entity_id = '${old.entity_id}' and action = 'sign'`)).toBe(1);

    expect((await call(h, opA, "GET", `/v1/trips/lookup?challan_no=${challanNo}`)).json().code).toBe(
      "not_found",
    );
    // outside the window the operator still cannot edit it
    const edit = await push(h, opA, [
      { ...old, op_id: newId(), base_version: 3, payload: { ...old.payload, status: "printed" } },
    ]);
    expect(edit[0]).toMatchObject({ status: "rejected", code: "locked" });
  });

  it("a billed trip can still be signed and stays billed; cancelled and rejected cannot; accountants cannot sign", async () => {
    const billed = tripOp();
    const gone = tripOp();
    await push(h, opA, [billed, gone]);
    await as(h, T, (tx) =>
      tx.execute(sql`update trips set status = 'billed' where id = ${billed.entity_id}`),
    );
    expect((await call(h, opA, "POST", `/v1/trips/${billed.entity_id}/sign`, {})).json().status).toBe(
      "billed",
    );
    await call(h, owner, "POST", `/v1/trips/${gone.entity_id}/cancel`, { reason: "x" });
    expect((await call(h, opA, "POST", `/v1/trips/${gone.entity_id}/sign`, {})).json().code).toBe("locked");
    expect((await call(h, acct, "POST", `/v1/trips/${billed.entity_id}/sign`, {})).json().code).toBe(
      "forbidden",
    );
  });

  it("lookup: unknown number and another plant's trip are 404", async () => {
    expect((await call(h, opA, "GET", "/v1/trips/lookup?challan_no=NOPE-000-000001")).statusCode).toBe(404);
    const t = tripOp();
    const [r] = await push(h, opA, [t]);
    await as(h, T, (tx) =>
      tx.execute(
        sql`update memberships set plant_ids = ${`{${P2}}`}::uuid[] where user_id = (select user_id from devices where id = ${opB.deviceId})`,
      ),
    );
    const res = await call(h, opB, "GET", `/v1/trips/lookup?challan_no=${r!.assigned.challan_no}`);
    expect(res.statusCode).toBe(404);
    await as(h, T, (tx) =>
      tx.execute(
        sql`update memberships set plant_ids = ${`{${T.plantId},${P2}}`}::uuid[] where user_id = (select user_id from devices where id = ${opB.deviceId})`,
      ),
    );
  });
});

describe("GET /v1/trips: online search", () => {
  it("filters by challan no, party, status and dates; paging; owner reaches any age", async () => {
    const c = await seedParty(h, T, "Search Customer");
    const oldOp = tripOp({ party_id: c, device_at: noonIST(40) });
    const newOp = tripOp({ party_id: c, status: "signed", vehicle_reg: "MH31SE0001" });
    const [o, n] = await push(h, opA, [oldOp, newOp]);

    const all = await call(h, owner, "GET", `/v1/trips?party=${c}`);
    expect(all.statusCode).toBe(200);
    expect(all.json().trips.map((t: Json) => t.id)).toEqual([newOp.entity_id, oldOp.entity_id]); // newest first
    expect(all.json().trips[0].items).toHaveLength(1);
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&limit=1`)).json()).toMatchObject({
      has_more: true,
    });
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&limit=1&offset=1`)).json().trips[0].id).toBe(
      oldOp.entity_id,
    );
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&status=signed`)).json().trips).toHaveLength(1);
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&vehicle=mh 31 se`)).json().trips).toHaveLength(
      1,
    );
    const cn = (o!.assigned.challan_no as string).slice(-6);
    expect(
      (await call(h, owner, "GET", `/v1/trips?party=${c}&challan_no=${cn}`))
        .json()
        .trips.map((t: Json) => t.id),
    ).toContain(oldOp.entity_id);
    const to = noonIST(30).slice(0, 10);
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&to=${to}`)).json().trips).toHaveLength(1);
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}&from=${to}`)).json().trips).toHaveLength(1);
    // operators stop at their 2-day window
    expect((await call(h, opA, "GET", `/v1/trips?party=${c}`)).json().trips.map((t: Json) => t.id)).toEqual([
      newOp.entity_id,
    ]);
    expect(n!.status).toBe("applied");
    // the trip using a royalty pass
    expect((await call(h, owner, "GET", `/v1/trips?royalty_pass_id=${newId()}`)).json().trips).toEqual([]);
  });
});

describe("GET /v1/masters/:entity: online master search", () => {
  it("searches vehicles, parties (name, phone, type), sites, materials, rates and freight rates; honours limit", async () => {
    const transporter = await seedParty(h, T, "Shinde Transport", { type: "transporter" });
    const siteId = newId();
    await as(h, T, async (tx) => {
      await tx
        .insert(schema.partySites)
        .values({ id: siteId, accountId: T.accountId, partyId: ids.c1, name: "Hinjewadi Phase 2" });
      await tx.insert(schema.rates).values({
        id: newId(),
        accountId: T.accountId,
        materialId: ids.m1,
        partyId: ids.c1,
        ratePaise: 270_000,
        effectiveFrom: "2026-01-01",
      });
      await tx.insert(schema.freightRates).values({
        id: newId(),
        accountId: T.accountId,
        transporterId: transporter,
        basis: "per_trip",
        amountPaise: 150_000,
        effectiveFrom: "2026-01-01",
      });
    });
    const get = async (path: string) =>
      (await call(h, owner, "GET", `/v1/masters/${path}`)).json().rows as Json[];

    expect((await get("vehicles?q=12ab")).map((v) => v.regNo)).toContain("MH12AB1234");
    expect((await get("parties?q=patil")).map((p) => p.id)).toEqual([ids.c1]);
    expect((await get("parties?q=98765")).map((p) => p.id)).toEqual([ids.c1]); // by phone digits
    expect((await get("parties?type=transporter")).map((p) => p.id)).toEqual([transporter]);
    expect((await get(`party_sites?party_id=${ids.c1}&q=hinje`)).map((s) => s.id)).toEqual([siteId]);
    expect((await get("materials?q=sand")).map((m) => m.id)).toEqual([ids.m2]);
    expect((await get(`rates?material_id=${ids.m1}&party_id=${ids.c1}`)).map((r) => r.ratePaise)).toEqual([
      270_000,
    ]);
    expect((await get(`freight_rates?transporter_id=${transporter}`)).map((r) => r.amountPaise)).toEqual([
      150_000,
    ]);
    expect(await get("parties?limit=2")).toHaveLength(2);
    expect((await call(h, owner, "GET", "/v1/masters/trips")).statusCode).toBe(400);
    expect((await call(h, owner, "GET", "/v1/masters/vehicles?q=%25")).json().rows).toEqual([]); // % is literal
  });

  it("plant-specific materials only reach members of that plant", async () => {
    const onlyP2 = await seedMaterial(h, T, "P2 Dust", { plantId: P2 });
    const names = async (c: Client) =>
      (await call(h, c, "GET", "/v1/masters/materials?q=dust")).json().rows.map((m: Json) => m.id);
    expect(await names(owner)).toEqual([onlyP2]);
    expect(await names(partnerP1)).toEqual([]);
  });
});

describe("51: Hide Money member calling the API directly", () => {
  it("no money field on trip search, masters or lifecycle responses; rate cards are refused", async () => {
    const mine = tripOp({ pay_mode: "partial", paid_now_paise: 50_000 });
    await push(h, opHM, [
      {
        ...mine,
        payload: { ...mine.payload, items: [{ id: newId(), material_id: ids.m1, qty_milli: 3000 }] },
      },
    ]);
    await push(h, opA, [tripOp()]);

    const list = await call(h, opHM, "GET", "/v1/trips");
    expect(list.statusCode).toBe(200);
    const leaked = (o: unknown): string[] => MONEY_KEYS.filter((k) => JSON.stringify(o).includes(`"${k}"`));
    const others = list.json().trips.filter((t: Json) => t.id !== mine.entity_id);
    expect(others.length).toBeGreaterThan(0);
    expect(leaked(others)).toEqual([]);
    expect(others.every((t: Json) => !("paidNowPaise" in t))).toBe(true);
    const own = list.json().trips.find((t: Json) => t.id === mine.entity_id);
    expect(leaked(own)).toEqual([]);
    expect(own.paidNowPaise).toBe(50_000); // the one amount he typed

    const materials = await call(h, opHM, "GET", "/v1/masters/materials");
    expect(materials.statusCode).toBe(200);
    expect(leaked(materials.json())).toEqual([]);
    expect(leaked((await call(h, opHM, "GET", "/v1/masters/parties")).json())).toEqual([]);
    for (const e of ["rates", "freight_rates"]) {
      const r = await call(h, opHM, "GET", `/v1/masters/${e}`);
      expect(r.json()).toMatchObject({ code: "forbidden", details: { reason: "hide_money" } });
    }
    expect(
      leaked((await call(h, opHM, "POST", `/v1/trips/${mine.entity_id}/cancel`, { reason: "oops" })).json()),
    ).toEqual([]);
  });
});

describe("tenancy: another account's ids are 404 on every new endpoint", () => {
  it("sign, cancel, reject, lookup, ledger and list never reach account B", async () => {
    const B = await createTenant(h, "Other Co", "+919800000191", "B1");
    const bc = await seedParty(h, B, "B Customer");
    const bm = await seedMaterial(h, B, "B Stone");
    await seedVehicle(h, B, "MH01BB0001");
    const bOwner = await client(h, B.ownerPhone);
    const made = await call(h, bOwner, "POST", "/v1/trips", {
      plant_id: B.plantId,
      vehicle_reg: "MH01BB0001",
      party_id: bc,
      items: [{ material_id: bm, qty_milli: 1000 }],
      pay_mode: "credit",
    });
    expect(made.statusCode).toBe(201);
    const { id, challanNo } = made.json().trip;

    for (const [method, url, body] of [
      ["POST", `/v1/trips/${id}/sign`, {}],
      ["POST", `/v1/trips/${id}/cancel`, { reason: "x" }],
      ["POST", `/v1/trips/${id}/reject`, { reason: "x" }],
      ["GET", `/v1/trips/lookup?challan_no=${challanNo}`, undefined],
      ["GET", `/v1/parties/${bc}/ledger`, undefined],
    ] as const) {
      const res = await call(h, owner, method, url, body);
      expect([url, res.statusCode]).toEqual([url, 404]);
    }
    expect((await call(h, owner, "GET", `/v1/trips?party=${bc}`)).json().trips).toEqual([]);
    expect((await call(h, owner, "GET", "/v1/masters/materials?q=B%20Stone")).json().rows).toEqual([]);
    expect((await call(h, owner, "GET", `/v1/cashbook?plant=${B.plantId}`)).statusCode).toBe(403);
    // and B's trip is untouched
    expect(
      (await as(h, B, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, id))))[0]!.status,
    ).toBe("entered");
  });
});

it("records print-only sync once per operation without repricing or undoing a signature", async () => {
  const created = await webTrip(owner);
  expect(created.statusCode).toBe(201);
  const id = created.json().trip.id as string;
  const original = await tripRow(id);
  const first = op("trips", { print_only: true }, { entity_id: id });
  expect((await push(h, opA, [first]))[0]).toMatchObject({ status: "applied" });
  const signed = await call(h, opA, "POST", `/v1/trips/${id}/sign`, {});
  expect(signed.statusCode).toBe(200);
  const next = op("trips", { print_only: true }, { entity_id: id });
  expect((await push(h, opA, [next]))[0]).toMatchObject({ status: "applied" });
  expect((await push(h, opA, [next]))[0]).toMatchObject({ status: "duplicate" });
  expect(await tripRow(id)).toMatchObject({
    status: "signed",
    reprintCount: 1,
    totalPaise: original.totalPaise,
  });
  expect(await count("audit_log", `entity_id = '${id}' and action = 'reprint'`)).toBe(1);
});
