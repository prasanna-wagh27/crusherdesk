import { describe, expect, it } from "vitest";
import {
  AppError,
  addDays,
  allocateDiscount,
  assertSafeInt,
  businessDateIST,
  challanSeriesPrefix,
  convertQty,
  formatChallanNo,
  formatInvoiceNo,
  invoicePrefix,
  istDayStart,
  isUuidV7,
  lookupRate,
  newId,
  type PricingItemInput,
  parseChallanNo,
  priceTrip,
  roundDiv,
  sanitizeDiagData,
  UnsafeIntegerError,
} from "../src/index.ts";

// Guard rails: every refusal path in the shared maths, dates, ids and numbering.

describe("dates", () => {
  it("refuses invalid instants and malformed business dates", () => {
    expect(() => businessDateIST(new Date("nope"))).toThrow(RangeError);
    expect(() => istDayStart("2026-13-45")).toThrow(RangeError);
    expect(() => istDayStart("26-1-1")).toThrow(RangeError);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("ids", () => {
  it("newId is a UUIDv7; anything else is not", () => {
    expect(isUuidV7(newId())).toBe(true);
    expect(isUuidV7("00000000-0000-4000-8000-000000000000")).toBe(false); // v4
    expect(isUuidV7("not-a-uuid")).toBe(false);
  });
});

describe("money", () => {
  it("only safe integers pass; bigint products beyond 2^53 are refused", () => {
    expect(() => assertSafeInt(1.5)).toThrow(UnsafeIntegerError);
    expect(() => assertSafeInt(2 ** 53)).toThrow(UnsafeIntegerError);
    expect(() => roundDiv(Number.MAX_SAFE_INTEGER, 1)).not.toThrow();
  });
});

describe("numbering", () => {
  it("challan numbers: bad plant, device code or sequence are refused", () => {
    expect(() => challanSeriesPrefix("abcd", true, false)).toThrow(RangeError);
    expect(challanSeriesPrefix("A1", true, true)).toBe("A1GR");
    expect(() => formatChallanNo("A1GR", "ab", 1)).toThrow(RangeError);
    expect(() => formatChallanNo("A1GR", "001", 0)).toThrow(RangeError);
    expect(() => formatChallanNo("A1GR", "001", 1_000_000)).toThrow(RangeError);
    expect(() => formatChallanNo("A1GR", "001", 1.5)).toThrow(RangeError);
    expect(parseChallanNo("garbage")).toBeNull();
    expect(parseChallanNo("A1GR-001-000000")).toBeNull();
  });

  it("invoice numbers: bad plant, year, sequence and over-long numbers are refused", () => {
    expect(() => invoicePrefix("toolong", "gst")).toThrow(RangeError);
    expect(invoicePrefix("A1", "non_gst")).toBe("A1-N/");
    expect(() => formatInvoiceNo("A1/", "26", 1)).toThrow(RangeError);
    expect(() => formatInvoiceNo("A1/", "2627", 0)).toThrow(RangeError);
    expect(() => formatInvoiceNo("A1/", "2627", 1_000_000)).toThrow(RangeError);
    expect(() => formatInvoiceNo("ABCDEFGHIJKL/", "2627", 1)).toThrow(RangeError);
  });
});

describe("calc refusals", () => {
  const line: PricingItemInput = {
    qtyMilli: 1000,
    unit: "brass",
    tonsPerBrassMilli: 4500,
    rateType: "ex_plant",
    ratePaise: 1000,
    gstBp: 0,
    royaltyRatePaise: null,
  };
  const base = { discountPaise: 0, gst: false, interState: false, royaltyAsBillLine: false };

  it("conversion needs a positive tons-per-brass", () => {
    expect(() => convertQty(1000, "brass", "ton", 0)).toThrow(RangeError);
  });

  it("an empty trip, a zero quantity or a negative rate is a validation error", () => {
    const run = (items: PricingItemInput[]) =>
      priceTrip({ ...base, items, freight: { basis: "none", billed: false } });
    expect(() => run([])).toThrow(AppError);
    expect(() => run([{ ...line, qtyMilli: 0 }])).toThrow(AppError);
    expect(() => run([{ ...line, ratePaise: -1 }])).toThrow(AppError);
  });

  it("freight basis without its inputs is a validation error", () => {
    const freight = (f: object) => () => priceTrip({ ...base, items: [line], freight: f as never });
    expect(freight({ basis: "fixed", billed: true })).toThrow(AppError);
    expect(freight({ basis: "per_unit", ratePaise: 100, billed: true })).toThrow(AppError); // no unit
    expect(freight({ basis: "per_ton_km", ratePaise: 100, billed: true })).toThrow(AppError); // no km
  });

  it("royalty lines skip items without a royalty rate", () => {
    const p = priceTrip({
      ...base,
      royaltyAsBillLine: true,
      items: [line, { ...line, royaltyRatePaise: 5000 }],
      freight: { basis: "none", billed: false },
    });
    expect(p.royaltyLinePaise).toBe(5000);
  });

  it("discount shares and rate ties: same-date rates prefer the plant-specific one, then the newest", () => {
    expect(allocateDiscount([], 0)).toEqual([]);
    const r = (id: string, plantId: string | null, effectiveFrom: string) => ({
      id,
      plantId,
      partyId: "C",
      siteId: null,
      type: "ex_plant" as const,
      ratePaise: 1,
      effectiveFrom,
    });
    const q = { plantId: "P", partyId: "C", siteId: null, businessDate: "2026-12-05" };
    expect(lookupRate([r("any", null, "2026-12-01"), r("plant", "P", "2026-12-01")], q)?.id).toBe("plant");
    expect(lookupRate([r("old", "P", "2026-11-01"), r("new", null, "2026-12-01")], q)?.id).toBe("new");
  });
});

describe("diag allow-list: every value type", () => {
  const id = "01a245e3-9d14-7550-b231-3b77e6b51c5b";
  it("accepts well-typed ids, id lists, code lists, bools and enums", () => {
    expect(
      sanitizeDiagData("sync.block.issued", { series_id: id, start_no: 1, end_no: 1000 }).dropped,
    ).toEqual([]);
    expect(sanitizeDiagData("sync.pull", { has_more: true, rows: 3 } as never).data).toMatchObject({
      has_more: true,
    });
    expect(sanitizeDiagData("log.dropped_key", { evt: "x.y", keys: ["a", "b"] }).data).toEqual({
      evt: "x.y",
      keys: ["a", "b"],
    });
  });

  it("drops wrong types, malformed ids, over-long lists and unsafe key names (counted as invalid_key)", () => {
    expect(sanitizeDiagData("sync.block.issued", { series_id: "nope", start_no: -1 }).dropped).toEqual([
      "series_id",
      "start_no",
    ]);
    expect(sanitizeDiagData("log.dropped_key", { evt: "x", keys: Array(51).fill("a") }).data).toEqual({
      evt: "x",
    });
    expect(sanitizeDiagData("log.dropped_key", { evt: "x", keys: ["has space"] }).data).toEqual({ evt: "x" });
    expect(sanitizeDiagData("log.dropped_key", { evt: "x", keys: "a" }).data).toEqual({ evt: "x" });
    expect(sanitizeDiagData("infra.http.request", { "Patil Constructions": 1 }).dropped).toEqual([
      "invalid_key",
    ]);
    expect(sanitizeDiagData("sync.pull", { has_more: "yes" } as never).data).toEqual({});
    expect(sanitizeDiagData("infra.boot").data).toEqual({});
  });
});
