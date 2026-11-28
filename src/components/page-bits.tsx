"use client";
import { CaretDownIcon, type Icon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import type * as React from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Same page width and rhythm on every screen */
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

/** Plain number tile. No count-up, no trend: list screens only need the figure. */
export function StatTile({
  label,
  value,
  sub,
  icon: TileIcon,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: Icon;
  tone?: "danger" | "warning" | "success";
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[15px] font-semibold text-body">{label}</span>
        {TileIcon && (
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
            <TileIcon weight="duotone" className="size-5" />
          </span>
        )}
      </div>
      <span
        className={cn(
          "tnum mt-1 truncate text-[24px] leading-tight font-bold tracking-[-0.02em] md:text-[28px]",
          tone === "danger" && "text-destructive",
          tone === "warning" && "text-warning-strong",
          tone === "success" && "text-success-strong",
        )}
      >
        {value}
      </span>
      {sub && <span className="tnum mt-0.5 truncate text-sm text-muted-foreground">{sub}</span>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = "md",
}: {
  value: T;
  options: { value: T; label: React.ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
  size?: "md" | "lg";
}) {
  return (
    <div
      className={cn(
        "inline-flex shrink-0 rounded-xl border border-input bg-surface p-1 md:self-start",
        size === "lg" ? "h-12" : "h-11",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-colors md:flex-none",
            value === o.value
              ? "bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
              : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-11 pl-11"
      />
    </div>
  );
}

export function FilterMenu({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  allLabel: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const active = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          active
            ? "border-primary bg-primary-soft text-primary-strong"
            : "border-input bg-card text-body hover:bg-surface",
        )}
      >
        <span className="max-w-[160px] truncate">{active ? active.label : label}</span>
        <CaretDownIcon weight="bold" className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Pill-shaped toggle filters (All / Owe money / Overdue …) */
export function ChipFilter<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold",
            value === o.value
              ? "border-primary bg-primary-soft text-primary-strong"
              : "border-input bg-card text-body hover:bg-surface",
          )}
        >
          {o.label}
          {o.count !== undefined && (
            <span className={cn("tnum", value === o.value ? "text-primary-strong" : "text-muted-foreground")}>
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Big tappable option used in forms (payment mode, category …) */
export function ChoiceGrid<T extends string>({
  value,
  options,
  onChange,
  cols = 3,
}: {
  value: T | undefined;
  options: { value: T; label: string; icon?: Icon }[];
  onChange: (v: T) => void;
  cols?: 2 | 3;
}) {
  return (
    <div className={cn("grid gap-2", cols === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {options.map((o) => {
        const OptIcon = o.icon;
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={on}
            className={cn(
              "flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-sm font-semibold",
              on
                ? "border-primary bg-primary-soft text-primary-strong shadow-[inset_0_0_0_1px_var(--primary)]"
                : "border-input hover:bg-surface",
            )}
          >
            {OptIcon && (
              <OptIcon
                weight={on ? "fill" : "regular"}
                className={cn("size-4.5", on ? "text-primary" : "text-muted-foreground")}
              />
            )}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-body">
        {label}
      </label>
      {children}
      {hint && <p className="tnum mt-1.5 text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function NumberInput({
  value,
  onChange,
  prefix,
  suffix,
  decimal,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "onChange" | "value" | "prefix"> & {
  value: string;
  onChange: (v: string) => void;
  prefix?: string;
  suffix?: string;
  decimal?: boolean;
}) {
  return (
    <div className="relative">
      {prefix && (
        <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base text-muted-foreground">
          {prefix}
        </span>
      )}
      <Input
        inputMode={decimal ? "decimal" : "numeric"}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(decimal ? /[^\d.]/g : /[^\d]/g, ""))}
        className={cn("tnum font-semibold", prefix && "pl-8", suffix && "pr-16", className)}
        {...props}
      />
      {suffix && (
        <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-sm text-muted-foreground">
          {suffix}
        </span>
      )}
    </div>
  );
}

export function TableHead({ children }: { children: React.ReactNode }) {
  return (
    <thead>
      <tr className="border-b bg-[#fbfbfb] text-left text-sm text-muted-foreground [&>th]:py-3 [&>th]:pr-3 [&>th]:font-semibold [&>th:first-child]:pl-5 [&>th:last-child]:pr-5">
        {children}
      </tr>
    </thead>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-14 text-center text-[15px] text-muted-foreground">{children}</p>;
}

export const num = (s: string) => {
  const n = Number.parseFloat(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
