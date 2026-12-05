"use client";
import { useT } from "@/lib/i18n";
import { formatINR, formatINRShort } from "@/lib/format";
import type { CustomerType } from "@/lib/types";
import { cn } from "@/lib/utils";

export const TYPE_LABEL: Record<CustomerType, string> = {
  contractor: "Contractor",
  builder: "Builder",
  rmc: "RMC plant",
  cash: "Cash buyer",
};

export function limitTone(pct: number) {
  if (pct > 100) return "danger" as const;
  if (pct >= 80) return "warning" as const;
  return "normal" as const;
}

/** Credit-limit usage bar. Grey while healthy, amber near the limit, red over it. */
export function LimitBar({
  balance,
  limit,
  pct,
  compact,
}: {
  balance: number;
  limit: number;
  pct: number;
  compact?: boolean;
}) {
  const t = useT();
  if (limit <= 0) return <span className="text-sm text-muted-foreground">{t("No credit")}</span>;
  const tone = limitTone(pct);
  return (
    <div className="min-w-0">
      <div
        className={cn("relative h-1.5 overflow-hidden rounded-full bg-muted", compact ? "w-full" : "w-full")}
      >
        <div
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            tone === "danger" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-[#8d8d8d]",
          )}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      {!compact && (
        <p
          className={cn(
            "tnum mt-1 text-xs",
            tone === "danger" ? "font-semibold text-danger-strong" : "text-muted-foreground",
          )}
        >
          {t("{pct}% of {limit}", { pct: Math.round(pct), limit: formatINRShort(limit) })}
        </p>
      )}
    </div>
  );
}

export function OverdueText({ days, className }: { days: number; className?: string }) {
  const t = useT();
  if (days <= 0) return null;
  return (
    <span
      className={cn(
        "tnum text-sm font-semibold",
        days > 20 ? "text-destructive" : "text-warning-strong",
        className,
      )}
    >
      {t("{n} days overdue", { n: days })}
    </span>
  );
}

export function Money({ value, className }: { value: number; className?: string }) {
  return <span className={cn("tnum", className)}>{formatINR(value)}</span>;
}
