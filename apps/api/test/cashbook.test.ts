import { schema } from "@crusherdesk/db";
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
  enrollTotp,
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

// Slice 3: party ledger, cash book, day closing and the step-up 2FA that reopens a day.
// Scenario numbers are Tech Doc §21 (calc-posting.md, logging-security.md).

let h: Harness;
let T: Tenant;
let owner: Client; // web, TOTP enrolled last
let acct: Client; // web accountant
let partner: Client; // web, all plants
let partnerY: Client; // web, plant Y only
let partnerHM: Client; // web, Hide Money
let operator: Client; // phone
let opHM: Client; // phone, Hide Money
let totp: Awaited<ReturnType<typeof enrollTotp>>;
const plants: Record<string, string> = {};
const ids = { material: "", vehicle: "" };
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Cash Co", "+919800000201", "C1");
  for (const [name, code] of [
    ["ledger", "C2"],
    ["cash", "C3"],
    ["diff", "C4"],
    ["close", "C5"],
    ["open", "C6"],
    ["x", "C7"],
    ["y", "C8"],
  ] as const) {
    plants[name] = await addPlant(h, T, code);
  }
  ids.material = await seedMaterial(h, T, "खडी 20mm");
  ids.vehicle = await seedVehicle(h, T, "MH12AB1234");
  const all = Object.values(plants);
  await addMember(h, T, { phone: "+919800000202", role: "accountant", plantIds: all });
  await addMember(h, T, { phone: "+919800000203", role: "partner", plantIds: all });
  await addMember(h, T, { phone: "+919800000204", role: "partner", plantIds: [plants.y!] });
  await addMember(h, T, { phone: "+919800000205", role: "partner", plantIds: all, hideMoney: true });
  await addMember(h, T, { phone: "+919800000206", role: "operator", plantIds: all, historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800000207",
    role: "operator",
    plantIds: all,
    historyDays: 2,
    hideMoney: true,
  });
  acct = await client(h, "+919800000202");
  partner = await client(h, "+919800000203");
  partnerY = await client(h, "+919800000204");
  partnerHM = await client(h, "+919800000205");
  operator = await client(h, "+919800000206", "android");
  opHM = await client(h, "+919800000207", "android");
  owner = await client(h, T.ownerPhone);
  // Enrol last: once 2FA is on, password sign-in also asks for a code.
  totp = await enrollTotp(h, owner, T.ownerUserId);
});
afterAll(async () => h.close());

const payment = (plant: string, party: string, amount: number, over: Json = {}) =>
  op("payments", {
    plant_id: plant,
    party_id: party,
    direction: "in",
    method: "cash",
    amount_paise: amount,
    device_at: new Date().toISOString(),
    ...over,
  });
const expense = (plant: string, amount: number, over: Json = {}) =>
  op("expenses", {
    plant_id: plant,
    category: "diesel",
    method: "cash",
    amount_paise: amount,
    device_at: new Date().toISOString(),
    ...over,
  });
const transfer = (plant: string, kind: string, amount: number, over: Json = {}) =>
  op("cash_transfers", {
    plant_id: plant,
    kind,
    amount_paise: amount,
    device_at: new Date().toISOString(),
    ...over,
  });

const webTrip = (c: Client, plant: string, party: string, qty: number, over: Json = {}) =>
  call(h, c, "POST", "/v1/trips", {
    plant_id: plant,
    vehicle_id: ids.vehicle,
    party_id: party,
    items: [{ material_id: ids.material, qty_milli: qty, rate_paise: 280_000 }],
    pay_mode: "credit",
    ...over,
  });

const book = async (c: Client, plant: string, date?: string) => {
  const res = await call(h, c, "GET", `/v1/cashbook?plant=${plant}${date ? `&date=${date}` : ""}`);
  expect(res.statusCode).toBe(200);
  return res.json();
};
const ledger = async (c: Client, party: string, query = "") => {
  const res = await call(h, c, "GET", `/v1/parties/${party}/ledger${query}`);
  expect(res.statusCode).toBe(200);
  return res.json();
};
const close = (c: Client, body: Json) => call(h, c, "POST", "/v1/day-closings", body);
const reopen = async (c: Client, id: string, code?: string) =>
  call(h, c, "POST", `/v1/day-closings/${id}/reopen`, undefined, code ? { "x-totp-code": code } : {});

