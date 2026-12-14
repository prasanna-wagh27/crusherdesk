import { ApiError } from "@crusherdesk/api-client";
import { AppError } from "@crusherdesk/shared";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Validation reasons (`details.keys`) with a sentence of their own instead of "check the fields". */
const REASONS: Record<string, string> = {
  supplier_tax_details_required: "web.error.supplierTaxDetails",
  photo_required: "cabin.photoRequired",
  photo_unreadable: "web.error.photoUnreadable",
  photo_too_large: "web.error.photoTooLarge",
  gst_range: "web.error.gstRange",
  yield_range: "web.error.yieldRange",
  tare_exceeds_gross: "web.error.tareExceedsGross",
  password_short: "web.error.passwordShort",
  operator_pin: "web.error.operatorPin",
  phone_invalid: "web.error.phoneInvalid",
  amount_required: "web.error.amountRequired",
  reason_required: "web.error.reasonRequired",
  required: "web.error.required",
  plants_required: "web.error.plantsRequired",
};

/** Field names (without the server's `body/`, `payload/` prefix) and reasons of a validation refusal. */
export function validationOf(
  error: unknown,
): { fields: string[]; keys: string[]; fieldKeys: Record<string, string> } | null {
  if (!(error instanceof ApiError || error instanceof AppError) || error.code !== "validation") return null;
  const strings = (list: unknown) =>
    Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  const perField = error.details.fieldKeys;
  return {
    fields: strings(error.details.fields).map((field) => field.slice(field.lastIndexOf("/") + 1)),
    keys: strings(error.details.keys),
    fieldKeys:
      perField && typeof perField === "object"
        ? Object.fromEntries(Object.entries(perField).filter(([, key]) => typeof key === "string"))
        : {},
  };
}

const known = (key: string | undefined) =>
  key !== undefined && Object.hasOwn(REASONS, key) ? key : undefined;

/**
 * The message under each field a validation refusal names: its own reason where one is known
 * ("password must be 8+ characters"), otherwise "check this value".
 */
export function fieldErrors(t: Translate, error: unknown): ReadonlyMap<string, string> {
  const validation = validationOf(error);
  if (!validation) return new Map();
  const reasons = validation.keys.filter((key) => known(key));
  const shared = reasons.length === 1 ? reasons[0] : undefined;
  return new Map(
    validation.fields.map((field) => {
      const reason = known(validation.fieldKeys[field]) ?? shared;
      return [field, t(reason ? REASONS[reason]! : "web.error.checkField")];
    }),
  );
}

/** Server error → a sentence in the person's language. Never shows raw codes or business values. */
export function errorText(t: Translate, error: unknown): string {
  const validation = validationOf(error);
  if (validation) {
    const reasons = [...new Set(validation.keys.filter((key) => known(key)))];
    if (reasons.length === 1) return t(REASONS[reasons[0]!]!);
    return t(validation.fields.length ? "web.error.validation" : "web.error.validationGeneral");
  }
  if (error instanceof ApiError) {
    if (error.code === "http_error" && error.status === 0) return t("web.error.network");
    if (error.code === "locked") {
      const reason = error.details.reason;
      if (reason === "day_closed") return t("web.error.day_closed");
      if (reason === "already_billed" || reason === "billed") return t("web.error.alreadyBilled");
      if (reason === "history_window") return t("web.error.historyWindow");
      if (reason === "number_pending") return t("web.error.numberPending");
      if (reason === "trip_ended") return t("web.error.tripEnded");
    }
    return t(`web.error.${error.code}`);
  }
  if (error instanceof TypeError) return t("web.error.network");
  return t("web.error.internal");
}

export const traceOf = (error: unknown): string | null => (error instanceof ApiError ? error.traceId : null);

/** Wrong password and unknown login both come back as 401; the message must not tell which. */
export const isBadLogin = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.status === 400 || error.status === 422);

/** `reason` of a needs_2fa refusal (code_required, not_enrolled, invalid_code, code_used). */
export const stepUpReason = (error: unknown): string | null =>
  error instanceof ApiError && error.code === "needs_2fa" && typeof error.details.reason === "string"
    ? error.details.reason
    : null;
