/**
 * Challan and invoice number formats (Tech Doc §13).
 * Challan: {plant code}{G|N}{R|-}-{device code}-{6-digit seq}, e.g. A1GR-003-000457.
 * Invoice: {prefix}{fy}/{seq}, e.g. A1/2627/0042 or A1-N/2627/0042, at most 16 characters (GST rule).
 */

export const PLANT_CODE_RE = /^[A-Z0-9]{1,3}$/;
export const DEVICE_CODE_RE = /^[0-9A-Z]{3}$/;

/** Server series codes used in place of a device code. Never issued to a device. */
export const WEB_SERIES_CODE = "WEB";
export const SERVER_SERIES_CODE = "SRV";
export const RESERVED_DEVICE_CODES: readonly string[] = [WEB_SERIES_CODE, SERVER_SERIES_CODE];

export const CHALLAN_BLOCK_SIZE = 1000;
export const CHALLAN_BLOCK_TOPUP_AT = 0.7;
export const CHALLAN_BLOCK_WARN_AT = 0.9;
export const CHALLAN_SEQ_MAX = 999_999;
export const INVOICE_NO_MAX_LENGTH = 16;

export function challanSeriesPrefix(plantCode: string, gst: boolean, royalty: boolean): string {
  if (!PLANT_CODE_RE.test(plantCode)) throw new RangeError("invalid plant code");
  return `${plantCode}${gst ? "G" : "N"}${royalty ? "R" : "-"}`;
}

export function formatChallanNo(seriesPrefix: string, deviceCode: string, seq: number): string {
  if (!DEVICE_CODE_RE.test(deviceCode)) throw new RangeError("invalid device code");
  if (!Number.isInteger(seq) || seq < 1 || seq > CHALLAN_SEQ_MAX) throw new RangeError("invalid sequence");
  return `${seriesPrefix}-${deviceCode}-${String(seq).padStart(6, "0")}`;
}

/** Base36 device codes '000'..'ZZZ' (46,656 values), skipping the reserved ones. */
export function deviceCodeFromIndex(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= 36 ** 3) throw new RangeError("device code range");
  return index.toString(36).toUpperCase().padStart(3, "0");
}

export function isAssignableDeviceCode(code: string): boolean {
  return DEVICE_CODE_RE.test(code) && !RESERVED_DEVICE_CODES.includes(code);
}

/**
 * Next device code after the account's highest one (codes are never reused, so a
 * reinstalled phone gets a new one, scenario 28). Base36 uppercase sorts like its value.
 */
export function nextDeviceCode(maxCode: string | null): string {
  let index = maxCode === null ? 1 : Number.parseInt(maxCode, 36) + 1;
  while (index < 36 ** 3 && !isAssignableDeviceCode(deviceCodeFromIndex(index))) index++;
  return deviceCodeFromIndex(index); // throws past ZZZ
}

const CHALLAN_NO_RE = /^([A-Z0-9]{1,3})([GN])([R-])-([0-9A-Z]{3})-(\d{6})$/;

export interface ParsedChallanNo {
  prefix: string;
  plantCode: string;
  gst: boolean;
  royalty: boolean;
  deviceCode: string;
  seq: number;
}

export function parseChallanNo(no: string): ParsedChallanNo | null {
  const m = CHALLAN_NO_RE.exec(no);
  if (!m) return null;
  const seq = Number(m[5]);
  if (seq < 1) return null;
  return {
    prefix: `${m[1]}${m[2]}${m[3]}`,
    plantCode: m[1]!,
    gst: m[2] === "G",
    royalty: m[3] === "R",
    deviceCode: m[4]!,
    seq,
  };
}

/**
 * Invoice series prefix: `R1/` (tax invoice) or `R1-N/` (non-GST bill). Plant codes are
 * [A-Z0-9]{1,3}, so a hyphen never occurs in a GST prefix and `R1-N/` cannot equal any plant's
 * GST prefix (the old `R1N/` equalled plant R1N's). Longest number: `ABC-N/2627/99999` = 16 chars.
 * Series created before this change keep their stored prefix, so issued numbers never change.
 */
export function invoicePrefix(plantCode: string, kind: "gst" | "non_gst"): string {
  if (!PLANT_CODE_RE.test(plantCode)) throw new RangeError("invalid plant code");
  return kind === "gst" ? `${plantCode}/` : `${plantCode}-N/`;
}

export function formatInvoiceNo(prefix: string, fy: string, seq: number): string {
  if (!/^\d{4}$/.test(fy)) throw new RangeError("invalid financial year code");
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999) throw new RangeError("invalid sequence");
  const no = `${prefix}${fy}/${String(seq).padStart(4, "0")}`;
  if (no.length > INVOICE_NO_MAX_LENGTH) throw new RangeError("invoice number too long");
  return no;
}

// ---------------------------------------------------------------- boulder inward slips

/**
 * Boulder inward slip numbers (Fuel & Boulder spec §3.2): `{plant code}IN-{device code}-{6-digit seq}`,
 * e.g. A1IN-003-000012, from a `challan_series` row with kind `boulder_in` and the usual per-device
 * blocks. WEB and SRV take the device code online and when a block ran out. The `IN` suffix can
 * never be mistaken for a dispatch challan: those continue with `-` (`A1N--003-...`) or `R`.
 */
export function boulderSeriesPrefix(plantCode: string): string {
  if (!PLANT_CODE_RE.test(plantCode)) throw new RangeError("invalid plant code");
  return `${plantCode}IN`;
}

const BOULDER_ENTRY_NO_RE = /^([A-Z0-9]{1,3})IN-([0-9A-Z]{3})-(\d{6})$/;

export interface ParsedBoulderEntryNo {
  prefix: string;
  plantCode: string;
  deviceCode: string;
  seq: number;
}

export function parseBoulderEntryNo(no: string): ParsedBoulderEntryNo | null {
  const m = BOULDER_ENTRY_NO_RE.exec(no);
  if (!m) return null;
  const seq = Number(m[3]);
  if (seq < 1) return null;
  return { prefix: `${m[1]}IN`, plantCode: m[1]!, deviceCode: m[2]!, seq };
}