describe("29: overpayment is an advance, consumed by the next trip (party ledger)", () => {
  it("running balance goes negative after an overpay and comes back when the next trip is posted", async () => {
    const p = plants.ledger!;
    const c = await seedParty(h, T, "Overpaying Customer");
    expect((await webTrip(owner, p, c, 3000)).statusCode).toBe(201); // ₹8,400
    const [paid] = await push(h, acct, [payment(p, c, 1_000_000, { method: "upi", reference: "UTR123" })]);
    expect(paid!.status).toBe("applied");
    expect((await webTrip(owner, p, c, 2000)).statusCode).toBe(201); // ₹5,600

    const l = await ledger(owner, c);
    expect(l.party).toMatchObject({ id: c, name: "Overpaying Customer" });
    expect(l.opening_paise).toBe(0);
    expect(l.rows.map((r: Json) => [r.source_type, r.debit_paise, r.credit_paise, r.balance_paise])).toEqual([
      ["trip", 840_000, 0, 840_000],
      ["payment", 0, 1_000_000, -160_000], // advance
      ["trip", 560_000, 0, 400_000], // advance consumed
    ]);
    expect(l.rows[0].challan_no).toMatch(/-WEB-/);
    expect(l.rows[1]).toMatchObject({ method: "upi", direction: "in", challan_no: null });
    expect(l.closing_paise).toBe(400_000);

    // from/to: opening carries everything before `from`
    const later = await ledger(owner, c, `?from=${addDays(today, 1)}`);
    expect(later).toMatchObject({ opening_paise: 400_000, rows: [], closing_paise: 400_000 });
    const upto = await ledger(owner, c, `?to=${addDays(today, -1)}`);
    expect(upto.rows).toEqual([]);
    expect(
      (await call(h, owner, "GET", `/v1/parties/${c}/ledger?from=2026-12-05&to=2026-12-01`)).statusCode,
    ).toBe(400);
  });
});

describe("30: wrong customer payment is deleted and re-entered; both are audited", () => {
  it("postings follow the delete and the new entry; the audit log keeps create, delete and create", async () => {
    const p = plants.ledger!;
    const wrong = await seedParty(h, T, "Wrong Customer");
    const right = await seedParty(h, T, "Right Customer");
    const before = (await book(owner, p)).cash_in_hand_paise;
    const first = payment(p, wrong, 300_000);
    await push(h, acct, [first]);
    expect((await book(owner, p)).cash_in_hand_paise).toBe(before + 300_000);

    const [del] = await push(h, owner, [
      op("payments", {}, { entity_id: first.entity_id, action: "delete" }),
    ]);
    expect(del!.status).toBe("applied");
    expect((await book(owner, p)).cash_in_hand_paise).toBe(before);
    expect((await ledger(owner, wrong)).rows).toEqual([]);

    const second = payment(p, right, 300_000);
    await push(h, acct, [second]);
    expect((await ledger(owner, right)).closing_paise).toBe(-300_000);
    expect((await book(owner, p)).cash_in_hand_paise).toBe(before + 300_000);

    const audit = async (id: string) =>
      (await as(h, T, (tx) => tx.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id))))
        .map((a) => a.action)
        .sort();
    expect(await audit(first.entity_id)).toEqual(["create", "delete"]);
    expect(await audit(second.entity_id)).toEqual(["create"]);
  });
});

describe("third pass #2: only the person who entered a payment, the owner or the accountant changes it", () => {
  it("a partner cannot rewrite the accountant's receipt; direction never flips; the owner can correct it", async () => {
    const p = plants.ledger!;
    const c = await seedParty(h, T, "Payment Edit Customer");
    const pay = payment(p, c, 100_000);
    await push(h, acct, [pay]);
    const edit = (amount: number, over: Json = {}) =>
      payment(p, c, amount, { device_at: pay.payload.device_at, ...over });
    const again = (o: ReturnType<typeof payment>) => ({ ...o, entity_id: pay.entity_id });

    const [byPartner] = await push(h, partner, [again(edit(100))]);
    expect(byPartner).toMatchObject({ status: "rejected", code: "forbidden" });
    const [flip] = await push(h, acct, [again(edit(100_000, { direction: "out" }))]);
    expect(flip).toMatchObject({ status: "rejected", code: "validation" });
    const [byCreator] = await push(h, acct, [again(edit(90_000))]);
    expect(byCreator).toMatchObject({ status: "applied" });
    const [byOwner] = await push(h, owner, [again(edit(95_000))]);
    expect(byOwner).toMatchObject({ status: "applied" });
    expect((await ledger(owner, c)).closing_paise).toBe(-95_000);
  });
});

