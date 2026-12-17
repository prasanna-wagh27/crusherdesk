import { describe, expect, it } from "vitest";
import { formatReg } from "../src/vehicle.ts";

describe("formatReg", () => {
  it("joins state, district, series and number with dashes", () => {
    expect(formatReg("MH06AT8766")).toBe("MH-06-AT-8766");
    expect(formatReg("mh 06 z 6666")).toBe("MH-06-Z-6666");
  });
  it("skips an empty series", () => {
    expect(formatReg("MH-20-1234")).toBe("MH-20-1234");
  });
  it("shows other numbers as stored", () => {
    expect(formatReg("22BH1234AA")).toBe("22BH1234AA");
  });
});
