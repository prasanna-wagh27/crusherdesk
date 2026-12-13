import type { Role, Status } from "./api.ts";

/**
 * Which console roles may open each screen, mirroring the API's `requireRole` on the endpoints the
 * screen loads (owner passes everywhere; an empty list means owner only). The API still decides.
 */
export const ROUTE_ROLES: Record<string, readonly Role[] | "all"> = {
  "/": "all",
  "/companies": "all",
  "/companies/new": ["onboarding", "billing"],
  "/companies/:id": "all",
  "/dealers": ["onboarding", "billing"],
  "/support": ["support"],
  "/diagnostics": ["support"],
  "/otp": ["support"],
  "/fleet": ["support"],
  "/jobs": ["support"],
  "/team": [],
  "/audit": [],
};

export function canOpen(role: Role | undefined, path: string): boolean {
  const roles = ROUTE_ROLES[path];
  if (!role || roles === undefined) return false;
  return roles === "all" || role === "owner" || roles.includes(role);
}

/**
 * A status change that restricts the company's own users and so needs an explicit confirm.
 * Suspension has its own step-up dialog (fresh authenticator code), so it is not listed here.
 */
export function statusChangeWarning(from: Status, to: Status): string | null {
  if (from === to) return null;
  if (to === "read_only")
    return "The company's users can still sign in and see their data, but new trips and bills made online are refused until the status changes back. Offline trips from cabin phones still sync.";
  if (to === "grace")
    return "The company is marked as overdue on its subscription. Its apps keep working; grace is the last step before Read only.";
  return null;
}

/** Copy for the confirm before issuing a bill: the number is used for good and cancel is same-day only. */
export function issueConfirmCopy(kind: string, trips: number, total: string) {
  const what = kind === "tax_invoice" ? "GST tax invoice" : "non-GST bill";
  return {
    title: `Issue a ${what} for ${total}?`,
    description: `${trips} trip(s) go on one ${what} dated today. Issuing takes the next invoice number in the series for good (a cancelled invoice keeps its number), and it can only be cancelled today, the same day it is issued.`,
    confirmLabel: kind === "tax_invoice" ? "Issue GST invoice" : "Issue bill",
  };
}
