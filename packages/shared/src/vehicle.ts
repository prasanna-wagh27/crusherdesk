/** Vehicle registrations are compared and stored upper-case with no spaces or punctuation (Tech Doc §6). */
export const normalizeReg = (reg: string): string => reg.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * How a vehicle number is shown everywhere: state, district, series and number joined by dashes,
 * e.g. MH06AT8766 → MH-06-AT-8766, MH06Z6666 → MH-06-Z-6666. Numbers that don't fit the pattern
 * (BH series, temporary numbers) are shown as stored.
 */
export function formatReg(reg: string): string {
  const plain = normalizeReg(reg);
  const parts = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(plain);
  if (!parts) return plain;
  return parts.slice(1).filter(Boolean).join("-");
}
