import type { Trip } from "@crusherdesk/api-client";
import { expect, it } from "vitest";
import { type EditPicks, tripEditBody } from "../src/screens/trips/trip-edit.ts";

const trip = {
  id: "trip-1",
  version: 4,
  grossKg: 30_000,
  tareKg: 10_000,
  discountPaise: 0,
  vehicleReg: "MH12AB1234",
  partyId: "party-1",
  siteId: null,
  payMode: "credit",
  items: [{ id: "item-1", materialId: "m-1", materialName: "20mm", unit: "brass", qtyMilli: 3_000 }],
} as unknown as Trip;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};
const picks: EditPicks = {
  partyId: "party-1",
  siteId: null,
  lines: [{ key: "item-1", id: "item-1", materialId: "m-1" }],
  payMode: "credit",
  reasonCode: "wrong_quantity",
};
const filled = {
  gross: "31000",
  tare: "10000",
  "qty-item-1": "3.5",
  "rate-item-1": "4500.50",
  discount: "100",
};

it("builds the edit with exact integer quantities and paise, only what changed, and the reason", () => {
  const body = tripEditBody(trip, form({ ...filled, note: "re-weighed" }), picks, true);
  expect(body).toEqual({
    base_version: 4,
    reason: { code: "wrong_quantity" },
    changes: {
      items: [{ id: "item-1", material_id: "m-1", qty_milli: 3_500, rate_paise: 450_050 }],
      gross_kg: 31_000,
      tare_kg: 10_000,
      discount_paise: 10_000,
      note: "re-weighed",
    },
  });
});

it("sends a new customer, material line, plate, pay mode and gate amount", () => {
  const body = tripEditBody(
    trip,
    form({ ...filled, "qty-new": "2", gate: "5000", reasonNote: "typo" }),
    {
      ...picks,
      vehicle: "MH12ZZ9999",
      partyId: "party-2",
      siteId: "site-2",
      lines: [...picks.lines, { key: "new", materialId: "m-2" }],
      payMode: "partial",
      reasonCode: "other",
    },
    false,
  );
  expect(body.reason).toEqual({ code: "other", note: "typo" });
  expect(body.changes).toMatchObject({
    items: [
      { id: "item-1", qty_milli: 3_500 },
      { material_id: "m-2", qty_milli: 2_000 },
    ],
    vehicle_id: null,
    vehicle_reg: "MH12ZZ9999",
    party_id: "party-2",
    site_id: "site-2",
    pay_mode: "partial",
    gate_payment: { amount_paise: 500_000 },
  });
  // Hide Money / no trip.price: no rates and no discount, whatever the form holds.
  expect(body.changes.items[0]).not.toHaveProperty("rate_paise");
  expect(body.changes).not.toHaveProperty("discount_paise");
  // The customer's own truck clears the plate.
  const own = tripEditBody(trip, form(filled), { ...picks, vehicle: null }, true);
  expect(own.changes).toMatchObject({ customer_vehicle: true, vehicle_id: null, vehicle_reg: null });
});

it("refuses a missing reason, Other without a note, tare above gross, a bad rate and a partial without amount", () => {
  expect(() => tripEditBody(trip, form(filled), { ...picks, reasonCode: "" }, true)).toThrow();
  expect(() => tripEditBody(trip, form(filled), { ...picks, reasonCode: "other" }, true)).toThrow();
  expect(() => tripEditBody(trip, form({ ...filled, tare: "40000" }), picks, true)).toThrow();
  expect(() => tripEditBody(trip, form({ ...filled, "rate-item-1": "1.234" }), picks, true)).toThrow();
  expect(() => tripEditBody(trip, form({ ...filled, "qty-item-1": "0" }), picks, true)).toThrow();
  expect(() => tripEditBody(trip, form(filled), { ...picks, payMode: "partial" }, true)).toThrow();
  expect(() => tripEditBody(trip, form(filled), { ...picks, lines: [] }, true)).toThrow();
  // A blank rate keeps the saved one.
  const kept = tripEditBody(trip, form({ ...filled, "rate-item-1": "" }), picks, true);
  expect(kept.changes.items[0]).not.toHaveProperty("rate_paise");
});

it("names a missing customer and a line without a material", () => {
  const error = (() => {
    try {
      tripEditBody(
        trip,
        form(filled),
        { ...picks, partyId: "", lines: [{ key: "item-1", id: "item-1", materialId: "" }] },
        true,
      );
    } catch (e) {
      return e as { details: { fields: string[] } };
    }
  })();
  expect(error?.details.fields).toEqual(["party_id", "material-item-1"]);
});
