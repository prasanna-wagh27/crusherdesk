import { ApiError } from "@crusherdesk/api-client";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Validation reasons (`details.keys`) with a sentence of their own instead of "check the fields". */
const REASONS: Record<string, string> = {
  supplier_tax_details_required: "web.error.supplierTaxDetails",
  photo_required: "cabin.photoRequired",
  photo_unreadable: "web.error.photoUnreadable",
  photo_too_large: "web.error.photoTooLarge",
  gst_range: "web.error.gstRange",
  yield_range: "web.error.yieldRange",
};

/** Server error → a sentence in the person's language. Never shows raw codes or business values. */
export function errorText(t: Translate, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "http_error" && error.status === 0) return t("web.error.network");
    if (error.code === "validation" && Array.isArray(error.details.keys)) {
      const key = error.details.keys.find(
        (k): k is string => typeof k === "string" && Object.hasOwn(REASONS, k),
      );
      if (key) return t(REASONS[key]!);
    }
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
