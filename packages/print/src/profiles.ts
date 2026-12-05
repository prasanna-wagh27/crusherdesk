export interface PrinterProfile {
  width: 384 | 576;
  cutter: boolean;
  bandRows: number;
  chunkBytes: number;
  chunkDelayMs: number;
  densityCommand?: readonly number[];
}

/** Only select a cutting profile when the paired printer supports partial cut. */
export const SAFE_PRINTER: PrinterProfile = {
  width: 384,
  cutter: false,
  bandRows: 256,
  chunkBytes: 512,
  chunkDelayMs: 20,
};
export const PRINTER_PROFILES = {
  "58mm": SAFE_PRINTER,
  "80mm": { ...SAFE_PRINTER, width: 576 },
  "80mm-with-cutter": { ...SAFE_PRINTER, width: 576, cutter: true },
} as const satisfies Record<string, PrinterProfile>;

export function printerProfile(key: string): PrinterProfile {
  return Object.hasOwn(PRINTER_PROFILES, key)
    ? PRINTER_PROFILES[key as keyof typeof PRINTER_PROFILES]
    : SAFE_PRINTER;
}
