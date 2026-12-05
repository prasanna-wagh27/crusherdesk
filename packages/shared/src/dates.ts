/**
 * Business dates are the plant's date in Asia/Kolkata (Tech Doc §4).
 * IST is a fixed UTC+05:30 with no daylight saving, so plain offset math is exact.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Device clock drift over this sets clock_drift = true (Tech Doc §4). */
export const CLOCK_DRIFT_LIMIT_MS = 10 * 60 * 1000;

/** 'YYYY-MM-DD' of the instant in IST. */
export function businessDateIST(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError("invalid date");
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight IST that starts the given business date, as a UTC instant. */
export function istDayStart(businessDate: string): Date {
  const ms = Date.parse(`${businessDate}T00:00:00.000Z`);
  if (Number.isNaN(ms) || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new RangeError("invalid date");
  return new Date(ms - IST_OFFSET_MS);
}

/** Adds whole days to a 'YYYY-MM-DD' string. */
export function addDays(businessDate: string, days: number): string {
  const d = new Date(`${businessDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Same vehicle + customer + material within this window of another trip: warn, never block (17). */
export const DUPLICATE_TRIP_WINDOW_MS = 20 * 60 * 1000;

export function hasClockDrift(deviceAt: Date, serverAt: Date): boolean {
  return Math.abs(serverAt.getTime() - deviceAt.getTime()) > CLOCK_DRIFT_LIMIT_MS;
}

/** Indian financial year code for invoice series: 2026-12-05 → '2627', 2027-03-31 → '2627'. */
export function financialYearCode(businessDate: string): string {
  const [y, m] = businessDate.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
}
