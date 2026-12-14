import type { Action } from "@crusherdesk/shared";
import { allowed, type Identity, mayClosePlant } from "./identity.ts";

/**
 * One list drives the sidebar, the phone tab bar and the route guards. A screen being built later
 * (customers, cash book, …) only needs its `element` swapped in app.tsx; its visibility rules live here.
 * Rules, all of which must pass: `roles` (when set), `action` (shared `can`, honours overrides) and
 * `money` (Hide Money logins never see money screens; the server refuses them too).
 */
export type NavIcon =
  | "dashboard"
  | "trips"
  | "newTrip"
  | "customers"
  | "billing"
  | "royalty"
  | "diesel"
  | "cashbook"
  | "stock"
  | "reports"
  | "dayClosing"
  | "settings"
  | "recycleBin"
  | "masters"
  | "members"
  | "devices"
  | "support";

export interface NavItem {
  id: string;
  href: string;
  labelKey: string;
  icon: NavIcon;
  group: "main" | "accounts" | "system";
  roles?: readonly Identity["role"][];
  action?: Action;
  money?: boolean;
  /** Shown in the sidebar and tab bar. The "New trip" entry is a top-bar button, not a menu row. */
  menu: boolean;
  built: boolean;
}

export const NAV: readonly NavItem[] = [
  {
    id: "dashboard",
    href: "/",
    labelKey: "nav.dashboard",
    icon: "dashboard",
    group: "main",
    roles: ["owner", "partner"],
    action: "reports.view",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "trips",
    href: "/trips",
    labelKey: "nav.trips",
    icon: "trips",
    group: "main",
    menu: true,
    built: true,
  },
  {
    id: "new-trip",
    href: "/trips/new",
    labelKey: "nav.newTrip",
    icon: "newTrip",
    group: "main",
    action: "trip.create",
    menu: false,
    built: true,
  },
  {
    id: "customers",
    href: "/customers",
    labelKey: "nav.customers",
    icon: "customers",
    group: "main",
    menu: true,
    built: true,
  },
  {
    id: "billing",
    href: "/billing",
    labelKey: "web.billing.title",
    icon: "billing",
    group: "accounts",
    action: "invoice.create",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "royalty",
    href: "/royalty",
    labelKey: "nav.royalty",
    icon: "royalty",
    group: "main",
    roles: ["owner", "partner", "operator"],
    menu: true,
    built: true,
  },
  {
    id: "diesel",
    href: "/diesel",
    labelKey: "nav.diesel",
    icon: "diesel",
    group: "main",
    action: "fuel.create",
    menu: true,
    built: true,
  },
  {
    id: "cashbook",
    href: "/cashbook",
    labelKey: "nav.cashbook",
    icon: "cashbook",
    group: "accounts",
    roles: ["owner", "partner", "accountant"],
    action: "reports.view",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "stock",
    href: "/stock",
    labelKey: "nav.stock",
    icon: "stock",
    group: "accounts",
    menu: true,
    built: true,
  },
  {
    id: "reports",
    href: "/reports",
    labelKey: "nav.reports",
    icon: "reports",
    group: "accounts",
    roles: ["owner", "partner", "accountant"],
    action: "reports.view",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "day-closing",
    href: "/day-closing",
    labelKey: "nav.dayClosing",
    icon: "dayClosing",
    group: "accounts",
    action: "day.close",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "settings",
    href: "/settings",
    labelKey: "nav.settings",
    icon: "settings",
    group: "system",
    action: "settings",
    menu: true,
    built: true,
  },
  {
    id: "recycle-bin",
    href: "/recycle-bin",
    labelKey: "nav.recycleBin",
    icon: "recycleBin",
    group: "system",
    action: "record.restore",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "masters",
    href: "/masters",
    labelKey: "web.master.title",
    icon: "masters",
    group: "system",
    action: "settings",
    money: true,
    menu: true,
    built: true,
  },
  {
    id: "members",
    href: "/members",
    labelKey: "web.admin.members",
    icon: "members",
    group: "system",
    action: "members",
    menu: true,
    built: true,
  },
  {
    id: "devices",
    href: "/devices",
    labelKey: "web.admin.devices",
    icon: "devices",
    group: "system",
    action: "devices",
    menu: true,
    built: true,
  },
  {
    id: "support",
    href: "/support",
    labelKey: "web.support.title",
    icon: "support",
    group: "system",
    menu: true,
    built: true,
  },
];

export function canSee(item: NavItem, identity: Identity): boolean {
  if (item.money && identity.hideMoney) return false;
  if (item.roles && !item.roles.includes(identity.role)) return false;
  if (item.action === "day.close") return identity.plantIds.some((id) => mayClosePlant(identity, id));
  // An accountant reaches Masters for sale rates only (rates.manage) and sees just that list there.
  if (item.id === "masters" && allowed(identity, "rates.manage")) return true;
  if (item.action && !allowed(identity, item.action)) return false;
  return true;
}

export const navFor = (identity: Identity) => NAV.filter((item) => item.menu && canSee(item, identity));

export const navItem = (id: string) => NAV.find((n) => n.id === id)!;

/** Where "/" lands for a login: the dashboard when it may see it, otherwise the trips list. */
export const homePath = (identity: Identity) => (canSee(navItem("dashboard"), identity) ? "/" : "/trips");

export function isActivePath(current: string, href: string): boolean {
  const path = current.replace(/\/+$/, "") || "/";
  if (href === "/") return path === "/";
  return path === href || path.startsWith(`${href}/`);
}
