import { CaretRightIcon, DotsThreeIcon, PlusIcon, SignOutIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { FormDrawer } from "@/components/ui/form-drawer.tsx";
import { useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { isActivePath, type NavItem, navFor } from "@/lib/nav.ts";
import { useReady, useSession } from "@/lib/session.tsx";
import { cn } from "@/lib/utils.ts";
import { LanguageSwitcher } from "./language-switcher.tsx";
import { Logo } from "./logo.tsx";
import { NAV_ICONS } from "./nav-icons.tsx";
import { PlantSelect } from "./plant-select.tsx";

const GROUPS = ["main", "accounts", "system"] as const;

function useNewTrip() {
  const { identity } = useReady();
  return allowed(identity, "trip.create");
}

function OfflineBar() {
  const t = useT();
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  if (online) return null;
  return (
    <div className="no-print flex h-9 items-center justify-center gap-2 bg-ink text-sm font-semibold text-white">
      <WifiSlashIcon weight="bold" className="size-4 text-warning" />
      {t("web.offline")}
    </div>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const { identity } = useReady();
  const items = navFor(identity);
  return (
    <div className="app-shell min-h-dvh md:pl-60">
      <Sidebar items={items} path={pathname} />
      <div className="flex min-h-dvh flex-col">
        <div className="no-print sticky top-0 z-30">
          <OfflineBar />
          <MobileHeader />
          <DesktopTopbar />
        </div>
        <main className="flex-1 pb-[calc(84px+env(safe-area-inset-bottom))] md:pb-10">
          <Outlet />
        </main>
      </div>
      <BottomNav items={items} path={pathname} />
    </div>
  );
}

function Sidebar({ items, path }: { items: NavItem[]; path: string }) {
  const t = useT();
  const { identity } = useReady();
  return (
    <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r bg-card md:flex">
      <div className="flex h-16 items-center px-5">
        <Link to="/" aria-label="CrusherDesk">
          <Logo />
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label={t("nav.main")}>
        {GROUPS.map((g) => {
          const group = items.filter((n) => n.group === g);
          if (group.length === 0) return null;
          return (
            <div key={g} className="mb-4">
              <p className="px-3 pb-1.5 text-[13px] font-semibold text-muted-foreground">{t(`nav.${g}`)}</p>
              <ul className="flex flex-col">
                {group.map((item) => {
                  const active = isActivePath(path, item.href);
                  const NavGlyph = NAV_ICONS[item.icon];
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-medium",
                          active
                            ? "bg-primary-soft font-semibold text-primary-strong"
                            : "text-body hover:bg-surface",
                        )}
                      >
                        <NavGlyph
                          weight={active ? "fill" : "regular"}
                          className={cn("size-5", active ? "text-primary" : "text-muted-foreground")}
                        />
                        {t(item.labelKey)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t px-5 py-4">
        <p className="truncate text-sm font-semibold">
          {identity.plants.map((p) => p.name).join(" · ") || "CrusherDesk"}
        </p>
        <p className="truncate text-xs text-muted-foreground">{t(`role.${identity.role}`)}</p>
      </div>
    </aside>
  );
}

function initials(name: string, fallback: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1 ? `${parts[0]![0]}${parts.at(-1)![0]}` : (parts[0]?.slice(0, 2) ?? fallback);
  return letters.toUpperCase();
}

function UserAvatar({ size = "md" }: { size?: "sm" | "md" }) {
  const { user, identity } = useReady();
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-semibold text-white",
        size === "sm" ? "size-8 text-xs" : "size-9 text-sm",
        identity.role === "owner" ? "bg-ink" : "bg-success",
      )}
    >
      {initials(user.name, "CD")}
    </span>
  );
}

function UserMenu() {
  const t = useT();
  const { user, identity } = useReady();
  const { signOut } = useSession();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("role.signedInAs")}
        className="flex h-11 items-center gap-2.5 rounded-xl px-2 outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <UserAvatar size="sm" />
        <span className="hidden text-left lg:block">
          <span className="block max-w-40 truncate text-[15px] leading-tight font-semibold">{user.name}</span>
          <span className="block text-xs leading-tight text-muted-foreground">
            {t(`role.${identity.role}`)}
          </span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>{t("role.signedInAs")}</DropdownMenuLabel>
        <div className="px-3 pb-1.5">
          <p className="truncate text-sm font-semibold">{user.name}</p>
          <p className="text-xs text-muted-foreground">{t(`role.${identity.role}`)}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <SignOutIcon />
          {t("role.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NewTripButton({ className }: { className?: string }) {
  const t = useT();
  return (
    <Link
      to="/trips/new"
      className={cn(
        "inline-flex h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground hover:bg-primary-hover",
        className,
      )}
    >
      <PlusIcon weight="bold" className="size-4" />
      {t("nav.newTrip")}
    </Link>
  );
}

function DesktopTopbar() {
  const canCreate = useNewTrip();
  return (
    <header className="hidden h-16 items-center justify-between gap-4 bg-card px-8 shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:flex">
      <PlantSelect />
      <div className="flex items-center gap-2">
        <LanguageSwitcher />
        {canCreate && <NewTripButton />}
        <div className="mx-1 h-6 w-px bg-border" />
        <UserMenu />
      </div>
    </header>
  );
}

function MobileHeader() {
  return (
    <header className="flex h-16 items-center justify-between gap-2 bg-card px-4 pt-[env(safe-area-inset-top)] shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:hidden">
      <Link to="/" aria-label="CrusherDesk" className="shrink-0">
        <Logo />
      </Link>
      <div className="flex min-w-0 items-center gap-1.5">
        <PlantSelect className="max-w-[40vw]" />
        <LanguageSwitcher />
      </div>
    </header>
  );
}

const TAB_COUNT = 3;

function BottomNav({ items, path }: { items: NavItem[]; path: string }) {
  const t = useT();
  const { identity } = useReady();
  const canCreate = useNewTrip();
  const [more, setMore] = useState(false);
  const tabs = items.slice(0, TAB_COUNT);
  const rest = items.slice(TAB_COUNT);
  const slots = tabs.length + (canCreate ? 1 : 0) + 1;
  return (
    <>
      <nav
        aria-label={t("nav.main")}
        className="no-print fixed inset-x-0 bottom-0 z-40 bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] md:hidden"
      >
        <div
          className="grid h-[68px] items-stretch"
          style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}
        >
          {tabs.map((item, i) => {
            const active = isActivePath(path, item.href) && !isActivePath(path, "/trips/new");
            const TabGlyph = NAV_ICONS[item.icon];
            return (
              <div key={item.id} className="contents">
                {canCreate && i === Math.floor(tabs.length / 2) && (
                  <Link
                    to="/trips/new"
                    className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-primary"
                  >
                    <span className="grid h-9 w-12 place-items-center rounded-xl bg-primary text-primary-foreground">
                      <PlusIcon weight="bold" className="size-5" />
                    </span>
                    {t("nav.newTrip")}
                  </Link>
                )}
                <Link
                  to={item.href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 text-xs font-medium",
                    active ? "font-semibold text-primary" : "text-muted-foreground",
                  )}
                >
                  <TabGlyph weight={active ? "fill" : "regular"} className="size-6" />
                  {t(item.labelKey)}
                </Link>
              </div>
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
      <FormDrawer open={more} onOpenChange={setMore} title={t("nav.more")}>
        <ul className="-mx-2 flex flex-col">
          {rest.map((item) => {
            const NavGlyph = NAV_ICONS[item.icon];
            return (
              <li key={item.id}>
                <Link
                  to={item.href}
                  onClick={() => setMore(false)}
                  className="flex h-14 w-full items-center gap-3 rounded-xl px-3 text-base font-medium hover:bg-surface"
                >
                  <NavGlyph weight="duotone" className="size-6 text-primary" />
                  <span className="flex-1 text-left">{t(item.labelKey)}</span>
                  <CaretRightIcon weight="bold" className="size-4 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex items-center gap-3 border-t pt-4">
          <UserAvatar />
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {t(`role.${identity.role}`)}
          </p>
          <SignOutButton />
        </div>
      </FormDrawer>
    </>
  );
}

function SignOutButton() {
  const t = useT();
  const { signOut } = useSession();
  return (
    <button
      type="button"
      onClick={() => void signOut()}
      className="inline-flex h-11 items-center gap-2 rounded-xl border border-input px-3.5 text-sm font-semibold hover:bg-surface"
    >
      <SignOutIcon className="size-4" />
      {t("role.logout")}
    </button>
  );
}
