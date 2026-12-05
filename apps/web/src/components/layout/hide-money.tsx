import type * as React from "react";
import { Navigate } from "react-router";
import { canSee, homePath, navItem } from "@/lib/nav.ts";
import { useReady } from "@/lib/session.tsx";

/**
 * Hide Money (logging-security.md §14): the server already strips every money field for these
 * logins; this keeps the screen from showing empty money boxes, buttons or inputs. Wrap anything
 * that is only about amounts in <HideMoneyGuard>; use `fallback` where a placeholder reads better.
 */
export function HideMoneyGuard({
  children,
  fallback = null,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const { identity } = useReady();
  return identity.hideMoney ? fallback : children;
}

export const useMoneyVisible = () => !useReady().identity.hideMoney;

/** Route guard: sends a login that may not see a screen back home instead of showing a 403. */
export function RequireNav({ id, children }: { id: string; children: React.ReactNode }) {
  const { identity } = useReady();
  return canSee(navItem(id), identity) ? children : <Navigate to={homePath(identity)} replace />;
}
