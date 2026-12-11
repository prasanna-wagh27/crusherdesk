import { describe, expect, it } from "vitest";
import { type BoulderRateRow, boulderFreightPaise, pickBoulderRate, priceBoulderEntry } from "../src/calc.ts";
import { boulderSeriesPrefix, parseBoulderEntryNo } from "../src/numbering.ts";

const rate = (
  id: string,
  plantId: string | null,
  effectiveFrom: string,
  ratePaise: number,
  over = {},
): BoulderRateRow => ({
  id,
  plantId,
  supplierId: "s1",
  billing: "per_ton",
  ratePaise,
  transportPaise: 0,
  effectiveFrom,
  ...over,
});
const q = { plantId: "p1", supplierId: "s1", billing: "per_ton" as const, businessDate: "2026-12-10" };

describe("pickBoulderRate (spec §3.3)", () => {
  it("the plant's own latest rate beats a newer all-plants rate", () => {
    const rows = [
      rate("a", null, "2026-12-09", 100),
      rate("b", "p1", "2026-12-01", 90),
      rate("c", "p1", "2026-11-01", 80),
    ];
    expect(pickBoulderRate(rows, q)?.id).toBe("b");
  });
  it("falls to all-plants only when the plant has none that day", () => {
    const rows = [rate("a", null, "2026-12-01", 100), rate("b", "p1", "2026-12-11", 90)];
    expect(pickBoulderRate(rows, q)?.id).toBe("a");
  });
  it("ignores other suppliers, other billing and other plants; none gives undefined", () => {
    const rows = [
      rate("a", "p2", "2026-12-01", 1),
      rate("b", null, "2026-12-01", 1, { supplierId: "s2" }),
      rate("c", null, "2026-12-01", 1, { billing: "per_trip" }),
    ];
    expect(pickBoulderRate(rows, q)).toBeUndefined();
  });
  it("same date: the later id wins, whatever the order", () => {
    const rows = [rate("a", null, "2026-12-01", 1), rate("b", null, "2026-12-01", 2)];
    expect(pickBoulderRate(rows, q)?.id).toBe("b");
    expect(pickBoulderRate([...rows].reverse(), q)?.id).toBe("b");
  });
});

describe("boulderFreightPaise", () => {
  const trip = { basis: "per_trip" as const, unit: null, amountPaise: 30_000, effectiveFrom: "2026-01-01" };
  const ton = {
    basis: "per_unit" as const,
    unit: "ton" as const,
    amountPaise: 2_500,
    effectiveFrom: "2026-01-01",
  };
  it("per ton prefers the per-ton rate, per trip the per-trip rate; each falls back to the other", () => {
    expect(
      boulderFreightPaise([trip, ton], { billing: "per_ton", tonsMilli: 20_000, businessDate: "2026-12-01" }),
    ).toBe(50_000);
    expect(
      boulderFreightPaise([trip, ton], {
        billing: "per_trip",
        tonsMilli: 20_000,
        businessDate: "2026-12-01",
      }),
    ).toBe(30_000);
    expect(
      boulderFreightPaise([trip], { billing: "per_ton", tonsMilli: 20_000, businessDate: "2026-12-01" }),
    ).toBe(30_000);
    expect(
      boulderFreightPaise([ton], { billing: "per_trip", tonsMilli: 20_000, businessDate: "2026-12-01" }),
    ).toBe(50_000);
  });
  it("unknown tons cannot use a per-ton rate; rates dated after the load are ignored; none gives null", () => {
    expect(
      boulderFreightPaise([ton], { billing: "per_ton", tonsMilli: null, businessDate: "2026-12-01" }),
    ).toBeNull();
    expect(
      boulderFreightPaise([trip], { billing: "per_trip", tonsMilli: 1, businessDate: "2025-12-31" }),
    ).toBeNull();
    expect(
      boulderFreightPaise([], { billing: "per_trip", tonsMilli: 1, businessDate: "2026-12-01" }),
    ).toBeNull();
  });
  it("rounds the per-ton product once, half away from zero", () => {
    expect(
      boulderFreightPaise([{ ...ton, amountPaise: 1 }], {
        billing: "per_ton",
        tonsMilli: 500,
        businessDate: "2026-12-01",
      }),
    ).toBe(1);
    expect(
      boulderFreightPaise([{ ...ton, amountPaise: 1 }], {
        billing: "per_ton",
        tonsMilli: 499,
        businessDate: "2026-12-01",
      }),
    ).toBe(0);
  });
});

describe("priceBoulderEntry: transport is owed once", () => {
  const base = { billing: "per_trip" as const, tonsMilli: null, ratePaise: 400_000, transportPaise: 50_000 };
  it("no transporter: supplier owed material + transport", () => {
    expect(priceBoulderEntry({ ...base, hasSupplier: true, hasTransporter: false })).toEqual({
      materialPaise: 400_000,
      transportPaise: 50_000,
      supplierPaise: 450_000,
      transporterPaise: 0,
    });
  });
  it("transporter: supplier material only, transporter transport only", () => {
    const r = priceBoulderEntry({ ...base, hasSupplier: true, hasTransporter: true });
    expect([r.supplierPaise, r.transporterPaise]).toEqual([400_000, 50_000]);
  });
  it("own quarry: no material; transport only to a transporter", () => {
    expect(priceBoulderEntry({ ...base, hasSupplier: false, hasTransporter: true })).toMatchObject({
      materialPaise: 0,
      supplierPaise: 0,
      transporterPaise: 50_000,
    });
    expect(priceBoulderEntry({ ...base, hasSupplier: false, hasTransporter: false })).toMatchObject({
      supplierPaise: 0,
      transporterPaise: 0,
    });
  });
  it("per ton with known tons multiplies; unknown tons gives 0 material", () => {
    expect(
      priceBoulderEntry({
        ...base,
        billing: "per_ton",
        tonsMilli: 19_250,
        ratePaise: 85_000,
        transportPaise: 0,
        hasSupplier: true,
        hasTransporter: false,
      }).materialPaise,
    ).toBe(1_636_250);
    expect(
      priceBoulderEntry({ ...base, billing: "per_ton", hasSupplier: true, hasTransporter: false })
        .materialPaise,
    ).toBe(0);
  });
});

describe("boulder slip numbers", () => {
  it("prefix is the plant code + IN; numbers parse back; anything else does not", () => {
    expect(boulderSeriesPrefix("A1")).toBe("A1IN");
    expect(parseBoulderEntryNo("A1IN-003-000012")).toMatchObject({ prefix: "A1IN", deviceCode: "003" });
    for (const bad of ["A1-003-000012", "A1IN-003-12", "a1IN-003-000012", "A1IN-0003-000012", "A1IN-SRV-"])
      expect(parseBoulderEntryNo(bad), bad).toBeNull();
    expect(parseBoulderEntryNo("A1IN-SRV-000001")).toMatchObject({ deviceCode: "SRV" });
  });
});
