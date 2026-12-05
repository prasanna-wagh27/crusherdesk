import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST, financialYearCode, newId } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCaExport } from "../../worker/src/jobs/ca-export.ts";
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
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Regression tests for the core audit findings (docs/spec/testing.md "Audit regressions").

let h: Harness;
let T: Tenant;
let owner: Client; // web
let dev: Client; // owner's phone: coded device, pushes trips
let partner: Client; // partner of plant A7 only
let G7 = ""; // GST + royalty-as-bill-line plant
let B7 = ""; // a plant the partner does not have
const ids = { cust: "", gstCust: "", trans: "", mat: "", gmat: "" };
const today = businessDateIST(new Date());
const fy = financialYearCode(today);

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Audit Co", "+919877001001", "A7");
  G7 = await addPlant(h, T, "G7", { gstEnabled: true, royaltyAsBillLine: true, royaltyMode: "bulk" });
  B7 = await addPlant(h, T, "B7");
  ids.cust = await seedParty(h, T, "Audit Customer");
  ids.gstCust = await seedParty(h, T, "GST Customer", {
    gstEnabled: true,
    stateCode: "27",
    gstin: "27AAAAA0000A1Z5",
  });
  ids.trans = await seedParty(h, T, "Audit Transporter", { type: "transporter" });
  ids.mat = await seedMaterial(h, T, "Audit Stone", { hsn: "2517" });
  ids.gmat = await seedMaterial(h, T, "GST Stone", { hsn: "2517", gstBp: 500, royaltyRatePaise: 10_000 });
  await addMember(h, T, {
    phone: "+919877001002",
    role: "partner",
    plantIds: [T.plantId],
    permissions: { "record.delete": true, "record.restore": true },
  });
  owner = await client(h, T.ownerPhone);
  dev = await client(h, T.ownerPhone, "android");
  partner = await client(h, "+919877001002");
});
afterAll(async () => h.close());

const now = () => new Date().toISOString();
const item = (over: Json = {}) => ({
  id: newId(),
  material_id: ids.mat,
  qty_milli: 3000,
  rate_paise: 280_000,
  ...over,
});
const tripPayload = (over: Json = {}) => ({
  plant_id: T.plantId,
  vehicle_reg: "MH12AU0001",
  party_id: ids.cust,
  items: [item()],
  pay_mode: "credit",
  device_at: now(),
  challan_no: null,
  status: "printed",
  ...over,
});
const pushOne = async (c: Client, o: Json) => (await push(h, c, [o]))[0]!;
const applied = async (c: Client, o: Json) => {
  const r = await pushOne(c, o);
  expect(r, JSON.stringify(r)).toMatchObject({ status: "applied" });
  return r;
};
const tripRow = async (id: string) =>
  (await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, id))))[0]!;
const liveItems = (tripId: string) =>
  as(h, T, (tx) =>
    tx
      .select()
      .from(schema.tripItems)
      .where(and(eq(schema.tripItems.tripId, tripId), isNull(schema.tripItems.deletedAt))),
  );

// ------------------------------------------------------------------ 1. incremental sync convergence

type Mirror = Map<string, Map<string, Json>>;

/** What a device does with a pull page: upsert rows, drop retired postings and tombstoned ids. */
function apply(m: Mirror, page: Json): { retired: number } {
  let retired = 0;
  for (const [entity, rows] of Object.entries(page.rows as Record<string, Json[]>)) {
    const table = m.get(entity) ?? new Map<string, Json>();
    m.set(entity, table);
    for (const r of rows) {
      const key = (r.id ?? r.plantId) as string;
      if (entity.endsWith("_postings") && r.deletedAt !== null) {
        table.delete(key);
        retired++;
      } else table.set(key, r);
    }
  }
  for (const t of page.tombstones as Json[]) m.get(t.entity)?.delete(t.entity_id);
  return { retired };
}

async function pullInto(c: Client, m: Mirror, cursor: number, limit = 1000) {
  let retired = 0;
  for (;;) {
    const res = await call(h, c, "GET", `/v1/sync/pull?cursor=${cursor}&limit=${limit}`);
    expect(res.statusCode).toBe(200);
    const page = res.json();
    retired += apply(m, page).retired;
    cursor = page.next_cursor;
    if (!page.has_more) return { cursor, retired };
  }
}

