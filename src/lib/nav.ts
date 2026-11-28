import {
  BarChart3,
  Boxes,
  FileCheck2,
  LayoutDashboard,
  Scale,
  Settings,
  Trash2,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import type { Role } from "./types";

export interface NavItem {
  href: string;
  key: string;
  icon: typeof Truck;
  roles: Role[];
  group: "main" | "accounts" | "system";
  built: boolean;
}

export const NAV: NavItem[] = [
  { href: "/", key: "nav.dashboard", icon: LayoutDashboard, roles: ["owner", "operator"], group: "main", built: true },
  { href: "/trips", key: "nav.trips", icon: Truck, roles: ["owner", "operator"], group: "main", built: false },
  { href: "/weighbridge", key: "nav.weighbridge", icon: Scale, roles: ["owner", "operator"], group: "main", built: false },
  { href: "/customers", key: "nav.customers", icon: Users, roles: ["owner", "operator"], group: "main", built: false },
  { href: "/royalty", key: "nav.royalty", icon: FileCheck2, roles: ["owner", "operator"], group: "main", built: false },
  { href: "/cashbook", key: "nav.cashbook", icon: Wallet, roles: ["owner"], group: "accounts", built: false },
  { href: "/stock", key: "nav.stock", icon: Boxes, roles: ["owner"], group: "accounts", built: false },
  { href: "/reports", key: "nav.reports", icon: BarChart3, roles: ["owner"], group: "accounts", built: false },
  { href: "/settings", key: "nav.settings", icon: Settings, roles: ["owner"], group: "system", built: false },
  { href: "/recycle-bin", key: "nav.recycleBin", icon: Trash2, roles: ["owner"], group: "system", built: false },
];

export function normalizePath(p: string | null) {
  if (!p) return "/";
  const s = p.replace(/\/+$/, "");
  return s === "" ? "/" : s;
}

export function isActivePath(current: string, href: string) {
  if (href === "/") return current === "/";
  return current === href || current.startsWith(`${href}/`);
}
