import { describe, expect, it } from "vitest";
import { isMoneyChange, TripBinReason, TripEditReason, TripRestoreReason, tripDiff } from "../src/index.ts";

describe("trip change reasons", () => {
  it("accepts presets, requires a note for other, and refuses unknown codes", () => {
    expect(TripEditReason.parse({ code: "wrong_quantity" })).toEqual({ code: "wrong_quantity" });
    expect(TripBinReason.parse({ code: "duplicate_entry", note: " twice " })).toEqual({
      code: "duplicate_entry",
      note: "twice",
    });
    expect(TripEditReason.safeParse({ code: "other" }).success).toBe(false);
    expect(TripEditReason.safeParse({ code: "other", note: "x" }).success).toBe(true);
    expect(TripBinReason.safeParse({ code: "wrong_party" }).success).toBe(false);
    expect(TripRestoreReason.safeParse({ code: "deleted_by_mistake" }).success).toBe(true);
    expect(TripEditReason.safeParse({ code: "wrong_vehicle", note: "x".repeat(201) }).success).toBe(false);
  });
});

describe("tripDiff", () => {
  const line = { id: "a", materialName: "Grit", qtyMilli: 1000, unit: "brass", ratePaise: 100_00 };
  it("lists exactly the changed header fields, lines and gate payment", () => {
    const diff = tripDiff(
      {
        trip: { vehicleReg: "MH12AB1", partyName: "Ram", payMode: "cash", totalPaise: 100_00, note: null },
        items: [line, { ...line, id: "b", materialName: "Sand" }],
        gate: { method: "cash", amountPaise: 100_00 },
      },
      {
        trip: { vehicleReg: "MH12AB2", partyName: "Ram", payMode: "upi", totalPaise: 150_00, note: "n" },
        items: [
          { ...line, qtyMilli: 1500, materialName: "Dust", ratePaise: 90_00 },
          { ...line, id: "c", materialName: "Metal" },
        ],
        gate: { method: "upi", amountPaise: 150_00 },
      },
    );
    expect(diff).toEqual([
      { field: "vehicleReg", before: "MH12AB1", after: "MH12AB2" },
      { field: "payMode", before: "cash", after: "upi" },
      { field: "note", before: null, after: "n" },
      { field: "totalPaise", before: 100_00, after: 150_00 },
      { field: "item.material", item: "Grit", before: "Grit", after: "Dust" },
      { field: "item.qty", item: "Dust", unit: "brass", before: 1000, after: 1500 },
      { field: "item.rate", item: "Dust", before: 100_00, after: 90_00 },
      { field: "item.removed", item: "Sand", unit: "brass", before: 1000, after: null },
      { field: "item.added", item: "Metal", unit: "brass", before: null, after: 1000 },
      { field: "gate.method", before: "cash", after: "upi" },
      { field: "gate.amount", before: 100_00, after: 150_00 },
    ]);
    expect(diff.filter(isMoneyChange).map((c) => c.field)).toEqual([
      "totalPaise",
      "item.rate",
      "gate.amount",
    ]);
  });

  it("is empty when nothing changed and records a removed gate payment", () => {
    expect(
      tripDiff(
        { trip: { payMode: "credit" }, items: [line] },
        { trip: { payMode: "credit" }, items: [line] },
      ),
    ).toEqual([]);
    expect(
      tripDiff({ trip: {}, gate: { method: "cash", amountPaise: 5 } }, { trip: {}, gate: null }),
    ).toEqual([
      { field: "gate.method", before: "cash", after: null },
      { field: "gate.amount", before: 5, after: null },
    ]);
  });
});