const snapshot = (m: Mirror) =>
  Object.fromEntries(
    [...m.entries()]
      .filter(([, rows]) => rows.size > 0)
      .map(([e, rows]) => [e, [...rows.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );

describe("finding 1: incremental pulls converge with a fresh pull", () => {
  it("after edits, cancellations, deletes and restores the device holds exactly the live postings", async () => {
    const device: Mirror = new Map();
    let { cursor } = await pullInto(dev, device, 0);
    let retired = 0;
    const step = async (limit = 1000) => {
      const r = await pullInto(dev, device, cursor, limit);
      cursor = r.cursor;
      retired += r.retired;
    };

    // a trip with two lines and transporter freight, and its gate cash
    const t1 = op(
      "trips",
      tripPayload({
        items: [item(), item({ qty_milli: 1000 })],
        freight: { basis: "fixed", payee: "transporter", transporter_id: ids.trans, amount_paise: 50_000 },
      }),
    );
    const v1 = await applied(dev, t1);
    const pay = op("payments", {
      plant_id: T.plantId,
      party_id: ids.cust,
      direction: "in",
      method: "cash",
      amount_paise: 100_000,
      trip_id: t1.entity_id,
      device_at: now(),
    });
    await applied(dev, pay);
    await step();

    // edit: one line changes, the other goes; the payment amount changes
    const p1 = t1.payload as Json;
    const edited = { ...p1, items: [{ ...(p1.items as Json[])[0], qty_milli: 4000 }] };
    const v2 = await applied(dev, op("trips", edited, { entity_id: t1.entity_id, base_version: v1.version }));
    await applied(
      dev,
      op("payments", { ...pay.payload, amount_paise: 120_000 }, { entity_id: pay.entity_id }),
    );
    const exp = op("expenses", {
      plant_id: T.plantId,
      category: "diesel",
      method: "cash",
      amount_paise: 5000,
      device_at: now(),
    });
    await applied(dev, exp);
    await applied(
      dev,
      op("stock_adjustments", {
        plant_id: T.plantId,
        material_id: ids.mat,
        delta_brass_milli: 1000,
        reason: "count",
        device_at: now(),
      }),
    );
    await step(3); // small pages too

    // re-derive, cancel, delete, restore, and a trip that lives and dies between two pulls
    await applied(dev, op("expenses", { ...exp.payload, amount_paise: 7000 }, { entity_id: exp.entity_id }));
    await applied(
      dev,
      op(
        "trips",
        { ...edited, status: "cancelled", cancelled_reason: "wrong load" },
        { entity_id: t1.entity_id, base_version: v2.version },
      ),
    );
    await applied(dev, op("payments", {}, { entity_id: pay.entity_id, action: "delete" }));
    await applied(dev, op("payments", {}, { entity_id: pay.entity_id, action: "restore" }));
    await applied(dev, op("expenses", {}, { entity_id: exp.entity_id, action: "delete" }));
    const t2 = op("trips", tripPayload({ vehicle_reg: "MH12AU0002" }));
    await applied(dev, t2);
    await applied(dev, op("trips", {}, { entity_id: t2.entity_id, action: "delete" }));
    await step();

    const fresh: Mirror = new Map();
    const first = await pullInto(dev, fresh, 0);
    expect(first.retired).toBe(0); // a first sync never carries retired postings
    expect(retired).toBeGreaterThan(0); // the incremental pulls did carry removals
    expect(snapshot(device)).toEqual(snapshot(fresh));

    // and both equal the server's live postings
    const live = await as(h, T, async (tx) => ({
      party_postings: await tx
        .select()
        .from(schema.partyPostings)
        .where(isNull(schema.partyPostings.deletedAt)),
      cash_postings: await tx.select().from(schema.cashPostings).where(isNull(schema.cashPostings.deletedAt)),
      stock_postings: await tx
        .select()
        .from(schema.stockPostings)
        .where(isNull(schema.stockPostings.deletedAt)),
    }));
    for (const [e, rows] of Object.entries(live))
      expect([...(device.get(e)?.keys() ?? [])].sort(), e).toEqual(rows.map((r) => r.id).sort());
    // the cancelled trip and the deleted expense post nothing; the restored payment posts again
    const party = [...(device.get("party_postings")?.values() ?? [])];
    expect(party.some((p) => p.sourceId === t1.entity_id)).toBe(false);
    expect(party.some((p) => p.sourceId === t2.entity_id)).toBe(false);
    expect(party.filter((p) => p.sourceId === pay.entity_id).map((p) => p.creditPaise)).toEqual([120_000]);
    const cash = [...(device.get("cash_postings")?.values() ?? [])];
    expect(cash.some((p) => p.sourceId === exp.entity_id)).toBe(false);
  });
});

// ------------------------------------------------------------------ 2. duplicate item ids, reconciliation

describe("finding 2: repeated trip item ids", () => {
  it("are rejected before anything is priced or written, on create and on edit", async () => {
    const same = newId();
    const t = op("trips", tripPayload({ items: [item({ id: same }), item({ id: same, qty_milli: 9000 })] }));
    expect(await pushOne(dev, t)).toMatchObject({ status: "rejected", code: "validation" });
    expect(
      await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, t.entity_id))),
    ).toEqual([]);

    const ok = op("trips", tripPayload());
    const v = await applied(dev, ok);
    const line = ((ok.payload as Json).items as Json[])[0]!;
    const bad = { ...ok.payload, items: [line, { ...line, qty_milli: 7000 }] };
    expect(
      await pushOne(dev, op("trips", bad, { entity_id: ok.entity_id, base_version: v.version })),
    ).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    expect((await tripRow(ok.entity_id)).version).toBe(v.version);
  });

  it("trip total = item totals + billed freight + its tax + royalty = ledger debit = invoice total", async () => {
    const t = op(
      "trips",
      tripPayload({
        plant_id: G7,
        party_id: ids.gstCust,
        items: [
          item({ material_id: ids.gmat, qty_milli: 3333 }),
          item({ material_id: ids.gmat, qty_milli: 1111, rate_paise: 271_111 }),
          item({ material_id: ids.gmat, qty_milli: 7 }),
        ],
        discount_paise: 1001,
        freight: { basis: "fixed", payee: "customer", amount_paise: 30_001, billed: true },
      }),
    );
    const v = await applied(dev, t);
    const lines = (t.payload as Json).items as Json[];
    await applied(
      dev,
      op(
        "trips",
        { ...t.payload, items: [{ ...lines[0], qty_milli: 3500 }, lines[1], lines[2]] },
        { entity_id: t.entity_id, base_version: v.version },
      ),
    );
    const trip = await tripRow(t.entity_id);
    const items = await liveItems(t.entity_id);
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.taxablePaise >= 0)).toBe(true);
    const freightTax = trip.freightCgstPaise + trip.freightSgstPaise + trip.freightIgstPaise;
    expect(trip.royaltyLinePaise).toBeGreaterThan(0);
    expect(trip.totalPaise).toBe(
      items.reduce((n, i) => n + i.totalPaise, 0) +
        trip.freightAmountPaise +
        freightTax +
        trip.royaltyLinePaise,
    );
    const [debit] = await as(h, T, (tx) =>
      tx
        .select({ d: schema.partyPostings.debitPaise })
        .from(schema.partyPostings)
        .where(and(eq(schema.partyPostings.sourceId, t.entity_id), isNull(schema.partyPostings.deletedAt))),
    );
    expect(debit!.d).toBe(trip.totalPaise);

    const inv = await call(h, owner, "POST", "/v1/invoices", {
      party_id: ids.gstCust,
      plant_id: G7,
      trip_ids: [t.entity_id],
      invoice_date: today,
      expected_total_paise: trip.totalPaise,
    });
    expect(inv.statusCode).toBe(201);
    const body = inv.json();
    expect(body.total_paise).toBe(trip.totalPaise);
    const lineSum = (body.lines as Json[]).reduce(
      (n, l) => n + l.taxable_paise + l.cgst_paise + l.sgst_paise + l.igst_paise,
      0,
    );
    expect(lineSum).toBe(trip.totalPaise);
    expect(body.invoice_no).toBe(`G7/${fy}/0001`);
  });
});

