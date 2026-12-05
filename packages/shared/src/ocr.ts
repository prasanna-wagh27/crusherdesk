import { z } from "zod";
import { normalizeReg } from "./vehicle.ts";

/**
 * OCR of weighbridge slips and DigiTP passes (docs/spec/ux-print.md §17). The model's answer is
 * only ever a suggestion: these checks decide whether it is trustworthy, and a person confirms
 * before anything counts. Typed weights are never overwritten, only compared.
 */
export const OCR_KINDS = ["slip", "pass"] as const;
export const OcrKind = z.enum(OCR_KINDS);
export type OcrKind = z.infer<typeof OcrKind>;

/** net = gross − tare must hold within this many kg. */
export const OCR_NET_TOLERANCE_KG = 20;
/** A believable single-truck net weight: 1 t to 60 t. */
export const OCR_NET_MIN_KG = 1_000;
export const OCR_NET_MAX_KG = 60_000;
/** Below this self-reported confidence the result is flagged even when the numbers add up. */
export const OCR_MIN_CONFIDENCE = 0.6;

const kg = z.number().int().nonnegative().nullable();

export const SlipFields = z.object({
  slip_no: z.string().max(40).nullable(),
  vehicle_reg: z.string().max(20).nullable(),
  gross_kg: kg,
  tare_kg: kg,
  net_kg: kg,
  date: z.string().max(20).nullable(),
  confidence: z.number().min(0).max(1),
});
export type SlipFields = z.infer<typeof SlipFields>;

export const PassFields = z.object({
  pass_no: z.string().max(40).nullable(),
  pass_type: z.string().max(20).nullable(),
  vehicle_reg: z.string().max(20).nullable(),
  brass: z.number().nonnegative().nullable(),
  issued_at: z.string().max(30).nullable(),
  confidence: z.number().min(0).max(1),
});
export type PassFields = z.infer<typeof PassFields>;

export const OCR_SCHEMAS = { slip: SlipFields, pass: PassFields } as const;

export const OCR_REASONS = [
  "unreadable",
  "missing_weights",
  "net_mismatch",
  "net_out_of_range",
  "vehicle_mismatch",
  "missing_pass_no",
  "low_model_confidence",
] as const;
export type OcrReason = (typeof OCR_REASONS)[number];

const sameVehicle = (a: string | null, b: string | null | undefined) =>
  b == null || (a !== null && normalizeReg(a) === normalizeReg(b));

/** Reasons the slip reading cannot be trusted; an empty list = `done`, otherwise `low_confidence`. */
export function validateSlip(f: SlipFields, ctx: { vehicleReg?: string | null } = {}): OcrReason[] {
  const reasons: OcrReason[] = [];
  const { gross_kg: gross, tare_kg: tare, net_kg: net } = f;
  if (gross === null || tare === null || net === null) {
    reasons.push(gross === null && tare === null && net === null ? "unreadable" : "missing_weights");
  } else {
    if (Math.abs(net - (gross - tare)) > OCR_NET_TOLERANCE_KG) reasons.push("net_mismatch");
    if (net < OCR_NET_MIN_KG || net > OCR_NET_MAX_KG) reasons.push("net_out_of_range");
  }
  if (!sameVehicle(f.vehicle_reg, ctx.vehicleReg)) reasons.push("vehicle_mismatch");
  if (f.confidence < OCR_MIN_CONFIDENCE) reasons.push("low_model_confidence");
  return reasons;
}

export function validatePass(f: PassFields, ctx: { vehicleReg?: string | null } = {}): OcrReason[] {
  const reasons: OcrReason[] = [];
  if (!f.pass_no?.trim())
    reasons.push(f.brass === null && f.vehicle_reg === null ? "unreadable" : "missing_pass_no");
  if (!sameVehicle(f.vehicle_reg, ctx.vehicleReg)) reasons.push("vehicle_mismatch");
  if (f.confidence < OCR_MIN_CONFIDENCE) reasons.push("low_model_confidence");
  return reasons;
}

export interface WeightDifference {
  field: "gross_kg" | "tare_kg" | "net_kg";
  typed: number;
  scanned: number;
}

/**
 * Where the slip reading disagrees with weights a person already typed (60). Only fields the
 * person typed are compared; the typed values stay as they are.
 */
export function weightDifferences(
  typed: { gross_kg: number | null; tare_kg: number | null; net_kg: number | null },
  scanned: Pick<SlipFields, "gross_kg" | "tare_kg" | "net_kg">,
): WeightDifference[] {
  const out: WeightDifference[] = [];
  for (const field of ["gross_kg", "tare_kg", "net_kg"] as const) {
    const t = typed[field];
    const s = scanned[field];
    if (t !== null && s !== null && t !== s) out.push({ field, typed: t, scanned: s });
  }
  return out;
}
