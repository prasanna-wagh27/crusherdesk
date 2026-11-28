import type * as React from "react";
import { cn } from "@/lib/utils";

/** Soft grey section block (Headout-style), no border, large radius */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card" className={cn("min-w-0 rounded-3xl bg-surface p-5 md:p-6", className)} {...props} />;
}
function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("mb-4 flex items-start justify-between gap-3", className)} {...props} />;
}
function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 className={cn("text-xl leading-tight font-bold tracking-[-0.01em]", className)} {...props} />;
}
function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("mt-1 text-[15px] text-body", className)} {...props} />;
}
function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn(className)} {...props} />;
}
/** White inner panel that sits on a grey Card */
function Panel({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("min-w-0 rounded-2xl border border-border bg-card", className)} {...props} />;
}

export { Card, CardContent, CardDescription, CardHeader, CardTitle, Panel };
