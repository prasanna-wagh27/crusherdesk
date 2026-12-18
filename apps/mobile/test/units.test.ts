import { convertQty, type UnitCode } from "@crusherdesk/shared";
import { describe, expect, it } from "vitest";
import {
  decimal,
  type Material,
  materialPayload,
  measured,
  netInUnit,
  type Plant,
  packDraft,
  prepareTrip,
  rupees,
  selectVehicle,
  unpackDraft,
} from "../src/core/trip.ts";

const now = new Date("2026-12-05T06:20:00Z");
const base: Plant = {
  id: "plant",
  code: "P1",
  name: "Crusher",
  address: null,
  mode: "weighbridge",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: true,
  copies: 1,
  language: "en",
  paper: "58mm",
};
// 4.5 t per brass; sold by the brass at ₹1,200, and a second material sold by the ton at ₹500.
const stone: Material = {
  id: "stone",
  name: "Stone",
  unit: "brass",
  factor: 4500,
  rate: 120000,
  gst: 0,
  royalty: null,
};
const dust: Material = {
  id: "dust",
  name: "Dust",
  unit: "ton",
  factor: 4000,
  rate: 50000,
  gst: 0,
  royalty: null,
};
const party = { id: "buyer", name: "Buyer", gst: 0, state: "MH", credit: "ok" as const };
const trip = (plant: Plant, draft: Partial<ReturnType<typeof selectVehicle>>) =>
  prepareTrip({
    draft: {
      ...selectVehicle(null, "MH12AB4567"),
      party,
      material: stone,
      ...draft,
    },
    plant,
    hideMoney: false,
    canOverrideCredit: false,
    rates: [],
    now,
  });

it.each([
  ["brass", 2000],
  ["ton", 9000],
  ["cft", 200_000],
] as const)("the weighbridge net of 9,000 kg reads in the plant's unit (%s)", (unit, expected) => {
  const plant = { ...base, defaultUnit: unit as UnitCode };
  const reading = measured(
    { ...selectVehicle(null, "X"), material: stone, gross: "18000", tare: "9000" },
    "weighbridge",
  );
  expect(reading.net).toBe(9000);
  expect(netInUnit(reading.net, plant, stone)).toBe(expected);
  // the same number, read back, is the brass that is billed
  expect(convertQty(expected, unit, "brass", stone.factor)).toBe(reading.brass);
});

it("the readout has no value without a net weight or a material", () => {
  expect(netInUnit(null, { defaultUnit: "ton" }, stone)).toBeNull();
  expect(netInUnit(9000, { defaultUnit: "ton" }, null)).toBeNull();
  expect(netInUnit(9000, {}, stone)).toBe(2000); // no default unit: brass
});

it.each([
  // [plant unit, typed, line unit sent, stone brass billed, total paise]
  ["brass", "2", "brass", 2000, 2 * 120000],
  ["ton", "9", "ton", 2000, 2 * 120000],
  ["cft", "200", "cft", 2000, 2 * 120000],
] as const)(
  "an extra material line is typed in the plant's unit (%s) and billed in the material's",
  (unit, typed, sent, billed, total) => {
    const plant = { ...base, mode: "brass_only" as const, defaultUnit: unit as UnitCode };
    // main line: 1 unit of dust in the plant's unit; extra line: stone
    const main = { material: dust, brass: "1" };
    const prepared = trip(plant, { ...main, extras: [{ material: stone, quantity: typed }] });
    const items = prepared.payload.items as { material_id: string; qty_milli: number; unit: string }[];
    expect(items[1]).toMatchObject({ material_id: "stone", qty_milli: Number(typed) * 1000, unit: sent });
    expect(prepared.slip.items[1]).toMatchObject({ qtyMilli: billed, unit: "brass", totalPaise: total });
    const dustTons = convertQty(1000, unit, "ton", dust.factor);
    expect(prepared.slip.items[0]).toMatchObject({ qtyMilli: dustTons, unit: "ton" });
    expect(prepared.slip.totalPaise).toBe(total + (dustTons * 50000) / 1000);
  },
);

