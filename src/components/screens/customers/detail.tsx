"use client";
import {
  ArrowLeftIcon,
  HandCoinsIcon,
  MapPinIcon,
  PhoneIcon,
  WarningIcon,
  WhatsappLogoIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page, Segmented, TableHead } from "@/components/page-bits";
import { TripRow } from "@/components/trip-bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card";
import { DAY_MS, isActive, startOfDay } from "@/lib/calc";
import { formatDate, formatINR, formatINRShort, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { customerLedger, type LedgerRow, overdueAmount } from "@/lib/ledgers";
import { useAccounts, useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { LimitBar, limitTone, OverdueText, TYPE_LABEL } from "./bits";
import { ReceivePaymentDialog } from "./receive-payment";

type Tab = "statement" | "trips" | "payments" | "rates";

export function CustomerDetailScreen() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("id");
  const accounts = useAccounts();
  const trips = useApp((s) => s.trips);
  const payments = useApp((s) => s.payments);
  const role = useApp((s) => s.ui.role);
  const { material } = useLookups();
  const [tab, setTab] = useState<Tab>("statement");
  const [payOpen, setPayOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const acc = accounts.find((a) => a.customer.id === id);
  const c = acc?.customer;
  const ledger = useMemo(() => (c ? customerLedger(c, trips, payments) : []), [c, trips, payments]);
  const myTrips = useMemo(
    () =>
      c
        ? trips
            .filter((x) => x.customerId === c.id && isActive(x))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [c, trips],
  );
  const myPayments = useMemo(
    () =>
      c ? payments.filter((p) => p.customerId === c.id).sort((a, b) => b.date.localeCompare(a.date)) : [],
    [c, payments],
  );
  const due = useMemo(() => (c ? overdueAmount(c, trips, payments) : 0), [c, trips, payments]);

  if (!acc || !c) {
    return (
      <Page>
        <EmptyState>
          Customer not found.{" "}
          <Link href="/customers/" className="font-semibold text-primary">
            Back to customers
          </Link>
        </EmptyState>
      </Page>
    );
  }

  const weekAgo = startOfDay(new Date()).getTime() - 6 * DAY_MS;
  const weekTrips = myTrips.filter((x) => new Date(x.createdAt).getTime() >= weekAgo);
  const weekBilled = weekTrips.reduce((s, x) => s + x.total, 0);
  const tone = limitTone(acc.limitUsedPct);
  const isOwner = role === "owner";

  const shareStatement = () => {
    setSending(true);
    setTimeout(() => {
      setSending(false);
      toast.success(`Statement sent to ${c.name} on WhatsApp`, { description: c.phone });
    }, 1000);
  };

  return (
    <Page>
      <div>
        <Link
          href="/customers/"
          className="-ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg px-1 text-[15px] font-semibold text-body hover:text-foreground"
        >
          <ArrowLeftIcon weight="bold" className="size-4" />
          {t("nav.customers")}
        </Link>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em] md:text-[34px]">
              {c.name}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-base text-body">
              <span>{TYPE_LABEL[c.type]}</span>·<span>{c.city}</span>·
              <a href={`tel:${c.phone.replace(/\s/g, "")}`} className="tnum hover:text-foreground">
                {c.phone}
              </a>
              {c.gstin && (
                <>
                  · <span className="tnum text-sm text-muted-foreground">GSTIN {c.gstin}</span>
                </>
              )}
            </p>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Button asChild variant="outline" className="">
              <a href={`tel:${c.phone.replace(/\s/g, "")}`}>
                <PhoneIcon className="size-5" />
                Call
              </a>
            </Button>
            <Button variant="outline" className="" onClick={shareStatement} disabled={sending}>
              <WhatsappLogoIcon weight="fill" className="size-5 text-[#25d366]" />
              {sending ? "Sending…" : "Send statement"}
            </Button>
            {isOwner && (
              <Button className="order-first col-span-2 sm:order-none" onClick={() => setPayOpen(true)}>
                <HandCoinsIcon weight="bold" className="size-5" />
                Receive payment
              </Button>
            )}
          </div>
        </div>
      </div>

      {acc.overLimit && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#f6c9c9] bg-danger-soft px-4 py-3.5">
          <WarningIcon weight="fill" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <p className="text-[15px] leading-snug">
            <span className="font-semibold text-danger-strong">
              Over credit limit by {formatINR(acc.balance - c.creditLimit)}.
            </span>{" "}
            <span className="text-body">New trips on credit will ask the operator to confirm.</span>
          </p>
        </div>
      )}

      {/* Account summary */}
      <Card>
        <div className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="px-5 py-4">
            <p className="text-[15px] font-semibold text-body">Balance due</p>
            <p className="tnum mt-1 text-[30px] leading-tight font-bold tracking-[-0.02em]">
              {acc.balance >= 0 ? formatINR(acc.balance) : `${formatINR(-acc.balance)} adv.`}
            </p>
            <p className="mt-0.5 text-sm">
              {acc.overdueDays > 0 ? (
                <>
                  <OverdueText days={acc.overdueDays} />
                  <span className="tnum text-muted-foreground"> · {formatINR(due)} past due</span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  {acc.balance > 0 ? `Within ${c.creditDays} credit days` : "Nothing due"}
                </span>
              )}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-[15px] font-semibold text-body">Credit limit</p>
            {c.creditLimit > 0 ? (
              <>
                <p className="tnum mt-1 text-[30px] leading-tight font-bold tracking-[-0.02em]">
                  <span className={cn(tone === "danger" && "text-destructive")}>
                    {Math.round(acc.limitUsedPct)}%
                  </span>
                  <span className="text-lg font-semibold text-muted-foreground"> used</span>
                </p>
                <div className="mt-2">
                  <LimitBar balance={acc.balance} limit={c.creditLimit} pct={acc.limitUsedPct} compact />
                </div>
                <p className="tnum mt-1.5 text-sm text-muted-foreground">
                  {formatINRShort(Math.max(0, acc.balance))} of {formatINRShort(c.creditLimit)} ·{" "}
                  {c.creditDays}-day credit
                </p>
              </>
            ) : (
              <>
                <p className="mt-1 text-[22px] leading-tight font-bold">Cash only</p>
                <p className="mt-1 text-sm text-muted-foreground">No credit given to this customer</p>
              </>
            )}
          </div>
          <div className="px-5 py-4">
            <p className="text-[15px] font-semibold text-body">Last 7 days</p>
            <p className="tnum mt-1 text-[30px] leading-tight font-bold tracking-[-0.02em]">
              {formatINR(weekBilled)}
            </p>
            <p className="tnum mt-0.5 text-sm text-muted-foreground">
              {weekTrips.length} trips ·{" "}
              {myPayments.length ? `last paid ${formatDate(myPayments[0].date, "en")}` : "no payment yet"}
            </p>
          </div>
        </div>
      </Card>

      <Segmented
        value={tab}
        onChange={setTab}
        className="w-full md:w-auto"
        options={[
          { value: "statement", label: "Statement" },
          { value: "trips", label: `Trips ${myTrips.length}` },
          { value: "payments", label: "Payments" },
          { value: "rates", label: "Rates" },
        ]}
      />

      {tab === "statement" && <Statement rows={ledger} />}

      {tab === "trips" && (
        <Card>
          {myTrips.length === 0 ? (
            <EmptyState>No trips in the last 7 days.</EmptyState>
          ) : (
            <ul className="divide-y">
              {myTrips.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    onClick={() => router.push(`/trips/?trip=${x.id}`)}
                    className="w-full text-left hover:bg-surface"
                  >
                    <TripRow trip={x} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === "payments" && (
        <Card>
          {myPayments.length === 0 ? (
            <EmptyState>No payments received yet.</EmptyState>
          ) : (
            <ul className="divide-y">
              {myPayments.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="tnum text-[15px] font-semibold">
                      {formatDate(p.date, "en", { weekday: "short" })}, {formatTime(p.date, "en")}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {p.reference ?? (p.mode === "cash" ? "Cash at plant" : "—")}
                      {p.isAdvance && " · advance"}
                    </p>
                  </div>
                  <Badge variant={p.mode === "cash" ? "success" : p.mode === "upi" ? "info" : "muted"} dot>
                    {t(`payment.${p.mode}`)}
                  </Badge>
                  <span className="tnum w-28 shrink-0 text-right text-[15px] font-bold">
                    {formatINR(p.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === "rates" && (
        <div className="grid items-start gap-5 md:gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Agreed rates</CardTitle>
                <CardDescription>Filled in automatically on new trips</CardDescription>
              </div>
            </CardHeader>
            <Panel>
              {c.rates.length === 0 ? (
                <EmptyState>Uses the standard rate list.</EmptyState>
              ) : (
                <ul className="divide-y">
                  {[...c.rates]
                    .sort((a, b) => a.materialId.localeCompare(b.materialId))
                    .map((r) => {
                      const site = c.sites.find((s) => s.id === r.siteId);
                      const m = material(r.materialId);
                      return (
                        <li
                          key={`${r.materialId}-${r.siteId ?? ""}`}
                          className="flex items-center gap-3 px-5 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-[15px] font-semibold">{t(`materials.${m?.key}`)}</p>
                            <p className="truncate text-sm text-muted-foreground">
                              {site ? site.name : "All sites"} · since {formatDate(r.effectiveFrom, "en")}
                            </p>
                          </div>
                          <span className="tnum shrink-0 text-[15px] font-bold">
                            {formatINR(r.rate)}
                            <span className="font-normal text-muted-foreground">
                              {r.unit === "brass" ? t("units.perBrass") : t("units.perTon")}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                </ul>
              )}
            </Panel>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Sites</CardTitle>
                <CardDescription>Where trucks deliver for this customer</CardDescription>
              </div>
            </CardHeader>
            <Panel>
              {c.sites.length === 0 ? (
                <EmptyState>Picks up from the plant.</EmptyState>
              ) : (
                <ul className="divide-y">
                  {c.sites.map((s) => (
                    <li key={s.id} className="flex items-start gap-3 px-5 py-3">
                      <MapPinIcon weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-semibold">{s.name}</p>
                        <p className="truncate text-sm text-muted-foreground">{s.address}</p>
                      </div>
                      <div className="shrink-0 text-right text-sm">
                        <p className="tnum font-semibold">{formatNum(s.distanceKm)} km</p>
                        <p className="tnum text-muted-foreground">
                          {s.freightMode === "separate"
                            ? `Freight ${formatINR(s.freightAmount)}`
                            : "Freight in rate"}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </Card>
        </div>
      )}

      <ReceivePaymentDialog
        customer={c}
        balance={acc.balance}
        overdueAmount={due}
        open={payOpen}
        onOpenChange={setPayOpen}
      />
    </Page>
  );
}

function particulars(
  r: LedgerRow,
  t: (k: string) => string,
  materialKey: (id: string) => string | undefined,
) {
  if (r.kind === "opening") return { title: "Opening balance", sub: "Carried from earlier" };
  if (r.kind === "payment" && r.payment)
    return {
      title: `Payment · ${t(`payment.${r.payment.mode}`)}`,
      sub: r.payment.reference ?? "Cash at plant",
    };
  const x = r.trip!;
  const items = x.lines
    .map((l) => `${t(`materials.${materialKey(l.materialId)}`)} ${formatNum(l.qty)} ${t(`units.${l.unit}`)}`)
    .join(" + ");
  const paidNote =
    r.credit > 0
      ? ` · paid ${formatINR(r.credit)} ${x.paymentMode === "partial" ? "part" : t(`payment.${x.paymentMode}`)}`
      : "";
  return { title: x.challanNo, sub: `${items}${paidNote}` };
}

function Statement({ rows }: { rows: LedgerRow[] }) {
  const t = useT();
  const { material } = useLookups();
  const mk = (id: string) => material(id)?.key;
  const totalDr = rows.reduce((s, r) => s + r.debit, 0);
  const totalCr = rows.reduce((s, r) => s + r.credit, 0);
  const closing = rows.length ? rows[rows.length - 1].balance : 0;
  const newestFirst = [...rows].reverse();

  return (
    <Card>
      {/* phone: newest first, balance under each row */}
      <ul className="divide-y md:hidden">
        {newestFirst.map((r) => {
          const p = particulars(r, t, mk);
          return (
            <li key={r.id} className="flex items-start gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="tnum truncate text-[15px] font-semibold">{p.title}</p>
                <p className="truncate text-sm text-muted-foreground">{p.sub}</p>
                <p className="tnum text-xs text-muted-foreground">{formatDate(r.date, "en")}</p>
              </div>
              <div className="shrink-0 text-right">
                {r.debit > 0 && <p className="tnum text-[15px] font-semibold">{formatINR(r.debit)}</p>}
                {r.credit > 0 && (
                  <p className="tnum text-[15px] font-semibold text-success-strong">
                    − {formatINR(r.credit)}
                  </p>
                )}
                <p className="tnum text-xs text-muted-foreground">Bal {formatINR(r.balance)}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {/* desktop: classic ledger */}
      <table className="hidden w-full text-[15px] md:table">
        <TableHead>
          <th>Date</th>
          <th>Particulars</th>
          <th className="text-right">Debit</th>
          <th className="text-right">Credit</th>
          <th className="text-right">Balance</th>
        </TableHead>
        <tbody className="divide-y">
          {rows.map((r) => {
            const p = particulars(r, t, mk);
            return (
              <tr key={r.id}>
                <td className="tnum py-3 pr-3 pl-5 align-top whitespace-nowrap text-muted-foreground">
                  {formatDate(r.date, "en")}
                </td>
                <td className="py-3 pr-3">
                  <span className="tnum block font-semibold">{p.title}</span>
                  <span className="block text-sm text-muted-foreground">{p.sub}</span>
                </td>
                <td className="tnum py-3 pr-3 text-right align-top whitespace-nowrap">
                  {r.debit > 0 ? formatINR(r.debit) : ""}
                </td>
                <td className="tnum py-3 pr-3 text-right align-top whitespace-nowrap text-success-strong">
                  {r.credit > 0 ? formatINR(r.credit) : ""}
                </td>
                <td className="tnum py-3 pr-5 text-right align-top font-semibold whitespace-nowrap">
                  {formatINR(r.balance)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t bg-primary-soft text-[15px] font-bold">
            <td className="py-3.5 pr-3 pl-5" colSpan={2}>
              Closing balance
            </td>
            <td className="tnum py-3.5 pr-3 text-right">{formatINR(totalDr)}</td>
            <td className="tnum py-3.5 pr-3 text-right">{formatINR(totalCr)}</td>
            <td className="tnum py-3.5 pr-5 text-right text-lg">{formatINR(closing)}</td>
          </tr>
        </tfoot>
      </table>
      <div className="flex items-center justify-between border-t bg-primary-soft px-5 py-3.5 md:hidden">
        <span className="text-[15px] font-bold">Closing balance</span>
        <span className="tnum text-lg font-bold">{formatINR(closing)}</span>
      </div>
    </Card>
  );
}
