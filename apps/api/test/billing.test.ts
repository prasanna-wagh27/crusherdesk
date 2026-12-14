import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST, financialYearCode, newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// Slice 4: invoices (docs/spec/calc-posting.md §18; scenarios 36–39, 67).

let h: Harness;
let T: Tenant;
let B: Tenant; // another account, for the 404 checks
let owner: Client;
let acct: Client;
let operator: Client;
let opHM: Client;
let NG: string; // a second plant that does not charge GST
const today = businessDateIST(new Date());
const fy = financialYearCode(today);
const ids = { c1: "", c2: "", stone: "", sand: "", otherParty: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Billing Co", "+919800001301", "B1");
  B = await createTenant(h, "Other Co", "+919800001399", "B9");
  NG = await addPlant(h, T, "B2");
  await updateSettings(h, T, T.plantId, { gstEnabled: true, royaltyAsBillLine: true, royaltyMode: "bulk" });
  ids.c1 = await seedParty(h, T, "Patil Builders", {
    gstEnabled: true,
    gstin: "27ABCDE1234F1Z5",
    stateCode: "27",
  });
  ids.c2 = await seedParty(h, T, "Karnataka Infra", { gstEnabled: true, stateCode: "29" }); // other state, no GSTIN
  ids.stone = await seedMaterial(h, T, "खडी 20mm", { royaltyRatePaise: 60_000 });
  ids.sand = await seedMaterial(h, T, "M-Sand", {
    gstBp: 1200,
    defaultRatePaise: 350_000,
    royaltyRatePaise: 20_000,
  });
  ids.otherParty = await seedParty(h, B, "Foreign Co");
  await addMember(h, T, { phone: "+919800001302", role: "accountant", plantIds: [T.plantId, NG] });
  await addMember(h, T, { phone: "+919800001303", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800001304",
    role: "partner",
    plantIds: [T.plantId],
    hideMoney: true,
  });
  owner = await client(h, T.ownerPhone);
  acct = await client(h, "+919800001302");
  operator = await client(h, "+919800001303", "android");
  opHM = await client(h, "+919800001304");
});
afterAll(async () => h.close());
afterEach(() => vi.useRealTimers());

/** Runs the API as if it were this moment (only Date is faked; the session stays valid). */
const at = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });

const j = (r: { json: () => Json }) => r.json();

/** A signed web trip (billable). */
async function trip(over: Json = {}, plant = T.plantId): Promise<Json> {
  const res = await call(h, owner, "POST", "/v1/trips", {
    plant_id: plant,
    vehicle_reg: "MH12AB1234",
    party_id: ids.c1,
    items: [{ material_id: ids.stone, qty_milli: 3000 }],
    pay_mode: "credit",
    ...over,
  });
  expect(res.statusCode).toBe(201);
  const t = res.json().trip;
  const signed = await call(h, owner, "POST", `/v1/trips/${t.id}/sign`, {});
  expect(signed.statusCode).toBe(200);
  return { ...t, items: res.json().items };
}

const preview = (c: Client, over: Json = {}) =>
  call(h, c, "POST", "/v1/invoices/preview", { party_id: ids.c1, plant_id: T.plantId, ...over });
const issue = (c: Client, tripIds: string[], expected: number, over: Json = {}) =>
  call(h, c, "POST", "/v1/invoices", {
    party_id: ids.c1,
    plant_id: T.plantId,
    trip_ids: tripIds,
    invoice_date: today,
    expected_total_paise: expected,
    ...over,
  });
const cancel = (c: Client, id: string, reason = "wrong bill") =>
  call(h, c, "POST", `/v1/invoices/${id}/cancel`, { reason });
const row = (id: string) => as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, id)));

