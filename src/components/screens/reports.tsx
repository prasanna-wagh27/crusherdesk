"use client";
import {
  ChartLineUpIcon,
  CoinsIcon,
  CubeIcon,
  DownloadSimpleIcon,
  HandCoinsIcon,
  type Icon,
  ReceiptIcon,
  TruckIcon,
  UserIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChipFilter,
  EmptyState,
  Page,
  PageHeader,
  Segmented,
  StatTile,
  TableHead,
} from "@/components/page-bits";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card";
import {
  DAY_MS,
  isActive,
  isSameDay,
  lineBrass,
  matchPlant,
  startOfDay,
  tripBrass,
  tripCashIn,
  tripCredit,
  tripPaid,
  tripUpiIn,
} from "@/lib/calc";
import { formatDate, formatINR, formatInt, formatNum } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { AGE_BUCKETS, ageing } from "@/lib/ledgers";
import { useApp } from "@/lib/store";
import type { ExpenseCategory } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EXPENSE, OwnerOnly } from "./cashbook";

type ReportId = "sales" | "materials" | "customers" | "dues" | "expenses";
type Range = "today" | "yesterday" | "week";
type Fmt = "text" | "inr" | "num" | "int" | "share";

interface Col {
  key: string;
  label: string;
  fmt: Fmt;
  /** hidden on the phone list */
  wide?: boolean;
  /** only used for the phone list line, not the table or CSV */
  phoneOnly?: boolean;
}
type Row = Record<string, string | number | undefined> & { id: string };

interface Report {
  title: string;
  desc: string;
  tiles: { label: string; value: string; sub?: string; icon?: Icon; tone?: "danger" | "warning" }[];
  cols: Col[];
  rows: Row[];
  total?: Row;
  /** phone list: main figure on the right and the two small figures under the name */
  phone: { value: string; sub: string[] };
}

const RANGE_LABEL: Record<Range, string> = { today: "Today", yesterday: "Yesterday", week: "Last 7 days" };

