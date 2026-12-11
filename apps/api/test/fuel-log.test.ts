import { caSheets, schema } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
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
  noonIST,
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// Fuel & Boulder spec v1.5, Slice 2 (feat/diesel-log): the §8 acceptance checks for the diesel log:
// postings, Hide Money, the photo rule, hired-vehicle de-duplication, machinery, km/L and L/hr
// figures, Needs Attention, dashboard = report, the CA Diesel sheet and old diesel expenses.

let h: Harness;
let T: Tenant;
let owner: Client; // web, REST
let partnerNo: Client; // partner without machinery.manage
let partnerYes: Client; // partner the owner allowed to maintain machinery
let op1: Client; // android phone
let op2: Client; // a second android phone
let opHM: Client; // Hide Money android phone
let acct: Client;
let P1: string;
let P2: string;
let P3: string;
const ids = { pump: "", pump2: "", truck: "", truck2: "", cust: "", stone: "", loader: "", dg: "" };
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Diesel Co", "+919820003001", "D1");
  P1 = T.plantId;
  P2 = await addPlant(h, T, "D2");
  P3 = await addPlant(h, T, "D3");
  const all = [P1, P2, P3];
  await addMember(h, T, { phone: "+919820003002", role: "operator", plantIds: all });
  await addMember(h, T, { phone: "+919820003003", role: "operator", plantIds: all });
  await addMember(h, T, { phone: "+919820003004", role: "operator", plantIds: all, hideMoney: true });
  await addMember(h, T, { phone: "+919820003005", role: "accountant", plantIds: all });
  await addMember(h, T, { phone: "+919820003006", role: "partner", plantIds: all });
  await addMember(h, T, {
    phone: "+919820003007",
    role: "partner",
    plantIds: all,
    permissions: { "machinery.manage": true },
  });
  ids.pump = await seedParty(h, T, "Highway Pump", { type: "supplier" });
  ids.pump2 = await seedParty(h, T, "Village Pump", { type: "supplier" });
  ids.cust = await seedParty(h, T, "Diesel Customer");
  ids.stone = await seedMaterial(h, T, "Stone");
  ids.truck = await seedVehicle(h, T, "MH12FU0001");
  ids.truck2 = await seedVehicle(h, T, "MH12FU0002");
  owner = await client(h, T.ownerPhone);
  op1 = await client(h, "+919820003002", "android");
  op2 = await client(h, "+919820003003", "android");
  opHM = await client(h, "+919820003004", "android");
  acct = await client(h, "+919820003005");
  partnerNo = await client(h, "+919820003006");
  partnerYes = await client(h, "+919820003007");
  const loader = await call(h, owner, "POST", "/v1/machinery", { name: "JCB 3DX", category: "loader" });
  expect(loader.statusCode, loader.body).toBe(201);
  ids.loader = loader.json().id;
  const dg = await call(h, owner, "POST", "/v1/machinery", {
    name: "DG 125",
    category: "dg_set",
    plant_id: P1,
  });
  ids.dg = dg.json().id;
});
afterAll(async () => h.close());

/** A plant added after the members were: give every member of the company access to it. */
const newPlant = async (code: string) => {
  const id = await addPlant(h, T, code);
  await as(h, T, (tx) =>
    tx.execute(
      sql`update memberships set plant_ids = array_append(plant_ids, ${id}::uuid) where not (${id}::uuid = any(plant_ids))`,
    ),
  );
  return id;
};
const first = async (c: Client, o: object) => (await push(h, c, [o]))[0]!;
/** A diesel entry op: a truck by default, `at` is the device time (noon IST some days ago). */
const fuel = (over: Json = {}, opOver: Json = {}) =>
  op(
    "fuel_entries",
    {
      plant_id: P1,
      vehicle_id: ids.truck,
      litres_milli: 50_000,
      device_at: new Date().toISOString(),
      ...over,
    },
    opOver,
  );
const row = async (id: string) =>
  (await as(h, T, (tx) => tx.select().from(schema.fuelEntries).where(eq(schema.fuelEntries.id, id))))[0]!;
/** Sum of live posting rows of one diesel entry. */
const posted = (table: "party_postings" | "cash_postings", id: string, col: string, extra = "true") =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql.raw(
        `select coalesce(sum(${col}), 0) as n from ${table} where source_type = 'fuel' and source_id = '${id}' and deleted_at is null and ${extra}`,
      ),
    );
    return Number(r.rows[0]!.n);
  });
const postingRows = (table: "party_postings" | "cash_postings", id: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ deleted_at: Date | null }>(
      sql.raw(`select deleted_at from ${table} where source_type = 'fuel' and source_id = '${id}'`),
    );
    return r.rows;
  });
