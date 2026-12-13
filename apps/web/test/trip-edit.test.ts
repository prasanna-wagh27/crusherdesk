import type { Trip } from "@crusherdesk/api-client";
import { expect, it } from "vitest";
import { tripEditOps } from "../src/screens/trips/trip-edit.ts";

const trip = {
  id: "trip-1",
  version: 4,
  grossKg: 30_000,
  tareKg: 10_000,
  discountPaise: 0,
  items: [{ id: "item-1", materialName: "20mm", unit: "brass", qtyMilli: 3_000, ratePaise: 450_000 }],
} as unknown as Trip;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};
const filled = { gross: "31000", tare: "10000", "item-1": "3.5", "rate-item-1": "4500.50", discount: "100" };

it("builds the web edit with exact integer quantities and paise", () => {
  const [op] = tripEditOps(trip, form(filled), false, false);
  expect(op).toMatchObject({ entity: "trips", entity_id: "trip-1", base_version: 4, action: "upsert" });
  expect(op?.payload).toEqual({
    web_edit: {
      items: [{ id: "item-1", qty_milli: 3_500, rate_paise: 450_050 }],
      gross_kg: 31_000,
      tare_kg: 10_000,
      discount_paise: 10_000,
    },
  });
});

it("retries without reading the form, which a locked fieldset leaves empty", () => {
  // A disabled <fieldset> drops its inputs from FormData: the retry must not validate them again.
  expect(tripEditOps(trip, new FormData(), false, true)).toEqual([]);
  expect(() => tripEditOps(trip, new FormData(), false, false)).toThrow();
});

it("refuses tare above gross, a missing rate and a bad discount, but not for Hide Money", () => {
  expect(() => tripEditOps(trip, form({ ...filled, tare: "40000" }), false, false)).toThrow();
  expect(() => tripEditOps(trip, form({ ...filled, "rate-item-1": "" }), false, false)).toThrow();
  expect(() => tripEditOps(trip, form({ ...filled, discount: "1.234" }), false, false)).toThrow();
  const { "rate-item-1": _rate, discount: _discount, ...qtyOnly } = filled;
  const [op] = tripEditOps(trip, form(qtyOnly), true, false);
  expect(op?.payload).toMatchObject({ web_edit: { items: [{ id: "item-1", qty_milli: 3_500 }] } });
});