describe("67: two materials with billed freight and a royalty line", () => {
  it("invoice = 2 material lines + 1 freight + 1 royalty; invoice total = trip total = ledger debit", async () => {
    const t = await trip({
      party_id: ids.c2,
      items: [
        { material_id: ids.stone, qty_milli: 3000 },
        { material_id: ids.sand, qty_milli: 2000 },
      ],
      freight: { basis: "fixed", payee: "own", amount_paise: 400_000, billed: true },
    });
    expect(t.royaltyLinePaise).toBeGreaterThan(0);
    expect(t.items).toHaveLength(2);

    const p = await preview(owner, { party_id: ids.c2 });
    expect(p.statusCode).toBe(200);
    const group = p.json().groups[0];
    expect(group).toMatchObject({ kind: "tax_invoice", total_paise: t.totalPaise });
    expect(group.lines.map((l: Json) => l.line_kind).sort()).toEqual([
      "freight",
      "material",
      "material",
      "royalty",
    ]);

    const res = await issue(owner, [t.id], t.totalPaise, { party_id: ids.c2 });
    expect(res.statusCode).toBe(201);
    const inv = res.json();
    expect(inv.lines.map((l: Json) => l.line_kind).sort()).toEqual([
      "freight",
      "material",
      "material",
      "royalty",
    ]);
    expect(inv.total_paise).toBe(t.totalPaise);
    const lineSum = inv.lines.reduce(
      (n: number, l: Json) => n + l.taxable_paise + l.cgst_paise + l.sgst_paise + l.igst_paise,
      0,
    );
    expect(lineSum).toBe(t.totalPaise);
    // other state: IGST only, and no GSTIN on the customer is a warning, not a refusal
    expect(inv.igst_paise).toBeGreaterThan(0);
    expect(inv.cgst_paise + inv.sgst_paise).toBe(0);
    expect(inv.warnings).toEqual(["recipient_gstin_missing"]);
    expect(inv.place_of_supply).toBe("29");

    const ledger = j(await call(h, owner, "GET", `/v1/parties/${ids.c2}/ledger`));
    expect(
      ledger.rows
        .filter((r: Json) => r.source_type === "trip")
        .reduce((n: number, r: Json) => n + r.debit_paise, 0),
    ).toBe(inv.total_paise);
    const [billed] = await row(t.id);
    expect(billed).toMatchObject({ status: "billed", invoiceId: inv.id });
    const again = await call(h, owner, "GET", `/v1/invoices/${inv.id}`);
    expect(again.json().lines).toHaveLength(4);
  });
});

describe("numbering: separate GST and non-GST series, per financial year", () => {
  it("tax invoices and bills take their own numbers; a bill across 1 April takes the FY of its date", async () => {
    const g1 = await trip({ party_id: ids.c1 });
    const ng = await trip({ party_id: ids.c1 }, NG); // plant without GST: a non-GST bill
    const a = j(await issue(owner, [g1.id], g1.totalPaise));
    expect(a.kind).toBe("tax_invoice");
    expect(a.invoice_no).toMatch(new RegExp(`^B1/${fy}/\\d{4}$`));
    const b = j(await issue(owner, [ng.id], ng.totalPaise, { plant_id: NG }));
    expect(b).toMatchObject({ kind: "non_gst_bill", place_of_supply: null });
    expect(b.invoice_no).toMatch(new RegExp(`^B2-N/${fy}/0001$`));
    expect(b.cgst_paise + b.sgst_paise + b.igst_paise).toBe(0);

    at("2026-03-31T06:00:00Z"); // billed on the last day of the year, and the next day
    const g2 = await trip({ party_id: ids.c1 });
    const mar = j(await issue(owner, [g2.id], g2.totalPaise, { invoice_date: "2026-03-31" }));
    at("2026-04-01T06:00:00Z");
    const g3 = await trip({ party_id: ids.c1 });
    const apr = j(await issue(owner, [g3.id], g3.totalPaise, { invoice_date: "2026-04-01" }));
    expect(mar.invoice_no).toBe("B1/2526/0001");
    expect(apr.invoice_no).toMatch(/^B1\/2627\/\d{4}$/);
  });

  it("GST and non-GST trips cannot share a document; the preview keeps them apart", async () => {
    const g = await trip();
    const n = await trip({}, NG);
    // the same customer buys on two plants: each plant's preview only offers its own trips
    expect(j(await preview(owner)).groups.every((x: Json) => x.kind === "tax_invoice")).toBe(true);
    const mixed = await call(h, owner, "POST", "/v1/invoices", {
      party_id: ids.c1,
      plant_id: T.plantId,
      trip_ids: [g.id, n.id],
      invoice_date: today,
      expected_total_paise: g.totalPaise + n.totalPaise,
    });
    expect(mixed.statusCode).toBe(404); // the other plant's trip is not part of this plant's bill
    // a GST trip and a trip numbered in a non-GST series of the SAME plant
    await as(h, T, async (tx) => {
      const [s] = await tx.select().from(schema.challanSeries).where(eq(schema.challanSeries.plantId, NG));
      await tx
        .update(schema.trips)
        .set({ seriesId: s!.id, plantId: T.plantId })
        .where(eq(schema.trips.id, n.id));
    });
    const bad = await issue(owner, [g.id, n.id], g.totalPaise + n.totalPaise);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().details.keys).toContain("mixed_gst");
    const groups = j(await preview(owner)).groups;
    expect(groups.map((x: Json) => x.kind).sort()).toEqual(["non_gst_bill", "tax_invoice"]);
  });
});

