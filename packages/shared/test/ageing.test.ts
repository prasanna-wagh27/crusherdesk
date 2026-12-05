import { describe, expect, it } from "vitest";
import { AGEING_BUCKET_LABELS, bucketIndex, daysBetween, fifoAgeing, overdueDays } from "../src/ageing.ts";

const dr = (businessDate: string, debitPaise: number) => ({ businessDate, debitPaise, creditPaise: 0 });
const cr = (businessDate: string, creditPaise: number) => ({ businessDate, debitPaise: 0, creditPaise });

describe("buckets", () => {
  it.each([
    [0, 0],
    [30, 0],
    [31, 1],
    [60, 1],
    [61, 2],
    [90, 2],
    [91, 3],
    [180, 3],
    [181, 4],
    [365, 4],
    [366, 5],
    [4000, 5],
  ])("%i days → bucket %i", (days, i) => expect(bucketIndex(days)).toBe(i));

  it("has one label per bucket", () => {
    expect(AGEING_BUCKET_LABELS).toHaveLength(6);
    expect(daysBetween("2026-01-01", "2026-03-01")).toBe(59);
    expect(daysBetween("2026-03-01", "2026-01-01")).toBe(-59);
  });
});

describe("fifoAgeing", () => {
  it("credits settle the oldest debit first; the rest ages from its own date", () => {
    const a = fifoAgeing(
      [
        dr("2026-01-01", 100_000),
        dr("2026-02-15", 50_000),
        dr("2026-03-20", 25_000),
        cr("2026-03-25", 120_000),
      ],
      "2026-04-01",
    );
    expect(a.balancePaise).toBe(55_000);
    // 100k paid, 20k of the second; 30k left from 46 days ago, 25k from 12 days ago
    expect(a.bucketsPaise).toEqual([25_000, 30_000, 0, 0, 0, 0]);
    expect(a.oldestUnpaidDate).toBe("2026-02-15");
    expect(a.oldestUnpaidDays).toBe(45);
    expect(a.bucketsPaise.reduce((x, y) => x + y, 0)).toBe(a.balancePaise);
  });

  it("order of the input does not matter", () => {
    const p = [cr("2026-03-25", 100_000), dr("2026-03-20", 25_000), dr("2026-01-01", 100_000)];
    expect(fifoAgeing(p, "2026-04-01")).toEqual(fifoAgeing([...p].reverse(), "2026-04-01"));
  });

  it("an advance (credit above debits) has a negative balance and nothing to age", () => {
    const a = fifoAgeing([dr("2026-03-01", 10_000), cr("2026-03-02", 35_000)], "2026-04-01");
    expect(a.balancePaise).toBe(-25_000);
    expect(a.bucketsPaise).toEqual([0, 0, 0, 0, 0, 0]);
    expect(a).toMatchObject({ oldestUnpaidDate: null, oldestUnpaidDays: 0 });
  });

  it("nothing at all, and debits dated after the report date, are well-behaved", () => {
    expect(fifoAgeing([], "2026-04-01")).toMatchObject({ balancePaise: 0, oldestUnpaidDate: null });
    const future = fifoAgeing([dr("2026-04-10", 5_000)], "2026-04-01");
    expect(future.bucketsPaise[0]).toBe(5_000);
    expect(future.oldestUnpaidDays).toBe(0);
  });

  it("very old dues land in the last bucket", () => {
    expect(fifoAgeing([dr("2024-01-01", 7_000)], "2026-04-01").bucketsPaise).toEqual([0, 0, 0, 0, 0, 7_000]);
  });
});

describe("overdueDays", () => {
  const a = fifoAgeing([dr("2026-03-01", 1_000)], "2026-04-01"); // 31 days old
  it("counts only the days past the credit period", () => {
    expect(overdueDays(a, 15)).toBe(16);
    expect(overdueDays(a, 31)).toBe(0);
    expect(overdueDays(a, 45)).toBe(0);
    expect(overdueDays(a, null)).toBe(31);
  });
});
