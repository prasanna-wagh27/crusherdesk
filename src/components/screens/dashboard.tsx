"use client";
import { AlertTriangle, CalendarCheck2, CheckCircle2, ChevronRight, Plus } from "lucide-react";
import dynamic from "next/dynamic";
import type * as React from "react";
import { toast } from "sonner";
import { PaymentChip, StatusPill, TripRow } from "@/components/trip-bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useCountUp } from "@/hooks/use-count-up";
import { formatDateLong, formatINR, formatInt, formatNum, formatTime } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { useDashboard, useLookups, useRoyaltyBalance } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

const DashboardChart = dynamic(() => import("./dashboard-chart"), {
  ssr: false,
  loading: () => <div className="h-48 w-full rounded-md bg-muted md:h-56" />,
});

type Fmt = "int" | "inr" | "qty";
function fmt(n: number, f: Fmt) {
  if (f === "inr") return formatINR(n);
  if (f === "qty") return formatNum(Math.round(n * 100) / 100);
  return formatInt(n);
}

function Stat({ label, value, format, sub }: { label: string; value: number; format: Fmt; sub?: React.ReactNode }) {
  const v = useCountUp(value, 600);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-card px-4 py-3.5">
      <span className="truncate text-[13px] font-medium text-muted-foreground">{label}</span>
      <span className="tnum truncate text-2xl leading-tight font-semibold tracking-tight md:text-[1.75rem]">
        {fmt(v, format)}
      </span>
      {sub && <span className="truncate text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

function vsYesterday(now: number, prev: number) {
  if (!prev) return null;
  const pct = Math.round(((now - prev) / prev) * 100);
  return (
    <span>
      <span className={cn("font-medium", pct >= 0 ? "text-success-strong" : "text-danger-strong")}>
        {pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}%
      </span>{" "}
      vs yesterday
    </span>
  );
}

function MoneyRow({
  label,
  value,
  strong,
  negative,
  dot,
}: {
  label: string;
  value: number;
  strong?: boolean;
  negative?: boolean;
  dot?: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-3 py-2", strong && "pt-3")}>
      <span className={cn("flex items-center gap-2 text-sm", strong ? "font-semibold" : "text-foreground/90")}>
        {dot && <span className={cn("size-2 rounded-full", dot)} />}
        {label}
      </span>
      <span className={cn("tnum text-sm", strong ? "text-base font-semibold" : "font-medium")}>
        {negative ? `− ${formatINR(value)}` : formatINR(value)}
      </span>
    </div>
  );
}

export function DashboardScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "operator" ? <OperatorHome /> : <OwnerDashboard />;
}

function PageHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const t = useT();
  const lang = useLang();
  const plant = useApp((s) => s.ui.plant);
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {formatDateLong(new Date(), lang)} · {plant === "all" ? t("plant.all") : t(`plant.${plant}`)}
        </p>
      </div>
      {right}
    </div>
  );
}

