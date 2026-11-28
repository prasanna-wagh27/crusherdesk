import {
  ChartBarIcon,
  GearIcon,
  type Icon,
  PackageIcon,
  ScalesIcon,
  SealCheckIcon,
  SquaresFourIcon,
  TrashIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "@phosphor-icons/react";
import type { Role } from "./types";

export interface NavItem {
  href: string;
  key: string;
  icon: Icon;
  roles: Role[];
  group: "main" | "accounts" | "system";
  built: boolean;
}

export const NAV: NavItem[] = [
  {
    href: "/",
    key: "nav.dashboard",
    icon: SquaresFourIcon,
    roles: ["owner", "operator"],
    group: "main",
    built: true,
  },
  {
    href: "/trips",
    key: "nav.trips",
    icon: TruckIcon,
    roles: ["owner", "operator"],
    group: "main",
    built: false,
  },
  {
    href: "/weighbridge",
    key: "nav.weighbridge",
    icon: ScalesIcon,
    roles: ["owner", "operator"],
    group: "main",
    built: false,
  },
  {
    href: "/customers",
    key: "nav.customers",
    icon: UsersIcon,
    roles: ["owner", "operator"],
    group: "main",
    built: false,
  },
  {
    href: "/royalty",
    key: "nav.royalty",
    icon: SealCheckIcon,
    roles: ["owner", "operator"],
    group: "main",
    built: false,
  },
  {
    href: "/cashbook",
    key: "nav.cashbook",
    icon: WalletIcon,
    roles: ["owner"],
    group: "accounts",
    built: false,
  },
  { href: "/stock", key: "nav.stock", icon: PackageIcon, roles: ["owner"], group: "accounts", built: false },
  {
    href: "/reports",
    key: "nav.reports",
    icon: ChartBarIcon,
    roles: ["owner"],
    group: "accounts",
    built: false,
  },
  { href: "/settings", key: "nav.settings", icon: GearIcon, roles: ["owner"], group: "system", built: false },
  {
    href: "/recycle-bin",
    key: "nav.recycleBin",
    icon: TrashIcon,
    roles: ["owner"],
    group: "system",
    built: false,
  },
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
