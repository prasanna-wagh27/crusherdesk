import { describe, expect, it } from "vitest";
import { MILLI, mulRoundDiv, roundDiv, UnsafeIntegerError } from "../src/money.ts";

describe("roundDiv", () => {
  it.each([
    [5, 2, 3],
    [-5, 2, -3],
    [5, -2, -3],
    [-5, -2, 3],
    [4, 2, 2],
    [7, 3, 2],
    [-7, 3, -2],
    [1, 3, 0],
    [2, 3, 1],
    [0, 7, 0],
  ])("roundDiv(%i, %i) = %i (half away from zero)", (a, b, expected) => {
    expect(roundDiv(a, b)).toBe(expected);
  });

  it("rejects division by zero and unsafe inputs", () => {
    expect(() => roundDiv(1, 0)).toThrow(RangeError);
    expect(() => roundDiv(2 ** 53, 1)).toThrow(UnsafeIntegerError);
    expect(() => roundDiv(1.5, 1)).toThrow(UnsafeIntegerError);
  });
});

describe("mulRoundDiv", () => {
  it("freight per ton-km: 35 t × 20 km × ₹6 = ₹4,200 (Tech Doc §11)", () => {
    // total ton_milli × km_x10 × rate_paise ÷ 10000
    expect(mulRoundDiv([35 * MILLI, 200, 600], 10_000)).toBe(420_000);
  });

  it("item gross: 3.5 brass × ₹1,234.50 = ₹4,320.75", () => {
    expect(mulRoundDiv([3500, 123_450], MILLI)).toBe(432_075);
  });

  it("never loses precision when the product exceeds 2^53", () => {
    // 9e12 paise × 1800 bp would overflow a double product; result is still exact
    expect(mulRoundDiv([9_000_000_000_000, 1800], 10_000)).toBe(1_620_000_000_000);
  });

  it("brass ⇄ ton with 4.5 t/brass", () => {
    expect(mulRoundDiv([3500, 4500], MILLI)).toBe(15_750); // 3.5 brass → 15.75 t
    expect(mulRoundDiv([15_750, MILLI], 4500)).toBe(3500);
  });
});
