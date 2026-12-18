import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import {
  activity,
  dispatches,
  entryValue,
  hasPricing,
  phoneNumber,
  saleValue,
  showFinancialCards,
} from "../src/core/activity.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import { customerTab, todayTrips, tripList } from "../src/core/operations.ts";
import { emptyDraft, type Plant, prepareTrip, quoteTrip, saveTrip } from "../src/core/trip.ts";

const date = "2026-12-16";
const now = new Date(`${date}T06:00:00Z`);
const plant: Plant = {
  id: "p",
  code: "P",
  name: "Pune",
  mode: "brass_only",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: true,
  paper: "58mm",
  copies: 1,
  language: "mr",
  address: null,
};
const input = {
  plant,
  now,
  hideMoney: false,
  canOverrideCredit: false,
  rates: [],
  draft: {
    ...emptyDraft(),
    reg: "MH12AB7654",
    brass: "2.5",
    material: { id: "a", name: "खडी", unit: "brass" as const, rate: 0, factor: 4500, gst: 0, royalty: null },
    party: { id: "buyer", name: "ABC", state: "MH", gst: 0, credit: "ok" as const },
  },
};
let fixture: ReturnType<typeof openMemory>;
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(fixture.db);
});
afterEach(() => fixture.raw.close());
const db = () => fixture.db;
function add(
  id: string,
  partyId: string,
  rate: number,
  unit = "brass",
  status = "entered",
  plantId = "p",
  businessDate = date,
) {
  db().replace("trips", {
    id,
    partyId,
    plantId,
    partyName: partyId,
    businessDate,
    deviceAt: now.toISOString(),
    status,
    totalPaise: rate * 2,
    payMode: "credit",
  });
  db().replace("trip_items", {
    id,
    tripId: id,
    materialName: "खडी",
    qtyMilli: 2000,
    unit,
    ratePaise: rate,
    totalPaise: rate * 2,
  });
}
describe("quantity-only dispatch and current pricing", () => {
  it("never substitutes money for unknown prices, while retaining discounted and freight totals", () => {
    expect(saleValue(0, [{ ratePaise: 0 }])).toBeNull();
    expect(saleValue(null, [{ ratePaise: 100 }])).toBeNull();
    expect(saleValue(0, [{ ratePaise: 100 }])).toBe(0);
    expect(saleValue(100, [{ ratePaise: 0 }])).toBe(100);
    expect(saleValue(NaN)).toBeNull();
  });
  it("keeps plant, date, party and unit boundaries, counts multi-line trips once", () => {
    add("one", "a", 0);
    add("two", "b", 0);
    add("three", "a", 0, "ton");
    add("other", "a", 0, "brass", "entered", "elsewhere");
    add("old", "a", 0, "brass", "entered", "p", "2026-12-09");
    add("cancelled", "a", 0, "brass", "cancelled");
    add("rejected", "a", 0, "brass", "rejected");
    db().replace("trip_items", {
      id: "extra",
      tripId: "one",
      unit: "brass",
      materialName: "खडी",
      qtyMilli: 500,
      ratePaise: 0,
    });
    const summary = activity(dispatches(db(), ["p"], "2026-12-10", date), date);
    expect(summary.days[6]).toEqual({ date, count: 3, sales: 0 });
    expect(summary.customers.size).toBe(2);
    expect(summary.materials.find((m) => m.unit === "brass")).toMatchObject({
      qty: 4500,
      parties: new Set(["a", "b"]),
      trips: new Set(["one", "two"]),
    });
    expect(summary.materials.find((m) => m.unit === "ton")?.qty).toBe(2000);
    expect(dispatches(db(), ["p"], date, date, "b")).toHaveLength(1);
    expect(dispatches(db(), [], date, date)).toEqual([]);
    expect(showFinancialCards(false, true, summary, 0)).toBe(false);
  });
  it("uses effective plant and customer rates only, without repricing previous dispatches", () => {
    add("history", "buyer", 0);
    db().replace("materials", { id: "a", plantId: "p", nameMr: "खडी", active: true, defaultRatePaise: 0 });
    const r = {
      id: "r",
      materialId: "a",
      plantId: "p",
      partyId: "buyer",
      ratePaise: 125000,
      effectiveFrom: "2026-12-17",
    };
    db().replace("rates", r);
    expect(hasPricing(db(), ["p"], date)).toBe(false);
    expect(hasPricing(db(), ["p"], r.effectiveFrom)).toBe(true);
    expect(hasPricing(db(), ["p"], r.effectiveFrom, "different")).toBe(false);
    expect(hasPricing(db(), ["other"], r.effectiveFrom)).toBe(false);
    db().replace("rates", { ...r, id: "later", effectiveFrom: "2026-12-18", ratePaise: 0 });
    expect(hasPricing(db(), ["p"], "2026-12-18")).toBe(false);
    expect(activity(dispatches(db(), ["p"], date, date), date).trips.get("history")?.value).toBeNull();
    expect(db().row("trips", "history")?.totalPaise).toBe(0);
  });
  it("includes an unpriced unsynced slip, hides its credit badge and leaves stored paise alone", () => {
    const receipt = saveTrip(db(), "001", input);
    const entries = todayTrips(db(), "p", now);
    expect(entries).toHaveLength(1);
    expect(entryValue(entries[0]!.row, receipt)).toBeNull();
    const list = tripList(entries, "", {}, false, true, (k) => k);
    expect(list.options.payment).toBeUndefined();
    expect(list.totals.complete).toBe(false);
    const summary = activity(dispatches(db(), ["p"], date, date, "buyer"), date);
    expect(summary.trips.get(entries[0]!.id)?.rows[0]?.vehicle).toBe(input.draft.reg);
    expect(summary.materials[0]?.qty).toBe(2500);
    expect(summary.trips.size).toBe(1);
    expect(receipt.slip.totalPaise).toBe(0);
    expect(showFinancialCards(false, false, summary, 0)).toBe(false);
  });
  it("does not count the price twice for a multi-line trip and respects Hide Money", () => {
    add("one", "buyer", 230000);
    add("two", "other", 0);
    db().replace("trip_items", {
      id: "other",
      tripId: "one",
      materialName: "Sand",
      qtyMilli: 300,
      unit: "ton",
      ratePaise: 0,
    });
    const summary = activity(dispatches(db(), ["p"], date, date), date);
    expect(summary.days[6]?.sales).toBe(460000);
    expect(showFinancialCards(true, true, summary, 460000)).toBe(false);
    expect(showFinancialCards(false, true, summary, 460000)).toBe(true);
    expect(showFinancialCards(false, false, activity([], date), 0)).toBe(false);
    expect(showFinancialCards(false, true, activity([], date), 0)).toBe(true);
  });
  it("quotes the exact server-bound quantity using the customer override without queuing anything", () => {
    const config = {
      ...input,
      rates: [
        {
          id: "r",
          materialId: "a",
          plantId: "p",
          partyId: "buyer",
          siteId: null,
          type: "ex_plant" as const,
          ratePaise: 125000,
          effectiveFrom: date,
        },
      ],
    };
    expect(quoteTrip(config).price?.totalPaise).toBe(312500);
    expect(prepareTrip(config).slip.totalPaise).toBe(312500);
    expect(quoteTrip({ ...config, hideMoney: true }).price).toBeNull();
    expect(db().all("SELECT * FROM outbox")).toEqual([]);
  });
  it("normalises valid customer mobile numbers and rejects missing or malformed numbers", () => {
    expect(phoneNumber("98765 43210")).toBe("+919876543210");
    expect(phoneNumber("+91-9876543210")).toBe("+919876543210");
    expect(phoneNumber("")).toBeNull();
    expect(phoneNumber("12*345")).toBeNull();
  });
});