describe("31: UPI payment (screenshot uploads later): ledger credited, Cash in Hand unchanged", () => {
  it("a UPI payment and a UPI expense leave the drawer alone", async () => {
    const p = plants.ledger!;
    const c = await seedParty(h, T, "UPI Customer");
    const before = await book(owner, p);
    await push(h, acct, [payment(p, c, 250_000, { method: "upi", reference: "UTR-77" })]);
    await push(h, operator, [expense(p, 40_000, { method: "upi" })]);
    const after = await book(owner, p);
    expect(after.cash_in_hand_paise).toBe(before.cash_in_hand_paise);
    expect(after.postings).toHaveLength(before.postings.length);
    expect(after.non_cash_payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: "upi", direction: "in", amount_paise: 250_000 }),
      ]),
    );
    expect(after.non_cash_expenses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: "upi", category: "diesel", amount_paise: 40_000 }),
      ]),
    );
    expect((await ledger(owner, c)).closing_paise).toBe(-250_000);
  });
});

describe("32: ₹50,000 handover: cash drops and the closing matches", () => {
  it("cash book shows opening, postings and Cash in Hand; the closing expects exactly that", async () => {
    const p = plants.cash!;
    const c = await seedParty(h, T, "Cash Customer");
    await push(h, acct, [payment(p, c, 6_000_000)]);
    const [handover] = await push(h, operator, [
      transfer(p, "handover", 5_000_000, { to_user_id: T.ownerUserId }),
    ]);
    expect(handover!.status).toBe("applied");

    const b = await book(owner, p);
    expect(b).toMatchObject({
      plant_id: p,
      business_date: today,
      opening_paise: 0,
      cash_in_paise: 6_000_000,
      cash_out_paise: 5_000_000,
      cash_in_hand_paise: 1_000_000,
      closed: false,
      closing: null,
    });
    expect(b.postings.map((x: Json) => [x.source_type, x.amount_paise, x.kind ?? x.direction])).toEqual([
      ["payment", 6_000_000, "in"],
      ["transfer", -5_000_000, "handover"],
    ]);

    // operators hand over cash but deposit and float are for money roles; Hide Money devices never see cash
    const deposit = await push(h, operator, [transfer(p, "deposit", 100_000)]);
    expect(deposit[0]).toMatchObject({ status: "rejected", code: "forbidden" });
    const hm = await push(h, opHM, [transfer(p, "handover", 100_000)]);
    expect(hm[0]).toMatchObject({ status: "rejected", code: "forbidden" });
    const [float] = await push(h, acct, [transfer(p, "float_in", 200_000)]);
    expect(float!.status).toBe("applied");
    expect((await book(owner, p)).cash_in_hand_paise).toBe(1_200_000);

    const res = await close(owner, { plant_id: p, counted_cash_paise: 1_200_000 });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      expected_cash_paise: 1_200_000,
      counted_cash_paise: 1_200_000,
      difference_paise: 0,
    });
    const closedAt = new Date(res.json().closed_server_at).getTime();
    expect(Math.abs(closedAt - Date.now())).toBeLessThan(10_000); // server clock
    expect(await book(owner, p)).toMatchObject({ closed: true, closing: { difference_paise: 0 } });
  });
});

