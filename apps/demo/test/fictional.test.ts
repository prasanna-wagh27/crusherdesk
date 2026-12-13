import { describe, expect, it } from "vitest";
import { demoGstin, demoPhone, gstinCheckChar, isDemoPhone, isValidGstin } from "../src/lib/fictional";
import { COMPANY, generateSeed } from "../src/lib/seed";

describe("GSTIN check character", () => {
  it("matches real GSTINs", () => {
    // Published sample GSTINs with correct check characters.
    expect(gstinCheckChar("27AAPFU0939F1Z")).toBe("V");
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("29AAGCB7383J1Z4")).toBe(true);
  });

  it("rejects a wrong check character, a wrong length and a bad shape", () => {
    expect(isValidGstin("27AAPFU0939F1ZW")).toBe(false);
    expect(isValidGstin("27ABCFS4821K1Z6")).toBe(false); // the old demo company GSTIN
    expect(isValidGstin("27AABP1200P1Z0")).toBe(false); // 14 characters
    expect(isValidGstin("27AAPFU0939F1YV")).toBe(false); // 14th character must be Z
    expect(isValidGstin("27AAPF00939F1ZV")).toBe(false); // PAN needs five letters first
    expect(isValidGstin("")).toBe(false);
    expect(() => gstinCheckChar("27AAPFU0939F1")).toThrow();
    expect(() => gstinCheckChar("27aapfu0939f1z")).toThrow();
  });

  it("builds a valid Maharashtra GSTIN for any PAN and entity number", () => {
    const g = demoGstin("ABCFS4821K");
    expect(g).toHaveLength(15);
    expect(g.startsWith("27ABCFS4821K1Z")).toBe(true);
    expect(isValidGstin(g)).toBe(true);
    expect(isValidGstin(demoGstin("ABCFS4821K", "A"))).toBe(true);
    expect(() => demoGstin("ABC123")).toThrow();
  });
});

describe("demo phone numbers", () => {
  it("can never ring anyone: +91 followed by 0 is not an Indian number", () => {
    expect(demoPhone(0)).toBe("+91 00000 00000");
    expect(demoPhone(123)).toBe("+91 00000 00123");
    expect(isDemoPhone(demoPhone(99_999))).toBe(true);
    expect(() => demoPhone(-1)).toThrow();
    expect(() => demoPhone(100_000)).toThrow();
    expect(() => demoPhone(1.5)).toThrow();
  });
});

describe("seed data", () => {
  const seed = generateSeed(new Date("2026-12-13T10:00:00+05:30"));

  it("gives the company and every GST customer a valid 15-character GSTIN", () => {
    expect(isValidGstin(COMPANY.gstin)).toBe(true);
    const gst = seed.customers.filter((c) => c.gstin);
    expect(gst.length).toBeGreaterThan(10);
    for (const c of gst) expect(isValidGstin(c.gstin!), `${c.name} ${c.gstin}`).toBe(true);
    expect(seed.customers.filter((c) => c.type === "cash").every((c) => !c.gstin)).toBe(true);
  });

  it("uses only fictional phone numbers, each customer its own", () => {
    expect(isDemoPhone(COMPANY.phone)).toBe(true);
    for (const c of seed.customers) expect(isDemoPhone(c.phone), c.name).toBe(true);
    expect(new Set(seed.customers.map((c) => c.phone)).size).toBe(seed.customers.length);
  });
});
