import { describe, expect, it } from "vitest";
import { addDays, businessDateIST, financialYearCode, hasClockDrift, istDayStart } from "../src/dates.ts";

describe("businessDateIST", () => {
  it("uses the IST date, not the UTC date", () => {
    expect(businessDateIST(new Date("2026-12-04T18:29:59.999Z"))).toBe("2026-12-04");
    expect(businessDateIST(new Date("2026-12-04T18:30:00.000Z"))).toBe("2026-12-05");
  });

  it("istDayStart is the inverse boundary", () => {
    expect(istDayStart("2026-12-05").toISOString()).toBe("2026-12-04T18:30:00.000Z");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("financialYearCode", () => {
  it.each([
    ["2026-12-05", "2627"],
    ["2027-03-31", "2627"],
    ["2027-04-01", "2728"],
    ["2099-04-01", "9900"],
  ])("%s → %s", (d, fy) => expect(financialYearCode(d)).toBe(fy));
});

describe("hasClockDrift", () => {
  it("flags gaps over 10 minutes either way", () => {
    const server = new Date("2026-12-05T10:00:00Z");
    expect(hasClockDrift(new Date("2026-12-05T09:50:00Z"), server)).toBe(false);
    expect(hasClockDrift(new Date("2026-12-05T09:49:59Z"), server)).toBe(true);
    expect(hasClockDrift(new Date("2026-12-05T12:00:00Z"), server)).toBe(true);
  });
});
