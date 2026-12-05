import { describe, expect, it } from "vitest";
import { dmy, esc, inr, qty } from "../src/pdf/format.ts";

describe("pdf formatting", () => {
  it("inr: Indian grouping on integer paise, negative and zero", () => {
    expect(inr(0)).toBe("₹0.00");
    expect(inr(5)).toBe("₹0.05");
    expect(inr(99_999)).toBe("₹999.99");
    expect(inr(100_000)).toBe("₹1,000.00");
    expect(inr(10_000_050)).toBe("₹1,00,000.50");
    expect(inr(123_456_789_00)).toBe("₹12,34,56,789.00");
    expect(inr(-250_000)).toBe("-₹2,500.00");
    expect(inr(250_000, { symbol: false })).toBe("2,500.00");
  });
  it("qty: milli-units without trailing zeros", () => {
    expect(qty(1000)).toBe("1");
    expect(qty(3500)).toBe("3.5");
    expect(qty(3125)).toBe("3.125");
    expect(qty(50)).toBe("0.05");
    expect(qty(-1500)).toBe("-1.5");
  });
  it("dmy and esc", () => {
    expect(dmy("2026-12-05")).toBe("05/12/2026");
    expect(dmy(null)).toBe("");
    expect(esc(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
    expect(esc(null)).toBe("");
  });
});
