"use client";
import {
  CaretRightIcon,
  DotsThreeIcon,
  HouseIcon,
  PlusIcon,
  SignOutIcon,
  TruckIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type * as React from "react";
import { useState } from "react";
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useT } from "@/lib/i18n";
import { isActivePath, NAV, type NavItem, normalizePath } from "@/lib/nav";
import { COMPANY } from "@/lib/seed";
import { useApp } from "@/lib/store";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DemoPill } from "./demo-pill";
import { NavLink } from "./nav-link";
import { OfflineBanner } from "./offline-banner";
import { PlantSwitcher } from "./switchers";

/** Routes that take over the whole phone screen (own header + sticky footer) */
const FOCUS_ROUTES = ["/trips/new", "/trips/challan", "/day-closing"];

const NEW_TRIP: NavItem = {
  href: "/trips/new",
  key: "nav.newTrip",
  icon: PlusIcon,
  roles: ["owner", "operator"],
  group: "main",
  built: true,
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = normalizePath(usePathname());
  const focus = FOCUS_ROUTES.some((r) => isActivePath(path, r));
  return (
    <div className="min-h-dvh md:pl-60">
      <Sidebar path={path} />
      <div className="flex min-h-dvh flex-col">
        <div className="sticky top-0 z-30">
          <OfflineBanner />
          {!focus && <MobileHeader />}
          <DesktopTopbar focus={focus} />
        </div>
        <main className={cn("flex-1", !focus && "pb-[calc(84px+env(safe-area-inset-bottom))] md:pb-10")}>
          {children}
        </main>
      </div>
      {!focus && <BottomNav path={path} />}
      <DemoPill />
    </div>
  );
}

function UserAvatar({ role, size = "md" }: { role: Role; size?: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-semibold",
        size === "sm" ? "size-8 text-xs" : "size-9 text-sm",
        role === "owner" ? "bg-ink text-white" : "bg-success text-white",
      )}
    >
      {role === "owner" ? "RP" : "SK"}
    </span>
  );
}

