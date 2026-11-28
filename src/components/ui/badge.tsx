import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Neutral white pill; colour comes only from a small dot or icon. */
const badgeVariants = cva(
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-[#e3e3e3] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#333] [&>svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "[&>svg]:text-primary [--dot:var(--primary)]",
        success: "[&>svg]:text-success [--dot:var(--success)]",
        info: "[&>svg]:text-info [--dot:var(--info)]",
        warning: "[&>svg]:text-warning [--dot:var(--warning)]",
        danger: "[&>svg]:text-destructive [--dot:var(--destructive)]",
        muted: "[&>svg]:text-muted-foreground [--dot:#a8a8a8]",
        outline: "[--dot:#a8a8a8]",
        secondary: "[--dot:#a8a8a8]",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({
  className,
  variant,
  dot,
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { dot?: boolean }) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span className="size-1.5 rounded-full bg-[var(--dot)]" />}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
