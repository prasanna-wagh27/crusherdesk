import {
  CalendarCheckIcon,
  ChartBarIcon,
  GearIcon,
  type Icon,
  PackageIcon,
  PlusIcon,
  SealCheckIcon,
  SquaresFourIcon,
  TrashIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "@phosphor-icons/react";
import type { NavIcon } from "@/lib/nav.ts";

export const NAV_ICONS: Record<NavIcon, Icon> = {
  dashboard: SquaresFourIcon,
  trips: TruckIcon,
  newTrip: PlusIcon,
  customers: UsersIcon,
  royalty: SealCheckIcon,
  cashbook: WalletIcon,
  stock: PackageIcon,
  reports: ChartBarIcon,
  dayClosing: CalendarCheckIcon,
  settings: GearIcon,
  recycleBin: TrashIcon,
};