// ------------------------------------------------------------------ 3. pricing snapshots

describe("finding 3: routine edits keep each line's pricing snapshot", () => {
  it("unchanged lines keep GST, tons per brass, rate, rate id and HSN; new or re-rated lines use today's masters", async () => {
    const m = await seedMaterial(h, T, "Snapshot Stone", {
      hsn: "2517",
      gstBp: 500,
      defaultRatePaise: 280_000,
    });
    const first = item({ material_id: m, qty_milli: 2000, rate_paise: 280_000 });
    const t = op("trips", tripPayload({ plant_id: G7, party_id: ids.gstCust, items: [first] }));
    let v = await applied(dev, t);
    const before = (await liveItems(t.entity_id))[0]!;
    expect(before).toMatchObject({ gstBp: 500, tonsPerBrassMilli: 4500, hsn: "2517", ratePaise: 280_000 });

    // the owner changes the material master afterwards, then deactivates it
    await as(h, T, (tx) =>
      tx
        .update(schema.materials)
        .set({
          gstBp: 1200,
          tonsPerBrassMilli: 5000,
          hsn: "2518",
          defaultRatePaise: 300_000,
          nameMr: "Renamed",
        })
        .where(eq(schema.materials.id, m)),
    );

    // a qty-only edit of the line + a new line of the same material (no rate typed)
    const added = { id: newId(), material_id: m, qty_milli: 1000 };
    v = await applied(
      dev,
      op(
        "trips",
        { ...t.payload, items: [{ ...first, qty_milli: 2500 }, added] },
        { entity_id: t.entity_id, base_version: v.version },
      ),
    );
    const byId = new Map((await liveItems(t.entity_id)).map((i) => [i.id, i]));
    expect(byId.get(first.id)).toMatchObject({
      qtyMilli: 2500,
      gstBp: 500,
      tonsPerBrassMilli: 4500,
      hsn: "2517",
      ratePaise: 280_000,
      rateId: before.rateId,
      materialName: before.materialName,
    });
    expect(byId.get(added.id)).toMatchObject({
      gstBp: 1200,
      tonsPerBrassMilli: 5000,
      hsn: "2518",
      ratePaise: 300_000,
    });

    // a deactivated material does not block editing a kept line, but cannot start a new one
    await as(h, T, (tx) =>
      tx.update(schema.materials).set({ active: false }).where(eq(schema.materials.id, m)),
    );
    v = await applied(
      dev,
      op(
        "trips",
        { ...t.payload, items: [{ ...first, qty_milli: 2600 }, added] },
        { entity_id: t.entity_id, base_version: v.version },
      ),
    );
    expect(
      await pushOne(
        dev,
        op(
          "trips",
          {
            ...t.payload,
            items: [{ ...first, qty_milli: 2600 }, added, { id: newId(), material_id: m, qty_milli: 10 }],
          },
          { entity_id: t.entity_id, base_version: v.version },
        ),
      ),
    ).toMatchObject({ status: "rejected", code: "not_found" });
    await as(h, T, (tx) =>
      tx.update(schema.materials).set({ active: true }).where(eq(schema.materials.id, m)),
    );

    // a deliberately changed rate re-prices the line from today's master
    await applied(
      dev,
      op(
        "trips",
        { ...t.payload, items: [{ ...first, qty_milli: 2600, rate_paise: 290_000 }, added] },
        { entity_id: t.entity_id, base_version: v.version },
      ),
    );
    expect((await liveItems(t.entity_id)).find((i) => i.id === first.id)).toMatchObject({
      gstBp: 1200,
      tonsPerBrassMilli: 5000,
      hsn: "2518",
      ratePaise: 290_000,
    });
  });
});