describe("33: counted differs from expected", () => {
  it("needs a reason; difference and reason are saved and shown with the day", async () => {
    const p = plants.diff!;
    const c = await seedParty(h, T, "Diff Customer");
    await push(h, acct, [payment(p, c, 500_000)]);
    const body = { plant_id: p, counted_cash_paise: 400_000 };
    const refused = await close(acct, body);
    expect(refused.statusCode).toBe(400);
    expect(refused.json().details.keys).toEqual(["reason_required"]);
    expect(await book(owner, p)).toMatchObject({ closed: false });

    const ok = await close(acct, { ...body, difference_reason: "diesel paid, not entered" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({
      expected_cash_paise: 500_000,
      counted_cash_paise: 400_000,
      difference_paise: -100_000,
      difference_reason: "diesel paid, not entered",
      closed_by: expect.any(String),
    });
    const preview = await call(h, acct, "GET", `/v1/day-closings?plant=${p}&date=${today}`);
    expect(preview.json()).toMatchObject({
      business_date: today,
      expected_cash_paise: 500_000,
      closed: true,
      closing: { counted_cash_paise: 400_000, difference_reason: "diesel paid, not entered" },
    });
    expect((await book(owner, p)).closing).toMatchObject({
      difference_paise: -100_000,
      difference_reason: "diesel paid, not entered",
    });
  });

  it("who may close: roles of the plant settings, not operators or Hide Money; no future dates; once", async () => {
    const p = plants.diff!;
    const body = { plant_id: p, counted_cash_paise: 0 };
    expect((await close(operator, body)).statusCode).toBe(403);
    expect((await close(partnerHM, body)).json()).toMatchObject({
      code: "forbidden",
      details: { reason: "hide_money" },
    });
    expect((await close(acct, { ...body, business_date: addDays(today, 1) })).json().code).toBe("validation");
    expect((await close(partnerY, body)).statusCode).toBe(403); // not their plant
    expect((await close(acct, { ...body, counted_cash_paise: 400_000 })).json().code).toBe("day_closed");
    // the plant's day_close_roles are respected: take the accountant off the list
    await updateSettings(h, T, plants.open!, { dayCloseRoles: ["owner"] });
    expect((await close(acct, { plant_id: plants.open!, counted_cash_paise: 0 })).statusCode).toBe(403);
    expect((await call(h, acct, "GET", `/v1/day-closings?plant=${plants.open!}`)).statusCode).toBe(403);
    expect((await call(h, owner, "GET", `/v1/day-closings?plant=${plants.open!}`)).json()).toMatchObject({
      closed: false,
      closing: null,
    });
    await updateSettings(h, T, plants.open!, { dayCloseRoles: ["owner", "partner", "accountant"] });
  });
});

describe("34: backdated entry into a counted day lands and marks the count; the owner reopens with a fresh TOTP code", () => {
  const D = noonIST(3);
  const dDate = D.slice(0, 10);
  let closingId = "";
  let payId = "";

  it("closing a past day never locks it: late entries land and the count is marked as changed", async () => {
    const p = plants.close!;
    const c = await seedParty(h, T, "Closed Day Customer");
    const pay = payment(p, c, 200_000, { device_at: D });
    payId = pay.entity_id;
    await push(h, acct, [pay]);
    const res = await close(owner, { plant_id: p, business_date: dDate, counted_cash_paise: 200_000 });
    expect(res.statusCode).toBe(201);
    closingId = res.json().id;
    expect(res.json().business_date).toBe(dDate);
    expect(new Date(res.json().closed_server_at).getTime()).toBeGreaterThan(Date.now() - 10_000); // not the day's own date
    const marks = async () =>
      (await call(h, owner, "GET", "/v1/attention"))
        .json()
        .items.filter(
          (i: { category: string; entity_id: string }) =>
            i.category === "count_changed" && i.entity_id === closingId,
        );
    expect(await marks()).toEqual([]); // nothing changed yet

    for (const who of [operator, partner, owner]) {
      const [r] = await push(h, who, [expense(p, 50_000, { device_at: D })]);
      expect(r).toMatchObject({ status: "applied" });
    }
    expect((await webTrip(owner, p, c, 1000, { device_at: D })).statusCode).toBe(201); // credit: no cash
    expect(await book(owner, p, dDate)).toMatchObject({ closed: true, cash_in_hand_paise: 50_000 });
    expect(await marks()).toEqual([
      expect.objectContaining({ plant_id: p, ref: dDate, difference_paise: -150_000 }),
    ]);
    // the counted day's own record can still be deleted; the mark follows the cash
    const [del] = await push(h, owner, [op("payments", {}, { entity_id: payId, action: "delete" })]);
    expect(del).toMatchObject({ status: "applied" });
    expect((await marks())[0]).toMatchObject({ difference_paise: -350_000 });
    const [back] = await push(h, owner, [op("payments", {}, { entity_id: payId, action: "restore" })]);
    expect(back).toMatchObject({ status: "applied" });
  });

  it("a change on an earlier counted day marks that day only, not the later counts", async () => {
    const p = plants.close!;
    const later = noonIST(2).slice(0, 10);
    const res = await close(owner, { plant_id: p, business_date: later, counted_cash_paise: 50_000 });
    expect(res.statusCode).toBe(201);
    const items = (await call(h, owner, "GET", "/v1/attention")).json().items;
    const ids = items
      .filter((i: { category: string }) => i.category === "count_changed")
      .map((i: { entity_id: string }) => i.entity_id);
    expect(ids).toContain(closingId);
    expect(ids).not.toContain(res.json().id);
    // tidy up for the reopen tests below: reopen the later day
    expect((await reopen(owner, res.json().id, await totp.fresh())).statusCode).toBe(200);
  });

  it("only the owner can reopen, and only with a valid, unused authenticator code", async () => {
    for (const who of [operator, partner, acct])
      expect((await reopen(who, closingId, "123456")).json().code).toBe("forbidden");
    const needs = async (code?: string) => (await reopen(owner, closingId, code)).json();
    expect(await needs()).toMatchObject({ code: "needs_2fa", details: { reason: "code_required" } });
    expect(await needs("12345")).toMatchObject({ details: { reason: "code_required" } });
    expect(await needs("000000")).toMatchObject({ code: "needs_2fa", details: { reason: "invalid_code" } });
    expect(await reopen(owner, newId(), await totp.fresh())).toMatchObject({ statusCode: 404 }); // code accepted, nothing to reopen

    const code = await totp.fresh();
    const res = await reopen(owner, closingId, code);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: closingId,
      reopened_at: expect.any(String),
      reopened_by: T.ownerUserId,
    });
    // the same code cannot be replayed
    expect((await reopen(owner, closingId, code)).json()).toMatchObject({
      code: "needs_2fa",
      details: { reason: "code_used" },
    });
    // a fresh code on a day that is already open
    expect((await reopen(owner, closingId, await totp.fresh())).json().code).toBe("validation");
  });

  it("the reopened day shows as open, and a new count clears the mark", async () => {
    const p = plants.close!;
    expect(await book(owner, p, dDate)).toMatchObject({
      closed: false,
      cash_in_hand_paise: 50_000,
      closing: { reopened_at: expect.any(String) },
    });

    const again = await close(owner, { plant_id: p, business_date: dDate, counted_cash_paise: 50_000 });
    expect(again.statusCode).toBe(201);
    expect(again.json()).toMatchObject({
      id: closingId,
      expected_cash_paise: 50_000,
      difference_paise: 0,
      reopened_at: null,
    });
    const items = (await call(h, owner, "GET", "/v1/attention")).json().items;
    expect(
      items.filter(
        (i: { category: string; plant_id: string }) => i.category === "count_changed" && i.plant_id === p,
      ),
    ).toEqual([]);
    const actions = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, "day_closings"), eq(schema.auditLog.entityId, closingId))),
    );
    expect(actions.map((a) => a.action).sort()).toEqual(["close", "close", "reopen"]);
  });
});

