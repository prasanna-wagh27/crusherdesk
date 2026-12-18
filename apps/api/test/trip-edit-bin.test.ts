import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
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
  startHarness,
  type Tenant,
} from "./support.ts";

// Trip edit and Bin with immutable audit (docs/spec/logging-security.md §19 "Trip edit and Bin",
// calc-posting.md "Edits"): operators and owners edit and bin with a reason, every side effect moves in
// one transaction, owners/partners restore on the web, and no role can purge a trip.

let h: Harness;
let T: Tenant;
let P2: string;
let owner: Client;
let partner: Client;
let operator: Client; // web, plant 1 only, 2-day window
let phone: Client; // the same kind of operator on a cabin phone
let opHM: Client; // Hide Money operator
let acct: Client;
const ids = { c1: "", c2: "", m1: "", m2: "" };
const today = () => businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Edit Bin Co", "+919433000701", "E1");
  P2 = await addPlant(h, T, "E2");
  ids.c1 = await seedParty(h, T, "First Customer");
  ids.c2 = await seedParty(h, T, "Second Customer");
  ids.m1 = await seedMaterial(h, T, "Grit", { defaultRatePaise: 280_000 });
  ids.m2 = await seedMaterial(h, T, "Dust", { defaultRatePaise: 100_000 });
  await addMember(h, T, { phone: "+919433000702", role: "partner", plantIds: [T.plantId, P2] });
  await addMember(h, T, { phone: "+919433000703", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, { phone: "+919433000704", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, {
    phone: "+919433000705",
    role: "operator",
    plantIds: [T.plantId],
    historyDays: 2,
    hideMoney: true,
  });
  await addMember(h, T, { phone: "+919433000706", role: "accountant", plantIds: [T.plantId, P2] });
  owner = await client(h, T.ownerPhone);
  partner = await client(h, "+919433000702");
  operator = await client(h, "+919433000703");
  phone = await client(h, "+919433000704", "android");
  opHM = await client(h, "+919433000705");
  acct = await client(h, "+919433000706");
});
afterAll(async () => h.close());

const newTrip = async (over: Json = {}, c: Client = owner): Promise<Json> => {
  const res = await call(h, c, "POST", "/v1/trips", {
    plant_id: T.plantId,
    vehicle_reg: "MH12AB1234",
    party_id: ids.c1,
    items: [{ material_id: ids.m1, qty_milli: 2000 }],
    pay_mode: "credit",
    ...over,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().trip;
};
const cashTrip = (amount = 560_000, over: Json = {}) =>
  newTrip({ pay_mode: "cash", gate_payment: { method: "cash", amount_paise: amount }, ...over });

const row = (id: string) =>
  as(h, T, async (tx) => {
    const [trip] = await tx.select().from(schema.trips).where(eq(schema.trips.id, id));
    const items = await tx
      .select()
      .from(schema.tripItems)
      .where(and(eq(schema.tripItems.tripId, id), isNull(schema.tripItems.deletedAt)));
    const payments = await tx.select().from(schema.payments).where(eq(schema.payments.tripId, id));
    const live = payments.filter((p) => !p.deletedAt).map((p) => p.id);
    const party = await tx
      .select()
      .from(schema.partyPostings)
      .where(
        and(
          inArray(schema.partyPostings.sourceId, [id, ...payments.map((p) => p.id)]),
          isNull(schema.partyPostings.deletedAt),
        ),
      );
    const cash = await tx
      .select()
      .from(schema.cashPostings)
      .where(
        and(
          inArray(schema.cashPostings.sourceId, [id, ...payments.map((p) => p.id)]),
          isNull(schema.cashPostings.deletedAt),
        ),
      );
    const stock = await tx
      .select()
      .from(schema.stockPostings)
      .where(and(eq(schema.stockPostings.sourceId, id), isNull(schema.stockPostings.deletedAt)));
    const audit = await tx
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, "trips"), eq(schema.auditLog.entityId, id)));
    return { trip: trip!, items, payments, live, party, cash, stock, audit };
  });

