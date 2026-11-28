"use client";
import { CloudOff, Lock, PenLine, Scale } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatINR, formatNum, formatTime } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { useLookups } from "@/lib/selectors";
import type { PaymentMode, Trip, TripStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAY_STYLE: Record<PaymentMode, "success" | "info" | "warning" | "muted"> = {
  cash: "success",
  upi: "info",
  credit: "warning",
  partial: "muted",
};

export function PaymentChip({ mode, className }: { mode: PaymentMode; className?: string }) {
  const t = useT();
  return (
    <Badge variant={PAY_STYLE[mode]} className={className}>
      {t(`payment.${mode}`)}
    </Badge>
  );
}

const STATUS_STYLE: Record<TripStatus, "muted" | "info" | "warning" | "success"> = {
  open: "muted",
  checked: "info",
  invoiced: "warning",
  ledgered: "success",
};

export function StatusPill({ status }: { status: TripStatus }) {
  const t = useT();
  return (
    <Badge variant={STATUS_STYLE[status]}>
      {status === "checked" && <Lock />}
      {t(`status.${status}`)}
    </Badge>
  );
}

export function TripFlags({ trip }: { trip: Trip }) {
  const t = useT();
  return (
    <>
      {trip.weight?.manual && (
        <Badge variant="warning">
          <Scale />
          {t("dashboard.manualWeight")}
        </Badge>
      )}
      {trip.edits.length > 0 && (
        <Badge variant="info">
          <PenLine />
          {t("dashboard.edited")}
        </Badge>
      )}
      {trip.pendingSync && (
        <Badge variant="muted">
          <CloudOff />
          {t("common.pendingSync")}
        </Badge>
      )}
    </>
  );
}

export function TripRow({ trip, hideMoney }: { trip: Trip; hideMoney?: boolean }) {
  const lang = useLang();
  const t = useT();
  const { customer, vehicle, material } = useLookups();
  const c = customer(trip.customerId);
  const v = vehicle(trip.vehicleId);
  return (
    <div className="flex items-center gap-3 py-3">
      <div className="relative w-14 shrink-0">
        <span className="tnum text-xs font-medium text-muted-foreground">{formatTime(trip.createdAt, lang)}</span>
        {trip.pendingSync && (
          <span className="ml-1 inline-block size-2 rounded-full bg-warning animate-pulse-dot" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{c?.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">{v?.number}</span> ·{" "}
          {trip.lines
            .map((l) => `${t(`materials.${material(l.materialId)?.key}`)} ${formatNum(l.qty)} ${t(`units.${l.unit}`)}`)
            .join(" + ")}
        </p>
        {(trip.weight?.manual || trip.edits.length > 0 || trip.pendingSync) && (
          <div className="mt-1 flex flex-wrap gap-1">
            <TripFlags trip={trip} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {!hideMoney && <span className="tnum text-sm font-semibold">{formatINR(trip.total)}</span>}
        <PaymentChip mode={trip.paymentMode} />
      </div>
    </div>
  );
}
