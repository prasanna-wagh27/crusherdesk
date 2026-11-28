"use client";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDate, formatINR, formatINRShort, formatNum, formatWeekday } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";

export interface DayPoint {
  date: string;
  sales: number;
  brass: number;
  trips: number;
  isToday: boolean;
}

export default function DashboardChart({ data }: { data: DayPoint[] }) {
  const lang = useLang();
  const t = useT();
  return (
    <div className="h-52 w-full md:h-60 lg:h-[262px]" role="img" aria-label={t("dashboard.chartTitle")}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 13, fill: "var(--muted-foreground)" }}
            tickFormatter={(d: string, i: number) =>
              i === data.length - 1 ? t("common.today") : formatWeekday(d, lang)
            }
            interval={0}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={52}
            tick={{ fontSize: 13, fill: "var(--muted-foreground)" }}
            tickFormatter={(v: number) => formatINRShort(v)}
          />
          <Tooltip
            cursor={{ fill: "var(--surface)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0].payload as DayPoint;
              return (
                <div className="rounded-xl border bg-card px-3.5 py-2.5 text-sm shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
                  <p className="font-semibold">{formatDate(p.date, lang, { weekday: "short" })}</p>
                  <p className="tnum font-bold">{formatINR(p.sales)}</p>
                  <p className="tnum text-xs text-muted-foreground">
                    {t("common.trips", { n: p.trips })} · {formatNum(p.brass)} {t("units.brass")}
                  </p>
                </div>
              );
            }}
          />
          <Bar dataKey="sales" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive>
            {data.map((d) => (
              <Cell key={d.date} fill={d.isToday ? "var(--primary)" : "#d9d9d9"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