const edit = (c: Client, trip: Json, changes: Json, reason: Json | null = { code: "wrong_quantity" }) =>
  call(h, c, "PATCH", `/v1/trips/${trip.id}`, {
    base_version: trip.version,
    changes,
    ...(reason ? { reason } : {}),
  });
const bin = (c: Client, id: string, reason: Json | null = { code: "duplicate_entry" }) =>
  call(h, c, "POST", `/v1/trips/${id}/bin`, reason ? { reason } : {});
const restore = (c: Client, id: string, reason: Json | null = { code: "deleted_by_mistake" }) =>
  call(h, c, "POST", `/v1/trips/${id}/restore`, reason ? { reason } : {});
const balance = (party: string) =>
  as(h, T, async (tx) => {
    const rows = await tx
      .select()
      .from(schema.partyPostings)
      .where(and(eq(schema.partyPostings.partyId, party), isNull(schema.partyPostings.deletedAt)));
    return rows.reduce((n, r) => n + r.debitPaise - r.creditPaise, 0);
  });
const lastAudit = (r: Awaited<ReturnType<typeof row>>, action: string) =>
  r.audit
    .filter((a) => a.action === action)
    .sort((a, b) => +a.at - +b.at)
    .at(-1);

describe("trip edit", () => {
  it("an operator edits another member's trip (party, material, qty, pay mode) with a reason: every side effect moves together", async () => {
    const t = await cashTrip();
    const before = await row(t.id);
    const c1Before = await balance(ids.c1);
    const c2Before = await balance(ids.c2);
    const res = await edit(
      operator,
      t,
      {
        items: [{ id: before.items[0]!.id, material_id: ids.m2, qty_milli: 3000 }],
        party_id: ids.c2,
        pay_mode: "upi",
        vehicle_reg: "mh 12 cd 9999",
        note: "loaded at gate 2",
      },
      { code: "wrong_party", note: "booked on the wrong name" },
    );
    expect(res.statusCode, res.body).toBe(200);
    const after = await row(t.id);
    // the slip number is kept; the trip is re-priced from the rate card (3 brass × ₹1,000)
    expect(after.trip).toMatchObject({
      challanNo: t.challanNo,
      partyId: ids.c2,
      payMode: "upi",
      vehicleReg: "MH12CD9999",
      note: "loaded at gate 2",
      totalPaise: 300_000,
      paidNowPaise: 300_000,
    });
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({ materialId: ids.m2, qtyMilli: 3000 });
    // stock: only the new material is sold
    expect(after.stock.map((s) => [s.materialId, s.deltaBrassMilli])).toEqual([[ids.m2, -3000]]);
    // the same gate payment moved to the new customer, now UPI for the new total: no cash left behind
    expect(after.live).toEqual(before.live);
    expect(after.payments[0]).toMatchObject({ partyId: ids.c2, method: "upi", amountPaise: 300_000 });
    expect(after.cash).toEqual([]);
    // old customer back to where they were before this trip; the new one owes nothing (paid by UPI)
    expect(await balance(ids.c1)).toBe(c1Before); // the cash trip was paid in full: net 0 either way
    expect(await balance(ids.c2)).toBe(c2Before);
    expect(after.party.every((p) => p.partyId === ids.c2)).toBe(true);
    expect(after.party.reduce((n, p) => n + p.debitPaise - p.creditPaise, 0)).toBe(0);
    // one immutable audit row with who, why, where and the exact diff
    const audit = lastAudit(after, "trip.edited")!;
    expect(audit.new).toMatchObject({
      reason_code: "wrong_party",
      reason_note: "booked on the wrong name",
      actor_role: "operator",
      plant_id: T.plantId,
      challan_no: t.challanNo,
    });
    const diff = (audit.new as Json).diff as Json[];
    expect(diff).toEqual(
      expect.arrayContaining([
        { field: "vehicleReg", before: "MH12AB1234", after: "MH12CD9999" },
        { field: "partyName", before: "First Customer", after: "Second Customer" },
        { field: "payMode", before: "cash", after: "upi" },
        { field: "note", before: null, after: "loaded at gate 2" },
        { field: "totalPaise", before: 560_000, after: 300_000 },
        { field: "item.material", item: "Grit", before: "Grit", after: "Dust" },
        { field: "item.qty", item: "Dust", unit: "brass", before: 2000, after: 3000 },
        { field: "gate.method", before: "cash", after: "upi" },
        { field: "gate.amount", before: 560_000, after: 300_000 },
      ]),
    );
    expect(audit.old).toMatchObject({ id: t.id, partyId: ids.c1 });
  });

  it("is refused without a reason, for another plant, on a stale version, for an accountant and once billed", async () => {
    const t = await newTrip();
    const changes = { items: [{ id: (await row(t.id)).items[0]!.id, qty_milli: 2500 }] };
    expect((await edit(operator, t, changes, null)).statusCode).toBe(400);
    expect((await edit(operator, t, changes, { code: "other" })).statusCode).toBe(400); // other needs a note
    expect((await edit(acct, t, changes)).json().code).toBe("forbidden");
    expect((await edit(operator, { ...t, version: t.version + 5 }, changes)).json().code).toBe(
      "stale_preview",
    );
    const elsewhere = await newTrip({ plant_id: P2 });
    const far = await edit(operator, elsewhere, {
      items: [{ id: (await row(elsewhere.id)).items[0]!.id, qty_milli: 2500 }],
    });
    expect([403, 404]).toContain(far.statusCode);
    // billed: locked for edit and for the Bin, with a clear reason
    await as(h, T, (tx) =>
      tx.update(schema.trips).set({ invoiceId: newId(), status: "billed" }).where(eq(schema.trips.id, t.id)),
    );
    const billed = (await row(t.id)).trip;
    expect((await edit(owner, { ...t, version: billed.version }, changes)).json()).toMatchObject({
      code: "locked",
      details: { reason: "already_billed" },
    });
    expect((await bin(owner, t.id)).json()).toMatchObject({
      code: "locked",
      details: { reason: "already_billed" },
    });
    expect((await bin(operator, t.id)).statusCode).toBe(409);
  });

  it("operators stay inside their history window; owners and partners edit any unbilled trip", async () => {
    const old = await newTrip({ device_at: noonIST(5) });
    const line = (await row(old.id)).items[0]!.id;
    expect((await edit(operator, old, { items: [{ id: line, qty_milli: 2500 }] })).json()).toMatchObject({
      code: "locked",
      details: { reason: "history_window" },
    });
    expect((await bin(operator, old.id)).json()).toMatchObject({ details: { reason: "history_window" } });
    const res = await edit(partner, old, { items: [{ id: line, qty_milli: 2500 }] });
    expect(res.statusCode).toBe(200);
  });

  it("Hide Money: quantities only, priced by the server; money roles change the rate; price-locked operators cannot", async () => {
    const t = await newTrip();
    const line = (await row(t.id)).items[0]!.id;
    const withRate = await edit(opHM, t, { items: [{ id: line, qty_milli: 4000, rate_paise: 1 }] });
    expect(withRate.json()).toMatchObject({ code: "forbidden", details: { reason: "hide_money" } });
    const hm = await edit(opHM, t, { items: [{ id: line, qty_milli: 4000 }] });
    expect(hm.statusCode).toBe(200);
    for (const key of ["totalPaise", "taxablePaise", "discountPaise"])
      expect(hm.json()).not.toHaveProperty(key);
    expect(hm.json().items[0]).not.toHaveProperty("ratePaise");
    const priced = await row(t.id);
    expect(priced.trip).toMatchObject({ totalPaise: 1_120_000, pricingSource: "server" }); // 4 × ₹2,800

    const locked = await edit(operator, priced.trip, {
      items: [{ id: line, qty_milli: 4000, rate_paise: 300_000 }],
    });
    expect(locked.json()).toMatchObject({ code: "forbidden", details: { reason: "price_locked" } });
    const rated = await edit(
      owner,
      priced.trip,
      { items: [{ id: line, qty_milli: 4000, rate_paise: 300_000 }], discount_paise: 20_000 },
      { code: "other", note: "agreed price" },
    );
    expect(rated.statusCode).toBe(200);
    expect(rated.json()).toMatchObject({ totalPaise: 1_180_000, discountPaise: 20_000 });
    const diff = (lastAudit(await row(t.id), "trip.edited")!.new as Json).diff as Json[];
    expect(diff).toEqual(
      expect.arrayContaining([
        { field: "item.rate", item: "Grit", before: 280_000, after: 300_000 },
        { field: "discountPaise", before: 0, after: 20_000 },
      ]),
    );
  });

  it("pay mode: credit → partial takes the typed amount (never over the total); cash ↔ UPI switches; credit removes it", async () => {
    const t = await newTrip(); // ₹5,600 on credit
    const line = (await row(t.id)).items[0]!.id;
    const items = [{ id: line, qty_milli: 2000 }];
    const over = await edit(
      owner,
      t,
      { items, pay_mode: "partial", gate_payment: { amount_paise: 600_000 } },
      {
        code: "payment_mode_change",
      },
    );
    expect(over.json().details.keys).toContain("gate_exceeds_total");
    const part = await edit(
      owner,
      t,
      { items, pay_mode: "partial", gate_payment: { method: "cash", amount_paise: 100_000 } },
      { code: "payment_mode_change" },
    );
    expect(part.statusCode, part.body).toBe(200);
    let r = await row(t.id);
    expect(r.payments.filter((p) => !p.deletedAt)).toEqual([
      expect.objectContaining({ method: "cash", amountPaise: 100_000, partyId: ids.c1 }),
    ]);
    expect(r.cash.map((c) => c.amountPaise)).toEqual([100_000]);
    expect(r.trip.paidNowPaise).toBe(100_000);

    // a smaller load keeps the part payment (never above the new total)
    const smaller = await edit(owner, r.trip, { items: [{ id: line, qty_milli: 1000 }] });
    expect(smaller.statusCode).toBe(200);
    r = await row(t.id);
    expect(r.payments.find((p) => !p.deletedAt)?.amountPaise).toBe(100_000);

    const full = await edit(owner, r.trip, { items, pay_mode: "upi" }, { code: "payment_mode_change" });
    expect(full.statusCode).toBe(200);
    r = await row(t.id);
    expect(r.payments.filter((p) => !p.deletedAt)).toEqual([
      expect.objectContaining({ method: "upi", amountPaise: 560_000 }),
    ]);
    expect(r.cash).toEqual([]);

    const credit = await edit(owner, r.trip, { items, pay_mode: "credit" }, { code: "payment_mode_change" });
    expect(credit.statusCode).toBe(200);
    r = await row(t.id);
    expect(r.live).toEqual([]);
    expect(r.trip.paidNowPaise).toBe(0);
    expect(r.party.filter((p) => p.sourceType === "payment")).toEqual([]);
    expect(r.party.find((p) => p.sourceType === "trip")?.debitPaise).toBe(560_000);
  });
});