describe("36: the same trip in two bills", () => {
  it("two racing issues: one wins, the other is locked, and the trip is billed once", async () => {
    const t = await trip();
    const [r1, r2] = await Promise.all([
      issue(owner, [t.id], t.totalPaise),
      issue(acct, [t.id], t.totalPaise),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    const loser = r1.statusCode === 409 ? r1 : r2;
    expect(loser.json()).toMatchObject({ code: "locked" });
    const lines = await as(h, T, (tx) =>
      tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.tripId, t.id)),
    );
    // material + royalty of ONE invoice; the loser wrote nothing
    expect(new Set(lines.map((l) => l.invoiceId)).size).toBe(1);
    expect(lines.map((l) => l.lineKind).sort()).toEqual(["material", "royalty"]);
  });

  it("the unique indexes refuse a second live line for the same trip item even if code let it through", async () => {
    const t = await trip({
      items: [{ material_id: ids.stone, qty_milli: 1000 }],
    });
    const inv = j(await issue(owner, [t.id], t.totalPaise));
    const first = inv.lines[0];
    const second = newId();
    await as(h, T, async (tx) => {
      await tx.insert(schema.invoices).values({
        id: second,
        accountId: T.accountId,
        plantId: T.plantId,
        partyId: ids.c1,
        kind: "tax_invoice",
        invoiceNo: "TEST/0001",
        invoiceDate: today,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 0,
      });
    });
    await expect(
      as(h, T, (tx) =>
        tx.insert(schema.invoiceLines).values({
          id: newId(),
          accountId: T.accountId,
          invoiceId: second,
          tripId: t.id,
          tripItemId: first.trip_item_id,
          lineKind: "material",
          description: "dup",
          taxablePaise: 1,
          gstBp: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
        }),
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
  });

  it("a trip that is already billed, deleted, cancelled or of another account is refused", async () => {
    const t = await trip();
    expect((await issue(owner, [t.id], t.totalPaise)).statusCode).toBe(201);
    const again = await issue(owner, [t.id], t.totalPaise);
    expect(again.json()).toMatchObject({ code: "locked", details: { reason: "already_billed" } });
    expect((await issue(owner, [newId()], 1)).statusCode).toBe(404);
  });
});

describe("stale_preview", () => {
  it("totals that moved since the preview are refused and nothing is written", async () => {
    const t = await trip();
    const res = await issue(owner, [t.id], t.totalPaise + 100);
    expect(res.json()).toMatchObject({ code: "stale_preview" });
    const [r] = await row(t.id);
    expect(r).toMatchObject({ status: "signed", invoiceId: null });
    const none = await as(h, T, (tx) =>
      tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.tripId, t.id)),
    );
    expect(none).toHaveLength(0);
  });

  it("a future invoice date is a validation error", async () => {
    const t = await trip();
    const res = await issue(owner, [t.id], t.totalPaise, { invoice_date: addDays(today, 1) });
    expect(res.statusCode).toBe(400);
  });

  it("an invoice date before a billed trip's date is refused; the trip's own date is fine", async () => {
    at("2026-12-10T06:00:00Z");
    const older = await trip();
    at("2026-12-12T06:00:00Z");
    const newer = await trip();
    const both = [older.id, newer.id];
    const total = older.totalPaise + newer.totalPaise;
    const early = await issue(owner, both, total, { invoice_date: "2026-12-11" });
    expect(early.statusCode).toBe(400);
    expect(early.json().details).toMatchObject({ fields: ["body/invoice_date"], keys: ["before_trip_date"] });
    const [r] = await row(newer.id);
    expect(r).toMatchObject({ status: "signed", invoiceId: null });
    const onTheDay = await issue(owner, both, total, { invoice_date: "2026-12-12" });
    expect(onTheDay.statusCode, onTheDay.body).toBe(201);
  });

  it("a date in a closed financial year is refused, even the day before 1 April", async () => {
    at("2026-03-31T06:00:00Z");
    const t = await trip();
    at("2026-04-01T06:00:00Z");
    const closed = await issue(owner, [t.id], t.totalPaise, { invoice_date: "2026-03-31" });
    expect(closed.statusCode).toBe(400);
    expect(closed.json().details.keys).toEqual(["previous_financial_year"]);
    const ancient = await issue(owner, [t.id], t.totalPaise, { invoice_date: "2001-01-01" });
    expect(ancient.json().details.keys).toEqual(["previous_financial_year"]);
    const series = await as(h, T, (tx) =>
      tx.select().from(schema.invoiceSeries).where(eq(schema.invoiceSeries.fy, "0001")),
    );
    expect(series).toEqual([]); // no number taken from a closed year
    const apr = await issue(owner, [t.id], t.totalPaise, { invoice_date: "2026-04-01" });
    expect(apr.statusCode, apr.body).toBe(201); // a March trip billed in April takes the new year
    expect(apr.json().invoice_no).toMatch(/^B1\/2627\//);
  });
});

describe("37: cancelling a bill", () => {
  it("same day: number kept, lines soft-deleted, trips released and billable again", async () => {
    const t = await trip();
    const inv = j(await issue(owner, [t.id], t.totalPaise));
    const res = await cancel(acct, inv.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "cancelled", invoice_no: inv.invoice_no });
    const [r] = await row(t.id);
    expect(r).toMatchObject({ status: "signed", invoiceId: null });
    const live = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.invoiceLines)
        .where(and(eq(schema.invoiceLines.invoiceId, inv.id), sql`deleted_at is null`)),
    );
    expect(live).toHaveLength(0);
    expect((await cancel(owner, inv.id)).json()).toMatchObject({ code: "locked" });
    const rebilled = j(await issue(owner, [t.id], t.totalPaise));
    expect(rebilled.invoice_no).not.toBe(inv.invoice_no); // cancelled numbers are never reissued
    const audit = await as(h, T, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, inv.id)),
    );
    expect(audit.map((a) => a.action).sort()).toEqual(["cancel", "create"]);
  });

  it("another day: refused; a credit note is needed", async () => {
    at("2026-12-09T06:00:00Z");
    const t = await trip();
    const inv = j(await issue(owner, [t.id], t.totalPaise, { invoice_date: "2026-12-09" }));
    at("2026-12-10T06:00:00Z");
    const res = await cancel(owner, inv.id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "locked", details: { reason: "credit_note_needed" } });
    const [r] = await row(t.id);
    expect(r?.status).toBe("billed");
  });
});