function OwnerDashboard() {
  const t = useT();
  const lang = useLang();
  const plant = useApp((s) => s.ui.plant);
  const d = useDashboard(plant);
  const royalty = useRoyaltyBalance();
  const { customer, vehicle, material } = useLookups();
  const weekTotal = d.days.reduce((s, x) => s + x.sales, 0);
  const soon = (label: string) => () => toast(label, { description: t("common.comingSoon") });

  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-4 py-4 md:gap-5 md:px-6 md:py-6">
      <PageHeader
        title={t("nav.dashboard")}
        right={
          <Button variant="outline" className="hidden sm:inline-flex" onClick={soon(t("nav.dayClosing"))}>
            <CalendarCheck2 />
            {t("dashboard.dayClosing")}
          </Button>
        }
      />

      {royalty.balance < 100 && (
        <div className="flex items-center gap-3 rounded-md border border-[#f5c38b] bg-warning-soft px-3.5 py-2.5 text-sm">
          <AlertTriangle className="size-4 shrink-0 text-warning" />
          <p className="flex-1">
            <span className="font-semibold">Royalty balance is low.</span>{" "}
            <span className="text-foreground/80">
              {formatNum(royalty.balance)} brass left of {formatNum(royalty.bought)} bought.
            </span>
          </p>
          <button
            type="button"
            className="shrink-0 font-medium text-primary hover:underline"
            onClick={soon(t("nav.royalty"))}
          >
            View
          </button>
        </div>
      )}

      {/* Key numbers */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t("dashboard.tripsToday")}
          value={d.today.count}
          format="int"
          sub={vsYesterday(d.today.count, d.yesterday.count)}
        />
        <Stat
          label={t("dashboard.brassSold")}
          value={d.today.brass}
          format="qty"
          sub={vsYesterday(d.today.brass, d.yesterday.brass)}
        />
        <Stat
          label="Sales today"
          value={d.today.sales}
          format="inr"
          sub={vsYesterday(d.today.sales, d.yesterday.sales)}
        />
        <Stat
          label={t("dashboard.totalUdhari")}
          value={d.totalUdhari}
          format="inr"
          sub={`${d.owingCount} customers owe`}
        />
      </section>

      <section className="grid gap-4 md:gap-5 lg:grid-cols-3">
        {/* Today's money */}
        <Card className="lg:order-2">
          <CardHeader>
            <CardTitle>Today's money</CardTitle>
          </CardHeader>
          <CardContent className="pb-3">
            <div className="divide-y">
              <MoneyRow label="Cash received" value={d.today.cash + d.duesCash} dot="bg-success" />
              <MoneyRow label="UPI received" value={d.today.upi + d.duesUpi} dot="bg-info" />
              <MoneyRow label="Given on credit" value={d.today.credit} dot="bg-warning" />
            </div>
            <div className="mt-2 rounded-md bg-muted px-3 py-1">
              <MoneyRow label="Opening cash" value={d.openingCash} />
              <MoneyRow label="Expenses" value={d.todayExpenses} negative />
              <div className="border-t">
                <MoneyRow label={t("dashboard.cashInHand")} value={d.cashInHand} strong />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 7 day chart */}
        <Card className="lg:order-1 lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.chartTitle")}</CardTitle>
              <CardDescription className="tnum">Total {formatINR(weekTotal)}</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <DashboardChart data={d.days} />
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 md:gap-5 lg:grid-cols-2">
        {/* Attention */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.attentionTitle")}</CardTitle>
              <CardDescription>{t("dashboard.attentionSub")}</CardDescription>
            </div>
            {d.attention.length > 0 && (
              <span className="tnum grid h-6 min-w-6 place-items-center rounded-full bg-muted px-2 text-xs font-semibold">
                {d.attention.length}
              </span>
            )}
          </CardHeader>
          <CardContent className="pb-2">
            {d.attention.length === 0 ? (
              <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-success" />
                {t("dashboard.noAttention")}
              </p>
            ) : (
              <ul className="divide-y border-t">
                {d.attention.map((a) => {
                  const c = customer(a.trip.customerId);
                  const v = vehicle(a.trip.vehicleId);
                  const meta = {
                    manual: { variant: "warning" as const, label: t("dashboard.manualWeight") },
                    edited: { variant: "info" as const, label: t("dashboard.edited") },
                    deleted: { variant: "danger" as const, label: t("dashboard.deleted") },
                  }[a.kind];
                  const detail =
                    a.kind === "edited"
                      ? a.trip.edits[a.trip.edits.length - 1].change
                      : a.kind === "deleted"
                        ? a.trip.deleteReason
                        : a.trip.weight
                          ? `Net ${formatInt(a.trip.weight.netKg)} kg typed by hand`
                          : "";
                  return (
                    <li key={`${a.kind}-${a.trip.id}`}>
                      <button
                        type="button"
                        onClick={soon(a.trip.challanNo)}
                        className="flex w-full min-w-0 flex-col gap-0.5 py-2.5 text-left hover:bg-muted/60"
                      >
                        <span className="flex items-center gap-2">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <span className="tnum truncate text-xs text-muted-foreground">{a.trip.challanNo}</span>
                          <span className="tnum ml-auto shrink-0 text-xs text-muted-foreground">
                            {formatTime(a.at, lang)}
                          </span>
                        </span>
                        <span className="block truncate text-sm font-medium">
                          {v?.number} · {c?.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Overdue */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.overdueTitle")}</CardTitle>
              <CardDescription>{t("dashboard.overdueSub")}</CardDescription>
            </div>
            <button
              type="button"
              onClick={soon(t("nav.customers"))}
              className="shrink-0 text-sm font-medium text-primary hover:underline"
            >
              {t("common.viewAll")}
            </button>
          </CardHeader>
          <CardContent className="pb-2">
            <ul className="divide-y border-t">
              {d.overdue.map((a) => (
                <li key={a.customer.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{a.customer.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.customer.city} · {a.customer.creditDays}-day credit
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tnum text-sm font-medium">{formatINR(a.balance)}</p>
                    <p
                      className={cn(
                        "tnum text-xs font-medium",
                        a.overdueDays > 20 ? "text-danger-strong" : "text-warning-strong",
                      )}
                    >
                      {a.overdueDays} days overdue
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </section>

      {/* Latest trips */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t("dashboard.liveTrips")}</CardTitle>
            <CardDescription>{d.today.count} trips today</CardDescription>
          </div>
          <button
            type="button"
            onClick={soon(t("nav.trips"))}
            className="shrink-0 text-sm font-medium text-primary hover:underline"
          >
            View all trips
          </button>
        </CardHeader>
        <CardContent className="pb-2">
          {/* phone: compact list */}
          <div className="divide-y border-t md:hidden">
            {d.latest.slice(0, 5).map((trip) => (
              <TripRow key={trip.id} trip={trip} />
            ))}
          </div>
          {/* desktop: table */}
          <table className="hidden w-full border-t text-sm md:table">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Time</th>
                <th className="py-2 pr-3 font-medium">Challan</th>
                <th className="py-2 pr-3 font-medium">Vehicle</th>
                <th className="py-2 pr-3 font-medium">Customer</th>
                <th className="py-2 pr-3 font-medium">Material</th>
                <th className="py-2 pr-3 text-right font-medium">Amount</th>
                <th className="py-2 pr-3 font-medium">Payment</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y border-t">
              {d.latest.map((trip) => (
                <tr key={trip.id} className="hover:bg-muted/60">
                  <td className="tnum py-2.5 pr-3 whitespace-nowrap text-muted-foreground">
                    {formatTime(trip.createdAt, lang)}
                  </td>
                  <td className="tnum py-2.5 pr-3 whitespace-nowrap">{trip.challanNo}</td>
                  <td className="py-2.5 pr-3 font-medium whitespace-nowrap">{vehicle(trip.vehicleId)?.number}</td>
                  <td className="max-w-[200px] truncate py-2.5 pr-3">{customer(trip.customerId)?.name}</td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    {trip.lines
                      .map((l) => `${t(`materials.${material(l.materialId)?.key}`)} · ${formatNum(l.qty)} ${l.unit}`)
                      .join(", ")}
                  </td>
                  <td className="tnum py-2.5 pr-3 text-right font-medium whitespace-nowrap">{formatINR(trip.total)}</td>
                  <td className="py-2.5 pr-3">
                    <PaymentChip mode={trip.paymentMode} />
                  </td>
                  <td className="py-2.5">
                    <StatusPill status={trip.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Button variant="outline" size="lg" className="sm:hidden" onClick={soon(t("nav.dayClosing"))}>
        <CalendarCheck2 />
        {t("dashboard.dayClosing")}
      </Button>
    </div>
  );
}

function OperatorHome() {
  const t = useT();
  const plant = useApp((s) => s.ui.plant);
  const d = useDashboard(plant);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-4 md:px-6 md:py-6">
      <PageHeader title={t("dashboard.operatorTitle")} />
      <button
        type="button"
        onClick={() => toast(t("nav.newTrip"), { description: t("common.comingSoon") })}
        className="flex h-16 items-center gap-3 rounded-lg bg-primary px-4 text-left text-primary-foreground hover:bg-[#a8380a]"
      >
        <Plus className="size-6" strokeWidth={2.5} />
        <span className="flex-1">
          <span className="block text-base font-semibold">{t("dashboard.startNewTrip")}</span>
          <span className="block text-xs text-white/85">{t("dashboard.startNewTripSub")}</span>
        </span>
        <ChevronRight className="size-5" />
      </button>
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t("dashboard.myTrips")} value={d.today.count} format="int" />
        <Stat label={t("dashboard.brassSold")} value={d.today.brass} format="qty" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("dashboard.liveTrips")}</CardTitle>
        </CardHeader>
        <CardContent className="pb-2">
          <div className="divide-y border-t">
            {d.latest.map((trip) => (
              <TripRow key={trip.id} trip={trip} hideMoney />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
