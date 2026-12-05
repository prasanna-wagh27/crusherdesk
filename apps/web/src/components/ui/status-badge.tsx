import type * as React from "react";
import { Badge } from "./badge.tsx";

export type StatusTone = "neutral" | "primary" | "info" | "success" | "warning" | "danger";

const VARIANT = {
  neutral: "muted",
  primary: "default",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "danger",
} as const;

/** The one pill every screen uses for a record's state; colour is only a dot or an icon. */
export function StatusBadge({
  tone = "neutral",
  dot = true,
  icon,
  className,
  children,
}: {
  tone?: StatusTone;
  dot?: boolean;
  icon?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Badge variant={VARIANT[tone]} dot={dot && !icon} className={className}>
      {icon}
      {children}
    </Badge>
  );
}
