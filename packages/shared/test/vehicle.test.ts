import { describe, expect, it } from "vitest";
import { formatReg, isValidReg } from "../src/vehicle.ts";

describe("formatReg", () => {
  it("joins state, district, series and number with dashes", () => {
    expect(formatReg("MH06AT8766")).toBe("MH-06-AT-8766");
    expect(formatReg("mh 06 z 6666")).toBe("MH-06-Z-6666");
  });
  it("skips an empty series", () => {
    expect(formatReg("MH-20-1234")).toBe("MH-20-1234");
  });
  it("formats Bharat series numbers", () => {
    expect(formatReg("22BH1234AA")).toBe("22-BH-1234-AA");
    expect(formatReg("23 bh 0001 c")).toBe("23-BH-0001-C");
  });
  it("shows other numbers as stored", () => {
    expect(formatReg("TEMP123")).toBe("TEMP123");
  });
});

describe("isValidReg", () => {
  it("accepts state and Bharat series numbers", () => {
    expect(isValidReg("MH-06-AT-8766")).toBe(true);
    expect(isValidReg("MH201234")).toBe(true);
    expect(isValidReg("22BH1234AA")).toBe(true);
  });
  it("rejects partial numbers", () => {
    expect(isValidReg("MH06")).toBe(false);
    expect(isValidReg("22BH12")).toBe(false);
  });
});
