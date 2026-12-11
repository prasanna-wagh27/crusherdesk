import { apiQuery, useApiQuery } from "@crusherdesk/api-client/query";
import { businessDateIST } from "@crusherdesk/shared";
import {
  CurrencyInrIcon,
  GasPumpIcon,
  HandCoinsIcon,
  StackIcon,
  TrendDownIcon,
  TruckIcon,
  WalletIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useQueries } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { PlantSelect } from "@/components/layout/plant-select.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { KpiCard } from "@/components/ui/kpi-card.tsx";
import { Money } from "@/components/ui/money.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { paymentSplit, sumCashInHand } from "@/lib/dashboard.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { cn } from "@/lib/utils.ts";
import { Alerts, AttentionFeed, TopOverdue } from "./dashboard-parts.tsx";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Date in the URL (?date=2026-12-05) so a day can be shared and the back button works. */
function useBusinessDate() {
  const [params, setParams] = useSearchParams();
  const today = businessDateIST(new Date());
  const raw = params.get("date");
  const date = raw && ISO_DATE.test(raw) ? raw : today;
  const setDate = (next: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (!next || next === today) n.delete("date");
        else n.set("date", next);
        return n;
      },
      { replace: true },
    );
  return { date, today, setDate };
}

function ErrorCard({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useT();
  return (
    <Card>
      <EmptyState
        icon={WarningIcon}
        title={errorText(t, error)}
        action={
          <Button variant="outline" onClick={onRetry}>
            {t("web.retry")}
          </Button>
        }
      />
    </Card>
  );
}

export function DashboardScreen() {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { choice, plants } = usePlant();
  const { date, today, setDate } = useBusinessDate();

  const dash = useApiQuery(api, ["dashboard", choice, date], (c, o) =>
    c.dashboard({ plant: choice, date }, o),
  );

  // Cash in Hand lives on the cash book, one plant at a time; "All plants" adds the plants up.
  const cashbooks = useQueries({
    queries: plants.map((p) =>
      apiQuery(api, ["cashbook", p.id, date], (c, o) => c.cashbook({ plant: p.id, date }, o)),
    ),
  });
  const cashReady = cashbooks.every((q) => q.data !== undefined);
  const cashInHand = cashReady ? sumCashInHand(cashbooks.map((q) => q.data!.cash_in_hand_paise)) : null;

  const d = dash.data;
  const split = d ? paymentSplit(d.cash_paise, d.upi_paise) : null;
  const plantName = (id: string | null) => identity.plants.find((p) => p.id === id)?.name ?? "";

  const actions = [
    ["/trips/new", "nav.newTrip", plants.some((p) => allowed(identity, "trip.create", p.id))],
    [
      "/stock?entry=boulder",
      "web.stock.addBoulder",
      plants.some((p) => identity.settings[p.id]?.boulderIntake && allowed(identity, "boulder.create", p.id)),
    ],
    ["/diesel", "nav.diesel", plants.some((p) => allowed(identity, "fuel.create", p.id))],
    [
      "/cashbook?entry=expense",
      "web.cash.expense",
      plants.some((p) => allowed(identity, "expense.create", p.id)),
    ],
    [
      "/customers?entry=payment",
      "web.ledger.payment.in",
      plants.some((p) => allowed(identity, "payment.in.create", p.id)),
    ],
    [
      "/cashbook?entry=handover",
      "web.cash.transfer.handover",
      plants.some((p) => allowed(identity, "transfer.handover", p.id)),
    ],
  ] as const;
  return (
    <Page>
      <div className="flex flex-wrap gap-2">
        {actions
          .filter(([, , permitted]) => permitted)
          .map(([path, label]) => (
            <Button key={path} variant="outline" asChild>
              <Link to={path}>{t(label)}</Link>
            </Button>
          ))}
      </div>
      <PageHeader
        title={t("nav.dashboard")}
        sub={`${f.date(`${date}T12:00:00+05:30`)} · ${choice === "all" ? t("plant.all") : plantName(choice)}`}
        actions={
          <>
            <PlantSelect className="md:hidden" />
            <label className="sr-only" htmlFor="dash-date">
              {t("web.date")}
            </label>
            <input
              id="dash-date"
              type="date"
              value={date}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              className="tnum h-11 rounded-xl border border-input bg-card px-3 text-[15px] font-semibold outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            />
            {date !== today && (
              <Button variant="outline" onClick={() => setDate(today)}>
                {t("common.today")}
              </Button>
            )}
          </>
        }
      />

      {dash.isError && <ErrorCard error={dash.error} onRetry={() => void dash.refetch()} />}

      {d && <Alerts d={d} plantName={plantName} />}

      <section className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <KpiCard
          label={t("web.dash.trips")}
          value={d ? f.number(d.trips) : ""}
          icon={TruckIcon}
          loading={!d}
        />
        <KpiCard
          label={t("web.dash.quantity")}
          value={d ? f.qty(d.qty_brass_milli) : ""}
          sub={t("units.brass")}
          icon={StackIcon}
          loading={!d}
        />
        <KpiCard
          label={t("web.dash.sales")}
          value={d ? <Money paise={d.sales_paise} /> : ""}
          sub={d ? t("web.dash.beforeTax", { amt: f.paise(d.taxable_paise) }) : undefined}
          icon={CurrencyInrIcon}
          loading={!d}
        />
        <KpiCard
          label={t("web.dash.udhari")}
          value={d ? <Money paise={d.udhari_paise} /> : ""}
          sub={t("web.dash.udhariSub")}
          icon={HandCoinsIcon}
          tone={d && d.udhari_paise > 0 ? "warning" : undefined}
          loading={!d}
        />
        <CashVsUpi
          className="col-span-2"
          loading={!d}
          cash={d?.cash_paise ?? 0}
          upi={d?.upi_paise ?? 0}
          other={d?.other_paise ?? 0}
          split={split}
        />
        {d && d.boulder_tons_milli != null && (
          <KpiCard
            label={t("web.dash.boulder")}
            value={`${f.qty(d.boulder_tons_milli)} ${t("units.ton")}`}
            sub={t("web.dash.boulderSub", { loads: f.number(d.boulder_loads ?? 0) })}
            icon={StackIcon}
          />
        )}
        <KpiCard
          label={t("web.dash.diesel")}
          value={d ? `${f.qty(d.diesel_litres_milli)} L` : ""}
          icon={GasPumpIcon}
          loading={!d}
        />
        <KpiCard
          label={t("web.dash.expenses")}
          value={d ? <Money paise={d.expenses_paise} /> : ""}
          icon={TrendDownIcon}
          loading={!d}
        />
        <KpiCard
          label={t("dashboard.cashInHand")}
          value={cashInHand === null ? "" : <Money paise={cashInHand} />}
          sub={cashbooks.some((q) => q.isError) ? t("web.loadFailed") : undefined}
          icon={WalletIcon}
          loading={cashInHand === null && !cashbooks.some((q) => q.isError)}
        />
      </section>

      <section className="grid items-start gap-5 md:gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <AttentionFeed date={date} plantName={plantName} />
        </div>
        <div className="lg:col-span-2">
          <TopOverdue loading={!d} rows={d?.top_overdue ?? []} />
        </div>
      </section>
    </Page>
  );
}

function CashVsUpi({
  cash,
  upi,
  other,
  split,
  loading,
  className,
}: {
  cash: number;
  upi: number;
  other: number;
  split: { cash: number; upi: number } | null;
  loading: boolean;
  className?: string;
}) {
  const t = useT();
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] md:p-5",
        className,
      )}
    >
      <span className="truncate text-[15px] font-semibold text-body">{t("web.dash.cashVsUpi")}</span>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-full" />
      ) : (
        <>
          <div className="mt-2 grid grid-cols-2 gap-4">
            <div>
              <p className="flex items-center gap-2 text-sm text-body">
                <span className="size-2.5 rounded-full bg-success" />
                {t("dashboard.cash")}
              </p>
              <p className="text-[24px] leading-tight font-bold tracking-[-0.02em] md:text-[28px]">
                <Money paise={cash} />
              </p>
            </div>
            <div>
              <p className="flex items-center gap-2 text-sm text-body">
                <span className="size-2.5 rounded-full bg-info" />
                {t("dashboard.upi")}
              </p>
              <p className="text-[24px] leading-tight font-bold tracking-[-0.02em] md:text-[28px]">
                <Money paise={upi} />
              </p>
            </div>
          </div>
          <div
            className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={
              split ? `${t("dashboard.cash")} ${split.cash}% · ${t("dashboard.upi")} ${split.upi}%` : ""
            }
          >
            {split && (
              <>
                <div className="bg-success" style={{ width: `${split.cash}%` }} />
                <div className="bg-info" style={{ width: `${split.upi}%` }} />
              </>
            )}
          </div>
          {other > 0 && (
            <span className="mt-1.5 text-sm text-muted-foreground">
              {t("web.dash.otherPay")} <Money paise={other} />
            </span>
          )}
        </>
      )}
    </div>
  );
}
