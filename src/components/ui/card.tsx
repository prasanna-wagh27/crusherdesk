import type * as React from "react";
import { cn } from "@/lib/utils";

/** White card with a hairline border. Content rows run edge to edge. */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
        className,
      )}
      {...props}
    />
  );
}
function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-5 pt-5 pb-4", className)} {...props} />
  );
}
function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 className={cn("text-lg leading-tight font-bold tracking-[-0.01em]", className)} {...props} />;
}
function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("mt-1 text-sm text-muted-foreground", className)} {...props} />;
}
function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}
/** Full-bleed body of a card, separated from the header by a hairline */
function Panel({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("min-w-0 border-t border-border", className)} {...props} />;
}

export { Card, CardContent, CardDescription, CardHeader, CardTitle, Panel };
