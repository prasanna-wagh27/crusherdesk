import { translator } from "@crusherdesk/i18n";
import { describe, expect, it } from "vitest";
import { fieldErrors } from "../src/lib/errors.ts";
import { scaled } from "../src/screens/operations.tsx";
import { blankLine, buildDraft, draftHasEntry } from "../src/screens/trips/trip-draft.ts";

const draft = (): Parameters<typeof buildDraft>[0] => ({
  plant: {
    id: "plant",
    code: "P",
    name: "Plant",
    mode: "weighbridge",
    address: null,
    handoverRecipients: [],
    stateCode: "27",
  },
  settings: {
    challanLang: "mr",
    paper: "80mm",
    copies: 1,
    printAmounts: true,
    signedSlipTracking: true,
    royaltyMode: "per_trip",
    royaltyAsBillLine: false,
    gstEnabled: true,
  },
  vehicle: { id: "vehicle", registration: "MH12AB1234", capacity: 3000 },
  party: { id: "party", gst: true, stateCode: "27" },
  lines: [
    {
      material: {
        id: "material",
        label: "Aggregate",
        sellUnit: "brass",
        tonsPerBrassMilli: 3500,
        gstBp: 500,
        defaultRatePaise: 100_000,
      },
      quantity: "",
      rate: "",
    },
  ],
  rates: [null],
  gross: "13500",
  tare: "3000",
  discount: "0.01",
  gateMethod: "cash",
  gateAmount: "1.25",
  passId: "pass",
  hideMoney: false,
});

describe("dispatch pricing and payload", () => {
  it("calculates by integer weight and posts the same quantities, GST treatment and gate payment", () => {
    const priced = buildDraft(draft());
    expect(priced.price?.totalPaise).toBe(314_999);
    expect(priced.quantities[0]?.qty).toBe(3000);
    expect(priced.body).toMatchObject({
      pay_mode: "partial",
      gross_kg: 13500,
      tare_kg: 3000,
      royalty_pass_id: "pass",
      discount_paise: 1,
      gate_payment: { method: "cash", amount_paise: 125 },
    });
    expect(priced.body.items[0]?.rate_paise).toBeUndefined();
  });

  it("uses brass capacity and sends an edited brass quantity for a material sold by the ton", () => {
    const values = draft();
    values.plant.mode = "brass_only";
    values.lines[0]!.material!.sellUnit = "ton";
    expect(buildDraft(values).quantities[0]?.qty).toBe(10500);
    values.lines[0]!.quantity = "1.250";
    const updated = buildDraft(values);
    expect(updated.quantities[0]?.qty).toBe(4375);
    expect(updated.body.items[0]).toMatchObject({ qty_milli: 1250, unit: "brass" });
  });

  it("suppresses pricing input and preview completely for Hide Money, including a hidden freight draft", () => {
    const values = draft();
    values.hideMoney = true;
    values.lines[0]!.rate = "123";
    values.freight = { basis: "fixed", billed: true, amount_paise: 100_000 };
    const result = buildDraft(values);
    expect(result.price).toBeNull();
    expect(result.body.items[0]?.rate_paise).toBeUndefined();
    expect(result.body.freight).toBeUndefined();
    expect(result.body.discount_paise).toBe(0);
    expect(result.body.gate_payment?.amount_paise).toBe(125);
  });

  it("accepts an unpriced brass trip without an override or payment", () => {
    const values = draft();
    values.plant.mode = "brass_only";
    values.lines[0]!.material!.defaultRatePaise = 0;
    values.lines[0]!.quantity = "2.5";
    const result = buildDraft({
      ...values,
      gross: "",
      tare: "",
      discount: "",
      gateAmount: "",
      rates: [null],
    });
    expect(result.price?.totalPaise).toBe(0);
    expect(result.body.items[0]).toMatchObject({ unit: "brass", qty_milli: 2500 });
    expect(result.body.items[0]?.rate_paise).toBeUndefined();
  });

  it("prices the selected rate snapshot and refuses invalid weight, pending rate lookup and sub-paise input", () => {
    const values = draft();
    values.rates = [{ ratePaise: 200_000, type: "material_plus_freight" }];
    values.freight = { basis: "fixed", billed: true, amount_paise: 10_000 };
    expect(buildDraft(values).price?.freight.billed).toBe(false);
    expect(() => buildDraft({ ...values, gross: "2500" })).toThrow();
    expect(() => buildDraft({ ...values, rates: [undefined] })).toThrow();
    expect(scaled("1.001", 2)).toBeUndefined();
    expect(scaled("90071992547409.91", 2)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("names the field to highlight when a weight, discount, quantity or rate is refused", () => {
    const fields = (values: Parameters<typeof buildDraft>[0]) => {
      try {
        buildDraft(values);
      } catch (error) {
        return [...fieldErrors(translator("en"), error)];
      }
      return [];
    };
    expect(fields({ ...draft(), gross: "" })).toEqual([["gross_kg", "Check this value."]]);
    expect(fields({ ...draft(), tare: "12.5" })).toEqual([["tare_kg", "Check this value."]]);
    expect(fields({ ...draft(), gross: "2500" })).toEqual([
      ["tare_kg", "Empty weight must be less than the loaded weight."],
    ]);
    expect(fields({ ...draft(), discount: "1.001" })).toEqual([["discount", "Check this value."]]);
    expect(fields({ ...draft(), gateAmount: "0" })).toEqual([["gate_amount", "Check this value."]]);
    const line = draft();
    line.lines[0]!.rate = "abc";
    expect(fields(line)).toEqual([["rate-0", "Check this value."]]);
    const material = draft();
    material.lines[0]!.material = null;
    expect(fields(material)).toEqual([["material-0", "Check this value."]]);
    expect(fields(draft())).toEqual([]);
  });
});

it("offers to start blank only when the stored New Trip draft holds something typed", () => {
  expect(draftHasEntry({})).toBe(false);
  expect(draftHasEntry({ plate: "  ", lines: [{ ...blankLine }], gross: "", tare: "" })).toBe(false);
  expect(draftHasEntry({ plate: "MH20AB1234" })).toBe(true);
  expect(draftHasEntry({ lines: [{ ...blankLine, quantity: "12" }] })).toBe(true);
  expect(draftHasEntry({ lines: [{ ...blankLine }, { ...blankLine, rate: "450" }] })).toBe(true);
  expect(draftHasEntry({ gateAmount: "500" })).toBe(true);
  expect(draftHasEntry({ partySelection: { id: "p1", label: "Shinde" } })).toBe(true);
  expect(draftHasEntry({ proof: new Blob(["x"]) })).toBe(true);
  expect(translator("mr")("web.trips.clearDraft")).not.toBe("web.trips.clearDraft");
  expect(translator("hi")("web.trips.draftRestored")).not.toBe("web.trips.draftRestored");
});
