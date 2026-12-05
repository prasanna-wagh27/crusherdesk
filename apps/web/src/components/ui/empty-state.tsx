import type { Icon } from "@phosphor-icons/react";
import type * as React from "react";

export function EmptyState({
  icon: EmptyIcon,
  title,
  children,
  action,
}: {
  icon?: Icon;
  title: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
      {EmptyIcon && (
        <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary">
          <EmptyIcon weight="duotone" className="size-6" />
        </span>
      )}
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="max-w-sm text-[15px] text-muted-foreground">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
