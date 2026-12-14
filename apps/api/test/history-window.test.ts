import { describe, expect, it } from "vitest";
import { assertInHistory, historyStart, REPORT_MAX_DAYS, reportRange } from "../src/member.ts";

// 2026-03-10 12:00 IST
const now = new Date("2026-03-10T06:30:00Z");
const week = { historyDays: 7 };
const all = { historyDays: null };

describe("history window on money reads (logging-security.md)", () => {
  it("starts N-1 days before today in IST, or not at all", () => {
    expect(historyStart(week, now)).toBe("2026-03-04");
    expect(historyStart({ historyDays: 1 }, now)).toBe("2026-03-10");
    expect(historyStart(all, now)).toBeNull();
    // 23:59 IST on the 10th is still the 10th; 00:00 IST on the 11th is the next day
    expect(historyStart(week, new Date("2026-03-10T18:29:00Z"))).toBe("2026-03-04");
    expect(historyStart(week, new Date("2026-03-10T18:30:00Z"))).toBe("2026-03-05");
  });

  it("refuses one day outside the window and allows its first day", () => {
    expect(() => assertInHistory(week, "2026-03-03", now)).toThrow();
    expect(() => assertInHistory(week, "2026-03-04", now)).not.toThrow();
    expect(() => assertInHistory(week, "2026-03-10", now)).not.toThrow();
    expect(() => assertInHistory(all, "2001-01-01", now)).not.toThrow();
  });
});

describe("reportRange", () => {
  it("defaults to the last 30 days up to today", () => {
    expect(reportRange(all, {}, now)).toEqual({ from: "2026-02-09", to: "2026-03-10" });
    expect(reportRange(all, { to: "2026-01-31" }, now)).toEqual({ from: "2026-01-02", to: "2026-01-31" });
  });

  it("moves an early start up to the member's window", () => {
    expect(reportRange(week, { from: "2020-01-01", to: "2026-03-10" }, now).from).toBe("2026-03-04");
    expect(reportRange(week, {}, now)).toEqual({ from: "2026-03-04", to: "2026-03-10" });
    // a start already inside the window is kept
    expect(reportRange(week, { from: "2026-03-08", to: "2026-03-09" }, now).from).toBe("2026-03-08");
  });

  it("refuses a range longer than a year but allows exactly the limit", () => {
    expect(() => reportRange(all, { from: "2020-01-01", to: "2026-03-10" }, now)).toThrow();
    const from = "2025-03-10";
    const r = reportRange(all, { from, to: "2026-03-10" }, now);
    expect(r.from).toBe(from);
    expect(REPORT_MAX_DAYS).toBe(366);
  });

  it("a range wholly before the window reads nothing (from after to)", () => {
    const r = reportRange(week, { from: "2026-01-01", to: "2026-01-31" }, now);
    expect(r.from > r.to).toBe(true);
  });
});