describe("step-up 2FA (requireFresh2FA)", () => {
  it("an owner who never confirmed an authenticator is not_enrolled; repeated wrong codes lock the user for a while", async () => {
    const userId = await addMember(h, T, {
      phone: "+919800000208",
      role: "owner",
      plantIds: [plants.close!],
    });
    const owner2 = await client(h, "+919800000208");
    const r = await reopen(owner2, newId(), "123456");
    expect(r.json()).toMatchObject({ code: "needs_2fa", details: { reason: "not_enrolled" } });

    const t2 = await enrollTotp(h, owner2, userId);
    for (let i = 0; i < 5; i++)
      expect((await reopen(owner2, newId(), "000000")).json().details.reason).toBe("invalid_code");
    // even the right code waits now
    expect((await reopen(owner2, newId(), await t2.fresh())).statusCode).toBe(429);
    await h.redis.del(`crusherdesk:2fa:fail:${userId}`);
    expect((await reopen(owner2, newId(), await t2.fresh())).statusCode).toBe(404); // accepted, id unknown
  });
});

describe("35: a day nobody closes stays open; the next day opens with the computed balance", () => {
  it("opening carries over, late entries into the open day are fine, closing it later uses server time", async () => {
    const p = plants.open!;
    const c = await seedParty(h, T, "Open Day Customer");
    const d1 = noonIST(2);
    const d2 = noonIST(1);
    const day1 = d1.slice(0, 10);
    const day2 = d2.slice(0, 10);
    await push(h, acct, [payment(p, c, 700_000, { device_at: d1 })]);
    expect(await book(owner, p, day1)).toMatchObject({
      opening_paise: 0,
      cash_in_hand_paise: 700_000,
      closed: false,
    });
    expect(await book(owner, p, day2)).toMatchObject({
      opening_paise: 700_000,
      cash_in_hand_paise: 700_000,
      closed: false,
    });

    // an entry for the still-open first day arrives late: accepted, and the next opening follows
    const [late] = await push(h, operator, [expense(p, 100_000, { device_at: d1 })]);
    expect(late!.status).toBe("applied");
    await push(h, acct, [payment(p, c, 50_000, { device_at: d2 })]);
    expect(await book(owner, p, day2)).toMatchObject({ opening_paise: 600_000, cash_in_hand_paise: 650_000 });

    // closing the old day counts only what was in the drawer at its end
    const res = await close(owner, { plant_id: p, business_date: day1, counted_cash_paise: 600_000 });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      business_date: day1,
      expected_cash_paise: 600_000,
      difference_paise: 0,
    });
    expect(new Date(res.json().closed_server_at).getTime()).toBeGreaterThan(Date.now() - 10_000);
    expect(await book(owner, p, day2)).toMatchObject({ closed: false });
  });
});

