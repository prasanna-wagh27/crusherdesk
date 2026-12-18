import { useApiQuery } from "@crusherdesk/api-client/query";
import { CaretRightIcon, CheckCircleIcon, WarningIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card.tsx";
import { ChipFilter } from "@/components/ui/controls.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Money } from "@/components/ui/money.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { StatusBadge } from "@/components/ui/status-badge.tsx";
import {
  type AttentionItem,
  attentionCategories,
  attentionTone,
  type DashboardData,
} from "@/lib/dashboard.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { navFor } from "@/lib/nav.ts";
import { useReady } from "@/lib/session.tsx";
import { cn } from "@/lib/utils.ts";

type PlantName = (id: string | null) => string;

function AlertRow({ children, to }: { children: React.ReactNode; to?: string }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[#f7dfa6] bg-warning-soft px-4 py-3.5">
      <WarningIcon weight="fill" className="size-5 shrink-0 text-warning" />
      <p className="flex-1 text-[15px] leading-snug">{children}</p>
      {to && (
        <Link
          to={to}
          className="inline-flex shrink-0 items-center gap-0.5 text-[15px] font-semibold text-primary hover:text-primary-hover"
        >
          {t("web.view")}
          <CaretRightIcon weight="bold" className="size-3.5" />
        </Link>
      )}
    </div>
  );
}

/** Low Royalty, Low Stock and days nobody closed: the figures come from the dashboard response itself. */
export function Alerts({ d, plantName }: { d: DashboardData; plantName: PlantName }) {
  const t = useT();
  const f = useFormat();
  const { identity } = useReady();
  const visible = new Set(navFor(identity).map((n) => n.id));
  const link = (id: string, href: string) => (visible.has(id) ? href : undefined);
  const lowRoyalty = d.royalty.filter((r) => r.low);
  const lowStock = d.stock.filter((s) => s.low);
  const open = d.unclosed_days.slice(0, 3);
  if (lowRoyalty.length + lowStock.length + open.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5" aria-label={t("web.dash.alerts")}>
      {lowRoyalty.map((r) => (
        <AlertRow key={`r-${r.plant_id}`} to={link("royalty", "/royalty")}>
          <span className="font-semibold">{t("web.dash.royaltyLow")}</span>{" "}
          <span className="text-body">
            {t("web.dash.royaltyLeft", { plant: plantName(r.plant_id), n: f.qty(r.balance_brass_milli) })}
          </span>
        </AlertRow>
      ))}
      {lowStock.map((s) => (
        <AlertRow key={`s-${s.plant_id}-${s.material_id}`} to={link("stock", "/stock")}>
          <span className="font-semibold">{t("web.dash.stockLow")}</span>{" "}
          <span className="text-body">
            {t("web.dash.stockLeft", {
              plant: plantName(s.plant_id),
              material: s.material_name,
              n: f.qty(s.stock_brass_milli),
            })}
          </span>
        </AlertRow>
      ))}
      {open.map((o) => (
        <AlertRow key={`d-${o.plant_id}-${o.business_date}`} to={link("day-closing", "/day-closing")}>
          <span className="font-semibold">{t("web.dash.dayOpen")}</span>{" "}
          <span className="text-body">
            {f.date(`${o.business_date}T12:00:00+05:30`)} · {plantName(o.plant_id)}
          </span>
        </AlertRow>
      ))}
    </section>
  );
}

export function TopOverdue({ rows, loading }: { rows: DashboardData["top_overdue"]; loading: boolean }) {
  const t = useT();
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t("dashboard.overdueTitle")}</CardTitle>
          <CardDescription>{t("dashboard.overdueSub")}</CardDescription>
        </div>
      </CardHeader>
      <Panel>
        {loading ? (
          <div className="divide-y">
            {[0, 1, 2].map((i) => (
              <div key={i} className="px-5 py-4">
                <Skeleton className="h-5 w-3/4" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="flex items-center gap-2 px-5 py-4 text-[15px] text-body">
            <CheckCircleIcon weight="fill" className="size-5 text-success" />
            {t("web.dash.noOverdue")}
          </p>
        ) : (
          <ul className="divide-y">
            {rows.map((r) => (
              <li key={r.party_id} className="flex items-center gap-3 px-5 py-3.5">
                <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.party_name}</p>
                <div className="shrink-0 text-right">
                  <p className="tnum text-[15px] font-bold">
                    <Money paise={r.balance_paise} />
                  </p>
                  <p
                    className={cn(
                      "tnum text-sm font-semibold",
                      r.overdue_days > 20 ? "text-destructive" : "text-warning-strong",
                    )}
                  >
                    {t("dashboard.overdueDays", { n: r.overdue_days })}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Card>
  );
}

/** A translated label, or the raw code spelled out when a newer server sends one this build does not know. */
function labelOr(t: ReturnType<typeof useT>, prefix: string, code: string) {
  const key = `${prefix}.${code}`;
  const text = t(key);
  return text === key ? code.replaceAll("_", " ") : text;
}
const categoryLabel = (t: ReturnType<typeof useT>, category: string) => labelOr(t, "web.attn.cat", category);

function AttentionRow({ item, plantName }: { item: AttentionItem; plantName: PlantName }) {
  const t = useT();
  const f = useFormat();
  const body = (
    <>
      <span className="flex items-center gap-2">
        <StatusBadge tone={attentionTone(item.category)}>{categoryLabel(t, item.category)}</StatusBadge>
        {item.ref && <span className="tnum truncate text-sm text-muted-foreground">{item.ref}</span>}
        {item.at && (
          <span className="tnum ml-auto shrink-0 text-sm text-muted-foreground">{f.time(item.at)}</span>
        )}
      </span>
      <span className="block truncate text-sm text-body">
        {[
          plantName(item.plant_id),
          item.difference_paise !== undefined ? f.paise(item.difference_paise) : "",
          item.entity === "fuel_entries" || item.code === "reason_not_given"
            ? labelOr(t, "web.attn.code", item.code)
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || labelOr(t, "web.attn.entity", item.entity)}
      </span>
    </>
  );
  const cls = "flex w-full min-w-0 flex-col gap-1 px-5 py-3.5 text-left";
  // Only an unsigned slip carries its challan number, and the trips list can search by it.
  return item.entity === "trips" && item.ref ? (
    <Link to={`/trips?challan=${encodeURIComponent(item.ref)}`} className={cn(cls, "hover:bg-surface")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Edits, overrides, deletes, unsigned slips and cash differences for the day (docs/spec §Needs Attention). */
export function AttentionFeed({ date, plantName }: { date: string; plantName: PlantName }) {
  const t = useT();
  const { api } = useReady();
  const [category, setCategory] = useState("all");
  const q = useApiQuery(api, ["attention", date], (c, o) => c.attention({ date }, o));
  const cats = q.data ? attentionCategories(q.data.counts) : [];
  const shown = (q.data?.items ?? []).filter((i) => category === "all" || i.category === category);
  const total = q.data?.items.length ?? 0;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{t("web.attn.title")}</CardTitle>
          <CardDescription>{t("web.attn.sub")}</CardDescription>
        </div>
        {total > 0 && (
          <span className="tnum grid h-7 min-w-7 shrink-0 place-items-center rounded-full bg-primary px-2 text-sm font-bold text-white">
            {total}
          </span>
        )}
      </CardHeader>
      {cats.length > 1 && (
        <div className="px-5 pb-4">
          <ChipFilter
            value={category}
            onChange={setCategory}
            options={[
              { value: "all", label: t("common.all"), count: total },
              ...cats.map((c) => ({
                value: c.category,
                label: categoryLabel(t, c.category),
                count: c.count,
              })),
            ]}
          />
        </div>
      )}
      <Panel>
        {q.isPending ? (
          <div className="divide-y" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="px-5 py-4">
                <Skeleton className="h-5 w-2/3" />
              </div>
            ))}
          </div>
        ) : q.isError ? (
          <EmptyState
            title={errorText(t, q.error)}
            action={
              <Button variant="outline" onClick={() => void q.refetch()}>
                {t("web.retry")}
              </Button>
            }
          />
        ) : shown.length === 0 ? (
          <p className="flex items-center gap-2 px-5 py-4 text-[15px] text-body">
            <CheckCircleIcon weight="fill" className="size-5 text-success" />
            {t("dashboard.noAttention")}
          </p>
        ) : (
          <ul className="divide-y">
            {shown.map((item) => (
              <li key={`${item.category}-${item.entity_id}-${item.code}`}>
                <AttentionRow item={item} plantName={plantName} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Card>
  );
}