it("counts each dispatch once per customer and keeps unpriced quantities in their original units", () => {
  const row = {
    id: "one",
    date: "2026-12-16",
    party: "p",
    name: "A",
    material: "Stone",
    unit: "brass",
    qty: 1500,
    rate: null,
    total: null,
    ref: "A",
  };
  const result = activity(
    [
      row,
      { ...row, unit: "ton", qty: 2200 },
      { ...row, id: "two" },
      { ...row, id: "three", party: "b", unit: "cft" },
    ],
    row.date,
  );
  expect(result.customers.get("p")?.size).toBe(2);
  expect(Object.fromEntries(result.customerQty.get("p")!)).toEqual({ brass: 3000, ton: 2200 });
  expect(result.customerQty.get("b")?.get("cft")).toBe(1500);
  expect(result.trips.get("one")?.value).toBeNull();
});

it("keeps filters removable across empty dates without showing hidden payments", () => {
  const filters = { customer: "a", material: "Sand", payment: "cash" };
  const result = tripList([], "", filters, false, false, (k) => k, {
    customer: "Pune",
    material: "Sand",
    payment: "Cash",
  });
  expect(result.entries).toHaveLength(0);
  expect(result.options.customer?.get("a")).toBe("Pune");
  expect(result.options.material?.get("Sand")).toBe("Sand");
  expect(result.options.payment).toBeUndefined();
});
it("prioritizes quantities but keeps advances and priced statements reachable", () => {
  expect(customerTab(false, 2, 0, "Statement")).toBe("nav.trips");
  expect(customerTab(true, 2, 0)).toBe("nav.trips");
  expect(customerTab(true, 2, 0, "web.entity.payments")).toBe("web.entity.payments");
  expect(customerTab(true, 2, 1)).toBe("Statement");
  expect(customerTab(true, 0, 0)).toBe("Statement");
});
it("rejects a discount on an unpriced load but accepts it against a valid price", () => {
  const draft = { ...input.draft, discount: "1" };
  expect(() => quoteTrip({ ...input, draft })).toThrow("cabin.discountTooBig");
  expect(
    quoteTrip({ ...input, draft: { ...draft, material: { ...draft.material, rate: 1000 } } }).price
      ?.totalPaise,
  ).toBe(2400);
});
