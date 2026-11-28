"use client";
import { CheckIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import type * as React from "react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useAccounts } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { Customer, Vehicle } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Number plate shown the same way everywhere */
export function Plate({ number, className }: { number: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center rounded-md border border-[#cfcfcf] bg-white px-2 font-mono text-[13px] font-bold tracking-wide text-foreground",
        className,
      )}
    >
      {number}
    </span>
  );
}

export function vehicleOwnerLabel(v: Vehicle, t: (k: string) => string) {
  if (v.owner === "own") return t("trip.own");
  return v.ownerName;
}

function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="px-4 pb-3 md:px-5">
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="pl-11"
        />
      </div>
    </div>
  );
}

function ListHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-5 pt-3 pb-1.5 text-[13px] font-semibold text-muted-foreground md:px-6">{children}</p>
  );
}

export function recentVehicles(vehicles: Vehicle[], n: number) {
  return [...vehicles]
    .filter((v) => v.lastUsedAt)
    .sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))
    .slice(0, n);
}

export function VehiclePicker({
  open,
  onOpenChange,
  selectedId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selectedId?: string;
  onPick: (v: Vehicle) => void;
}) {
  const t = useT();
  const vehicles = useApp((s) => s.vehicles);
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase().replace(/\s+/g, "");
  const recent = useMemo(() => recentVehicles(vehicles, 5), [vehicles]);
  const filtered = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          !query ||
          v.number.toLowerCase().replace(/\s+/g, "").includes(query) ||
          v.driver.toLowerCase().includes(query) ||
          v.ownerName.toLowerCase().replace(/\s+/g, "").includes(query),
      ),
    [vehicles, query],
  );

  const row = (v: Vehicle) => (
    <li key={v.id}>
      <button
        type="button"
        onClick={() => {
          onPick(v);
          onOpenChange(false);
          setQ("");
        }}
        className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface md:px-6"
      >
        <Plate number={v.number} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{vehicleOwnerLabel(v, t)}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {v.kind} · {t("trip.driver", { name: v.driver })}
          </span>
        </span>
        {selectedId === v.id && <CheckIcon weight="bold" className="size-5 text-primary" />}
      </button>
    </li>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[88dvh] md:h-[80dvh]">
        <SheetHeader>
          <SheetTitle>{t("trip.selectVehicle")}</SheetTitle>
        </SheetHeader>
        <SearchBox value={q} onChange={setQ} placeholder={t("trip.searchVehicle")} />
        <div className="flex-1 overflow-y-auto border-t pb-4">
          {!query && recent.length > 0 && (
            <>
              <ListHeading>{t("trip.recentVehicles")}</ListHeading>
              <ul className="divide-y">{recent.map(row)}</ul>
              <ListHeading>{t("trip.allVehicles")}</ListHeading>
            </>
          )}
          <ul className="divide-y">{filtered.map(row)}</ul>
          {filtered.length === 0 && (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function CustomerPicker({
  open,
  onOpenChange,
  selectedId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selectedId?: string;
  onPick: (c: Customer) => void;
}) {
  const t = useT();
  const accounts = useAccounts();
  const trips = useApp((s) => s.trips);
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();

  const sorted = useMemo(() => {
    const last: Record<string, string> = {};
    for (const tr of trips)
      if (!last[tr.customerId] || tr.createdAt > last[tr.customerId]) last[tr.customerId] = tr.createdAt;
    return [...accounts].sort((a, b) => (last[b.customer.id] ?? "").localeCompare(last[a.customer.id] ?? ""));
  }, [accounts, trips]);

  const filtered = sorted.filter(
    ({ customer: c }) =>
      !query ||
      c.name.toLowerCase().includes(query) ||
      c.city.toLowerCase().includes(query) ||
      c.phone.replace(/\s/g, "").includes(query.replace(/\s/g, "")),
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[88dvh] md:h-[80dvh]">
        <SheetHeader>
          <SheetTitle>{t("trip.selectCustomer")}</SheetTitle>
        </SheetHeader>
        <SearchBox value={q} onChange={setQ} placeholder={t("trip.searchCustomer")} />
        <div className="flex-1 overflow-y-auto border-t pb-4">
          <ul className="divide-y">
            {filtered.map(({ customer: c, balance, overLimit }) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(c);
                    onOpenChange(false);
                    setQ("");
                  }}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface md:px-6"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">{c.name}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      {c.city} · {c.phone}
                    </span>
                  </span>
                  {balance > 0 && (
                    <span
                      className={cn(
                        "tnum shrink-0 text-sm font-semibold",
                        overLimit ? "text-destructive" : "text-body",
                      )}
                    >
                      {formatINR(balance)}
                    </span>
                  )}
                  {selectedId === c.id && (
                    <CheckIcon weight="bold" className="size-5 shrink-0 text-primary" />
                  )}
                </button>
              </li>
            ))}
          </ul>
          {filtered.length === 0 && (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