function fmtCell(v: string | number | undefined, fmt: Fmt) {
  if (v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (fmt === "inr") return v === 0 ? "—" : formatINR(v);
  if (fmt === "num") return v === 0 ? "—" : formatNum(v);
  if (fmt === "int") return formatInt(v);
  if (fmt === "share") return `${Math.round(v)}%`;
  return String(v);
}

function csvCell(v: string | number | undefined) {
  if (v === undefined) return "";
  const s = typeof v === "number" ? String(Math.round(v * 100) / 100) : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function ReportsScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "owner" ? <Reports /> : <OwnerOnly />;
}

function Reports() {
  const t = useT();
  const plant = useApp((s) => s.ui.plant);
  const trips = useApp((s) => s.trips);
  const payments = useApp((s) => s.payments);
  const expenses = useApp((s) => s.expenses);
  const materials = useApp((s) => s.materials);
  const customers = useApp((s) => s.customers);
  const [id, setId] = useState<ReportId>("sales");
  const [range, setRange] = useState<Range>("week");

  const report = useMemo<Report>(() => {
    const now = new Date();
    const today0 = startOfDay(now).getTime();
    const from = range === "today" ? today0 : range === "yesterday" ? today0 - DAY_MS : today0 - 6 * DAY_MS;
    const to = range === "yesterday" ? today0 : today0 + DAY_MS;
    const inRange = (d: string) => {
      const x = new Date(d).getTime();
      return x >= from && x < to;
    };
    const list = trips.filter((x) => isActive(x) && matchPlant(x.plantId, plant) && inRange(x.createdAt));
    const sales = list.reduce((s, x) => s + x.total, 0);
    const brass = list.reduce((s, x) => s + tripBrass(x, materials), 0);
    const matName = (mid: string) => {
      const m = materials.find((x) => x.id === mid);
      return m ? t(`materials.${m.key}`) : mid;
    };

    if (id === "sales") {
      const days = Math.round((to - from) / DAY_MS);
      const rows: Row[] = Array.from({ length: days }, (_, i) => {
        const d = new Date(to - (i + 1) * DAY_MS);
        const dayTrips = list.filter((x) => isSameDay(x.createdAt, d));
        return {
          id: d.toISOString(),
          date: isSameDay(d, now)
            ? t("Today, {date}", { date: formatDate(d, "en") })
            : formatDate(d, "en", { weekday: "short" }),
          trips: dayTrips.length,
          brass: dayTrips.reduce((s, x) => s + tripBrass(x, materials), 0),
          sales: dayTrips.reduce((s, x) => s + x.total, 0),
          cash: dayTrips.reduce((s, x) => s + tripCashIn(x), 0),
          upi: dayTrips.reduce((s, x) => s + tripUpiIn(x), 0),
          credit: dayTrips.reduce((s, x) => s + tripCredit(x), 0),
        };
      });
      const sum = (k: string) => rows.reduce((s, r) => s + (r[k] as number), 0);
      const collected = sum("cash") + sum("upi");
      return {
        title: t("Day-wise sales"),
        desc: t("Every challan made, by the day it was made"),
        tiles: [
          {
            label: t("Sales"),
            value: formatINR(sales),
            sub: t("{v1} trips", { v1: list.length }),
            icon: ChartLineUpIcon,
          },
          { label: t("Brass sold"), value: formatNum(brass), sub: t("All materials"), icon: CubeIcon },
          {
            label: t("Collected"),
            value: formatINR(collected),
            sub: sales ? t("{pct}% of sales", { pct: Math.round((collected / sales) * 100) }) : undefined,
            icon: CoinsIcon,
          },
          {
            label: t("Given on credit"),
            value: formatINR(sum("credit")),
            sub: t("Added to udhari"),
            icon: HandCoinsIcon,
          },
        ],
        cols: [
          { key: "date", label: t("Date"), fmt: "text" },
          { key: "trips", label: t("Trips"), fmt: "int" },
          { key: "brass", label: t("Brass"), fmt: "num" },
          { key: "sales", label: t("Sales"), fmt: "inr" },
          { key: "cash", label: t("Cash"), fmt: "inr", wide: true },
          { key: "upi", label: t("UPI"), fmt: "inr", wide: true },
          { key: "credit", label: t("Credit"), fmt: "inr", wide: true },
        ],
        rows,
        total:
          rows.length > 1
            ? {
                id: "total",
                date: t("Total"),
                trips: sum("trips"),
                brass: sum("brass"),
                sales,
                cash: sum("cash"),
                upi: sum("upi"),
                credit: sum("credit"),
              }
            : undefined,
        phone: { value: "sales", sub: ["trips", "brass"] },
      };
    }

    if (id === "materials") {
      const m = new Map<string, { trips: Set<string>; brass: number; sales: number }>();
      for (const x of list)
        for (const l of x.lines) {
          const e = m.get(l.materialId) ?? { trips: new Set(), brass: 0, sales: 0 };
          e.trips.add(x.id);
          e.brass += lineBrass(
            l,
            materials.find((mm) => mm.id === l.materialId),
          );
          e.sales += l.amount;
          m.set(l.materialId, e);
        }
      const lineSales = [...m.values()].reduce((s, e) => s + e.sales, 0);
      const rows: Row[] = [...m.entries()]
        .sort((a, b) => b[1].sales - a[1].sales)
        .map(([mid, e]) => ({
          id: mid,
          material: matName(mid),
          trips: e.trips.size,
          brass: e.brass,
          rate: e.brass ? e.sales / e.brass : 0,
          sales: e.sales,
          share: lineSales ? (e.sales / lineSales) * 100 : 0,
        }));
      const top = rows[0];
      return {
        title: t("Material-wise sales"),
        desc: t("Material value only, before freight, GST and royalty"),
        tiles: [
          {
            label: t("Top seller"),
            value: top ? String(top.material) : "—",
            sub: top ? t("{pct}% of sales", { pct: Math.round(top.share as number) }) : undefined,
            icon: CubeIcon,
          },
          {
            label: t("Brass sold"),
            value: formatNum(brass),
            sub: t("{v1} materials", { v1: rows.length }),
            icon: TruckIcon,
          },
          {
            label: t("Average rate"),
            value: brass ? formatINR(lineSales / brass) : "—",
            sub: t("Per brass, all materials"),
            icon: ChartLineUpIcon,
          },
        ],
        cols: [
          { key: "material", label: t("Material"), fmt: "text" },
          { key: "trips", label: t("Trips"), fmt: "int", wide: true },
          { key: "brass", label: t("Brass"), fmt: "num" },
          { key: "rate", label: t("Avg rate / brass"), fmt: "inr", wide: true },
          { key: "sales", label: t("Sales"), fmt: "inr" },
          { key: "share", label: t("Share"), fmt: "share" },
        ],
        rows,
        total:
          rows.length > 1
            ? {
                id: "total",
                material: t("Total"),
                trips: list.length,
                brass,
                rate: brass ? lineSales / brass : 0,
                sales: lineSales,
                share: 100,
              }
            : undefined,
        phone: { value: "sales", sub: ["brass", "share"] },
      };
    }

    if (id === "customers") {
      const m = new Map<string, Row>();
      for (const x of list) {
        const r = m.get(x.customerId) ?? {
          id: x.customerId,
          customer: customers.find((c) => c.id === x.customerId)?.name ?? "",
          trips: 0,
          brass: 0,
          sales: 0,
          paid: 0,
          credit: 0,
        };
        (r.trips as number)++;
        r.brass = (r.brass as number) + tripBrass(x, materials);
        r.sales = (r.sales as number) + x.total;
        r.paid = (r.paid as number) + tripPaid(x);
        r.credit = (r.credit as number) + tripCredit(x);
        m.set(x.customerId, r);
      }
      const rows = [...m.values()].sort((a, b) => (b.sales as number) - (a.sales as number));
      const credit = rows.reduce((s, r) => s + (r.credit as number), 0);
      const top = rows[0];
      return {
        title: t("Customer-wise sales"),
        desc: t("Who bought what in this period"),
        tiles: [
          {
            label: t("Customers served"),
            value: formatInt(rows.length),
            sub: t("{v1} trips", { v1: list.length }),
            icon: UserIcon,
          },
          {
            label: t("Top customer"),
            value: top ? formatINR(top.sales as number) : "—",
            sub: top ? String(top.customer) : undefined,
            icon: ChartLineUpIcon,
          },
          {
            label: t("Given on credit"),
            value: formatINR(credit),
            sub: sales ? t("{pct}% of sales", { pct: Math.round((credit / sales) * 100) }) : undefined,
            icon: HandCoinsIcon,
          },
        ],
        cols: [
          { key: "customer", label: t("Customer"), fmt: "text" },
          { key: "trips", label: t("Trips"), fmt: "int" },
          { key: "brass", label: t("Brass"), fmt: "num", wide: true },
          { key: "sales", label: t("Sales"), fmt: "inr" },
          { key: "paid", label: t("Paid at trip"), fmt: "inr", wide: true },
          { key: "credit", label: t("On credit"), fmt: "inr", wide: true },
        ],
        rows,
        total:
          rows.length > 1
            ? {
                id: "total",
                customer: t("Total"),
                trips: list.length,
                brass,
                sales,
                paid: rows.reduce((s, r) => s + (r.paid as number), 0),
                credit,
              }
            : undefined,
        phone: { value: "sales", sub: ["trips", "credit"] },
      };
    }

    if (id === "dues") {
      const rows: Row[] = customers
        .map((c) => {
          const b = ageing(c, trips, payments, now);
          const total = b.reduce((s, x) => s + x, 0);
          return {
            id: c.id,
            customer: c.name,
            total,
            a0: b[0],
            a1: b[1],
            a2: b[2],
            a3: b[3],
            old: b[2] + b[3],
          };
        })
        .filter((r) => r.total > 0)
        .sort((a, b) => b.a3 + b.a2 - (a.a3 + a.a2) || b.total - a.total);
      const sum = (k: string) => rows.reduce((s, r) => s + (r[k] as number), 0);
      const total = sum("total");
      return {
        title: t("Dues ageing"),
        desc: t("Unpaid balance by how old the bill is. Oldest bills are counted as paid first."),
        tiles: [
          {
            label: t("Total due"),
            value: formatINR(total),
            sub: t("{v1} customers", { v1: rows.length }),
            icon: HandCoinsIcon,
          },
          {
            label: t("31–60 days"),
            value: formatINR(sum("a1")),
            sub: t("{v1} customers", { v1: rows.filter((r) => (r.a1 as number) > 0).length }),
            icon: WarningIcon,
            tone: sum("a1") > 0 ? "warning" : undefined,
          },
          {
            label: t("Over 60 days"),
            value: formatINR(sum("a2") + sum("a3")),
            sub: t("{v1} customers", {
              v1: rows.filter((r) => (r.a2 as number) + (r.a3 as number) > 0).length,
            }),
            icon: WarningIcon,
            tone: sum("a2") + sum("a3") > 0 ? "danger" : undefined,
          },
        ],
        cols: [
          { key: "customer", label: t("Customer"), fmt: "text" },
          { key: "total", label: t("Total due"), fmt: "inr" },
          { key: "a0", label: t(AGE_BUCKETS[0]), fmt: "inr", wide: true },
          { key: "a1", label: t(AGE_BUCKETS[1]), fmt: "inr", wide: true },
          { key: "a2", label: t(AGE_BUCKETS[2]), fmt: "inr", wide: true },
          { key: "a3", label: t(AGE_BUCKETS[3]), fmt: "inr" },
          { key: "old", label: t("Over 60 days"), fmt: "inr", phoneOnly: true },
        ],
        rows,
        total:
          rows.length > 1
            ? {
                id: "total",
                customer: t("Total"),
                total,
                a0: sum("a0"),
                a1: sum("a1"),
                a2: sum("a2"),
                a3: sum("a3"),
              }
            : undefined,
        phone: { value: "total", sub: ["old"] },
      };
    }

    // expenses
    const ex = expenses.filter((e) => matchPlant(e.plantId, plant) && inRange(e.date));
    const m = new Map<ExpenseCategory, { n: number; amt: number }>();
    for (const e of ex) {
      const r = m.get(e.category) ?? { n: 0, amt: 0 };
      r.n++;
      r.amt += e.amount;
      m.set(e.category, r);
    }
    const spent = ex.reduce((s, e) => s + e.amount, 0);
    const rows: Row[] = [...m.entries()]
      .sort((a, b) => b[1].amt - a[1].amt)
      .map(([cat, r]) => ({
        id: cat,
        category: EXPENSE[cat].label,
        entries: r.n,
        amount: r.amt,
        share: spent ? (r.amt / spent) * 100 : 0,
      }));
    return {
      title: t("Expenses"),
      desc: t("Cash spent at the plant, from the cash book"),
      tiles: [
        {
          label: t("Spent"),
          value: formatINR(spent),
          sub: t("{v1} entries", { v1: ex.length }),
          icon: ReceiptIcon,
        },
        {
          label: t("Biggest head"),
          value: rows[0] ? String(rows[0].category) : "—",
          sub: rows[0] ? formatINR(rows[0].amount as number) : undefined,
          icon: CoinsIcon,
        },
        {
          label: t("Cost per brass"),
          value: brass ? formatINR(spent / brass) : "—",
          sub: t("On {v1} brass sold", { v1: formatNum(brass) }),
          icon: CubeIcon,
        },
      ],
      cols: [
        { key: "category", label: t("Head"), fmt: "text" },
        { key: "entries", label: t("Entries"), fmt: "int" },
        { key: "amount", label: t("Amount"), fmt: "inr" },
        { key: "share", label: t("Share"), fmt: "share" },
      ],
      rows,
      total:
        rows.length > 1
          ? { id: "total", category: t("Total"), entries: ex.length, amount: spent, share: 100 }
          : undefined,
      phone: { value: "amount", sub: ["entries", "share"] },
    };
  }, [id, range, plant, trips, payments, expenses, materials, customers, t]);

  const tableCols = report.cols.filter((c) => !c.phoneOnly);
  const download = () => {
    const lines = [
      tableCols.map((c) => csvCell(c.label)).join(","),
      ...[...report.rows, ...(report.total ? [report.total] : [])].map((r) =>
        tableCols.map((c) => csvCell(r[c.key])).join(","),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\n")}\n`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crusherdesk-${id}-${id === "dues" ? "today" : range}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(t("Report downloaded"), { description: t("Opens in Excel or Google Sheets") });
  };

  const plantLabel = plant === "all" ? t("plant.all") : t(`plant.${plant}`);
  const colLabel = (k: string) => report.cols.find((c) => c.key === k)?.label ?? k;
  const colFmt = (k: string) => report.cols.find((c) => c.key === k)?.fmt ?? "text";
  const first = report.cols[0];

  return (
    <Page>
      <PageHeader
        title={t("nav.reports")}
        sub={`${plantLabel} · ${id === "dues" ? t("As of today") : t(RANGE_LABEL[range])}`}
        actions={
          <Button variant="outline" onClick={download} disabled={report.rows.length === 0}>
            <DownloadSimpleIcon weight="bold" className="size-4" />
            {t("Download CSV")}
          </Button>
        }
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <ChipFilter
          value={id}
          onChange={setId}
          options={[
            { value: "sales", label: t("Sales") },
            { value: "materials", label: t("Materials") },
            { value: "customers", label: t("Customers") },
            { value: "dues", label: t("Dues ageing") },
            { value: "expenses", label: t("Expenses") },
          ]}
        />
        {id !== "dues" && (
          <Segmented
            value={range}
            onChange={setRange}
            options={[
              { value: "today", label: t("Today") },
              { value: "yesterday", label: t("Yesterday") },
              { value: "week", label: t("7 days") },
            ]}
          />
        )}
      </div>

      <section
        className={cn(
          "grid grid-cols-2 gap-3 md:gap-4",
          report.tiles.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3",
        )}
      >
        {report.tiles.map((x, i) => (
          <div
            key={x.label}
            className={cn(report.tiles.length === 3 && i === 0 && "col-span-2 lg:col-span-1")}
          >
            <StatTile label={x.label} value={x.value} sub={x.sub} icon={x.icon} tone={x.tone} />
          </div>
        ))}
      </section>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{report.title}</CardTitle>
            <CardDescription>{report.desc}</CardDescription>
          </div>
        </CardHeader>
        <Panel>
          {report.rows.length === 0 ? (
            <EmptyState>{t("Nothing recorded in this period.")}</EmptyState>
          ) : (
            <>
              <ul className="divide-y md:hidden">
                {[...report.rows, ...(report.total ? [report.total] : [])].map((r) => (
                  <li
                    key={r.id}
                    className={cn("flex items-start gap-3 px-5 py-3", r.id === "total" && "bg-primary-soft")}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold">{r[first.key]}</p>
                      <p className="tnum truncate text-sm text-muted-foreground">
                        {report.phone.sub
                          .map((k) => `${colLabel(k)} ${fmtCell(r[k], colFmt(k))}`)
                          .join(" · ")}
                      </p>
                    </div>
                    <span className="tnum shrink-0 text-[15px] font-bold">
                      {fmtCell(r[report.phone.value], colFmt(report.phone.value))}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-[15px]">
                  <TableHead>
                    {tableCols.map((c) => (
                      <th
                        key={c.key}
                        className={cn(
                          "whitespace-nowrap",
                          c.fmt !== "text" && "text-right",
                          c.fmt === "share" && "w-[160px]",
                        )}
                      >
                        {c.label}
                      </th>
                    ))}
                  </TableHead>
                  <tbody className="divide-y">
                    {report.rows.map((r) => (
                      <ReportRow key={r.id} row={r} cols={tableCols} />
                    ))}
                  </tbody>
                  {report.total && (
                    <tfoot>
                      <ReportRow row={report.total} cols={tableCols} total />
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          )}
        </Panel>
      </Card>
    </Page>
  );
}

function ReportRow({ row, cols, total }: { row: Row; cols: Col[]; total?: boolean }) {
  return (
    <tr className={cn(total && "border-t bg-primary-soft font-bold")}>
      {cols.map((c, i) => {
        const v = row[c.key];
        return (
          <td
            key={c.key}
            className={cn(
              "tnum py-3 pr-3 whitespace-nowrap",
              i === 0 && "pl-5",
              i === cols.length - 1 && "pr-5",
              c.fmt !== "text" && "text-right",
              i === 0 && !total && "font-semibold",
              c.key === "a3" && !total && typeof v === "number" && v > 0 && "font-semibold text-destructive",
            )}
          >
            {c.fmt === "share" && !total && typeof v === "number" ? (
              <span className="flex items-center justify-end gap-2.5">
                <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${Math.min(100, v)}%` }}
                  />
                </span>
                <span className="w-9 text-right">{fmtCell(v, c.fmt)}</span>
              </span>
            ) : (
              fmtCell(v, c.fmt)
            )}
          </td>
        );
      })}
    </tr>
  );
}
