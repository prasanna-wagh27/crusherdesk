"use client";
import Link from "next/link";
import type * as React from "react";
import { toast } from "sonner";
import { useT } from "@/lib/i18n";
import type { NavItem } from "@/lib/nav";

/** Link that falls back to a friendly toast for screens not yet built */
export function NavLink({
  item,
  className,
  children,
  onNavigate,
}: {
  item: NavItem;
  className?: string;
  children: React.ReactNode;
  onNavigate?: () => void;
}) {
  const t = useT();
  if (!item.built) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => {
          toast(t(item.key), { description: t("common.comingSoon") });
          onNavigate?.();
        }}
      >
        {children}
      </button>
    );
  }
  return (
    <Link href={item.href} className={className} onClick={onNavigate}>
      {children}
    </Link>
  );
}
