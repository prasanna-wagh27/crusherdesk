/**
 * Trip edit, Bin and restore: reason presets and the before/after diff written to `audit_log`
 * (docs/spec/logging-security.md §19 "Trip edit and Bin"). Shared so web, mobile and the server
 * agree on the codes; labels live in packages/i18n under `tripChange.reason.*`.
 */
import { z } from "zod";

export const TRIP_EDIT_REASONS = [
  "wrong_vehicle",
  "wrong_quantity",
  "wrong_party",
  "wrong_material",
  "payment_mode_change",
  "other",
] as const;
export const TRIP_BIN_REASONS = [
  "wrong_vehicle",
  "wrong_quantity",
  "duplicate_entry",
  "cancelled_load",
  "other",
] as const;
export const TRIP_RESTORE_REASONS = ["deleted_by_mistake", "other"] as const;
/** Server-assigned when an older app pushed an edit or delete without a reason (Needs Attention). */
export const REASON_NOT_GIVEN = "not_given";

/** Audit actions for trip changes; `update`, `delete` and `restore` are the older codes. */
export const TRIP_AUDIT = {
  edited: "trip.edited",
  binned: "trip.binned",
  restored: "trip.restored",
} as const;

export const REASON_NOTE_MAX = 200;

function reasonOf<const T extends readonly [string, ...string[]]>(codes: T) {
  return z
    .object({ code: z.enum(codes), note: z.string().trim().max(REASON_NOTE_MAX).optional() })
    .refine((r) => r.code !== "other" || Boolean(r.note), { message: "note_required", path: ["note"] });
}

export const TripEditReason = reasonOf(TRIP_EDIT_REASONS);
export const TripBinReason = reasonOf(TRIP_BIN_REASONS);
export const TripRestoreReason = reasonOf(TRIP_RESTORE_REASONS);
export type TripEditReason = z.infer<typeof TripEditReason>;
export type TripBinReason = z.infer<typeof TripBinReason>;
export type TripRestoreReason = z.infer<typeof TripRestoreReason>;
export type TripReason = { code: string; note?: string | undefined };

/** One changed field. `item` names the trip line for line changes. */
export interface FieldChange {
  field: string;
  item?: string;
  unit?: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
}

/** Trip header fields shown in the diff, in display order. */
export const TRIP_DIFF_FIELDS = [
  "vehicleReg",
  "partyName",
  "siteName",
  "payMode",
  "note",
  "grossKg",
  "tareKg",
  "discountPaise",
  "freightAmountPaise",
  "totalPaise",
  "paidNowPaise",
] as const;

export interface DiffLine {
  id: string;
  materialName: string;
  qtyMilli: number;
  unit: string;
  ratePaise?: number | null | undefined;
}
export interface DiffGate {
  method: string;
  amountPaise: number;
}
export interface DiffSide {
  trip: Partial<Record<(typeof TRIP_DIFF_FIELDS)[number], unknown>>;
  items?: DiffLine[];
  gate?: DiffGate | null;
}

const scalar = (v: unknown): FieldChange["before"] =>
  v === undefined || v === null
    ? null
    : typeof v === "string" || typeof v === "number" || typeof v === "boolean"
      ? v
      : String(v);

/** Exact before/after of every changed field; lines are matched by id (a new id is an added line). */
export function tripDiff(before: DiffSide, after: DiffSide): FieldChange[] {
  const out: FieldChange[] = [];
  for (const field of TRIP_DIFF_FIELDS) {
    const [b, a] = [scalar(before.trip[field]), scalar(after.trip[field])];
    if (b !== a) out.push({ field, before: b, after: a });
  }
  const old = new Map((before.items ?? []).map((i) => [i.id, i]));
  const now = new Map((after.items ?? []).map((i) => [i.id, i]));
  for (const [id, b] of old) {
    const a = now.get(id);
    if (!a) {
      out.push({
        field: "item.removed",
        item: b.materialName,
        unit: b.unit,
        before: b.qtyMilli,
        after: null,
      });
      continue;
    }
    if (a.materialName !== b.materialName)
      out.push({
        field: "item.material",
        item: b.materialName,
        before: b.materialName,
        after: a.materialName,
      });
    if (a.qtyMilli !== b.qtyMilli || a.unit !== b.unit)
      out.push({
        field: "item.qty",
        item: a.materialName,
        unit: a.unit,
        before: b.qtyMilli,
        after: a.qtyMilli,
      });
    if (scalar(a.ratePaise) !== scalar(b.ratePaise))
      out.push({
        field: "item.rate",
        item: a.materialName,
        before: scalar(b.ratePaise),
        after: scalar(a.ratePaise),
      });
  }
  for (const [id, a] of now)
    if (!old.has(id))
      out.push({ field: "item.added", item: a.materialName, unit: a.unit, before: null, after: a.qtyMilli });
  if (before.gate !== undefined || after.gate !== undefined) {
    const [b, a] = [before.gate ?? null, after.gate ?? null];
    if ((b?.method ?? null) !== (a?.method ?? null))
      out.push({ field: "gate.method", before: b?.method ?? null, after: a?.method ?? null });
    if ((b?.amountPaise ?? null) !== (a?.amountPaise ?? null))
      out.push({ field: "gate.amount", before: b?.amountPaise ?? null, after: a?.amountPaise ?? null });
  }
  return out;
}

/** Diff fields that carry money: never shown to Hide Money members. */
export const isMoneyChange = (c: Pick<FieldChange, "field">) =>
  c.field.endsWith("Paise") || c.field === "item.rate" || c.field === "gate.amount";