// ------------------------------------------------------------------ 5. stored-row plant scope

describe("finding 5: edits, deletes and restores are scoped by the stored row's plant", () => {
  it("a member of A7 cannot touch B7's trip or payment, whatever the payload says", async () => {
    const t = op("trips", tripPayload({ plant_id: B7, vehicle_reg: "MH12AU0005" }));
    const v = await applied(dev, t);
    // the partner can do all of this in their own plant
    const mine = op("trips", tripPayload({ vehicle_reg: "MH12AU0006" }));
    const mv = await applied(dev, mine);
    await applied(
      partner,
      op(
        "trips",
        { ...mine.payload, pay_mode: "cash" },
        { entity_id: mine.entity_id, base_version: mv.version },
      ),
    );
    await applied(partner, op("trips", {}, { entity_id: mine.entity_id, action: "delete" }));
    await applied(partner, op("trips", {}, { entity_id: mine.entity_id, action: "restore" }));

    expect(
      await pushOne(
        partner,
        op("trips", { ...t.payload }, { entity_id: t.entity_id, base_version: v.version }),
      ),
    ).toMatchObject({ status: "rejected", code: "forbidden" });
    expect(
      await pushOne(partner, op("trips", {}, { entity_id: t.entity_id, action: "delete" })),
    ).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    await applied(owner, op("trips", {}, { entity_id: t.entity_id, action: "delete" }));
    expect(
      await pushOne(partner, op("trips", {}, { entity_id: t.entity_id, action: "restore" })),
    ).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    expect((await tripRow(t.entity_id)).deletedAt).not.toBeNull();
  });

  it("a payment's plant cannot change on edit", async () => {
    const pay = op("payments", {
      plant_id: B7,
      party_id: ids.cust,
      direction: "in",
      method: "cash",
      amount_paise: 10_000,
      device_at: now(),
    });
    await applied(owner, pay);
    const moved = await pushOne(
      owner,
      op("payments", { ...pay.payload, plant_id: T.plantId }, { entity_id: pay.entity_id }),
    );
    expect(moved).toMatchObject({ status: "rejected", code: "validation" });
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.id, pay.entity_id)),
    );
    expect(row!.plantId).toBe(B7);
    // and a member without B7 cannot delete it
    expect(
      await pushOne(partner, op("payments", {}, { entity_id: pay.entity_id, action: "delete" })),
    ).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
  });
});

