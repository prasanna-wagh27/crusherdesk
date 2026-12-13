import type * as React from "react";
import { useContext } from "react";
import { cn } from "@/lib/utils.ts";
import { InvalidContext } from "./field-errors.tsx";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  const invalid = useContext(InvalidContext);
  return (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      data-slot="input"
      className={cn(
        "flex h-12 w-full min-w-0 rounded-xl border border-input bg-card px-3.5 text-base outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
