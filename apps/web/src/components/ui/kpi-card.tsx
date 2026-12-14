import type { Icon } from "@phosphor-icons/react";
import type * as React from "react";
import { cn } from "@/lib/utils.ts";
import { Skeleton } from "./skeleton.tsx";

/** One headline number: label, big figure, optional hint line and extra content under it. */
export function KpiCard({
  label,
  value,
  sub,
  icon: KpiIcon,
  tone,
  loading,
  className,
  children,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: Icon;
  tone?: "danger" | "warning" | "success";
  loading?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "@container flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] md:p-5",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[15px] font-semibold text-body">{label}</span>
        {KpiIcon && (
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
            <KpiIcon weight="duotone" className="size-5" />
          </span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-28" />
      ) : (
        <span
          title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
          className={cn(
            // Shrinks with the card (two cards side by side on a 360px phone) so ₹12,34,567.50 fits;
            // still wraps rather than hiding digits if it does not.
            "tnum mt-1 text-[length:clamp(15px,13cqi,24px)] leading-tight font-bold tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[length:clamp(15px,13cqi,28px)]",
            tone === "danger" && "text-destructive",
            tone === "warning" && "text-warning-strong",
            tone === "success" && "text-success-strong",
          )}
        >
          {value}
        </span>
      )}
      {sub && !loading && (
        <span className="tnum mt-0.5 text-sm break-words text-muted-foreground">{sub}</span>
      )}
      {children}
    </div>
  );
}