describe("50 / 51: money views are for money roles, never operators or Hide Money", () => {
  it("operator and Hide Money members get 403 on ledger, cash book and closing", async () => {
    const p = plants.cash!;
    const c = await seedParty(h, T, "Viewed Customer");
    for (const who of [operator, opHM, partnerHM]) {
      for (const url of [
        `/v1/cashbook?plant=${p}`,
        `/v1/parties/${c}/ledger`,
        `/v1/day-closings?plant=${p}`,
      ]) {
        const res = await call(h, who, "GET", url);
        expect([url, res.statusCode, res.json().code]).toEqual([url, 403, "forbidden"]);
        expect(res.body).not.toMatch(/paise/);
      }
      expect((await close(who, { plant_id: p, counted_cash_paise: 0 })).statusCode).toBe(403);
    }
    // accountant and partner see them
    expect((await call(h, acct, "GET", `/v1/cashbook?plant=${p}`)).statusCode).toBe(200);
    expect((await call(h, partner, "GET", `/v1/parties/${c}/ledger`)).statusCode).toBe(200);
  });
});

describe("52: member removed while their device was offline", () => {
  it("the next push or pull is device_revoked", async () => {
    await addMember(h, T, {
      phone: "+919800000209",
      role: "operator",
      plantIds: [plants.x!],
      historyDays: 2,
    });
    const phone = await client(h, "+919800000209", "android");
    expect((await call(h, phone, "GET", "/v1/sync/pull?cursor=0")).statusCode).toBe(200);
    await as(h, T, (tx) =>
      tx.execute(
        sql`update memberships set active = false where user_id = (select user_id from devices where id = ${phone.deviceId})`,
      ),
    );
    const push1 = await call(h, phone, "POST", "/v1/sync/push", { ops: [expense(plants.x!, 1000)] });
    expect(push1.statusCode).toBe(401);
    expect(push1.json().code).toBe("device_revoked");
    expect((await call(h, phone, "GET", "/v1/sync/pull?cursor=0")).json().code).toBe("device_revoked");
  });
});

describe("53: a partner restricted to one plant sees only that plant", () => {
  it("cash book, trip search and party ledger are limited to plant Y", async () => {
    const x = plants.x!;
    const y = plants.y!;
    const c = await seedParty(h, T, "Two Plant Customer");
    await webTrip(owner, x, c, 1000); // ₹2,800 at X
    await webTrip(owner, y, c, 2000); // ₹5,600 at Y
    await push(h, acct, [payment(x, c, 100_000), payment(y, c, 200_000)]);

    expect((await call(h, partnerY, "GET", `/v1/cashbook?plant=${x}`)).statusCode).toBe(403);
    expect((await book(partnerY, y)).cash_in_hand_paise).toBe(200_000);

    const trips = await call(h, partnerY, "GET", `/v1/trips?party=${c}`);
    expect(trips.json().trips.map((t: Json) => t.plantId)).toEqual([y]);
    expect((await call(h, partnerY, "GET", `/v1/trips?party=${c}&plant=${x}`)).statusCode).toBe(403);
    expect((await call(h, owner, "GET", `/v1/trips?party=${c}`)).json().trips).toHaveLength(2);

    const l = await ledger(partnerY, c);
    expect(l.rows.map((r: Json) => [r.source_type, r.balance_paise])).toEqual([
      ["trip", 560_000],
      ["payment", 360_000],
    ]);
    expect((await ledger(owner, c)).closing_paise).toBe(280_000 + 560_000 - 300_000);
  });
});