describe("trip Bin and restore", () => {
  it("an operator bins an uninvoiced trip with a reason: gone from KPIs, lists, dues, cash, stock and reports; gate payment reversed", async () => {
    const dash = async () => (await call(h, owner, "GET", `/v1/dashboard?plant=${T.plantId}`)).json();
    const cashInHand = async () =>
      (await call(h, owner, "GET", `/v1/cashbook?plant=${T.plantId}`)).json().cash_in_hand_paise;
    const sales = async () =>
      (
        await call(
          h,
          owner,
          "GET",
          `/v1/reports/daily-sales?plant=${T.plantId}&from=${today()}&to=${today()}`,
        )
      ).json();
    const [d0, h0, s0, b0] = [await dash(), await cashInHand(), await sales(), await balance(ids.c1)];
    const t = await cashTrip(500_000); // ₹5,600 trip, ₹5,000 cash at the gate
    const live = await row(t.id);
    const d1 = await dash();
    expect(d1.trips).toBe(d0.trips + 1);
    expect(await cashInHand()).toBe(h0 + 500_000);

    expect((await bin(operator, t.id, null)).statusCode).toBe(400); // a reason is required
    const res = await bin(operator, t.id, { code: "duplicate_entry", note: "entered twice" });
    expect(res.statusCode, res.body).toBe(200);

    const d2 = await dash();
    expect([d2.trips, d2.sales_paise, d2.cash_paise, d2.udhari_paise]).toEqual([
      d0.trips,
      d0.sales_paise,
      d0.cash_paise,
      d0.udhari_paise,
    ]);
    expect(await cashInHand()).toBe(h0);
    expect(JSON.stringify(await sales())).toBe(JSON.stringify(s0));
    expect(await balance(ids.c1)).toBe(b0);
    const listed = (await call(h, owner, "GET", `/v1/trips?plant=${T.plantId}`)).json().trips as Json[];
    expect(listed.some((x) => x.id === t.id)).toBe(false);
    const after = await row(t.id);
    expect(after.trip).toMatchObject({ binReason: "duplicate_entry", binNote: "entered twice" });
    expect(after.trip.deletedAt).not.toBeNull();
    expect([after.party, after.cash, after.stock, after.live]).toEqual([[], [], [], []]);
    const audit = lastAudit(after, "trip.binned")!;
    expect(audit.new).toMatchObject({
      reason_code: "duplicate_entry",
      reason_note: "entered twice",
      actor_role: "operator",
      challan_no: t.challanNo,
      gate_payment_ids: live.live,
      snapshot: { trip: { id: t.id, totalPaise: 560_000 } },
    });

    // still in the Bin (owner) with who and why; numbers are never reused
    const binList = (await call(h, owner, "GET", "/v1/recycle-bin")).json().items as Json[];
    expect(binList.find((i) => i.id === t.id)).toMatchObject({
      entity: "trips",
      ref: t.challanNo,
      purgeable: false,
      deleted_by_name: "operator",
      trip: { party_name: "First Customer", reason_code: "duplicate_entry", reason_note: "entered twice" },
    });
    const next = await newTrip();
    expect(next.challanNo).not.toBe(t.challanNo);
    // operators neither see the Bin nor restore; nobody purges a trip
    expect((await call(h, operator, "GET", "/v1/recycle-bin")).statusCode).toBe(403);
    expect((await restore(operator, t.id)).statusCode).toBe(403);
    expect((await restore(opHM, t.id)).statusCode).toBe(403);
    const purge = await call(
      h,
      owner,
      "POST",
      "/v1/recycle-bin/purge",
      { ids: [t.id] },
      { "x-totp-code": "000000" },
    );
    expect(purge.statusCode).toBeGreaterThanOrEqual(400);
    expect((await row(t.id)).trip).toBeDefined();
    // a second bin changes nothing
    expect((await bin(operator, t.id)).statusCode).toBe(200);
    expect((await row(t.id)).audit.filter((a) => a.action === "trip.binned")).toHaveLength(1);
  });

  it("partners and Hide Money operators bin too; an accountant cannot", async () => {
    const a = await newTrip();
    const b = await newTrip();
    expect((await bin(partner, a.id, { code: "cancelled_load" })).statusCode).toBe(200);
    expect((await bin(opHM, b.id, { code: "wrong_vehicle" })).statusCode).toBe(200);
    const c = await newTrip();
    expect((await bin(acct, c.id)).json().code).toBe("forbidden");
  });

  it("the owner restores atomically: postings and exactly the binned gate payment come back; trip.restored", async () => {
    const t = await cashTrip(560_000);
    const before = await row(t.id);
    const b0 = await balance(ids.c1);
    expect((await bin(owner, t.id, { code: "wrong_quantity" })).statusCode).toBe(200);
    expect((await restore(owner, t.id, null)).statusCode).toBe(400);
    const res = await restore(partner, t.id);
    expect(res.statusCode, res.body).toBe(200);
    const after = await row(t.id);
    expect(after.trip).toMatchObject({ deletedAt: null, binReason: null, challanNo: t.challanNo });
    expect(after.live).toEqual(before.live);
    expect(after.cash.map((c) => c.amountPaise)).toEqual([560_000]);
    expect(after.stock.map((s) => s.deltaBrassMilli)).toEqual([-2000]);
    expect(await balance(ids.c1)).toBe(b0);
    expect(lastAudit(after, "trip.restored")!.new).toMatchObject({
      reason_code: "deleted_by_mistake",
      actor_role: "partner",
      gate_payment_ids: before.live,
    });
    expect((await restore(owner, t.id)).statusCode).toBe(200); // already back: nothing changes
  });

  it("history: owners read who, when, why and the before/after; operators and Hide Money do not", async () => {
    const t = await newTrip();
    const line = (await row(t.id)).items[0]!.id;
    await edit(
      operator,
      t,
      { items: [{ id: line, qty_milli: 3000 }] },
      { code: "wrong_quantity", note: "3 brass" },
    );
    await bin(operator, t.id, { code: "duplicate_entry" });
    await restore(owner, t.id);
    const res = await call(h, owner, "GET", `/v1/trips/${t.id}/history`);
    expect(res.statusCode).toBe(200);
    const entries = res.json().entries as Json[];
    expect(entries.map((e) => e.action)).toEqual(["create", "trip.edited", "trip.binned", "trip.restored"]);
    expect(entries[1]).toMatchObject({
      actor_name: "operator",
      actor_role: "operator",
      reason_code: "wrong_quantity",
      reason_note: "3 brass",
      changes: expect.arrayContaining([
        { field: "item.qty", item: "Grit", unit: "brass", before: 2000, after: 3000 },
      ]),
    });
    expect(entries[2]).toMatchObject({ reason_code: "duplicate_entry", actor_name: "operator" });
    for (const c of [operator, opHM, acct])
      expect((await call(h, c, "GET", `/v1/trips/${t.id}/history`)).statusCode).toBe(403);
  });
});

