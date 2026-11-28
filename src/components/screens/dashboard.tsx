"use client";
import { AlertTriangle, CalendarCheck2, CheckCircle2, ChevronRight, Plus } from "lucide-react";
import dynamic from "next/dynamic";
import type * as React from "react";
import { toast } from "sonner";
import { PaymentChip, StatusPill, TripRow } from "@/components/trip-bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card";
import { useCountUp } from "@/hooks/use-count-up";
import { formatDateLong, formatINR, formatInt, formatNum, formatTime } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { useDashboard, useLookups, useRoyaltyBalance } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

const DashboardChart = dynamic(() => import("./dashboard-chart"), {
  ssr: false,
  loading: () => <div className="h-52 w-full md:h-60" />,
});

type Fmt = "int" | "inr" | "qty";
function fmt(n: number, f: Fmt) {
  if (f === "inr") return formatINR(n);
  if (f === "qty") return formatNum(Math.round(n * 100) / 100);
  return formatInt(n);
}

function pctChange(now: number, prev: number) {
  if (!prev) return null;
  return Math.round(((now - prev) / prev) * 100);
}

function Stat({
  label,
  value,
  format,
  prev,
  sub,
}: {
  label: string;
  value: number;
  format: Fmt;
  prev?: number;
  sub?: string;
}) {
  const v = useCountUp(value, 600);
  const pct = prev !== undefined ? pctChange(value, prev) : null;
  return (
    <div className="flex min-w-0 flex-col rounded-3xl bg-surface p-4 md:p-5">
      <span className="truncate text-[15px] font-semibold text-body">{label}</span>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className="tnum truncate text-[26px] leading-tight font-bold tracking-[-0.02em] md:text-[30px]">
          {fmt(v, format)}
        </span>
        {pct !== null && (
          <span className={cn("tnum text-sm font-semibold", pct >= 0 ? "text-success" : "text-destructive")}>
            {pct >= 0 ? "+" : "−"}
            {Math.abs(pct)}%
          </span>
        )}
      </div>
      <span className="mt-0.5 truncate text-sm text-muted-foreground">{pct !== null ? "vs yesterday" : sub}</span>
    </div>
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
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <span className={cn("flex items-center gap-2.5 text-[15px]", strong ? "font-bold" : "text-body")}>
        {dot && <span className={cn("size-2.5 rounded-full", dot)} />}
        {label}
      </span>
      <span className={cn("tnum", strong ? "text-lg font-bold" : "text-[15px] font-semibold")}>
        {negative ? `− ${formatINR(value)}` : formatINR(value)}
      </span>
    </div>
  );
}

function LinkButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-0.5 text-[15px] font-semibold text-primary hover:text-primary-hover"
    >
      {children}
      <ChevronRight className="size-4" />
    </button>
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
        <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em] md:text-[34px]">{title}</h1>
        <p className="mt-1 text-base text-body">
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
    <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-6 md:gap-6 md:px-8 md:py-8">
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
        <div className="flex items-center gap-3 rounded-2xl bg-warning-soft px-4 py-3.5">
          <AlertTriangle className="size-5 shrink-0 text-warning" />
          <p className="flex-1 text-[15px] leading-snug">
            <span className="font-semibold">Royalty balance is low.</span>{" "}
            <span className="text-body">
              {formatNum(royalty.balance)} brass left of {formatNum(royalty.bought)} bought.
            </span>
          </p>
          <LinkButton onClick={soon(t("nav.royalty"))}>View</LinkButton>
        </div>
      )}

      {/* Key numbers */}
      <section className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <Stat label={t("dashboard.tripsToday")} value={d.today.count} format="int" prev={d.yesterday.count} />
        <Stat label={t("dashboard.brassSold")} value={d.today.brass} format="qty" prev={d.yesterday.brass} />
        <Stat label="Sales today" value={d.today.sales} format="inr" prev={d.yesterday.sales} />
        <Stat
          label={t("dashboard.totalUdhari")}
          value={d.totalUdhari}
          format="inr"
          sub={`${d.owingCount} customers owe`}
        />
      </section>

      <section className="grid gap-5 md:gap-6 lg:grid-cols-5">
        {/* Today's money */}
        <Card className="lg:order-2 lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Today's money</CardTitle>
              <CardDescription>Cash, UPI and credit for the day</CardDescription>
            </div>
          </CardHeader>
          <Panel className="divide-y">
            <MoneyRow label="Cash received" value={d.today.cash + d.duesCash} dot="bg-success" />
            <MoneyRow label="UPI received" value={d.today.upi + d.duesUpi} dot="bg-info" />
            <MoneyRow label="Given on credit" value={d.today.credit} dot="bg-warning" />
          </Panel>
          <Panel className="mt-3 divide-y">
            <MoneyRow label="Opening cash" value={d.openingCash} />
            <MoneyRow label="Expenses" value={d.todayExpenses} negative />
            <MoneyRow label={t("dashboard.cashInHand")} value={d.cashInHand} strong />
          </Panel>
        </Card>

        {/* 7 day chart */}
        <Card className="lg:order-1 lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.chartTitle")}</CardTitle>
              <CardDescription className="tnum">Total {formatINR(weekTotal)} this week</CardDescription>
            </div>
          </CardHeader>
          <Panel className="px-2 pt-4 pb-2 md:px-4">
            <DashboardChart data={d.days} />
          </Panel>
        </Card>
      </section>

      <section className="grid items-start gap-5 md:gap-6 lg:grid-cols-2">
        {/* Attention */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.attentionTitle")}</CardTitle>
              <CardDescription>{t("dashboard.attentionSub")}</CardDescription>
            </div>
            {d.attention.length > 0 && (
              <span className="tnum grid size-8 shrink-0 place-items-center rounded-xl bg-card text-[15px] font-bold">
                {d.attention.length}
              </span>
            )}
          </CardHeader>
          <Panel>
            {d.attention.length === 0 ? (
              <p className="flex items-center gap-2 p-4 text-[15px] text-body">
                <CheckCircle2 className="size-5 text-success" />
                {t("dashboard.noAttention")}
              </p>
            ) : (
              <ul className="divide-y">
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
                        className="flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left hover:bg-surface/60"
                      >
                        <span className="flex items-center gap-2">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <span className="tnum truncate text-sm text-muted-foreground">{a.trip.challanNo}</span>
                          <span className="tnum ml-auto shrink-0 text-sm text-muted-foreground">
                            {formatTime(a.at, lang)}
                          </span>
                        </span>
                        <span className="block truncate text-[15px] font-semibold">
                          {v?.number} · {c?.name}
                        </span>
                        <span className="block truncate text-sm text-body">{detail}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </Card>

        {/* Overdue */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("dashboard.overdueTitle")}</CardTitle>
              <CardDescription>{t("dashboard.overdueSub")}</CardDescription>
            </div>
            <LinkButton onClick={soon(t("nav.customers"))}>{t("common.viewAll")}</LinkButton>
          </CardHeader>
          <Panel>
            <ul className="divide-y">
              {d.overdue.map((a) => (
                <li key={a.customer.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{a.customer.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {a.customer.city} · {a.customer.creditDays}-day credit
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tnum text-[15px] font-bold">{formatINR(a.balance)}</p>
                    <p
                      className={cn(
                        "tnum text-sm font-semibold",
                        a.overdueDays > 20 ? "text-destructive" : "text-warning-strong",
                      )}
                    >
                      {a.overdueDays} days overdue
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </Card>
      </section>

      {/* Latest trips */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t("dashboard.liveTrips")}</CardTitle>
            <CardDescription>{d.today.count} trips today</CardDescription>
          </div>
          <LinkButton onClick={soon(t("nav.trips"))}>View all</LinkButton>
        </CardHeader>
        <Panel>
          {/* phone: compact list */}
          <div className="divide-y md:hidden">
            {d.latest.slice(0, 5).map((trip) => (
              <TripRow key={trip.id} trip={trip} />
            ))}
          </div>
          {/* desktop: table */}
          <table className="hidden w-full text-[15px] md:table">
            <thead>
              <tr className="border-b text-left text-sm text-muted-foreground">
                <th className="py-3 pr-3 pl-4 font-semibold">Time</th>
                <th className="py-3 pr-3 font-semibold">Challan</th>
                <th className="py-3 pr-3 font-semibold">Vehicle</th>
                <th className="py-3 pr-3 font-semibold">Customer</th>
                <th className="py-3 pr-3 font-semibold">Material</th>
                <th className="py-3 pr-3 text-right font-semibold">Amount</th>
                <th className="py-3 pr-3 font-semibold">Payment</th>
                <th className="py-3 pr-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.latest.map((trip) => (
                <tr key={trip.id} className="hover:bg-surface/60">
                  <td className="tnum py-3 pr-3 pl-4 whitespace-nowrap text-muted-foreground">
                    {formatTime(trip.createdAt, lang)}
                  </td>
                  <td className="tnum py-3 pr-3 whitespace-nowrap text-body">{trip.challanNo}</td>
                  <td className="py-3 pr-3 font-semibold whitespace-nowrap">{vehicle(trip.vehicleId)?.number}</td>
                  <td className="max-w-[200px] truncate py-3 pr-3">{customer(trip.customerId)?.name}</td>
                  <td className="py-3 pr-3 whitespace-nowrap text-body">
                    {trip.lines
                      .map((l) => `${t(`materials.${material(l.materialId)?.key}`)} · ${formatNum(l.qty)} ${l.unit}`)
                      .join(", ")}
                  </td>
                  <td className="tnum py-3 pr-3 text-right font-bold whitespace-nowrap">{formatINR(trip.total)}</td>
                  <td className="py-3 pr-3">
                    <PaymentChip mode={trip.paymentMode} />
                  </td>
                  <td className="py-3 pr-4">
                    <StatusPill status={trip.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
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
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6 md:px-8 md:py-8">
      <PageHeader title={t("dashboard.operatorTitle")} />
      <Button size="xl" onClick={() => toast(t("nav.newTrip"), { description: t("common.comingSoon") })}>
        <Plus className="size-5" strokeWidth={2.5} />
        {t("dashboard.startNewTrip")}
      </Button>
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t("dashboard.myTrips")} value={d.today.count} format="int" prev={d.yesterday.count} />
        <Stat label={t("dashboard.brassSold")} value={d.today.brass} format="qty" prev={d.yesterday.brass} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("dashboard.liveTrips")}</CardTitle>
        </CardHeader>
        <Panel className="divide-y">
          {d.latest.map((trip) => (
            <TripRow key={trip.id} trip={trip} hideMoney />
          ))}
        </Panel>
      </Card>
    </div>
  );
}
