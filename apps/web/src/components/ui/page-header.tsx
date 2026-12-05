import type * as React from "react";
import { cn } from "@/lib/utils.ts";

/** Same page width and rhythm on every screen. */
export function Page({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-6 md:gap-6 md:px-8 md:py-8",
        className,
      )}
      {...props}
    />
  );
}

export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: React.ReactNode;
  sub?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em] md:text-[34px]">{title}</h1>
        {sub && <p className="tnum mt-1 text-base text-body">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