describe("phones and older apps", () => {
  it("a cabin phone edits all fields and bins with a reason; an older app's ops land as not_given and show in Needs Attention", async () => {
    const t = await cashTrip(560_000);
    const line = (await row(t.id)).items[0]!.id;
    // newer app: full edit with a reason through sync
    const [edited] = await push(h, phone, [
      op(
        "trips",
        {
          cabin_edit: {
            items: [{ id: line, qty_milli: 1000 }],
            party_id: ids.c2,
            pay_mode: "credit",
            reason: { code: "wrong_party" },
          },
        },
        { entity_id: t.id, base_version: t.version },
      ),
    ]);
    expect(edited).toMatchObject({ status: "applied" });
    let r = await row(t.id);
    expect(r.trip).toMatchObject({ partyId: ids.c2, payMode: "credit", totalPaise: 280_000 });
    expect(r.live).toEqual([]); // credit: the gate cash went back out of the drawer
    expect(lastAudit(r, "trip.edited")?.flags ?? []).not.toContain("reason_not_given");

    // older app: quantity-only edit with no reason
    const [old] = await push(h, phone, [
      op(
        "trips",
        { cabin_edit: { items: [{ id: line, qty_milli: 1500 }] } },
        {
          entity_id: t.id,
          base_version: r.trip.version,
        },
      ),
    ]);
    expect(old).toMatchObject({ status: "applied" });
    r = await row(t.id);
    expect(lastAudit(r, "trip.edited")).toMatchObject({
      flags: expect.arrayContaining(["reason_not_given"]),
      new: expect.objectContaining({ reason_code: "not_given" }),
    });

    // older app delete without a reason, and a newer one with
    const u = await newTrip();
    expect((await push(h, phone, [op("trips", {}, { entity_id: u.id, action: "delete" })]))[0]).toMatchObject(
      {
        status: "applied",
      },
    );
    expect(lastAudit(await row(u.id), "trip.binned")).toMatchObject({
      flags: ["reason_not_given"],
      new: expect.objectContaining({ reason_code: "not_given" }),
    });
    const v = await newTrip();
    const [withReason] = await push(h, phone, [
      op("trips", { reason: { code: "cancelled_load" } }, { entity_id: v.id, action: "delete" }),
    ]);
    expect(withReason).toMatchObject({ status: "applied" });
    expect((await row(v.id)).trip.binReason).toBe("cancelled_load");
    const [bad] = await push(h, phone, [
      op("trips", { reason: { code: "nonsense" } }, { entity_id: (await newTrip()).id, action: "delete" }),
    ]);
    expect(bad).toMatchObject({ status: "rejected", code: "validation" });

    const attention = (await call(h, owner, "GET", "/v1/attention")).json().items as Json[];
    expect(attention).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity_id: t.id, code: "reason_not_given", category: "edit" }),
        expect.objectContaining({ entity_id: u.id, category: "delete" }),
        expect.objectContaining({ entity_id: v.id, category: "delete" }),
      ]),
    );
  });

  it("a phone's pull stays consistent through a web edit, bin and restore", async () => {
    const start = (await call(h, phone, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json();
    let cursor = start.next_cursor as number;
    const drain = async () => {
      const all: Record<string, Json[]> = {};
      for (;;) {
        const page = (await call(h, phone, "GET", `/v1/sync/pull?cursor=${cursor}&limit=1000`)).json();
        for (const [k, v] of Object.entries(page.rows as Record<string, Json[]>))
          all[k] = [...(all[k] ?? []), ...v];
        cursor = page.next_cursor;
        if (!page.has_more) return all;
      }
    };
    const t = await cashTrip(560_000);
    await drain();
    const line = (await row(t.id)).items[0]!.id;
    expect((await edit(owner, t, { items: [{ id: line, qty_milli: 3000 }] })).statusCode).toBe(200);
    let got = await drain();
    expect(got.trips?.find((x) => x.id === t.id)).toMatchObject({ totalPaise: 840_000, deletedAt: null });
    expect(got.payments?.find((p) => p.tripId === t.id)).toMatchObject({ amountPaise: 840_000 });

    expect((await bin(owner, t.id)).statusCode).toBe(200);
    got = await drain();
    expect(got.trips?.find((x) => x.id === t.id)?.deletedAt).not.toBeNull();
    expect(got.payments?.find((p) => p.tripId === t.id)?.deletedAt).not.toBeNull();
    // the retired postings arrive as removals, so the phone's balances drop them
    const removed = [...(got.party_postings ?? []), ...(got.cash_postings ?? [])].filter(
      (p) => p.deletedAt !== null,
    );
    expect(removed.length).toBeGreaterThanOrEqual(2);

    expect((await restore(owner, t.id)).statusCode).toBe(200);
    got = await drain();
    expect(got.trips?.find((x) => x.id === t.id)).toMatchObject({ deletedAt: null, totalPaise: 840_000 });
    expect(got.payments?.find((p) => p.tripId === t.id)).toMatchObject({ deletedAt: null });
    expect((got.party_postings ?? []).some((p) => p.sourceId === t.id && p.deletedAt === null)).toBe(true);
  });
});
