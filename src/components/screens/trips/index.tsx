"use client";
import { CaretDownIcon, CaretRightIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { PaymentChip, StatusPill, TripFlags, TripRow } from "@/components/trip-bits";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { DAY_MS, isActive, isSameDay, matchPlant, startOfDay, tripBrass } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { PaymentMode, Trip, TripStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { TripSheet } from "./trip-sheet";

type Range = "today" | "yesterday" | "week";

function FilterMenu({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  allLabel: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const active = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          active
            ? "border-primary bg-primary-soft text-primary-strong"
            : "border-input bg-card text-body hover:bg-surface",
        )}
      >
        <span className="max-w-[160px] truncate">{active ? active.label : label}</span>
        <CaretDownIcon weight="bold" className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function dayLabel(d: Date, t: (k: string) => string) {
  const now = new Date();
  if (isSameDay(d, now)) return t("trips.today");
  if (isSameDay(d, new Date(startOfDay(now).getTime() - DAY_MS))) return t("trips.yesterday");
  return formatDate(d, "en", { weekday: "long" });
}

export function TripsScreen() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const plant = useApp((s) => s.ui.plant);
  const trips = useApp((s) => s.trips);
  const materials = useApp((s) => s.materials);
  const customers = useApp((s) => s.customers);
  const { customer, vehicle, material } = useLookups();

  const [range, setRange] = useState<Range>("today");
  const [q, setQ] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [materialId, setMaterialId] = useState("");
  const [payment, setPayment] = useState("");
  const [status, setStatus] = useState("");
  const [openId, setOpenId] = useState<string | null>(params.get("trip"));
  const openTrip = trips.find((x) => x.id === openId && isActive(x));

  const filtered = useMemo(() => {
    const today0 = startOfDay(new Date()).getTime();
    const from = range === "today" ? today0 : range === "yesterday" ? today0 - DAY_MS : today0 - 6 * DAY_MS;
    const to = range === "yesterday" ? today0 : today0 + DAY_MS;
    const query = q.trim().toLowerCase().replace(/\s+/g, "");
    return trips
      .filter((x) => {
        if (!isActive(x) || !matchPlant(x.plantId, plant)) return false;
        const ts = new Date(x.createdAt).getTime();
        if (ts < from || ts >= to) return false;
        if (customerId && x.customerId !== customerId) return false;
        if (materialId && !x.lines.some((l) => l.materialId === materialId)) return false;
        if (payment && x.paymentMode !== payment) return false;
        if (status && x.status !== status) return false;
        if (query) {
          const hay = `${vehicle(x.vehicleId)?.number}${customer(x.customerId)?.name}${x.challanNo}`
            .toLowerCase()
            .replace(/\s+/g, "");
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [trips, plant, range, q, customerId, materialId, payment, status, vehicle, customer]);

  const groups = useMemo(() => {
    const out: { day: Date; trips: Trip[]; total: number }[] = [];
    for (const x of filtered) {
      const d = startOfDay(x.createdAt);
      let g = out[out.length - 1];
      if (!g || g.day.getTime() !== d.getTime()) {
        g = { day: d, trips: [], total: 0 };
        out.push(g);
      }
      g.trips.push(x);
      g.total += x.total;
    }
    return out;
  }, [filtered]);

  const totalAmt = filtered.reduce((s, x) => s + x.total, 0);
  const totalBrass = filtered.reduce((s, x) => s + tripBrass(x, materials), 0);
  const anyFilter = customerId || materialId || payment || status || q;
  const clear = () => {
    setCustomerId("");
    setMaterialId("");
    setPayment("");
    setStatus("");
    setQ("");
  };
  const open = (id: string) => setOpenId(id);
  const closeSheet = (o: boolean) => {
    if (o) return;
    setOpenId(null);
    if (params.get("trip")) router.replace("/trips/");
  };

  const ranges: { value: Range; label: string }[] = [
    { value: "today", label: t("trips.today") },
    { value: "yesterday", label: t("trips.yesterday") },
    { value: "week", label: t("trips.week") },
  ];
  const usedCustomers = useMemo(() => {
    const ids = new Set(trips.filter(isActive).map((x) => x.customerId));
    return customers.filter((c) => ids.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [trips, customers]);

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-6 md:gap-6 md:px-8 md:py-8">
      <div>
        <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em] md:text-[34px]">
          {t("trips.title")}
        </h1>
        <p className="tnum mt-1 text-base text-body">
          {t("trips.subtitle", {
            n: filtered.length,
            brass: formatNum(Math.round(totalBrass * 10) / 10),
            amt: formatINR(totalAmt),
          })}
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="inline-flex h-11 shrink-0 rounded-xl border border-input bg-surface p-1">
            {ranges.map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={() => setRange(r.value)}
                aria-pressed={range === r.value}
                className={cn(
                  "flex-1 rounded-lg px-4 text-sm font-semibold whitespace-nowrap md:flex-none",
                  range === r.value
                    ? "bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
                    : "text-muted-foreground",
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="relative md:max-w-sm md:flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("trips.search")}
              className="h-11 pl-11"
            />
          </div>
        </div>
        <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          <FilterMenu
            label={t("trips.customer")}
            allLabel={t("trips.allCustomers")}
            value={customerId}
            onChange={setCustomerId}
            options={usedCustomers.map((c) => ({ value: c.id, label: c.name }))}
          />
          <FilterMenu
            label={t("trips.material")}
            allLabel={t("trips.allMaterials")}
            value={materialId}
            onChange={setMaterialId}
            options={materials.map((m) => ({ value: m.id, label: t(`materials.${m.key}`) }))}
          />
          <FilterMenu
            label={t("trips.payment")}
            allLabel={t("trips.allPayments")}
            value={payment}
            onChange={setPayment}
            options={(["cash", "upi", "credit", "partial"] as PaymentMode[]).map((p) => ({
              value: p,
              label: t(`payment.${p}`),
            }))}
          />
          <FilterMenu
            label={t("trips.status")}
            allLabel={t("trips.allStatus")}
            value={status}
            onChange={setStatus}
            options={(["open", "checked", "invoiced", "ledgered"] as TripStatus[]).map((s) => ({
              value: s,
              label: t(`status.${s}`),
            }))}
          />
          {anyFilter && (
            <button
              type="button"
              onClick={clear}
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold text-primary hover:text-primary-hover"
            >
              <XIcon weight="bold" className="size-3.5" />
              {t("trips.clear")}
            </button>
          )}
        </div>
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        {filtered.length === 0 ? (
          <p className="px-5 py-14 text-center text-[15px] text-muted-foreground">{t("trips.empty")}</p>
        ) : (
          <>
            {/* phone */}
            <div className="md:hidden">
              {groups.map((g) => (
                <div key={g.day.toISOString()}>
                  {groups.length > 1 && <DayHeader day={g.day} n={g.trips.length} total={g.total} />}
                  <ul className="divide-y">
                    {g.trips.map((x) => (
                      <li key={x.id}>
                        <button
                          type="button"
                          onClick={() => open(x.id)}
                          className="w-full text-left hover:bg-surface"
                        >
                          <TripRow trip={x} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {/* desktop */}
            <table className="hidden w-full text-[15px] md:table">
              <thead>
                <tr className="border-b bg-[#fbfbfb] text-left text-sm text-muted-foreground">
                  <th className="py-3 pr-3 pl-5 font-semibold">{t("common.time")}</th>
                  <th className="py-3 pr-3 font-semibold">Challan</th>
                  <th className="py-3 pr-3 font-semibold">{t("common.vehicle")}</th>
                  <th className="py-3 pr-3 font-semibold">{t("common.customer")}</th>
                  <th className="py-3 pr-3 font-semibold">{t("common.material")}</th>
                  <th className="py-3 pr-3 text-right font-semibold">{t("common.amount")}</th>
                  <th className="py-3 pr-3 font-semibold">{t("trips.payment")}</th>
                  <th className="py-3 pr-3 font-semibold">{t("trips.status")}</th>
                  <th className="w-10 py-3 pr-4" />
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.day.toISOString()} className="divide-y">
                  {groups.length > 1 && (
                    <tr>
                      <td colSpan={9} className="p-0">
                        <DayHeader day={g.day} n={g.trips.length} total={g.total} />
                      </td>
                    </tr>
                  )}
                  {g.trips.map((x) => (
                    <tr key={x.id} onClick={() => open(x.id)} className="cursor-pointer hover:bg-surface">
                      <td className="tnum py-3.5 pr-3 pl-5 whitespace-nowrap text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          {formatTime(x.createdAt, "en")}
                          {x.pendingSync && (
                            <span className="size-2 rounded-full bg-warning animate-pulse-dot" />
                          )}
                        </span>
                      </td>
                      <td className="tnum py-3 pr-3 whitespace-nowrap text-body">{x.challanNo}</td>
                      <td className="py-3 pr-3 font-semibold whitespace-nowrap">
                        {vehicle(x.vehicleId)?.number}
                      </td>
                      <td className="max-w-[220px] py-3 pr-3">
                        <span className="block truncate">{customer(x.customerId)?.name}</span>
                        {(x.edits.length > 0 || x.weight?.manual) && (
                          <span className="mt-1 flex gap-1">
                            <TripFlags trip={x} />
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap text-body">
                        {x.lines
                          .map(
                            (l) =>
                              `${t(`materials.${material(l.materialId)?.key}`)} · ${formatNum(l.qty)} ${l.unit}`,
                          )
                          .join(", ")}
                      </td>
                      <td className="tnum py-3 pr-3 text-right font-bold whitespace-nowrap">
                        {formatINR(x.total)}
                      </td>
                      <td className="py-3 pr-3">
                        <PaymentChip mode={x.paymentMode} />
                      </td>
                      <td className="py-3 pr-3">
                        <StatusPill status={x.status} />
                      </td>
                      <td className="py-3 pr-4 text-muted-foreground">
                        <CaretRightIcon weight="bold" className="size-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </>
        )}
      </div>

      <TripSheet trip={openTrip} onOpenChange={closeSheet} />
    </div>
  );
}

function DayHeader({ day, n, total }: { day: Date; n: number; total: number }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-3 border-b bg-[#fbfbfb] px-5 py-2.5 text-sm">
      <span className="font-bold">{dayLabel(day, t)}</span>
      <span className="tnum text-muted-foreground">{t("trips.dayTotal", { n, amt: formatINR(total) })}</span>
    </div>
  );
}
