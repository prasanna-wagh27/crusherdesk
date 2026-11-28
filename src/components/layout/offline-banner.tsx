"use client";
import { ArrowsClockwiseIcon, CloudArrowUpIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";

/** Seeded "pending" count so the banner reads naturally even before new trips are added */
const BASE_PENDING = 3;

export function OfflineBanner() {
  const t = useT();
  const offline = useApp((s) => s.ui.offline);
  const syncing = useApp((s) => s.ui.syncing);
  const pending = useApp((s) => s.trips.filter((x) => x.pendingSync).length);
  const wasSyncing = useRef(false);
  const lastPending = useRef(0);
  if (syncing && !wasSyncing.current) lastPending.current = pending + BASE_PENDING;

  useEffect(() => {
    if (wasSyncing.current && !syncing) toast.success(t("demo.synced"));
    wasSyncing.current = syncing;
  }, [syncing, t]);

  if (!offline && !syncing) return null;
  if (syncing) {
    return (
      <div className="no-print relative overflow-hidden bg-success text-white">
        <div className="absolute inset-y-0 left-0 w-full origin-left animate-[grow_2.2s_ease-out_forwards] bg-white/20" />
        <div className="relative flex h-9 items-center justify-center gap-2 text-sm font-semibold">
          <ArrowsClockwiseIcon weight="bold" className="size-4 animate-spin" />
          {t("demo.syncing", { n: lastPending.current })}
          <CloudArrowUpIcon weight="bold" className="size-4" />
        </div>
      </div>
    );
  }
  return (
    <div className="no-print flex h-9 items-center justify-center gap-2 bg-ink text-sm font-semibold text-white">
      <WifiSlashIcon weight="bold" className="size-4 text-warning" />
      {t("demo.offlineBanner", { n: pending + BASE_PENDING })}
    </div>
  );
}