// ------------------------------------------------------------------ 6. invoice numbering

describe("finding 6: non-GST and GST invoice prefixes never collide", () => {
  const printedTrip = async (plant: string, party: string, reg: string) => {
    const t = op("trips", tripPayload({ plant_id: plant, party_id: party, vehicle_reg: reg }));
    await applied(dev, t);
    return { id: t.entity_id, total: (await tripRow(t.entity_id)).totalPaise };
  };
  const issue = (plant: string, party: string, trip: { id: string; total: number }) =>
    call(h, owner, "POST", "/v1/invoices", {
      party_id: party,
      plant_id: plant,
      trip_ids: [trip.id],
      invoice_date: today,
      expected_total_paise: trip.total,
    });

  it("a new non-GST series is {plant}-N/; an old {plant}N/ series keeps its numbers; a clash is duplicate_key", async () => {
    const a = await issue(T.plantId, ids.cust, await printedTrip(T.plantId, ids.cust, "MH12AU0060"));
    expect(a.statusCode).toBe(201);
    expect(a.json().invoice_no).toBe(`A7-N/${fy}/0001`);

    // plants Q1 and Q1N; Q1's non-GST series was created under the old rule as 'Q1N/'
    const q1 = await addPlant(h, T, "Q1");
    const q1n = await addPlant(h, T, "Q1N", { gstEnabled: true });
    await as(h, T, (tx) =>
      tx.insert(schema.invoiceSeries).values({
        id: newId(),
        accountId: T.accountId,
        plantId: q1,
        fy,
        kind: "non_gst",
        prefix: "Q1N/",
      }),
    );
    const legacy = await issue(q1, ids.cust, await printedTrip(q1, ids.cust, "MH12AU0061"));
    expect(legacy.json().invoice_no).toBe(`Q1N/${fy}/0001`); // issued numbers keep their old form

    const clashTrip = await printedTrip(q1n, ids.gstCust, "MH12AU0062");
    const clash = await issue(q1n, ids.gstCust, clashTrip);
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({
      code: "duplicate_key",
      details: { reason: "invoice_number_taken" },
    });
    // nothing was written: the trip is still billable and the GST series did not move
    expect((await tripRow(clashTrip.id)).invoiceId).toBeNull();
  });
});