it("a weighbridge plant's extra line uses the default unit while the main line stays in tons", () => {
  const plant = { ...base, defaultUnit: "ton" as const };
  const prepared = trip(plant, {
    gross: "18000",
    tare: "9000",
    extras: [{ material: stone, quantity: "4.5" }],
  });
  const items = prepared.payload.items as { qty_milli: number; unit: string }[];
  expect(items).toMatchObject([
    { qty_milli: 9000, unit: "ton" },
    { qty_milli: 4500, unit: "ton" },
  ]);
  expect(prepared.slip.items.map((item) => item.qtyMilli)).toEqual([2000, 1000]);
  expect(prepared.slip.totalPaise).toBe(3 * 120000);
});

it("an extra line that converts to nothing, or is blank, is refused", () => {
  const plant = { ...base, mode: "brass_only" as const, defaultUnit: "cft" as const };
  expect(() => trip(plant, { brass: "100", extras: [{ material: stone, quantity: "0.001" }] })).toThrow(
    "cabin.invalidWeight",
  );
  expect(() => trip(plant, { brass: "100", extras: [{ material: stone, quantity: "" }] })).toThrow(
    "cabin.invalidWeight",
  );
});

it("a trip in the customer's own truck needs no vehicle number and says so on the slip", () => {
  const plant = { ...base, mode: "brass_only" as const };
  const saved = trip(plant, { reg: "", customerVehicle: true, brass: "2" });
  expect(saved.payload).toMatchObject({ customer_vehicle: true });
  expect(saved.payload.vehicle_reg).toBeUndefined();
  expect(saved.slip.vehicleReg).toBe("");
  expect(() => trip(plant, { reg: "", brass: "2" })).toThrow();
});

it.each(["own", "customer"] as const)(
  "restores a new %s vehicle and sends its owner only for that plate",
  (owner) => {
    const draft = selectVehicle(null, "mh 12 xy 1234", undefined, owner);
    const restored = unpackDraft(packDraft(draft, "2026-12-05"), "2026-12-05", {
      vehicles: [],
      parties: [],
      materials: [],
    })!;
    const saved = trip(
      { ...base, mode: "brass_only" },
      { reg: restored.reg, newVehicleOwner: restored.newVehicleOwner, brass: "2" },
    );
    expect(saved.payload).toMatchObject({ vehicle_reg: "MH12XY1234", vehicle_owner: owner });
    expect(selectVehicle(null, "5678", restored).newVehicleOwner).toBeUndefined();
  },
);

describe("material price field", () => {
  it("shows paise as rupees and reads the same paise back, with no float rounding", () => {
    for (const paise of [0, 5, 50, 100, 280_000, 280_050, 123_456_789, 999_999_999_99])
      expect(decimal(rupees(paise), 2)).toBe(paise);
    expect(rupees(280_050)).toBe("2800.50");
    expect(rupees(7)).toBe("0.07");
  });
});

describe("material form payload", () => {
  const form = { nameMr: " खडी ", nameEn: "", unit: "brass" as const, price: "" };
  const stored = { nameEn: "Grit", unit: "brass" as const, rate: 280_000 };
  it("a new material gets this plant and every field; a blank price is left to the server (0)", () => {
    expect(materialPayload(form, undefined, "p1")).toEqual({
      plant_id: "p1",
      name_mr: "खडी",
      name_en: null,
      sell_unit: "brass",
    });
    expect(materialPayload({ ...form, price: "2800,5" }, undefined, "p1")).toMatchObject({
      default_rate_paise: 280_050,
    });
  });
  it("an edit sends the name and only what changed, never the plant", () => {
    const unchanged = { ...form, nameEn: "Grit", price: "2800.00" };
    expect(materialPayload(unchanged, stored, "p1")).toEqual({ name_mr: "खडी" });
    expect(materialPayload({ ...unchanged, unit: "ton", price: "3000" }, stored, "p1")).toEqual({
      name_mr: "खडी",
      sell_unit: "ton",
      default_rate_paise: 300_000,
    });
    expect(materialPayload({ ...unchanged, nameEn: " " }, stored, "p1")).toEqual({
      name_mr: "खडी",
      name_en: null,
    });
  });
  it("cannot be saved without a name or with a price it cannot read", () => {
    expect(materialPayload({ ...form, nameMr: "  " }, undefined, "p1")).toBeNull();
    for (const price of ["2,800.00", "12.345", "abc", "-5", " "])
      expect(materialPayload({ ...form, price }, stored, "p1")).toBeNull(); // an edit needs a price
  });
});
