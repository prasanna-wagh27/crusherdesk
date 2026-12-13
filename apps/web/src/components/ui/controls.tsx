import { MagnifyingGlassIcon, PlusIcon } from "@phosphor-icons/react";
import type * as React from "react";
import { cn } from "@/lib/utils.ts";
import { InvalidContext, useFieldError } from "./field-errors.tsx";
import { Input } from "./input.tsx";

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
        "inline-flex shrink-0 rounded-xl border border-input bg-surface p-1",
        size === "lg" ? "h-14" : "h-11",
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
            "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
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

/** Pill-shaped toggle filters (All / Edited / Unsigned …). */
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

/**
 * The collapsed chips of the cabin trip form (`+ भाडे`, `+ सवलत` …): closed they are a 56 px tap target,
 * open they show a check state and the field they guard appears below.
 */
export function AddChip({
  children,
  open,
  disabled,
  title,
  onClick,
}: {
  children: React.ReactNode;
  open?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={open}
      className={cn(
        "inline-flex h-14 items-center gap-1.5 rounded-full border px-5 text-base font-semibold disabled:cursor-not-allowed disabled:opacity-45",
        open
          ? "border-primary bg-primary-soft text-primary-strong"
          : "border-dashed border-input bg-card text-body hover:bg-surface",
      )}
    >
      {!open && <PlusIcon weight="bold" className="size-4 text-muted-foreground" />}
      {children}
    </button>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error: shown,
  name,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  /** Form name of the input: the field shows the error a surrounding FieldErrors has for it. */
  name?: string;
  children: React.ReactNode;
}) {
  const named = useFieldError(name);
  const error = shown || named;
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-body">
        {label}
      </label>
      <InvalidContext.Provider value={Boolean(error)}>{children}</InvalidContext.Provider>
      {error ? (
        <p role="alert" className="mt-1.5 text-sm font-medium text-danger-strong">
          {error}
        </p>
      ) : (
        hint && <p className="tnum mt-1.5 text-sm text-muted-foreground">{hint}</p>
      )}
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
        aria-label={placeholder}
        className="h-11 pl-11"
      />
    </div>
  );
}