// ------------------------------------------------------------------ 7. signature status

describe("finding 7: a stale offline edit never un-signs a trip", () => {
  it("signed stays signed with its signature; an offline `signed` gets signed_at", async () => {
    const t = op("trips", tripPayload({ vehicle_reg: "MH12AU0070" }));
    const v = await applied(dev, t);
    expect((await call(h, owner, "POST", `/v1/trips/${t.entity_id}/sign`, {})).statusCode).toBe(200);
    const signed = await tripRow(t.entity_id);
    expect(signed.status).toBe("signed");

    // the phone still has the printed copy and edits the quantity
    const stale = {
      ...t.payload,
      status: "printed",
      items: [{ ...((t.payload as Json).items as Json[])[0], qty_milli: 3500 }],
    };
    await applied(dev, op("trips", stale, { entity_id: t.entity_id, base_version: v.version }));
    const after = await tripRow(t.entity_id);
    expect(after).toMatchObject({ status: "signed", signedBy: signed.signedBy });
    expect(after.signedAt).toEqual(signed.signedAt);
    const [auditRow] = await as(h, T, (tx) =>
      tx
        .select({ flags: schema.auditLog.flags })
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entityId, t.entity_id), eq(schema.auditLog.action, "update"))),
    );
    expect(auditRow!.flags).toContain("stale_status_ignored");

    // a printed trip is not taken back to entered either
    const p = op("trips", tripPayload({ vehicle_reg: "MH12AU0071" }));
    const pv = await applied(dev, p);
    await applied(
      dev,
      op("trips", { ...p.payload, status: "entered" }, { entity_id: p.entity_id, base_version: pv.version }),
    );
    expect((await tripRow(p.entity_id)).status).toBe("printed");

    // signed offline: status and signature agree
    const off = op("trips", tripPayload({ vehicle_reg: "MH12AU0072", status: "signed" }));
    await applied(dev, off);
    const o = await tripRow(off.entity_id);
    expect(o.status).toBe("signed");
    expect(o.signedAt).not.toBeNull();
  });
});

// ------------------------------------------------------------------ 8. reports

describe("finding 8: Material Sales and Daily Sales reconcile; passes filter on IST days", () => {
  it("both reports expose the freight / tax / royalty bridge to the same trip total", async () => {
    const q = `?plant=${G7}&from=${today}&to=${today}`;
    const daily = (await call(h, owner, "GET", `/v1/reports/daily-sales${q}`)).json();
    const material = (await call(h, owner, "GET", `/v1/reports/material-sales${q}`)).json();
    expect(material.bridge.reconciled).toBe(true);
    expect(daily.totals.reconciled).toBe(true);
    expect(material.bridge.trip_total_paise).toBe(daily.totals.total_paise);
    expect(material.bridge.material_total_paise).toBe(material.totals.total_paise);
    expect(material.bridge.material_total_paise).toBe(daily.totals.material_total_paise);
    expect(daily.totals.freight_paise).toBeGreaterThan(0); // the billed-freight trip above
    expect(daily.totals.royalty_paise).toBeGreaterThan(0);
    expect(
      material.totals.total_paise +
        material.bridge.freight_paise +
        material.bridge.freight_tax_paise +
        material.bridge.royalty_paise,
    ).toBe(daily.totals.total_paise);
  });

  it("a pass issued at 00:30 IST counts for that IST day, one issued at 23:30 IST the day before does not", async () => {
    const yesterday = addDays(today, -1);
    const pass = (no: string, at: string) =>
      op("royalty_passes", {
        plant_id: T.plantId,
        pass_no: no,
        brass_milli: 1000,
        issued_at: at,
        capture_method: "typed",
      });
    await applied(owner, pass("IST-EARLY", `${today}T00:30:00+05:30`));
    await applied(owner, pass("IST-LATE", `${yesterday}T23:30:00+05:30`));
    const reg = (from: string, to: string) =>
      call(h, owner, "GET", `/v1/reports/royalty-register?plant=${T.plantId}&from=${from}&to=${to}`).then(
        (r) => (r.json().passes as Json[]).map((p) => p.pass_no).filter((n: string) => n.startsWith("IST-")),
      );
    expect(await reg(today, today)).toEqual(["IST-EARLY"]);
    expect(await reg(yesterday, yesterday)).toEqual(["IST-LATE"]);
  });
});

