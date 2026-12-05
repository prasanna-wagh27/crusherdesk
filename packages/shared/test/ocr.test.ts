import { describe, expect, it } from "vitest";
import {
  OCR_SCHEMAS,
  type PassFields,
  type SlipFields,
  validatePass,
  validateSlip,
  weightDifferences,
} from "../src/ocr.ts";

const slip = (over: Partial<SlipFields> = {}): SlipFields => ({
  slip_no: "1",
  vehicle_reg: "MH 12 AB 1234",
  gross_kg: 30_000,
  tare_kg: 10_000,
  net_kg: 20_000,
  date: null,
  confidence: 0.9,
  ...over,
});
const pass = (over: Partial<PassFields> = {}): PassFields => ({
  pass_no: "TP-1",
  pass_type: "tp",
  vehicle_reg: "MH12AB1234",
  brass: 3,
  issued_at: null,
  confidence: 0.9,
  ...over,
});

describe("validateSlip", () => {
  it("accepts a consistent slip, with or without a trip vehicle to compare", () => {
    expect(validateSlip(slip())).toEqual([]);
    expect(validateSlip(slip(), { vehicleReg: "mh12ab1234" })).toEqual([]);
    expect(validateSlip(slip(), { vehicleReg: null })).toEqual([]);
  });
  it("net = gross − tare within 20 kg", () => {
    expect(validateSlip(slip({ net_kg: 20_020 }))).toEqual([]);
    expect(validateSlip(slip({ net_kg: 20_021 }))).toEqual(["net_mismatch"]);
  });
  it("net must be 1–60 t", () => {
    expect(validateSlip(slip({ gross_kg: 10_500, tare_kg: 10_000, net_kg: 500 }))).toEqual([
      "net_out_of_range",
    ]);
    expect(validateSlip(slip({ gross_kg: 70_000, tare_kg: 10_000, net_kg: 60_000 }))).toEqual([]);
    expect(validateSlip(slip({ gross_kg: 70_001, tare_kg: 10_000, net_kg: 60_001 }))).toEqual([
      "net_out_of_range",
    ]);
  });
  it("unreadable, partly read, wrong vehicle, low model confidence", () => {
    const nothing = slip({ gross_kg: null, tare_kg: null, net_kg: null, vehicle_reg: null });
    expect(validateSlip(nothing)).toEqual(["unreadable"]);
    expect(validateSlip(slip({ tare_kg: null }))).toEqual(["missing_weights"]);
    expect(validateSlip(slip(), { vehicleReg: "MH14XY9999" })).toEqual(["vehicle_mismatch"]);
    expect(validateSlip(slip({ vehicle_reg: null }), { vehicleReg: "MH14XY9999" })).toEqual([
      "vehicle_mismatch",
    ]);
    expect(validateSlip(slip({ confidence: 0.59 }))).toEqual(["low_model_confidence"]);
    expect(validateSlip(slip({ confidence: 0.6 }))).toEqual([]);
  });
});

describe("validatePass", () => {
  it("needs a pass number; vehicle and confidence are checked like a slip", () => {
    expect(validatePass(pass())).toEqual([]);
    expect(validatePass(pass({ pass_no: "  " }))).toEqual(["missing_pass_no"]);
    expect(validatePass(pass({ pass_no: null, brass: null, vehicle_reg: null }))).toEqual(["unreadable"]);
    expect(validatePass(pass(), { vehicleReg: "MH14XY9999" })).toEqual(["vehicle_mismatch"]);
    expect(validatePass(pass({ confidence: 0.2 }))).toEqual(["low_model_confidence"]);
  });
});

describe("weightDifferences", () => {
  it("compares only weights a person typed and read, never invents a typed value", () => {
    const scanned = { gross_kg: 30_500, tare_kg: 10_000, net_kg: null };
    expect(weightDifferences({ gross_kg: 30_000, tare_kg: 10_000, net_kg: 20_000 }, scanned)).toEqual([
      { field: "gross_kg", typed: 30_000, scanned: 30_500 },
    ]);
    expect(weightDifferences({ gross_kg: null, tare_kg: null, net_kg: null }, scanned)).toEqual([]);
  });
});

describe("schemas", () => {
  it("reject fractions and out-of-range confidence", () => {
    expect(OCR_SCHEMAS.slip.safeParse(slip({ gross_kg: 1.5 })).success).toBe(false);
    expect(OCR_SCHEMAS.slip.safeParse(slip({ confidence: 1.2 })).success).toBe(false);
    expect(OCR_SCHEMAS.pass.safeParse(pass({ brass: 3.5 })).success).toBe(true);
  });
});
