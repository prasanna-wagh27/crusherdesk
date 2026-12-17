/** Vehicle registrations are compared and stored upper-case with no spaces or punctuation (Tech Doc §6). */
export const normalizeReg = (reg: string): string => reg.toUpperCase().replace(/[^A-Z0-9]/g, "");

const STATE = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/;
/** Bharat series: year, BH, four digits, one or two letters (22BH1234AA). */
const BHARAT = /^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/;

/** Just the last four digits, as cabins often know a regular truck (8766). */
const SHORT = /^\d{4}$/;

/**
 * A vehicle number the cabin can add: a state number (MH06AT8766), a Bharat series number
 * (22BH1234AA) or only the last four digits (8766).
 */
export const isValidReg = (reg: string): boolean => {
  const plain = normalizeReg(reg);
  return STATE.test(plain) || BHARAT.test(plain) || SHORT.test(plain);
};

/**
 * How a vehicle number is shown everywhere: its parts joined by dashes, e.g. MH06AT8766 →
 * MH-06-AT-8766, MH06Z6666 → MH-06-Z-6666, 22BH1234AA → 22-BH-1234-AA. Numbers that fit neither
 * pattern (temporary numbers) are shown as stored.
 */
export function formatReg(reg: string): string {
  const plain = normalizeReg(reg);
  const parts = STATE.exec(plain) ?? BHARAT.exec(plain);
  if (!parts) return plain;
  return parts.slice(1).filter(Boolean).join("-");
}