// ------------------------------------------------------------------ 9. export download

describe("finding 9: completed CA workbooks have an authorized download", () => {
  it("not ready → locked; done → a signed link for the requester and the owner only", async () => {
    const res = await call(h, owner, "POST", "/v1/exports", { report: "ca_export", from: today, to: today });
    expect(res.statusCode).toBe(202);
    const id = res.json().job_id as string;
    const early = await call(h, owner, "GET", `/v1/exports/${id}/download`);
    expect(early.statusCode).toBe(409);
    expect(early.json().details).toEqual({ reason: "export_not_ready" });

    await runCaExport(h.dbh.db, h.filesRoot, { job_id: id, account_id: T.accountId });
    const status = (await call(h, owner, "GET", `/v1/exports/${id}`)).json();
    expect(status).toMatchObject({ status: "done", download_url: `/v1/exports/${id}/download` });
    const link = await call(h, owner, "GET", `/v1/exports/${id}/download`);
    expect(link.statusCode).toBe(200);
    expect(link.json()).toMatchObject({ export_id: id, report: "ca_export", kind: "xlsx" });
    const file = await call(h, owner, "GET", link.json().url as string);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toContain("spreadsheetml");
    // not the requester and not the owner, or another account: 404
    expect((await call(h, partner, "GET", `/v1/exports/${id}/download`)).statusCode).toBe(404);
    const other = await createTenant(h, "Other Export Co", "+919877001099", "X7");
    const stranger = await client(h, other.ownerPhone);
    expect((await call(h, stranger, "GET", `/v1/exports/${id}/download`)).statusCode).toBe(404);
  });
});

// ------------------------------------------------------------------ 10. support case numbers

describe("finding 10: case numbers are padded to four digits and never cut", () => {
  it("9999 is followed by 10000, not by a truncated 1000", async () => {
    await h.admin.db.execute(sql`select setval('support_case_no_seq', 9998)`);
    const open = async () =>
      (await call(h, owner, "POST", "/v1/support/cases", { id: newId(), category: "other" })).json()
        .case_no as string;
    const a = await open();
    const b = await open();
    // other test files share the sequence: assert the format and the order, not exact values
    for (const no of [a, b]) expect(no).toMatch(/^CD-(\d{4}|[1-9]\d{4,})$/);
    const n = (no: string) => Number(no.slice(3));
    expect(n(a)).toBeGreaterThanOrEqual(9999);
    expect(n(b)).toBeGreaterThan(n(a));
    expect(n(b)).toBeGreaterThanOrEqual(10_000);
  });
});

// ------------------------------------------------------------------ 11. diag intake

describe("finding 11: diagnostic intake de-duplicates within a batch and across concurrent first uploads", () => {
  const line = (seq: number) => ({
    lvl: "info",
    evt: "nav.screen",
    device_seq: seq,
    data: { screen: "home" },
  });
  const stored = async (deviceId: string) =>
    (
      await h.admin.db.execute<{ s: string }>(
        sql`select device_seq::text as s from diag_logs where device_id = ${deviceId}::uuid order by device_seq`,
      )
    ).rows.map((r) => Number(r.s));

  it("a seq repeated inside one batch is stored once", async () => {
    const phone = await client(h, T.ownerPhone, "android");
    const res = await call(h, phone, "POST", "/v1/diag/batch", { lines: [line(5), line(5), line(6)] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ accepted: 2, dropped: { duplicate: 1 }, last_seq: 6 });
    expect(await stored(phone.deviceId)).toEqual([5, 6]);
  });

  it("two concurrent first uploads of one device store each seq once", async () => {
    const phone = await client(h, T.ownerPhone, "android");
    const batch = { lines: [line(1), line(2), line(3)] };
    const [a, b] = await Promise.all([
      call(h, phone, "POST", "/v1/diag/batch", batch),
      call(h, phone, "POST", "/v1/diag/batch", batch),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.json().accepted + b.json().accepted).toBe(3);
    expect(await stored(phone.deviceId)).toEqual([1, 2, 3]);
  });
});
