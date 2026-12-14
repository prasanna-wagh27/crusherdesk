/*
 * Sample identifiers for the demo. They look like the real thing (so screens and challans read
 * true) but can never reach or name a real person or business.
 */

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_BODY = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z$/;

/** GSTIN check character: mod-36 weighted sum over the first 14 characters (weights 1, 2, 1, 2, ...). */
export function gstinCheckChar(first14: string): string {
  if (!GSTIN_BODY.test(first14)) throw new Error(`not a GSTIN body: ${first14}`);
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]!;
}

/** 15 characters: state code, PAN (AAAAA9999A), entity number, Z, check character. */
export function isValidGstin(gstin: string): boolean {
  return gstin.length === 15 && GSTIN_BODY.test(gstin.slice(0, 14)) && gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}

/** A Maharashtra (27) GSTIN for a PAN, with a correct check character. */
export function demoGstin(pan: string, entity = "1"): string {
  const body = `27${pan}${entity}Z`;
  return body + gstinCheckChar(body);
}

/**
 * Indian numbers never start with 0 after +91, so `+91 00000 …` cannot ring anyone. The demo
 * also never dials (see customers/detail.tsx).
 */
export function demoPhone(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 99_999) throw new Error(`demo phone index out of range: ${n}`);
  return `+91 00000 ${String(n).padStart(5, "0")}`;
}

export const isDemoPhone = (phone: string) => /^\+91 00000 \d{5}$/.test(phone);