const pull = async (c: Client) =>
  (await call(h, c, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows as Record<string, Json[]>;
const book = async (plant: string, date = today) =>
  (await call(h, owner, "GET", `/v1/cashbook?plant=${plant}&date=${date}`)).json();
const ledger = async (party: string) => (await call(h, owner, "GET", `/v1/parties/${party}/ledger`)).json();

describe("postings (spec §4.2)", () => {
  it("cash: −amount in the cash book; UPI, none and no amount post nothing; credit credits the pump", async () => {
    const cash = fuel({ amount_paise: 500_000, pay_method: "cash" });
    expect(await first(op1, cash)).toMatchObject({ status: "applied", version: 1 });
    expect(await posted("cash_postings", cash.entity_id, "amount_paise")).toBe(-500_000);
    expect(await posted("party_postings", cash.entity_id, "credit_paise")).toBe(0);

    const upi = fuel({ amount_paise: 300_000, pay_method: "upi" });
    await first(op1, upi);
    const none = fuel({}); // own diesel: no amount, no payment
    await first(op1, none);
    for (const e of [upi, none]) {
      expect(await postingRows("cash_postings", e.entity_id)).toHaveLength(0);
      expect(await postingRows("party_postings", e.entity_id)).toHaveLength(0);
    }

    const credit = fuel({ amount_paise: 800_000, pay_method: "credit", supplier_id: ids.pump });
    await first(op1, credit);
    expect(await posted("party_postings", credit.entity_id, "credit_paise", `party_id = '${ids.pump}'`)).toBe(
      800_000,
    );
    expect(await posted("cash_postings", credit.entity_id, "amount_paise")).toBe(0);
    // never through `payments`: it stays the only payment posting source
    expect(
      await as(h, T, async (tx) =>
        Number(
          (
            await tx.execute<{ n: string }>(
              sql`select count(*) as n from payments where party_id = ${ids.pump}`,
            )
          ).rows[0]!.n,
        ),
      ),
    ).toBe(0);
  });

  it("edit re-derives both postings from the new values; the old rows are soft-deleted", async () => {
    const e = fuel({ amount_paise: 400_000, pay_method: "cash" });
    await first(op1, e);
    const edit = (over: Json) => ({
      ...e,
      op_id: newId(),
      base_version: 1,
      payload: { ...e.payload, ...over },
    });
    // cash → credit at the pump, bigger amount
    expect(
      await first(op1, edit({ amount_paise: 450_000, pay_method: "credit", supplier_id: ids.pump2 })),
    ).toMatchObject({ status: "applied", version: 2 });
    expect(await posted("cash_postings", e.entity_id, "amount_paise")).toBe(0);
    expect(await posted("party_postings", e.entity_id, "credit_paise", `party_id = '${ids.pump2}'`)).toBe(
      450_000,
    );
    expect((await postingRows("cash_postings", e.entity_id)).every((r) => r.deleted_at !== null)).toBe(true);
    // credit → UPI: no ledger entry any more
    await first(op1, { ...edit({ amount_paise: 450_000, pay_method: "upi" }), base_version: 2 });
    expect(await posted("party_postings", e.entity_id, "credit_paise")).toBe(0);
    // UPI → cash again with a new amount
    await first(op1, { ...edit({ amount_paise: 120_000, pay_method: "cash" }), base_version: 3 });
    expect(await posted("cash_postings", e.entity_id, "amount_paise")).toBe(-120_000);
  });

  it("cancel keeps the entry and the reason and reverses the postings; delete and restore follow the bin", async () => {
    const e = fuel({ amount_paise: 250_000, pay_method: "cash" });
    await first(op1, e);
    const cancelled = await call(h, owner, "POST", `/v1/fuel/entries/${e.entity_id}/cancel`, {
      reason: "wrong truck",
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(await row(e.entity_id)).toMatchObject({ status: "cancelled", cancelledReason: "wrong truck" });
    expect(await posted("cash_postings", e.entity_id, "amount_paise")).toBe(0);
    expect((await postingRows("cash_postings", e.entity_id)).every((r) => r.deleted_at !== null)).toBe(true);
    // a cancelled entry cannot be edited
    expect(
      (await call(h, owner, "PATCH", `/v1/fuel/entries/${e.entity_id}`, { litres_milli: 1000 })).statusCode,
    ).toBe(409);

    const d = fuel({ amount_paise: 90_000, pay_method: "credit", supplier_id: ids.pump });
    await first(op1, d);
    expect(
      await first(owner, { ...d, op_id: newId(), action: "delete", payload: {}, base_version: null }),
    ).toMatchObject({ status: "applied" });
    expect(await posted("party_postings", d.entity_id, "credit_paise")).toBe(0);
    expect(
      await first(owner, { ...d, op_id: newId(), action: "restore", payload: {}, base_version: null }),
    ).toMatchObject({ status: "applied" });
    expect(await posted("party_postings", d.entity_id, "credit_paise")).toBe(90_000);
  });

  it("cash diesel lowers Cash in Hand, UPI does not and shows under Bank/UPI; credit raises the pump's balance", async () => {
    const plant = P3;
    const before = (await book(plant)).cash_in_hand_paise;
    const pumpBefore = (await ledger(ids.pump2)).closing_paise;
    const fills = [
      fuel({ plant_id: plant, amount_paise: 600_000, pay_method: "cash" }),
      fuel({ plant_id: plant, amount_paise: 350_000, pay_method: "upi" }),
      fuel({ plant_id: plant, amount_paise: 700_000, pay_method: "credit", supplier_id: ids.pump2 }),
      fuel({ plant_id: plant }),
    ];
    for (const f of fills) expect(await first(op1, f)).toMatchObject({ status: "applied" });
    const after = await book(plant);
    expect(after.cash_in_hand_paise).toBe(before - 600_000);
    expect(after.postings.find((p: Json) => p.source_type === "fuel")).toMatchObject({
      amount_paise: -600_000,
      category: "diesel",
    });
    expect(after.non_cash_fuel).toEqual([expect.objectContaining({ method: "upi", amount_paise: 350_000 })]);
    const pump = await ledger(ids.pump2);
    expect(pump.closing_paise).toBe(pumpBefore - 700_000); // balance = debit − credit: we owe the pump more
  });
});

describe("hired vehicle de-duplication and the entry rules (spec §4.1, §4.4)", () => {
  it("MH 12 AB 1234 and MH12AB1234 land on one vehicle the server created as hired", async () => {
    const a = fuel({ vehicle_id: undefined, vehicle_reg: "MH 12 AB 1234" });
    const b = fuel({ vehicle_id: undefined, vehicle_reg: "mh12-ab-1234" });
    expect(await first(op1, a)).toMatchObject({ status: "applied" });
    expect(await first(op2, b)).toMatchObject({ status: "applied" });
    const [ra, rb] = [await row(a.entity_id), await row(b.entity_id)];
    expect(ra.vehicleId).toBeTruthy();
    expect(ra.vehicleId).toBe(rb.vehicleId);
    expect(ra.vehicleReg).toBe("MH12AB1234");
    const v = await as(h, T, (tx) =>
      tx.select().from(schema.vehicles).where(eq(schema.vehicles.regNo, "MH12AB1234")),
    );
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ ownerType: "hired" });
    // an existing vehicle typed with different spacing resolves to it, no duplicate
    const c = fuel({ vehicle_id: undefined, vehicle_reg: "MH 12 FU 0001" });
    await first(op1, c);
    expect((await row(c.entity_id)).vehicleId).toBe(ids.truck);
    // the web path does the same
    const web = await call(h, owner, "POST", "/v1/fuel/entries", {
      plant_id: P1,
      vehicle_reg: "MH 12 AB 1234",
      litres_milli: 10_000,
    });
    expect(web.statusCode, web.body).toBe(201);
    expect(web.json().entry.vehicleId).toBe(ra.vehicleId);
  });

  it("exactly one target; the odometer is for trucks, the hour meter for machines; paid how only with an amount", async () => {
    const reject = async (over: Json, key?: string) => {
      const r = await first(op1, fuel(over));
      expect(r, JSON.stringify(over)).toMatchObject({ status: "rejected", code: "validation" });
      if (key) expect(key).toBeTruthy();
    };
    await reject({ machinery_id: ids.loader }); // a truck and a machine
    await reject({ vehicle_id: undefined }); // neither
    await reject({ odometer_km: 100, vehicle_id: undefined, machinery_id: ids.loader });
    await reject({ hour_meter_tenth: 100 }); // hour meter on a truck
    await reject({ amount_paise: 100_000 }); // amount without paid how
    await reject({ pay_method: "cash" }); // paid how without an amount
    await reject({ amount_paise: 100_000, pay_method: "credit" }); // credit needs the pump
    await reject({ litres_milli: 0 });
    await reject({ odometer_km: -5 });
    // a pump must be a supplier
    expect(
      await first(op1, fuel({ amount_paise: 1000, pay_method: "credit", supplier_id: ids.cust })),
    ).toMatchObject({ status: "rejected" });
    // a machine entry with an hour meter is fine
    expect(
      await first(op1, fuel({ vehicle_id: undefined, machinery_id: ids.loader, hour_meter_tenth: 1234 })),
    ).toMatchObject({ status: "applied" });
  });

  it("the database refuses what the application would have caught (all nine CHECK constraints)", async () => {
    const insert = (cols: string, vals: string) =>
      h.admin.db.execute(
        sql.raw(
          `insert into fuel_entries (id, account_id, plant_id, litres_milli, business_date, ${cols}) values ('${newId()}', '${T.accountId}', '${P1}', 1000, '${today}', ${vals})`,
        ),
      );
    const v = `'${ids.truck}'`;
    const m = `'${ids.loader}'`;
    const bad = async (cols: string, vals: string, name: string) => {
      const err = await insert(cols, vals).then(
        () => null,
        (e: Error & { cause?: Error }) => e,
      );
      expect(String(err?.cause?.message ?? err?.message), name).toMatch(new RegExp(name));
    };
    await bad("vehicle_id, machinery_id", `${v}, ${m}`, "fuel_entries_one_target_chk");
    await bad("driver_name", "'x'", "fuel_entries_one_target_chk"); // neither target
    await bad("machinery_id, odometer_km", `${m}, 100`, "fuel_entries_odometer_truck_chk");
    await bad("vehicle_id, hour_meter_tenth", `${v}, 10`, "fuel_entries_hours_machine_chk");
    await bad("vehicle_id, odometer_km", `${v}, -1`, "fuel_entries_odometer_chk");
    await bad("machinery_id, hour_meter_tenth", `${m}, -1`, "fuel_entries_hours_chk");
    await bad("vehicle_id, amount_paise, pay_method", `${v}, 100, 'cheque'`, "fuel_entries_pay_method_chk");
    await bad("vehicle_id, amount_paise", `${v}, 100`, "fuel_entries_paid_how_chk");
    await bad("vehicle_id, pay_method", `${v}, 'cash'`, "fuel_entries_paid_how_chk");
    await bad("vehicle_id, amount_paise, pay_method", `${v}, 0, 'cash'`, "fuel_entries_amount_chk");
    await bad("vehicle_id, amount_paise, pay_method", `${v}, 100, 'credit'`, "fuel_entries_credit_pump_chk");
    const zero = await h.admin.db
      .execute(
        sql.raw(
          `insert into fuel_entries (id, account_id, plant_id, vehicle_id, litres_milli, business_date) values ('${newId()}', '${T.accountId}', '${P1}', ${v}, 0, '${today}')`,
        ),
      )
      .then(
        () => null,
        (e: Error & { cause?: Error }) => e,
      );
    expect(String(zero?.cause?.message)).toMatch(/fuel_entries_litres_chk/);
  });

  it("old APK payloads still sync: an old diesel expense is accepted and nothing is copied into the log", async () => {
    const before = (await as(h, T, (tx) => tx.select().from(schema.fuelEntries))).length;
    const expense = op("expenses", {
      plant_id: P1,
      category: "diesel",
      method: "cash",
      amount_paise: 123_400,
      device_at: new Date().toISOString(),
    });
    expect(await first(op1, expense)).toMatchObject({ status: "applied" });
    expect((await as(h, T, (tx) => tx.select().from(schema.fuelEntries))).length).toBe(before);
    // an old APK's pull simply carries rows of entities it does not know; unknown ones are skipped by it
    expect(Object.keys(await pull(op1))).toEqual(expect.arrayContaining(["fuel_entries", "machinery"]));
  });
});

describe("photo rule: an offline diesel entry syncs after its photo (spec §8)", () => {
  it("photo_required.fuel holds the entry until its photo is uploaded; the server checks it", async () => {
    await updateSettings(h, T, P2, { photoRequired: { fuel: true } });
    const e = fuel({ plant_id: P2 });
    expect(await first(op1, e)).toMatchObject({ status: "rejected", code: "validation" });
    const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
    const up = await call(h, op1, "POST", "/v1/uploads", {
      owner_type: "fuel",
      owner_id: e.entity_id,
      plant_id: P2,
      kind: "photo",
      mime: "image/jpeg",
      bytes: JPEG.length,
    });
    expect(up.statusCode, up.body).toBe(201);
    const put = await h.app.inject({
      method: "PUT",
      url: up.json().upload_url,
      headers: { ...op1.headers, "content-type": "image/jpeg" },
      payload: JPEG as never,
    });
    expect(put.statusCode, put.body).toBe(200);
    expect((await call(h, op1, "POST", `/v1/uploads/${up.json().id}/confirm`)).statusCode).toBe(200);
    // the same entry id, resent after its photo: accepted
    expect(await first(op1, { ...e, op_id: newId() })).toMatchObject({ status: "applied" });
    await updateSettings(h, T, P2, { photoRequired: {} });
    // the accountant may not attach photos to diesel entries
    const denied = await call(h, acct, "POST", "/v1/uploads", {
      owner_type: "fuel",
      owner_id: newId(),
      plant_id: P2,
      kind: "photo",
      mime: "image/jpeg",
      bytes: JPEG.length,
    });
    expect(denied.statusCode).toBe(403);
  });

  it("photo_required.fuel can be set in plant settings", async () => {
    const put = await call(h, owner, "PUT", `/v1/plants/${P3}/settings`, { photo_required: { fuel: true } });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().photo_required).toMatchObject({ fuel: true });
    await call(h, owner, "PUT", `/v1/plants/${P3}/settings`, { photo_required: {} });
  });
});

describe("Hide Money (spec §4.1)", () => {
  it("the operator types litres and the amount; every server read leaves the amount out", async () => {
    const e = fuel({ amount_paise: 555_000, pay_method: "cash" });
    expect(await first(opHM, e)).toMatchObject({ status: "applied" });
    expect((await row(e.entity_id)).amountPaise).toBe(555_000); // the server keeps it
    expect(await posted("cash_postings", e.entity_id, "amount_paise")).toBe(-555_000);
    // GET /v1/fuel/entries
    const list = (await call(h, opHM, "GET", `/v1/fuel/entries?plant=${P1}&limit=100`)).json()
      .entries as Json[];
    const mine = list.find((x) => x.id === e.entity_id)!;
    expect(mine.litresMilli).toBe(50_000);
    expect("amountPaise" in mine).toBe(false);
    // sync pull
    const pulled = (await pull(opHM)).fuel_entries!.find((x) => x.id === e.entity_id)!;
    expect(pulled.litresMilli).toBe(50_000);
    expect("amountPaise" in pulled).toBe(false);
    // owner still sees it
    const full = (await call(h, owner, "GET", `/v1/fuel/entries?plant=${P1}&limit=100`)).json()
      .entries as Json[];
    expect(full.find((x) => x.id === e.entity_id)!.amountPaise).toBe(555_000);
    // dashboard, reports and the CA export are for money viewers only
    expect((await call(h, opHM, "GET", "/v1/dashboard")).statusCode).toBe(403);
    expect((await call(h, opHM, "GET", "/v1/reports/fuel")).statusCode).toBe(403);
    // the posting rows never reach a Hide Money device
    const rows = await pull(opHM);
    expect(rows.cash_postings).toBeUndefined();
    expect(rows.party_postings).toBeUndefined();
  });

  it("editing a diesel entry through REST as a Hide Money member keeps the stored amount", async () => {
    const e = fuel({ amount_paise: 100_000, pay_method: "cash" });
    await first(opHM, e);
    const patched = await call(h, opHM, "PATCH", `/v1/fuel/entries/${e.entity_id}`, { litres_milli: 60_000 });
    expect(patched.statusCode, patched.body).toBe(200);
    expect("amountPaise" in patched.json().entry).toBe(false);
    expect(await row(e.entity_id)).toMatchObject({ litresMilli: 60_000, amountPaise: 100_000 });
  });
});

describe("roles and edit rules (spec §5)", () => {
  it("operators enter diesel; the accountant may not; an operator edits only his own entry", async () => {
    expect((await first(acct, fuel())).status).toBe("rejected");
    const e = fuel({ pump_slip_no: "S1" });
    await first(op1, e);
    const edit = (slip: string) => ({
      ...e,
      op_id: newId(),
      base_version: 1,
      payload: { ...e.payload, pump_slip_no: slip },
    });
    expect(await first(op1, edit("S2"))).toMatchObject({ status: "applied", version: 2 });
    expect(await first(op2, edit("S3"))).toMatchObject({ status: "rejected", code: "forbidden" });
    expect((await row(e.entity_id)).pumpSlipNo).toBe("S2");
    // a stale base_version is applied and flagged
    await first(op1, { ...edit("S4"), base_version: 1 });
    const flags = await as(h, T, async (tx) =>
      (
        await tx
          .select()
          .from(schema.auditLog)
          .where(and(eq(schema.auditLog.entity, "fuel_entries"), eq(schema.auditLog.entityId, e.entity_id)))
      ).flatMap((a) => a.flags ?? []),
    );
    expect(flags).toContain("concurrent_edit");
  });

  it("a diesel entry of a closed day is refused until the owner reopens it", async () => {
    await as(h, T, (tx) =>
      tx.insert(schema.dayClosings).values({
        id: newId(),
        accountId: T.accountId,
        plantId: P3,
        businessDate: addDays(today, -20),
        expectedCashPaise: 0,
        countedCashPaise: 0,
        differencePaise: 0,
        closedBy: T.ownerUserId,
        closedAt: new Date(),
        closedServerAt: new Date(),
      } as never),
    );
    expect(await first(op1, fuel({ plant_id: P3, device_at: noonIST(20) }))).toMatchObject({
      status: "rejected",
      code: "day_closed",
    });
  });

  it("REST: create, list, edit, cancel; the web owner and the typed plate", async () => {
    const created = await call(h, owner, "POST", "/v1/fuel/entries", {
      plant_id: P1,
      vehicle_id: ids.truck,
      litres_milli: 40_000,
      amount_paise: 360_000,
      pay_method: "cash",
      driver_name: "Ramesh",
      pump_slip_no: "W-1",
      odometer_km: 5000,
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().entry.id;
    const patched = await call(h, owner, "PATCH", `/v1/fuel/entries/${id}`, {
      litres_milli: 45_000,
      amount_paise: 400_000,
    });
    expect(patched.json().entry).toMatchObject({
      litresMilli: 45_000,
      amountPaise: 400_000,
      payMethod: "cash",
    });
    expect(await posted("cash_postings", id, "amount_paise")).toBe(-400_000);
    // clearing the amount clears paid how too
    const cleared = await call(h, owner, "PATCH", `/v1/fuel/entries/${id}`, { amount_paise: null });
    expect(cleared.json().entry).toMatchObject({ amountPaise: null, payMethod: null });
    expect(await posted("cash_postings", id, "amount_paise")).toBe(0);
    // switch to a machine: the odometer goes with the truck
    const toMachine = await call(h, owner, "PATCH", `/v1/fuel/entries/${id}`, {
      machinery_id: ids.loader,
      hour_meter_tenth: 500,
    });
    expect(toMachine.json().entry).toMatchObject({
      vehicleId: null,
      machineryId: ids.loader,
      odometerKm: null,
      hourMeterTenth: 500,
    });
    expect((await call(h, owner, "PATCH", `/v1/fuel/entries/${id}`, {})).statusCode).toBe(400);
    expect(
      (
        await call(h, acct, "POST", "/v1/fuel/entries", {
          plant_id: P1,
          vehicle_id: ids.truck,
          litres_milli: 1000,
        })
      ).statusCode,
    ).toBe(403);
    // cancel needs a reason
    expect((await call(h, owner, "POST", `/v1/fuel/entries/${id}/cancel`, {})).statusCode).toBe(400);
    expect(
      (await call(h, owner, "POST", `/v1/fuel/entries/${id}/cancel`, { reason: "test" })).statusCode,
    ).toBe(200);
    const listed = (await call(h, owner, "GET", `/v1/fuel/entries?status=cancelled&plant=${P1}`)).json();
    expect(listed.entries.some((x: Json) => x.id === id)).toBe(true);
    // a plant the member does not have
    expect((await call(h, op1, "GET", `/v1/fuel/entries?plant=${newId()}`)).statusCode).toBe(403);
    // duplicate id on create
    expect(
      (
        await call(h, owner, "POST", "/v1/fuel/entries", {
          id,
          plant_id: P1,
          vehicle_id: ids.truck,
          litres_milli: 1000,
        })
      ).statusCode,
    ).toBe(409);
  });
});

describe("machinery (spec §4.4, §5)", () => {
  it("owner and an allowed partner maintain the list; others may not; archive hides it from new entries only", async () => {
    expect((await call(h, op1, "POST", "/v1/machinery", { name: "X", category: "other" })).statusCode).toBe(
      403,
    );
    expect(
      (await call(h, partnerNo, "POST", "/v1/machinery", { name: "X", category: "other" })).statusCode,
    ).toBe(403);
    const made = await call(h, partnerYes, "POST", "/v1/machinery", {
      name: "Excavator PC200",
      category: "excavator",
      plant_id: P2,
    });
    expect(made.statusCode, made.body).toBe(201);
    const exId = made.json().id;
    // unique per plant (and among the all-plants ones), case-blind
    expect(
      (
        await call(h, owner, "POST", "/v1/machinery", {
          name: "excavator pc200",
          category: "other",
          plant_id: P2,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await call(h, owner, "POST", "/v1/machinery", { name: "JCB 3DX", category: "loader" })).statusCode,
    ).toBe(409);
    // plant-specific machines are for that plant only; all-plants ones everywhere
    expect(await first(op1, fuel({ plant_id: P1, vehicle_id: undefined, machinery_id: exId }))).toMatchObject(
      { status: "rejected", code: "not_found" },
    );
    expect(
      await first(op1, fuel({ plant_id: P2, vehicle_id: undefined, machinery_id: ids.dg })),
    ).toMatchObject({ status: "rejected", code: "not_found" });
    const onP2 = fuel({ plant_id: P2, vehicle_id: undefined, machinery_id: exId, hour_meter_tenth: 100 });
    expect(await first(op1, onP2)).toMatchObject({ status: "applied" });
    expect(
      await first(op1, fuel({ plant_id: P1, vehicle_id: undefined, machinery_id: ids.loader })),
    ).toMatchObject({ status: "applied" });
    // list: the member's plants plus all-plants machines
    const list = (await call(h, op1, "GET", `/v1/machinery?plant=${P1}`)).json().machinery as Json[];
    expect(list.map((m) => m.name).sort()).toEqual(["DG 125", "JCB 3DX"]);
    // archive: not for new entries, old ones keep showing and can still be edited
    const archived = await call(h, partnerYes, "PATCH", `/v1/machinery/${exId}`, { active: false });
    expect(archived.statusCode, archived.body).toBe(200);
    expect(archived.json().active).toBe(false);
    expect(await first(op1, fuel({ plant_id: P2, vehicle_id: undefined, machinery_id: exId }))).toMatchObject(
      { status: "rejected", code: "validation" },
    );
    expect(
      await first(op1, {
        ...onP2,
        op_id: newId(),
        base_version: 1,
        payload: { ...onP2.payload, driver_name: "Kiran" },
      }),
    ).toMatchObject({ status: "applied" });
    const activeOnly = (await call(h, owner, "GET", `/v1/machinery?plant=${P2}&active=true`)).json()
      .machinery as Json[];
    expect(activeOnly.some((m) => m.id === exId)).toBe(false);
    expect(
      (
        (await call(h, owner, "GET", `/v1/machinery?plant=${P2}&active=false`)).json().machinery as Json[]
      ).some((m) => m.id === exId),
    ).toBe(true);
    expect((await call(h, owner, "PATCH", `/v1/machinery/${newId()}`, { name: "Z" })).statusCode).toBe(404);
  });

  it("machinery syncs down to devices and up from an owner's device; Hide Money devices get it too", async () => {
    const down = (await pull(op1)).machinery!;
    expect(down.map((m) => m.name)).toEqual(expect.arrayContaining(["JCB 3DX", "DG 125"]));
    expect((await pull(opHM)).machinery!.length).toBeGreaterThan(0);
    const id = newId();
    const pushed = await first(
      owner,
      op("machinery", { name: "Roller", category: "other" }, { entity_id: id }),
    );
    expect(pushed).toMatchObject({ status: "applied", version: 1 });
    // an operator's device may not create machinery
    expect(await first(op1, op("machinery", { name: "Nope", category: "other" }))).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
  });
});

// ------------------------------------------------------------------ figures

/** A truck on its own plant so its figures are exactly the entries below. */
describe("figures (spec §4.3): hand-verified", () => {
  const FIG = { plant: "" };
  const t1 = { id: "" };
  const m1 = { id: "" };
  const at = (daysAgo: number, hh = 12) =>
    `${addDays(today, -daysAgo)}T${String(hh).padStart(2, "0")}:00:00+05:30`;
  const report = async (q = "") => {
    const res = await call(
      h,
      owner,
      "GET",
      `/v1/reports/fuel?plant=${FIG.plant}&from=${addDays(today, -20)}&to=${today}${q}`,
    );
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };

  beforeAll(async () => {
    FIG.plant = await newPlant("D9");
    await updateSettings(h, T, FIG.plant, { boulderIntake: true });
    t1.id = await seedVehicle(h, T, "MH12KM0001");
    const mm = await call(h, owner, "POST", "/v1/machinery", {
      name: "Hand Loader",
      category: "loader",
      plant_id: FIG.plant,
    });
    m1.id = mm.json().id;
    const f = (daysAgo: number, litres: number, odo: number | null, over: Json = {}) =>
      fuel({
        plant_id: FIG.plant,
        vehicle_id: t1.id,
        litres_milli: litres * 1000,
        odometer_km: odo,
        device_at: at(daysAgo),
        ...over,
      });
    const entries = [
      f(15, 50, 10_000), // baseline
      f(14, 40, null), // no reading: joins the next interval
      f(13, 60, 10_300, { amount_paise: 500_000, pay_method: "cash" }), // 300 km / 100 L
      f(12, 50, 10_450, { amount_paise: 450_000, pay_method: "upi" }), // 150 km / 50 L
      f(11, 20, 5, {
        meter_changed: true,
        amount_paise: 180_000,
        pay_method: "credit",
        supplier_id: ids.pump,
      }), // new meter: baseline
      f(10, 40, 125), // 120 km / 40 L
      f(9, 30, null),
      f(8, 30, 245), // 120 km / 60 L
    ];
    for (const e of entries) expect(await first(op1, e)).toMatchObject({ status: "applied" });
    // a cancelled and a deleted fill never count
    const gone = f(7, 999, 99_999);
    await first(op1, gone);
    await call(h, owner, "POST", `/v1/fuel/entries/${gone.entity_id}/cancel`, { reason: "typo" });
    const del = f(6, 888, 88_888);
    await first(op1, del);
    await first(owner, { ...del, op_id: newId(), action: "delete", payload: {}, base_version: null });
    // machine: hour meter in tenths
    const mf = (daysAgo: number, litres: number, tenth: number | null) =>
      fuel({
        plant_id: FIG.plant,
        vehicle_id: undefined,
        machinery_id: m1.id,
        litres_milli: litres * 1000,
        hour_meter_tenth: tenth,
        device_at: at(daysAgo),
      });
    for (const e of [mf(15, 100, 1000), mf(14, 80, 1100), mf(13, 120, 1300)])
      expect(await first(op1, e)).toMatchObject({ status: "applied" });
  });

  it("km/L = Σ km ÷ Σ litres over valid intervals; skipped readings counted, meter change resets, baseline is —", async () => {
    const r = await report();
    const truck = r.rows.find((x: Json) => x.target_id === t1.id);
    expect(truck).toMatchObject({
      kind: "truck",
      name: "MH12KM0001",
      litres_milli: 320_000, // 50+40+60+50+20+40+30+30; cancelled and deleted fills left out
      amount_paise: 1_130_000,
      km: 690, // 300 + 150 + 120 + 120
      km_per_litre_milli: 2760, // 690 ÷ 250
      litres_per_hour_milli: null,
    });
    // only the intervals ending in the dates: the range starts after the first interval's end
    const narrow = await call(
      h,
      owner,
      "GET",
      `/v1/reports/fuel?plant=${FIG.plant}&from=${addDays(today, -12)}&to=${addDays(today, -10)}`,
    );
    const nr = narrow.json().rows.find((x: Json) => x.target_id === t1.id);
    expect(nr).toMatchObject({ km: 150 + 120, km_per_litre_milli: 3000, litres_milli: 110_000 });
    // a range that holds only the baseline reading shows no figure, never 0
    const base = await call(
      h,
      owner,
      "GET",
      `/v1/reports/fuel?plant=${FIG.plant}&from=${addDays(today, -15)}&to=${addDays(today, -15)}`,
    );
    expect(base.json().rows.find((x: Json) => x.target_id === t1.id)).toMatchObject({
      km: 0,
      km_per_litre_milli: null,
    });
  });

  it("L/hr = Σ litres ÷ Σ hours for a machine; L/trip and cost per trip are always — for machines", async () => {
    const r = await report();
    const machine = r.rows.find((x: Json) => x.target_id === m1.id);
    expect(machine).toMatchObject({
      kind: "machine",
      name: "Hand Loader",
      category: "loader",
      litres_milli: 300_000,
      hours_tenth: 300,
      litres_per_hour_milli: 6667, // 200 L over 30.0 h
      km_per_litre_milli: null,
      trips: 0,
      litres_per_trip_milli: null,
      cost_per_trip_paise: null,
    });
  });

  it("L/trip and cost per trip count active dispatch and boulder trips only; 0 trips is —", async () => {
    let r = await report();
    expect(r.rows.find((x: Json) => x.target_id === t1.id)).toMatchObject({
      trips: 0,
      litres_per_trip_milli: null,
      cost_per_trip_paise: null,
    });
    // two live dispatch trips and one cancelled one, plus three boulder loads (one cancelled)
    const trip = (over: Json = {}) =>
      call(h, owner, "POST", "/v1/trips", {
        plant_id: FIG.plant,
        vehicle_id: t1.id,
        party_id: ids.cust,
        items: [{ material_id: ids.stone, qty_milli: 1000, rate_paise: 100_000 }],
        pay_mode: "credit",
        device_at: at(10),
        ...over,
      });
    const t1a = await trip();
    expect(t1a.statusCode, t1a.body).toBe(201);
    expect((await trip()).statusCode).toBe(201);
    const t1c = await trip();
    expect(t1c.statusCode).toBe(201);
    const cancelled = await call(h, owner, "POST", `/v1/trips/${t1c.json().trip.id}/cancel`, {
      reason: "wrong",
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const bo = (over: Json = {}) =>
      op("boulder_entries", {
        plant_id: FIG.plant,
        vehicle_id: t1.id,
        billing: "per_trip",
        rate_paise: 100,
        tons_milli: 10_000,
        device_at: at(9),
        ...over,
      });
    const b1 = bo();
    const b2 = bo();
    const b3 = bo();
    for (const b of [b1, b2, b3]) expect(await first(op1, b)).toMatchObject({ status: "applied" });
    expect(
      (await call(h, owner, "POST", `/v1/boulder-entries/${b3.entity_id}/cancel`, { reason: "dup" }))
        .statusCode,
    ).toBe(200);
    r = await report();
    // 2 live dispatch + 2 live boulder = 4 trips
    expect(r.rows.find((x: Json) => x.target_id === t1.id)).toMatchObject({
      trips: 4,
      litres_per_trip_milli: 80_000, // 320 L ÷ 4
      cost_per_trip_paise: 282_500, // ₹11,300 ÷ 4
    });
  });

  it("every truck and machine with a fill appears once, trucks first; others' plants and dates stay out", async () => {
    const r = await report();
    expect(r.rows.map((x: Json) => x.name)).toEqual(["MH12KM0001", "Hand Loader"]);
    expect(r.totals).toEqual({ litres_milli: 620_000, amount_paise: 1_130_000 });
    expect((await call(h, op1, "GET", "/v1/reports/fuel")).statusCode).toBe(403); // operators: no reports
    expect((await call(h, acct, "GET", "/v1/reports/fuel")).statusCode).toBe(200); // the accountant may
    expect((await call(h, owner, "GET", `/v1/reports/fuel?from=${today}&to=2020-01-01`)).statusCode).toBe(
      400,
    );
  });

  it("dashboard diesel litres equal the report total for the same plant and date", async () => {
    // a known day: one cash fill today on the figures plant, plus the older entries (not counted today)
    const e = fuel({
      plant_id: FIG.plant,
      vehicle_id: t1.id,
      litres_milli: 25_500,
      device_at: new Date().toISOString(),
    });
    await first(op1, e);
    const dash = (await call(h, owner, "GET", `/v1/dashboard?plant=${FIG.plant}`)).json();
    const day = (
      await call(h, owner, "GET", `/v1/reports/fuel?plant=${FIG.plant}&from=${today}&to=${today}`)
    ).json();
    expect(dash.diesel_litres_milli).toBe(25_500);
    expect(day.totals.litres_milli).toBe(dash.diesel_litres_milli);
    // cancelling removes it from both
    await call(h, owner, "POST", `/v1/fuel/entries/${e.entity_id}/cancel`, { reason: "x" });
    const after = (await call(h, owner, "GET", `/v1/dashboard?plant=${FIG.plant}`)).json();
    expect(after.diesel_litres_milli).toBe(0);
    // all plants: the dashboard sums every plant of the member, the report agrees
    const all = (await call(h, owner, "GET", "/v1/dashboard")).json();
    const allDay = (await call(h, owner, "GET", `/v1/reports/fuel?from=${today}&to=${today}`)).json();
    expect(all.diesel_litres_milli).toBe(allDay.totals.litres_milli);
  });

  it("CA export: the Diesel sheet lists live entries, blank amount and paid how for own diesel", async () => {
    const sheets = await as(h, T, (tx) =>
      caSheets(tx, { accountId: T.accountId, plantIds: [FIG.plant], from: addDays(today, -20), to: today }),
    );
    const diesel = sheets.find((s) => s.name === "Diesel")!;
    expect(diesel.header).toEqual([
      "Date",
      "Plant",
      "Truck or machine",
      "Litres",
      "Amount ₹",
      "Paid how",
      "Pump",
      "Slip no.",
    ]);
    // 8 truck fills + 3 machine fills; the cancelled and the deleted fill are not there
    expect(diesel.rows).toHaveLength(11);
    expect(diesel.rows[0]).toEqual(
      [addDays(today, -15), "Main", "MH12KM0001", 50, null, null, null, null].map((v, i) =>
        i === 1 ? diesel.rows[0]![1] : v,
      ),
    );
    const credit = diesel.rows.find((r) => r[5] === "credit")!;
    expect(credit.slice(3, 7)).toEqual([20, 1800, "credit", "Highway Pump"]);
    expect(diesel.rows.filter((r) => r[5] === null)).toHaveLength(8); // own diesel: blank amount and paid how
    expect(diesel.rows.every((r) => r[3] !== 999 && r[3] !== 888)).toBe(true);
    expect(diesel.rows.some((r) => r[2] === "Hand Loader")).toBe(true);
  });
});

describe("old diesel expenses stay untouched (spec §4.1, §8)", () => {
  it("they still appear in the Cash Book and the Expenses sheet; new diesel appears only in the Diesel sheet", async () => {
    const plant = await newPlant("D8");
    const old = op("expenses", {
      plant_id: plant,
      category: "diesel",
      method: "cash",
      amount_paise: 222_200,
      device_at: new Date().toISOString(),
    });
    expect(await first(op1, old)).toMatchObject({ status: "applied" });
    const fresh = fuel({ plant_id: plant, amount_paise: 333_300, pay_method: "cash" });
    expect(await first(op1, fresh)).toMatchObject({ status: "applied" });
    const b = await book(plant);
    expect(
      b.postings
        .filter((p: Json) => p.category === "diesel")
        .map((p: Json) => p.amount_paise)
        .sort((x: number, y: number) => x - y),
    ).toEqual([-333_300, -222_200]);
    expect(b.cash_in_hand_paise).toBe(-222_200 - 333_300);
    const sheets = await as(h, T, (tx) =>
      caSheets(tx, { accountId: T.accountId, plantIds: [plant], from: today, to: today }),
    );
    const expenses = sheets.find((s) => s.name === "Expenses")!;
    expect(expenses.rows).toEqual([[today, "diesel", "cash", 2222]]);
    const diesel = sheets.find((s) => s.name === "Diesel")!;
    expect(diesel.rows).toHaveLength(1);
    expect(diesel.rows[0]![4]).toBe(3333);
  });
});

// ------------------------------------------------------------------ Needs Attention

describe("Needs Attention (spec §6)", () => {
  const at = (daysAgo: number, hh = 12) =>
    `${addDays(today, -daysAgo)}T${String(hh).padStart(2, "0")}:00:00+05:30`;
  let plant = "";
  const alerts = async (date = today) =>
    ((await call(h, owner, "GET", `/v1/attention?date=${date}`)).json().items as Json[]).filter(
      (i) => i.entity === "fuel_entries" && i.plant_id === plant,
    );
  beforeAll(async () => {
    plant = await newPlant("DA");
  });

  it("a truck interval below 0.75 × its 30-day km/L alerts, but only after 3 valid prior intervals", async () => {
    const v = await seedVehicle(h, T, "MH12AL0001");
    const f = (daysAgo: number, litres: number, odo: number, over: Json = {}) =>
      fuel({
        plant_id: plant,
        vehicle_id: v,
        litres_milli: litres * 1000,
        odometer_km: odo,
        device_at: at(daysAgo),
        ...over,
      });
    // 3.0 km/L intervals: only two precede the weak one → no alert yet
    for (const e of [f(12, 10, 1000), f(11, 50, 1150), f(10, 50, 1300)]) await first(op1, e);
    const early = f(9, 50, 1350); // 1.0 km/L but just 2 earlier intervals
    await first(op1, early);
    expect(await alerts(addDays(today, -9))).toEqual([]);
    // fix the data so three good intervals precede (replace the weak one by a good one)
    await call(h, owner, "POST", `/v1/fuel/entries/${early.entity_id}/cancel`, { reason: "re-entered" });
    await first(op1, f(9, 50, 1450)); // 3.0 → third valid interval
    const weak = f(8, 50, 1550); // 100 km / 50 L = 2.0 < 0.75 × 3.0 = 2.25
    await first(op1, weak);
    const items = await alerts(addDays(today, -8));
    expect(items).toEqual([
      expect.objectContaining({
        category: "diesel_efficiency",
        code: "truck_low_efficiency",
        entity_id: weak.entity_id,
        ref: "MH12AL0001",
      }),
    ]);
    // 2.3 km/L is not below 2.25
    await first(op1, f(7, 50, 1665));
    expect((await alerts(addDays(today, -7))).filter((i) => i.code === "truck_low_efficiency")).toEqual([]);
  });

  it("a machine interval above 1.25 × its 30-day L/hr alerts", async () => {
    const m = (
      await call(h, owner, "POST", "/v1/machinery", {
        name: "Alert Loader",
        category: "loader",
        plant_id: plant,
      })
    ).json().id;
    const f = (daysAgo: number, litres: number, tenth: number) =>
      fuel({
        plant_id: plant,
        vehicle_id: undefined,
        machinery_id: m,
        litres_milli: litres * 1000,
        hour_meter_tenth: tenth,
        device_at: at(daysAgo),
      });
    for (const e of [f(12, 10, 1000), f(11, 40, 1100), f(10, 40, 1200), f(9, 40, 1300)]) await first(op1, e); // 4 L/hr
    expect((await alerts(addDays(today, -9))).filter((i) => i.code === "machine_high_consumption")).toEqual(
      [],
    );
    const high = f(8, 60, 1400); // 6 L/hr > 5
    await first(op1, high);
    expect((await alerts(addDays(today, -8))).filter((i) => i.code === "machine_high_consumption")).toEqual([
      expect.objectContaining({ category: "diesel_efficiency", entity_id: high.entity_id }),
    ]);
  });

  it("a meter lower than the previous reading raises the rollback alert; 'meter changed' does not", async () => {
    const v = await seedVehicle(h, T, "MH12AL0002");
    const f = (daysAgo: number, odo: number, over: Json = {}) =>
      fuel({
        plant_id: plant,
        vehicle_id: v,
        litres_milli: 10_000,
        odometer_km: odo,
        device_at: at(daysAgo),
        ...over,
      });
    await first(op1, f(6, 50_000));
    const down = f(5, 40_000);
    await first(op1, down);
    expect(await alerts(addDays(today, -5))).toEqual([
      expect.objectContaining({
        category: "meter_rollback",
        code: "meter_rollback",
        entity_id: down.entity_id,
      }),
    ]);
    const replaced = f(4, 30, { meter_changed: true }); // a new meter reads 30
    await first(op1, replaced);
    expect((await alerts(addDays(today, -4))).filter((i) => i.entity_id === replaced.entity_id)).toEqual([]);
  });

  it("an offline entry that syncs two days late is placed by its own date and time: no false rollback", async () => {
    const v = await seedVehicle(h, T, "MH12AL0003");
    const f = (daysAgo: number, odo: number) =>
      fuel({
        plant_id: plant,
        vehicle_id: v,
        litres_milli: 10_000,
        odometer_km: odo,
        device_at: at(daysAgo),
      });
    const d4 = f(4, 1000);
    const d2 = f(2, 1200);
    const lateD3 = f(3, 1100); // made between them, reaches the server last
    await first(op1, d4);
    await first(op1, d2);
    await first(op2, lateD3);
    for (const d of [4, 3, 2, 0]) {
      const items = (await alerts(addDays(today, -d))).filter((i) => i.code === "meter_rollback");
      expect(items.filter((i) => [d4, d2, lateD3].some((e) => e.entity_id === i.entity_id))).toEqual([]);
    }
  });
});

describe("tenancy and Row-Level Security", () => {
  it("another company sees none of the diesel entries or machines; no cross-tenant targets", async () => {
    const B = await createTenant(h, "Other Co", "+919820003099", "O1");
    const ob = await client(h, B.ownerPhone);
    expect((await call(h, ob, "GET", "/v1/fuel/entries")).json().entries).toEqual([]);
    expect((await call(h, ob, "GET", "/v1/machinery")).json().machinery).toEqual([]);
    expect(
      (
        await call(h, ob, "POST", "/v1/fuel/entries", {
          plant_id: B.plantId,
          machinery_id: ids.loader,
          litres_milli: 1000,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await call(h, ob, "POST", "/v1/fuel/entries", {
          plant_id: P1,
          vehicle_id: ids.truck,
          litres_milli: 1000,
        })
      ).statusCode,
    ).toBe(403);
    // the app role sees nothing without a tenant set (RLS)
    const raw = await h.dbh.db.execute<{ n: string }>(sql`select count(*) as n from fuel_entries`);
    expect(Number(raw.rows[0]!.n)).toBe(0);
  });
});
