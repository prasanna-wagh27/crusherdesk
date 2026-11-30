"use client";
import {
  CaretRightIcon,
  HandCoinsIcon,
  PlusIcon,
  ReceiptIcon,
  WarningCircleIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChipFilter,
  EmptyState,
  Page,
  PageHeader,
  SearchField,
  StatTile,
  TableHead,
} from "@/components/page-bits";
import { Button } from "@/components/ui/button";
import { isActive, isSameDay, matchPlant } from "@/lib/calc";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useAccounts } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import { LimitBar, OverdueText, TYPE_LABEL } from "./bits";

type Filter = "all" | "owe" | "overdue" | "over";

export function CustomersScreen() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const accounts = useAccounts();
  const trips = useApp((s) => s.trips);
  const payments = useApp((s) => s.payments);
  const plant = useApp((s) => s.ui.plant);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>((params.get("filter") as Filter) || "all");

  const lastTrip = useMemo(() => {
    const m: Record<string, string> = {};
    for (const x of trips)
      if (isActive(x) && (!m[x.customerId] || x.createdAt > m[x.customerId])) m[x.customerId] = x.createdAt;
    return m;
  }, [trips]);

  const owe = accounts.filter((a) => a.balance > 0);
  const overdue = accounts.filter((a) => a.overdueDays > 0);
  const over = accounts.filter((a) => a.overLimit);
  const totalUdhari = owe.reduce((s, a) => s + a.balance, 0);
  const overdueAmt = overdue.reduce((s, a) => s + a.balance, 0);
  const receivedToday = payments
    .filter((p) => matchPlant(p.plantId, plant) && isSameDay(p.date, new Date()))
    .reduce((s, p) => s + p.amount, 0);

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    const base =
      filter === "owe" ? owe : filter === "overdue" ? overdue : filter === "over" ? over : accounts;
    return base
      .filter(
        ({ customer: c }) =>
          !query ||
          c.name.toLowerCase().includes(query) ||
          c.city.toLowerCase().includes(query) ||
          c.phone.replace(/\s/g, "").includes(query.replace(/\s/g, "")),
      )
      .sort((a, b) =>
        filter === "overdue" ? b.overdueDays - a.overdueDays || b.balance - a.balance : b.balance - a.balance,
      );
  }, [accounts, owe, overdue, over, filter, q]);

  const open = (id: string) => router.push(`/customers/view/?id=${id}`);

  return (
    <Page>
      <PageHeader
        title={t("nav.customers")}
        sub={t("{n} customers · {amount} to collect", { n: accounts.length, amount: formatINR(totalUdhari) })}
        actions={
          <Button variant="outline" onClick={() => toast(t("common.notInDemo"))}>
            <PlusIcon weight="bold" className="size-4" />
            {t("Add customer")}
          </Button>
        }
      />

      <section className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <StatTile
          label={t("To collect")}
          value={formatINR(totalUdhari)}
          sub={t("{n} customers owe", { n: owe.length })}
          icon={HandCoinsIcon}
        />
        <StatTile
          label={t("Overdue")}
          value={formatINR(overdueAmt)}
          sub={t("{n} past credit days", { n: overdue.length })}
          icon={WarningIcon}
          tone={overdue.length ? "warning" : undefined}
        />
        <StatTile
          label={t("Over credit limit")}
          value={over.length}
          sub={over.length ? over.map((a) => a.customer.name).join(", ") : t("None")}
          icon={WarningCircleIcon}
          tone={over.length ? "danger" : undefined}
        />
        <StatTile
          label={t("Received today")}
          value={formatINR(receivedToday)}
          sub={t("Cash, UPI and cheque")}
          icon={ReceiptIcon}
        />
      </section>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder={t("Search name, town or phone")}
          className="md:w-80"
        />
        <ChipFilter
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("All"), count: accounts.length },
            { value: "owe", label: t("Owe money"), count: owe.length },
            { value: "overdue", label: t("Overdue"), count: overdue.length },
            { value: "over", label: t("Over limit"), count: over.length },
          ]}
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        {rows.length === 0 ? (
          <EmptyState>{t("common.noResults")}</EmptyState>
        ) : (
          <>
            <ul className="divide-y md:hidden">
              {rows.map(({ customer: c, balance, overdueDays, limitUsedPct }) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => open(c.id)}
                    className="flex w-full items-start gap-3 px-5 py-3.5 text-left hover:bg-surface"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold">{c.name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {t(TYPE_LABEL[c.type])} · {c.city}
                      </p>
                      {c.creditLimit > 0 && (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="w-24">
                            <LimitBar balance={balance} limit={c.creditLimit} pct={limitUsedPct} compact />
                          </div>
                          <span className="tnum text-xs text-muted-foreground">
                            {t("{pct}% of {limit}", {
                              pct: Math.round(limitUsedPct),
                              limit: formatINRShort(c.creditLimit),
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="tnum text-[15px] font-bold">
                        {balance > 0
                          ? formatINR(balance)
                          : balance < 0
                            ? t("{amount} adv.", { amount: formatINR(-balance) })
                            : "—"}
                      </span>
                      <OverdueText days={overdueDays} className="text-xs" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>

            <table className="hidden w-full text-[15px] md:table">
              <TableHead>
                <th>{t("Customer")}</th>
                <th className="text-right">{t("Balance")}</th>
                <th className="w-[200px]">{t("Credit limit used")}</th>
                <th>{t("Overdue")}</th>
                <th>{t("Last trip")}</th>
                <th className="w-10" />
              </TableHead>
              <tbody className="divide-y">
                {rows.map(({ customer: c, balance, overdueDays, limitUsedPct }) => (
                  <tr key={c.id} onClick={() => open(c.id)} className="cursor-pointer hover:bg-surface">
                    <td className="max-w-[280px] py-3 pr-3 pl-5">
                      <span className="block truncate font-semibold">{c.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {t(TYPE_LABEL[c.type])} · {c.city}
                      </span>
                    </td>
                    <td className="tnum py-3 pr-3 text-right font-bold whitespace-nowrap">
                      {balance > 0 ? (
                        formatINR(balance)
                      ) : balance < 0 ? (
                        <span className="font-semibold text-success-strong">
                          {t("{amount} advance", { amount: formatINR(-balance) })}
                        </span>
                      ) : (
                        <span className="font-normal text-muted-foreground">{t("Settled")}</span>
                      )}
                    </td>
                    <td className="py-3 pr-6">
                      <LimitBar balance={balance} limit={c.creditLimit} pct={limitUsedPct} />
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap">
                      {overdueDays > 0 ? (
                        <OverdueText days={overdueDays} />
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {c.creditDays > 0 ? t("{n}-day credit", { n: c.creditDays }) : "—"}
                        </span>
                      )}
                    </td>
                    <td className="tnum py-3 pr-3 whitespace-nowrap text-body">
                      {lastTrip[c.id] ? formatDate(lastTrip[c.id], "en") : "—"}
                    </td>
                    <td className="py-3 pr-5 text-muted-foreground">
                      <CaretRightIcon weight="bold" className="size-4" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Page>
  );
}
