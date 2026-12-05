"use client";
import {
  CloudSlashIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  ScalesIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { formatINR, formatNum, formatTime } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { useLookups } from "@/lib/selectors";
import type { PaymentMode, Trip, TripStatus } from "@/lib/types";

const PAY_TONE: Record<PaymentMode, "success" | "info" | "warning" | "muted"> = {
  cash: "success",
  upi: "info",
  credit: "warning",
  partial: "muted",
};

export function PaymentChip({ mode, className }: { mode: PaymentMode; className?: string }) {
  const t = useT();
  return (
    <Badge variant={PAY_TONE[mode]} dot className={className}>
      {t(`payment.${mode}`)}
    </Badge>
  );
}

const STATUS_TONE: Record<TripStatus, "muted" | "info" | "warning" | "success"> = {
  open: "muted",
  checked: "info",
  invoiced: "warning",
  ledgered: "success",
};

export function StatusPill({ status }: { status: TripStatus }) {
  const t = useT();
  if (status === "checked") {
    return (
      <Badge variant="muted">
        <LockSimpleIcon weight="bold" />
        {t(`status.${status}`)}
      </Badge>
    );
  }
  return (
    <Badge variant={STATUS_TONE[status]} dot>
      {t(`status.${status}`)}
    </Badge>
  );
}

export type AttentionKind = "manual" | "edited" | "deleted";

export function AttentionPill({ kind }: { kind: AttentionKind }) {
  const t = useT();
  if (kind === "manual")
    return (
      <Badge variant="warning">
        <ScalesIcon weight="bold" />
        {t("dashboard.manualWeight")}
      </Badge>
    );
  if (kind === "edited")
    return (
      <Badge variant="info">
        <PencilSimpleIcon weight="bold" />
        {t("dashboard.edited")}
      </Badge>
    );
  return (
    <Badge variant="danger">
      <TrashIcon weight="bold" />
      {t("dashboard.deleted")}
    </Badge>
  );
}

export function TripFlags({ trip }: { trip: Trip }) {
  const t = useT();
  return (
    <>
      {trip.weight?.manual && <AttentionPill kind="manual" />}
      {trip.edits.length > 0 && <AttentionPill kind="edited" />}
      {trip.pendingSync && (
        <Badge variant="muted">
          <CloudSlashIcon weight="bold" />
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
    <div className="flex items-center gap-3 px-5 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold">{c?.name}</p>
        <p className="truncate text-sm text-body">
          <span className="font-medium text-foreground">{v?.number}</span> ·{" "}
          {trip.lines
            .map(
              (l) =>
                `${t(`materials.${material(l.materialId)?.key}`)} ${formatNum(l.qty)} ${t(`units.${l.unit}`)}`,
            )
            .join(" + ")}
        </p>
        <p className="tnum mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          {formatTime(trip.createdAt, lang)} · {trip.challanNo}
          {trip.pendingSync && (
            <span className="inline-block size-2 rounded-full bg-warning animate-pulse-dot" />
          )}
        </p>
        {(trip.weight?.manual || trip.edits.length > 0 || trip.pendingSync) && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            <TripFlags trip={trip} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {!hideMoney && <span className="tnum text-[15px] font-bold">{formatINR(trip.total)}</span>}
        <PaymentChip mode={trip.paymentMode} />
      </div>
    </div>
  );
}
