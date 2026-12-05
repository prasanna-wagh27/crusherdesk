import { describe, expect, it } from "vitest";
import {
  allocateDiscount,
  formatInvoiceNo,
  INVOICE_NO_MAX_LENGTH,
  invoicePrefix,
  PLANT_CODE_RE,
  priceTrip,
  safeSum,
  UnsafeIntegerError,
} from "../src/index.ts";

// Regression tests for the audit findings that live in packages/shared (docs/spec/testing.md).

describe("finding 6: invoice prefixes", () => {
  it("a non-GST prefix can never equal any plant's GST prefix", () => {
    const codes = ["R", "R1", "R1N", "RN", "N", "A1N", "ZZZ", "999"];
    for (const c of codes) expect(PLANT_CODE_RE.test(c)).toBe(true);
    const gst = new Set(codes.map((c) => invoicePrefix(c, "gst")));
    for (const c of codes) expect(gst.has(invoicePrefix(c, "non_gst"))).toBe(false);
    expect(invoicePrefix("R1", "non_gst")).toBe("R1-N/");
    expect(invoicePrefix("R1N", "gst")).toBe("R1N/");
  });

  it("the longest non-GST number fits 16 characters up to a 5-digit sequence", () => {
    expect(formatInvoiceNo(invoicePrefix("ABC", "non_gst"), "2627", 99_999)).toBe("ABC-N/2627/99999");
    expect(formatInvoiceNo(invoicePrefix("ABC", "non_gst"), "2627", 99_999)).toHaveLength(
      INVOICE_NO_MAX_LENGTH,
    );
    expect(() => formatInvoiceNo(invoicePrefix("ABC", "non_gst"), "2627", 100_000)).toThrow(RangeError);
    expect(formatInvoiceNo(invoicePrefix("A1", "non_gst"), "2627", 1)).toBe("A1-N/2627/0001");
  });
});

describe("finding 12: integer pricing", () => {
  it("the discount remainder never pushes a line below zero", () => {
    // floored shares are 0, 0, 0; the plain rule would put 2 paise on a 1-paise line
    expect(allocateDiscount([1, 1, 1], 2)).toEqual([1, 1, 0]);
    expect(allocateDiscount([1, 5, 1], 6)).toEqual([1, 5, 0]);
    for (const [grosses, d] of [
      [[1, 1, 1, 1, 1], 4],
      [[3, 1, 1], 4],
      [[2, 2, 1], 4],
      [[7, 1, 1, 1], 9],
    ] as [number[], number][]) {
      const shares = allocateDiscount(grosses, d);
      expect(shares.reduce((n, s) => n + s, 0)).toBe(d);
      for (const [k, s] of shares.entries()) expect(s).toBeLessThanOrEqual(grosses[k]!);
    }
    // the documented rule is unchanged where the remainder fits: largest item, ties to the first
    expect(allocateDiscount([100, 100, 100], 100)).toEqual([34, 33, 33]);
  });

  it("priced lines are never negative after a near-total discount on tiny lines", () => {
    const line = {
      qtyMilli: 1,
      unit: "brass" as const,
      tonsPerBrassMilli: 4500,
      rateType: "ex_plant" as const,
      gstBp: 500,
      royaltyRatePaise: null,
    };
    // each line grosses 1 paisa (1 milli-brass × 1000 paise / 1000)
    const p = priceTrip({
      items: [
        { ...line, ratePaise: 1000 },
        { ...line, ratePaise: 1000 },
        { ...line, ratePaise: 1000 },
      ],
      discountPaise: 2,
      gst: true,
      interState: false,
      freight: { basis: "none", billed: false },
      royaltyAsBillLine: false,
    });
    expect(p.items.map((i) => i.taxablePaise)).toEqual([0, 0, 1]);
    expect(p.items.every((i) => i.taxablePaise >= 0 && i.totalPaise >= 0)).toBe(true);
    expect(p.totalPaise).toBe(p.items.reduce((n, i) => n + i.totalPaise, 0));
  });

  it("aggregates past 2^53 are refused, never rounded", () => {
    expect(safeSum([1, 2, 3])).toBe(6);
    expect(safeSum([])).toBe(0);
    expect(() => safeSum([Number.MAX_SAFE_INTEGER, 1])).toThrow(UnsafeIntegerError);
    expect(() => safeSum([0.5])).toThrow(UnsafeIntegerError);
    const big = {
      qtyMilli: 1000,
      unit: "brass" as const,
      tonsPerBrassMilli: 4500,
      rateType: "ex_plant" as const,
      gstBp: 0,
      royaltyRatePaise: null,
    };
    expect(() =>
      priceTrip({
        items: [
          { ...big, ratePaise: Number.MAX_SAFE_INTEGER - 10 },
          { ...big, ratePaise: Number.MAX_SAFE_INTEGER - 10 },
        ],
        discountPaise: 0,
        gst: false,
        interState: false,
        freight: { basis: "none", billed: false },
        royaltyAsBillLine: false,
      }),
    ).toThrow(UnsafeIntegerError);
  });
});
