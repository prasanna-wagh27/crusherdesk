import { describe, expect, it } from "vitest";
import {
  allocateDiscount,
  boulderAmountPaise,
  convertQty,
  creditState,
  exceedsCreditLimit,
  gstSplit,
  lookupRate,
  netKg,
  type PricingItemInput,
  priceTrip,
  producedBrassMilli,
  type RateCandidate,
} from "../src/calc.ts";
import { can, canEditCustomer, canEditMaterial, canEditVehicle } from "../src/permissions.ts";

const item = (over: Partial<PricingItemInput> = {}): PricingItemInput => ({
  qtyMilli: 3500,
  unit: "brass",
  tonsPerBrassMilli: 4500,
  rateType: "ex_plant",
  ratePaise: 300_000,
  gstBp: 500,
  royaltyRatePaise: null,
  ...over,
});
const noFreight = { basis: "none", billed: false } as const;

describe("unit conversion", () => {
  it("brass ↔ ton ↔ cft with the material's factor", () => {
    expect(convertQty(3500, "brass", "ton", 4500)).toBe(15_750);
    expect(convertQty(15_750, "ton", "brass", 4500)).toBe(3500);
    expect(convertQty(3500, "brass", "cft", 4500)).toBe(350_000);
    expect(convertQty(1000, "cft", "brass", 4500)).toBe(10);
    expect(convertQty(10_000, "ton", "brass", 4500)).toBe(2222); // 2.2222… rounds once
  });

  it("net kg = gross − tare; tare > gross is a validation error (scenario 5)", () => {
    expect(netKg(25_000, 9_000)).toBe(16_000);
    expect(() => netKg(9_000, 25_000)).toThrow("validation");
    expect(() => netKg(9_000, 9_000)).toThrow("validation");
  });
});

describe("discount allocation", () => {
  it("is pro rata and sums exactly; remainder goes to the largest item", () => {
    const shares = allocateDiscount([10_001, 20_000, 9_999], 100);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(shares).toEqual([25, 51, 24]);
    expect(allocateDiscount([100, 100, 100], 100)).toEqual([34, 33, 33]); // tie → first item
    expect(allocateDiscount([100, 300, 300], 101)).toEqual([14, 44, 43]);
  });

  it("refuses a discount above gross", () => {
    expect(() => allocateDiscount([100], 101)).toThrow("validation");
    expect(() => allocateDiscount([100], -1)).toThrow("validation");
  });
});

describe("GST", () => {
  it("same state splits CGST/SGST; other state is IGST", () => {
    expect(gstSplit(1_050_000, 500, false)).toEqual({ cgstPaise: 26_250, sgstPaise: 26_250, igstPaise: 0 });
    expect(gstSplit(1_050_000, 500, true)).toEqual({ cgstPaise: 0, sgstPaise: 0, igstPaise: 52_500 });
    expect(gstSplit(101, 500, false)).toEqual({ cgstPaise: 3, sgstPaise: 3, igstPaise: 0 }); // 2.525 → 3
  });
});

