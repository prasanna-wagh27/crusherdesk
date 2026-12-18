import { addDays } from "@crusherdesk/shared";

type T = (key: string, vars?: Record<string, string | number>) => string;

/** Business dates are plain YYYY-MM-DD strings; these read them without any time zone. */
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];

/** 0 = Sunday. */
export const weekday = (date: string) => {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

const names = (t: T, key: string) => t(key).split(",");

/** "16 Dec" in the app's language (month names from the translations, digits as typed). */
export function shortDate(date: string, t: T) {
  const [, m, d] = parts(date);
  return `${d} ${names(t, "mobile.monthsShort")[m - 1] ?? m}`;
}

/** A date header that always carries the date: "Today • 17 Dec", "Yesterday • 16 Dec" or "Wed, 16 Dec". */
export function dayLabel(date: string, today: string, t: T) {
  if (date === today) return `${t("mobile.today")} • ${shortDate(date, t)}`;
  if (date === addDays(today, -1)) return `${t("mobile.yesterday")} • ${shortDate(date, t)}`;
  return `${names(t, "mobile.weekdaysShort")[weekday(date)]}, ${shortDate(date, t)}`;
}

/** "11 Dec – 17 Dec", or one date when both ends are the same day. */
export const rangeLabel = (from: string, to: string, t: T) =>
  from === to ? shortDate(from, t) : `${shortDate(from, t)} – ${shortDate(to, t)}`;

/** "December 2026". */
export function monthTitle(year: number, month: number, t: T) {
  return `${names(t, "mobile.months")[month - 1] ?? month} ${year}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDate = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

/**
 * A month as calendar weeks starting on Monday: each cell is a date, or null before the 1st and after
 * the last day, so every week has seven cells.
 */
export function monthGrid(year: number, month: number) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (weekday(isoDate(year, month, 1)) + 6) % 7;
  const cells: (string | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => isoDate(year, month, i + 1)),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The month before or after, as [year, month]. */
export function shiftMonth(year: number, month: number, by: number): [number, number] {
  const index = year * 12 + (month - 1) + by;
  return [Math.floor(index / 12), (index % 12) + 1];
}

/**
 * A range picked on the calendar: the first tap starts it, the second ends it (either order); a third
 * tap starts over.
 */
export function pickDay(range: { from?: string; to?: string }, day: string) {
  if (!range.from || range.to) return { from: day, to: undefined };
  return day < range.from ? { from: day, to: range.from } : { from: range.from, to: day };
}

/** Rows grouped under their date, keeping the rows' order (newest first stays newest first). */
export function byDate<R>(rows: readonly R[], date: (row: R) => string) {
  const groups: { date: string; rows: R[] }[] = [];
  for (const row of rows) {
    const key = date(row);
    const last = groups[groups.length - 1];
    if (last?.date === key) last.rows.push(row);
    else {
      const found = groups.find((g) => g.date === key);
      if (found) found.rows.push(row);
      else groups.push({ date: key, rows: [row] });
    }
  }
  return groups;
}

/** Quick ranges for date pickers, newest first. `label` is the translation key. */
export function datePresets(today: string) {
  const [year, month] = parts(today);
  const first = `${today.slice(0, 7)}-01`;
  const [py, pm] = shiftMonth(year, month, -1);
  return [
    { id: "today", label: "mobile.today", from: today, to: today },
    { id: "week", label: "trips.week", from: addDays(today, -6), to: today },
    { id: "last30", label: "cabin.range.last30", from: addDays(today, -29), to: today },
    { id: "thisMonth", label: "cabin.range.thisMonth", from: first, to: today },
    { id: "lastMonth", label: "cabin.range.lastMonth", from: isoDate(py, pm, 1), to: addDays(first, -1) },
  ];
}
