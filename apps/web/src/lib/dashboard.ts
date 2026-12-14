import type { ApiClient } from "@crusherdesk/api-client";

export type DashboardData = Awaited<ReturnType<ApiClient["dashboard"]>>;
export type AttentionData = Awaited<ReturnType<ApiClient["attention"]>>;
export type AttentionItem = AttentionData["items"][number];

/** Cash vs UPI as shares of what came in by those two methods; null when nothing came in. */
export function paymentSplit(cashPaise: number, upiPaise: number): { cash: number; upi: number } | null {
  const total = cashPaise + upiPaise;
  if (total <= 0) return null;
  const cash = Math.round((cashPaise * 100) / total);
  return { cash, upi: 100 - cash };
}

/** Category order on the feed: money and tampering first, housekeeping last. */
export const ATTENTION_ORDER = [
  "drawer_difference",
  "count_changed",
  "override",
  "rate_missing",
  "edit",
  "delete",
  "unsigned",
  "offline_breach",
  "sync_rejected",
  "pass_short",
  "ocr_difference",
  "clock_drift",
  "tons_unknown",
  "low_royalty",
  "low_stock",
  "diesel_efficiency",
  "meter_rollback",
  "vehicle_doc",
  "totals_mismatch",
] as const;

const rank = (category: string) => {
  const i = (ATTENTION_ORDER as readonly string[]).indexOf(category);
  return i === -1 ? ATTENTION_ORDER.length : i;
};

/** Categories present in the feed, in display order, with counts. Unknown categories sort last. */
export function attentionCategories(counts: Record<string, number>) {
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([category, count]) => ({ category, count }));
}

export const attentionTone = (category: string) =>
  category === "drawer_difference" ||
  category === "count_changed" ||
  category === "delete" ||
  category === "sync_rejected"
    ? "danger"
    : category === "override" ||
        category === "rate_missing" ||
        category === "edit" ||
        category === "offline_breach" ||
        category === "pass_short"
      ? "warning"
      : "info";

/** Cash in hand of the plants covered, which the dashboard response does not carry. */
export const sumCashInHand = (perPlant: readonly number[]) => perPlant.reduce((a, b) => a + b, 0);
