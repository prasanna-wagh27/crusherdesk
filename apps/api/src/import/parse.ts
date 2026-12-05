import { PHONE_E164_IN } from "../auth.ts";
import type { Cell } from "./xlsx-read.ts";

// Cell parsers for the master-data import (docs/spec/calc-posting.md §20 import). Each throws the
// error code of the problem, never the cell's text; the row/column pair is added by the caller.

export class CellError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "CellError";
    this.code = code;
  }
}

const fail = (code: string): never => {
  throw new CellError(code);
};

export const text = (v: Cell, max: number): string | null => {
  if (v === null) return null;
  const s = String(v).trim();
  if (s.length > max) return fail("too_long");
  return s;
};

/** A decimal number with at most `decimals` places, as an integer scaled by 10^decimals (no floats kept). */
export function scaled(v: Cell, decimals: number, opts: { min?: number; max?: number } = {}): number | null {
  if (v === null) return null;
  let n: number;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return fail("not_a_number");
    n = Math.round(v * 10 ** decimals);
    // 1234.5 and 0.1 are exact enough; 1.2345 with 2 decimals is not
    if (Math.abs(v * 10 ** decimals - n) > 1e-6) return fail("too_many_decimals");
  } else {
    const s = v.replace(/[₹,\s]/g, "");
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
    if (!m) return fail("not_a_number");
    const frac = m[3] ?? "";
    if (frac.length > decimals && /[1-9]/.test(frac.slice(decimals))) return fail("too_many_decimals");
    n = Number(`${m[1]}${m[2]}${frac.slice(0, decimals).padEnd(decimals, "0")}`);
  }
  if (!Number.isSafeInteger(n)) return fail("out_of_range");
  if ((opts.min !== undefined && n < opts.min) || (opts.max !== undefined && n > opts.max))
    return fail("out_of_range");
  return n;
}

/** Rupees → paise. */
export const paise = (v: Cell, opts: { min?: number; max?: number } = {}) => scaled(v, 2, opts);
/** Quantity or tons → milli-units. */
export const milli = (v: Cell, opts: { min?: number; max?: number } = {}) => scaled(v, 3, opts);

export function integer(v: Cell, min: number, max: number): number | null {
  const n = scaled(v, 0, { min, max });
  return n;
}

/** yes/no, true/false, 1/0, haan/nahi style English words. */
export function bool(v: Cell): boolean | null {
  if (v === null) return null;
  const s = String(v).trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0"].includes(s)) return false;
  return fail("not_yes_no");
}

export function oneOf<T extends string>(v: Cell, allowed: readonly T[]): T | null {
  if (v === null) return null;
  const s = String(v)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return (allowed as readonly string[]).includes(s) ? (s as T) : fail("not_allowed");
}

/** +91XXXXXXXXXX, 91XXXXXXXXXX or a bare 10-digit number (Excel often stores it as a number). */
export function phone(v: Cell): string | null {
  if (v === null) return null;
  const digits = String(typeof v === "number" ? Math.round(v) : v).replace(/[\s()+-]/g, "");
  const e164 = /^\d{10}$/.test(digits) ? `+91${digits}` : /^91\d{10}$/.test(digits) ? `+${digits}` : digits;
  return PHONE_E164_IN.test(e164) ? e164 : fail("bad_phone");
}

const DAY_MS = 86_400_000;
/** ISO date, dd/mm/yyyy or dd-mm-yyyy, or an Excel serial number (days since 1899-12-30). */
export function date(v: Cell): string | null {
  if (v === null) return null;
  let iso: string;
  if (typeof v === "number") {
    if (!Number.isInteger(Math.floor(v)) || v < 20_000 || v > 80_000) return fail("bad_date");
    iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * DAY_MS).toISOString().slice(0, 10);
  } else {
    const s = v.trim();
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    iso = dmy ? `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}` : s;
  }
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return fail("bad_date");
  return iso;
}