function Sidebar({ path }: { path: string }) {
  const t = useT();
  const role = useApp((s) => s.ui.role);
  const groups = ["main", "accounts", "system"] as const;
  return (
    <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r bg-card md:flex">
      <div className="flex h-16 items-center px-5">
        <Link href="/" aria-label={t("CrusherDesk")}>
          <Logo />
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-2">
        {groups.map((g) => {
          const items = NAV.filter((n) => n.group === g && n.roles.includes(role));
          if (!items.length) return null;
          return (
            <div key={g} className="mb-4">
              <p className="px-3 pb-1.5 text-[13px] font-semibold text-muted-foreground">{t(`nav.${g}`)}</p>
              <ul className="flex flex-col">
                {items.map((item) => {
                  const active = isActivePath(path, item.href);
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <NavLink
                        item={item}
                        className={cn(
                          "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-medium",
                          active
                            ? "bg-primary-soft font-semibold text-primary-strong"
                            : "text-body hover:bg-surface",
                        )}
                      >
                        <Icon
                          weight={active ? "fill" : "regular"}
                          className={cn("size-5", active ? "text-primary" : "text-muted-foreground")}
                        />
                        {t(item.key)}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t px-5 py-4">
        <p className="truncate text-sm font-semibold">{COMPANY.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {t("GSTIN")} {COMPANY.gstin}
        </p>
      </div>
    </aside>
  );
}

function UserMenu() {
  const t = useT();
  const role = useApp((s) => s.ui.role);
  const setRole = useApp((s) => s.setRole);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-11 items-center gap-2.5 rounded-xl px-2 outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring/50">
        <UserAvatar role={role} size="sm" />
        <span className="hidden text-left lg:block">
          <span className="block text-[15px] leading-tight font-semibold">
            {role === "owner" ? t("role.ownerName") : t("role.operatorName")}
          </span>
          <span className="block text-xs leading-tight text-muted-foreground">{t(`role.${role}`)}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>{t("role.signedInAs")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={role} onValueChange={(v) => setRole(v as Role)}>
          <DropdownMenuRadioItem value="owner">
            {t("role.ownerName")} · {t("role.owner")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="operator">{t("role.operatorName")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => toast(t("common.notInDemo"))}>
          <SignOutIcon />
          {t("role.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DesktopTopbar({ focus }: { focus: boolean }) {
  const t = useT();
  return (
    <header className="no-print hidden h-16 items-center justify-between gap-4 bg-card px-8 shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:flex">
      <PlantSwitcher />
      <div className="flex items-center gap-2">
        {!focus && (
          <NavLink
            item={NEW_TRIP}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <PlusIcon weight="bold" className="size-4" />
            {t("nav.newTrip")}
          </NavLink>
        )}
        {!focus && <div className="mx-1 h-6 w-px bg-border" />}
        <UserMenu />
      </div>
    </header>
  );
}

function MobileHeader() {
  const t = useT();
  return (
    <header className="no-print flex h-16 items-center justify-between gap-3 bg-card px-4 pt-[env(safe-area-inset-top)] shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:hidden">
      <Link href="/" aria-label={t("CrusherDesk")} className="shrink-0">
        <Logo />
      </Link>
      <div className="flex min-w-0 items-center gap-2">
        <PlantSwitcher compact className="max-w-[44vw]" />
        <DemoPill inline />
      </div>
    </header>
  );
}

function BottomNav({ path }: { path: string }) {
  const t = useT();
  const [more, setMore] = useState(false);
  const role = useApp((s) => s.ui.role);
  const tabs = [
    { href: "/", key: "nav.home", icon: HouseIcon },
    { href: "/trips", key: "nav.trips", icon: TruckIcon },
    null,
    { href: "/customers", key: "nav.customers", icon: UsersIcon },
  ];
  const moreItems = NAV.filter(
    (n) => n.roles.includes(role) && !["/", "/trips", "/customers"].includes(n.href),
  );
  return (
    <>
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] md:hidden">
        <div className="grid h-[68px] grid-cols-5 items-stretch">
          {tabs.map((tab) => {
            if (!tab) {
              return (
                <NavLink
                  key="new"
                  item={NEW_TRIP}
                  className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-primary"
                >
                  <span className="grid h-9 w-12 place-items-center rounded-xl bg-primary text-primary-foreground">
                    <PlusIcon weight="bold" className="size-5" />
                  </span>
                  {t("nav.newTrip")}
                </NavLink>
              );
            }
            const item = NAV.find((n) => n.href === tab.href)!;
            const active = isActivePath(path, tab.href);
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.href}
                item={item}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 text-xs font-medium",
                  active ? "font-semibold text-primary" : "text-muted-foreground",
                )}
              >
                <Icon weight={active ? "fill" : "regular"} className="size-6" />
                {t(tab.key)}
              </NavLink>
            );
          })}
          <button
            type="button"
            onClick={() => setMore(true)}
            className="flex flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground"
          >
            <DotsThreeIcon weight="bold" className="size-6" />
            {t("nav.more")}
          </button>
        </div>
      </nav>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>{t("nav.more")}</SheetTitle>
          </SheetHeader>
          <ul className="flex flex-col overflow-y-auto px-2 pb-4">
            {moreItems.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <NavLink
                    item={item}
                    onNavigate={() => setMore(false)}
                    className="flex h-13 w-full items-center gap-3 rounded-xl px-3 text-base font-medium hover:bg-surface"
                  >
                    <Icon weight="duotone" className="size-6 text-primary" />
                    <span className="flex-1 text-left">{t(item.key)}</span>
                    <CaretRightIcon weight="bold" className="size-4 text-muted-foreground" />
                  </NavLink>
                </li>
              );
            })}
          </ul>
          <div className="mx-4 mb-5 flex items-center gap-3 border-t pt-4">
            <UserAvatar role={role} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {role === "owner" ? t("role.ownerName") : t("role.operatorName")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {t(`role.${role}`)} · {COMPANY.name}
              </p>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