describe("priceTrip", () => {
  it("one item, no tax: 3.5 brass × ₹3,000 = ₹10,500", () => {
    const p = priceTrip({
      items: [item()],
      discountPaise: 0,
      gst: false,
      interState: false,
      freight: noFreight,
      royaltyAsBillLine: false,
    });
    expect(p.items[0]).toMatchObject({ grossPaise: 1_050_000, gstBp: 0, qtyTonMilli: 15_750 });
    expect(p.totalPaise).toBe(1_050_000);
  });

  it("two materials make two items, one total (scenario 4)", () => {
    const p = priceTrip({
      items: [item(), item({ qtyMilli: 2000, ratePaise: 250_000 })],
      discountPaise: 10_000,
      gst: true,
      interState: false,
      freight: noFreight,
      royaltyAsBillLine: false,
    });
    expect(p.items.map((i) => i.discountPaise)).toEqual([6_775, 3_225]);
    expect(p.totalPaise).toBe(p.items.reduce((s, i) => s + i.totalPaise, 0));
    expect(p.taxablePaise).toBe(1_050_000 + 500_000 - 10_000);
  });

  it("freight per ton-km: 35 t × 20 km × ₹6 = ₹4,200", () => {
    const p = priceTrip({
      items: [item({ qtyMilli: 35_000, unit: "ton" })],
      discountPaise: 0,
      gst: false,
      interState: false,
      freight: { basis: "per_ton_km", kmX10: 200, ratePaise: 600, billed: true },
      royaltyAsBillLine: false,
    });
    expect(p.freight.amountPaise).toBe(420_000);
    expect(p.totalPaise).toBe(p.items[0]!.totalPaise + 420_000);
  });

  it("freight per unit converts every item to the freight unit", () => {
    const p = priceTrip({
      items: [item({ qtyMilli: 1000 }), item({ qtyMilli: 4500, unit: "ton" })],
      discountPaise: 0,
      gst: false,
      interState: false,
      freight: { basis: "per_unit", unit: "brass", ratePaise: 50_000, billed: false },
      royaltyAsBillLine: false,
    });
    expect(p.freight.amountPaise).toBe(100_000); // 2 brass × ₹500
    expect(p.freight.billed).toBe(false);
  });

  it("material+freight rate: freight not added to the customer amount (scenario 7)", () => {
    const p = priceTrip({
      items: [item({ rateType: "material_plus_freight" })],
      discountPaise: 0,
      gst: false,
      interState: false,
      freight: { basis: "fixed", amountPaise: 150_000, billed: true },
      royaltyAsBillLine: false,
    });
    expect(p.freight).toMatchObject({ amountPaise: 150_000, billed: false });
    expect(p.totalPaise).toBe(1_050_000);
  });

  it("billed freight + royalty line: lines sum to the trip total (scenario 67)", () => {
    const p = priceTrip({
      items: [
        item({ qtyMilli: 2000, ratePaise: 250_000, gstBp: 500, royaltyRatePaise: 60_000 }),
        item({ qtyMilli: 3000, ratePaise: 300_000, gstBp: 1200, royaltyRatePaise: 20_000 }),
      ],
      discountPaise: 1_001,
      gst: true,
      interState: true,
      freight: { basis: "fixed", amountPaise: 200_000, billed: true },
      royaltyAsBillLine: true,
    });
    expect(p.freight.gstBp).toBe(1200); // item with the largest taxable value
    expect(p.freight.igstPaise).toBe(24_000);
    expect(p.royaltyLinePaise).toBe(120_000 + 60_000);
    // invoice lines: 2 material (taxable+tax) + 1 freight (amount+tax) + 1 royalty
    const lines =
      p.items.reduce((s, i) => s + i.totalPaise, 0) +
      p.freight.amountPaise +
      p.freight.igstPaise +
      p.royaltyLinePaise;
    expect(lines).toBe(p.totalPaise);
    expect(p.totalPaise).toBe(p.taxablePaise + p.cgstPaise + p.sgstPaise + p.igstPaise);
  });
});

describe("rate lookup", () => {
  const r = (over: Partial<RateCandidate>): RateCandidate => ({
    id: "x",
    plantId: null,
    partyId: null,
    siteId: null,
    type: "ex_plant",
    ratePaise: 1,
    effectiveFrom: "2026-01-01",
    ...over,
  });
  const q = { plantId: "P", partyId: "C", siteId: "S", businessDate: "2026-12-05" };

  it("site → customer → default", () => {
    const rows = [
      r({ id: "def" }),
      r({ id: "cust", partyId: "C" }),
      r({ id: "site", partyId: "C", siteId: "S" }),
    ];
    expect(lookupRate(rows, q)?.id).toBe("site");
    expect(lookupRate(rows.slice(0, 2), q)?.id).toBe("cust");
    expect(lookupRate(rows.slice(0, 1), q)?.id).toBe("def");
    expect(lookupRate([r({ partyId: "OTHER" })], q)).toBeNull();
  });

  it("back-dated rate only applies from its date; newest wins (scenario 48)", () => {
    const rows = [
      r({ id: "old", partyId: "C" }),
      r({ id: "new", partyId: "C", effectiveFrom: "2026-12-01" }),
    ];
    expect(lookupRate(rows, q)?.id).toBe("new");
    expect(lookupRate(rows, { ...q, businessDate: "2026-11-30" })?.id).toBe("old");
    expect(lookupRate([r({ plantId: "OTHER" })], q)).toBeNull();
  });
});

describe("credit", () => {
  it("limit check and derived credit_state", () => {
    expect(exceedsCreditLimit(90_000, 20_000, 100_000)).toBe(true);
    expect(exceedsCreditLimit(80_000, 20_000, 100_000)).toBe(false);
    expect(exceedsCreditLimit(10 ** 9, 1, null)).toBe(false);
    expect(creditState(100_001, 100_000, "block")).toBe("block");
    expect(creditState(100_001, 100_000, "warn")).toBe("warn");
    expect(creditState(100_001, 100_000, "off")).toBe("ok");
    expect(creditState(100_000, 100_000, "block")).toBe("ok");
  });
});