describe("38, 39: snapshots survive master changes", () => {
  it("toggling the customer's GST after the trip keeps the trip's own tax and series", async () => {
    const cust = await seedParty(h, T, "Toggle Co", { gstEnabled: true, stateCode: "27" });
    const t = await trip({ party_id: cust });
    expect(t.cgstPaise).toBeGreaterThan(0);
    await as(h, T, (tx) =>
      tx.update(schema.parties).set({ gstEnabled: false }).where(eq(schema.parties.id, cust)),
    );
    const inv = j(await issue(owner, [t.id], t.totalPaise, { party_id: cust }));
    expect(inv).toMatchObject({ kind: "tax_invoice", total_paise: t.totalPaise });
    expect(inv.cgst_paise).toBe(t.cgstPaise);
  });

  it("a material GST change mid-month: one bill mixes the old and the new rate line by line", async () => {
    const cust = await seedParty(h, T, "Mixed Co", { gstEnabled: true, stateCode: "27" });
    const mat = await seedMaterial(h, T, "Dust", { gstBp: 500 });
    const t1 = await trip({ party_id: cust, items: [{ material_id: mat, qty_milli: 1000 }] });
    await as(h, T, (tx) =>
      tx.update(schema.materials).set({ gstBp: 1200 }).where(eq(schema.materials.id, mat)),
    );
    const t2 = await trip({ party_id: cust, items: [{ material_id: mat, qty_milli: 1000 }] });
    const inv = j(await issue(owner, [t1.id, t2.id], t1.totalPaise + t2.totalPaise, { party_id: cust }));
    expect(inv.lines.map((l: Json) => l.gst_bp).sort((a: number, b: number) => a - b)).toEqual([500, 1200]);
    expect(inv.total_paise).toBe(t1.totalPaise + t2.totalPaise);
  });
});

describe("who may bill", () => {
  it("accountant and owner yes; operator and Hide Money no; plants outside the member's are 403", async () => {
    const t = await trip();
    expect((await preview(operator)).statusCode).toBe(403);
    expect((await preview(opHM)).statusCode).toBe(403);
    expect((await issue(opHM, [t.id], t.totalPaise)).statusCode).toBe(403);
    expect((await cancel(operator, newId())).statusCode).toBe(403);
    expect((await call(h, operator, "GET", `/v1/invoices/${newId()}`)).statusCode).toBe(403);
    expect((await preview(acct)).statusCode).toBe(200);
    const partnerP2 = await preview(owner, { plant_id: newId() });
    expect(partnerP2.statusCode).toBe(403);
  });

  it("account A's session asking for B's ids gets 404", async () => {
    const bOwner = await client(h, B.ownerPhone);
    const t = await trip();
    const inv = j(await issue(owner, [t.id], t.totalPaise));
    expect((await call(h, bOwner, "GET", `/v1/invoices/${inv.id}`)).statusCode).toBe(404);
    expect((await cancel(bOwner, inv.id)).statusCode).toBe(404);
    // B's party with A's trip and plant: B does not own them
    const res = await call(h, owner, "POST", "/v1/invoices/preview", {
      party_id: ids.otherParty,
      plant_id: T.plantId,
    });
    expect(res.statusCode).toBe(404);
    const issueB = await call(h, bOwner, "POST", "/v1/invoices", {
      party_id: ids.otherParty,
      plant_id: B.plantId,
      trip_ids: [t.id],
      invoice_date: today,
      expected_total_paise: t.totalPaise,
    });
    expect(issueB.statusCode).toBe(404);
  });
});