describe("permissions", () => {
  it("defaults by role, overrides for non-owners", () => {
    expect(can({ role: "operator" }, "trip.create")).toBe(true);
    expect(can({ role: "accountant" }, "trip.create")).toBe(false);
    expect(can({ role: "operator", permissions: { "trip.create": false } }, "trip.create")).toBe(false);
    expect(can({ role: "owner", permissions: { "trip.create": false } }, "trip.create")).toBe(true);
    // Partners bin and restore by default; the owner can switch either off (decision 3).
    expect(can({ role: "partner" }, "record.delete")).toBe(true);
    expect(can({ role: "partner" }, "record.restore")).toBe(true);
    expect(can({ role: "partner", permissions: { "record.restore": false } }, "record.restore")).toBe(false);
    expect(can({ role: "operator" }, "record.restore")).toBe(false);
    // Operators edit and bin trips at their plants; trip.edit.any (stock adjustments, any age) stays off.
    expect(can({ role: "operator" }, "trip.bin", "p1")).toBe(true);
    expect(can({ role: "operator" }, "trip.edit.any", "p1")).toBe(false);
    expect(can({ role: "accountant" }, "trip.bin", "p1")).toBe(false);
    expect(
      can({ role: "operator", permissions: { plants: { p1: { "trip.bin": false } } } }, "trip.bin", "p1"),
    ).toBe(false);
  });

  it("customer contact edits: settings holders and operators only", () => {
    expect(canEditCustomer({ role: "owner" })).toBe(true);
    expect(canEditCustomer({ role: "operator" })).toBe(true);
    expect(canEditCustomer({ role: "partner" })).toBe(false);
    expect(canEditCustomer({ role: "partner", permissions: { settings: true } })).toBe(true);
    expect(canEditCustomer({ role: "accountant" })).toBe(false);
  });

  it("material edits: settings holders anywhere, operators at their trip plants and all-plant, never Hide Money", () => {
    const operator = { role: "operator" as const, hideMoney: false };
    expect(canEditMaterial({ role: "owner", hideMoney: false }, null)).toBe(true);
    expect(canEditMaterial(operator, "plant-a")).toBe(true);
    expect(canEditMaterial(operator, null)).toBe(true); // all-plant: edit only, the server refuses adding one
    expect(canEditMaterial({ ...operator, permissions: { "trip.create": false } }, null)).toBe(false);
    expect(
      canEditMaterial(
        { ...operator, permissions: { plants: { "plant-a": { "trip.create": false } } } },
        "plant-a",
      ),
    ).toBe(false);
    expect(canEditMaterial({ ...operator, hideMoney: true }, "plant-a")).toBe(false);
    expect(canEditMaterial({ role: "accountant", hideMoney: false }, "plant-a")).toBe(false);
    expect(canEditMaterial({ role: "partner", hideMoney: true, permissions: { settings: true } }, null)).toBe(
      false,
    );
  });

  it("vehicle edits: settings holders and operators who enter trips", () => {
    expect(canEditVehicle({ role: "owner" })).toBe(true);
    expect(canEditVehicle({ role: "operator" })).toBe(true);
    expect(canEditVehicle({ role: "operator", permissions: { "trip.create": false } })).toBe(false);
    expect(canEditVehicle({ role: "partner" })).toBe(false);
    expect(canEditVehicle({ role: "partner", permissions: { settings: true } })).toBe(true);
    expect(canEditVehicle({ role: "accountant" })).toBe(false);
  });
});

describe("boulder intake", () => {
  it("amount: per ton rounds once, per trip is the rate, unknown tons cannot be priced", () => {
    expect(boulderAmountPaise("per_ton", 12_345, 85_000)).toBe(1_049_325); // 12.345 t × ₹850
    expect(boulderAmountPaise("per_ton", null, 85_000)).toBe(0);
    expect(boulderAmountPaise("per_trip", null, 400_000)).toBe(400_000);
    expect(boulderAmountPaise("per_ton", 1, 500)).toBe(1); // 0.5 paise rounds half away from zero
  });

  it("produced estimate: tons × yield ÷ tons per brass", () => {
    // 20 t of boulder at 85% yield into 4.5 t/brass material = 3.778 brass
    expect(producedBrassMilli(20_000, 8_500, 4_500)).toBe(3_778);
    expect(producedBrassMilli(0, 8_500, 4_500)).toBe(0);
  });
});
