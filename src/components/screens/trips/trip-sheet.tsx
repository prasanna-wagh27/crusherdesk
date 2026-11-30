"use client";
import {
  CheckIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  PrinterIcon,
  ReceiptIcon,
  SealCheckIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import type * as React from "react";
import { useState } from "react";
import { toast } from "sonner";
import { AttentionPill, PaymentChip, StatusPill } from "@/components/trip-bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { computeTotals, lineAmount, round2, tripPaid } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { PaymentMode, Trip, TripStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const FLOW: TripStatus[] = ["open", "checked", "invoiced", "ledgered"];

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-3 md:px-6">
      <dt className="shrink-0 text-[15px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-[15px] font-medium">{children}</dd>
    </div>
  );
}

function ReasonChips({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "min-h-11 rounded-xl border px-3 text-left text-sm font-semibold",
            value === o.value
              ? "border-primary bg-primary-soft text-primary-strong shadow-[inset_0_0_0_1px_var(--primary)]"
              : "border-input hover:bg-surface",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function TripSheet({ trip, onOpenChange }: { trip?: Trip; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const role = useApp((s) => s.ui.role);
  const markPrinted = useApp((s) => s.markPrinted);
  const setTripStatus = useApp((s) => s.setTripStatus);
  const deleteTrip = useApp((s) => s.deleteTrip);
  const restoreTrip = useApp((s) => s.restoreTrip);
  const { customer, vehicle, material } = useLookups();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const isOwner = role === "owner";

  if (!trip) return <Sheet open={false} onOpenChange={onOpenChange} />;
  const c = customer(trip.customerId);
  const v = vehicle(trip.vehicleId);
  const site = c?.sites.find((s) => s.id === trip.siteId);
  const paid = tripPaid(trip);
  const stepIdx = FLOW.indexOf(trip.status);

  const startEdit = () => (trip.status === "open" ? setEditOpen(true) : setUnlockOpen(true));

  return (
    <>
      <Sheet open={!!trip} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="md:max-w-2xl">
          <SheetHeader className="md:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="tnum text-xl font-bold">{trip.challanNo}</SheetTitle>
              <StatusPill status={trip.status} />
            </div>
            <SheetDescription className="tnum text-[15px]">
              {formatDate(trip.createdAt, "en", { weekday: "short" })}, {formatTime(trip.createdAt, "en")} ·{" "}
              {t("trips.createdBy", {
                name: t(trip.createdBy === "owner" ? "role.ownerName" : "role.operatorName"),
              })}
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto">
            {/* status flow */}
            <div className="px-5 pb-4 md:px-6">
              <ol className="flex items-center gap-1.5">
                {FLOW.map((s, i) => (
                  <li key={s} className="flex flex-1 flex-col gap-1.5">
                    <span className={cn("h-1.5 rounded-full", i <= stepIdx ? "bg-primary" : "bg-muted")} />
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        i === stepIdx
                          ? "text-foreground"
                          : i < stepIdx
                            ? "text-body"
                            : "text-muted-foreground",
                      )}
                    >
                      {t(`status.${s}`)}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            {(trip.edits.length > 0 || trip.weight?.manual || trip.pendingSync) && (
              <div className="flex flex-wrap gap-1.5 px-5 pb-4 md:px-6">
                {trip.weight?.manual && <AttentionPill kind="manual" />}
                {trip.edits.length > 0 && <AttentionPill kind="edited" />}
              </div>
            )}

            <dl className="divide-y border-y">
              <Fact label={t("common.vehicle")}>
                <span className="block font-semibold">{v?.number}</span>
                <span className="block text-sm font-normal text-muted-foreground">
                  {v?.kind} · {v?.driver}
                </span>
              </Fact>
              <Fact label={t("common.customer")}>
                <span className="block font-semibold">{c?.name}</span>
                <span className="block text-sm font-normal text-muted-foreground">
                  {site ? site.name : t("trips.pickup")}
                </span>
              </Fact>
              {trip.lines.map((l) => {
                const m = material(l.materialId);
                return (
                  <Fact key={l.materialId} label={t(`materials.${m?.key}`)}>
                    <span className="tnum block">
                      {formatNum(l.qty)} {t(`units.${l.unit}`)} × {formatINR(l.rate)}
                    </span>
                    <span className="tnum block font-semibold">{formatINR(l.amount)}</span>
                  </Fact>
                );
              })}
              {trip.freightMode === "separate" && trip.freightAmount > 0 && (
                <Fact label={t("trip.freight")}>
                  <span className="tnum">{formatINR(trip.freightAmount)}</span>
                </Fact>
              )}
              {trip.discount > 0 && (
                <Fact label={t("trip.discount")}>
                  <span className="tnum">− {formatINR(trip.discount)}</span>
                </Fact>
              )}
              {trip.royalty?.onBill && trip.royalty.amount > 0 && (
                <Fact label={t("challan.royalty")}>
                  <span className="tnum">{formatINR(trip.royalty.amount)}</span>
                </Fact>
              )}
              {trip.gst > 0 && (
                <Fact label={t("challan.gst")}>
                  <span className="tnum">{formatINR(trip.gst)}</span>
                </Fact>
              )}
              <Fact label={t("trip.total")}>
                <span className="tnum text-lg font-bold">{formatINR(trip.total)}</span>
              </Fact>
              <Fact label={t("trip.payment")}>
                <span className="flex items-center justify-end gap-2">
                  {trip.paymentMode === "partial" && (
                    <span className="tnum text-sm text-muted-foreground">
                      {formatINR(paid)} {t("paid")}
                    </span>
                  )}
                  <PaymentChip mode={trip.paymentMode} />
                </span>
              </Fact>
              <Fact label={t("trip.royalty")}>
                {trip.royalty ? (
                  <span className="flex items-center justify-end gap-1.5 font-mono text-sm font-semibold">
                    <SealCheckIcon weight="duotone" className="size-4 text-primary" />
                    {trip.royalty.passNo}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("trips.noPass")}</span>
                )}
              </Fact>
              {trip.weight && (
                <Fact label={t("trips.weight")}>
                  <span className="tnum">
                    {t("trips.netKg", { kg: formatNum(trip.weight.netKg) })}
                    {trip.weight.manual && (
                      <span className="block text-sm font-normal text-warning-strong">
                        {t("trips.manual")}
                      </span>
                    )}
                  </span>
                </Fact>
              )}
            </dl>

            {trip.edits.length > 0 && (
              <div className="px-5 pt-4 md:px-6">
                <p className="mb-2 text-sm font-semibold text-body">{t("trips.history")}</p>
                <ul className="flex flex-col gap-2">
                  {trip.edits.map((e) => (
                    <li key={e.at} className="rounded-xl border p-3 text-sm">
                      <p className="font-semibold">{e.change}</p>
                      <p className="text-muted-foreground">
                        {e.reason} · {formatTime(e.at, "en")} ·{" "}
                        {t(e.by === "owner" ? "role.ownerName" : "role.operatorName")}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-col gap-2 px-5 pt-5 pb-6 md:px-6">
              <div className="grid grid-cols-2 gap-2">
                <Button asChild variant="outline" size="lg">
                  <Link href={`/trips/challan/?id=${trip.id}`}>
                    <ReceiptIcon className="size-5" />
                    {t("trips.viewChallan")}
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    markPrinted(trip.id);
                    toast.success(t("trips.reprinted"));
                  }}
                >
                  <PrinterIcon className="size-5" />
                  {t("trips.reprint")}
                </Button>
              </div>
              {isOwner ? (
                <>
                  {trip.status === "open" && (
                    <Button
                      size="lg"
                      onClick={() => {
                        setTripStatus(trip.id, "checked");
                        toast.success(t("trips.markedChecked"));
                      }}
                    >
                      <CheckIcon weight="bold" className="size-5" />
                      {t("trips.markChecked")}
                    </Button>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" size="lg" onClick={startEdit}>
                      {trip.status === "open" ? (
                        <PencilSimpleIcon className="size-5" />
                      ) : (
                        <LockSimpleIcon className="size-5" />
                      )}
                      {t("trips.edit")}
                    </Button>
                    <Button
                      variant="outline"
                      size="lg"
                      className="text-destructive hover:bg-danger-soft"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <TrashIcon className="size-5" />
                      {t("trips.delete")}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="flex items-center gap-2 pt-1 text-sm text-muted-foreground">
                  <LockSimpleIcon className="size-4" />
                  {t("trips.ownerOnly")}
                </p>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <UnlockDialog
        open={unlockOpen}
        onOpenChange={setUnlockOpen}
        status={trip.status}
        onUnlocked={() => {
          setUnlockOpen(false);
          setEditOpen(true);
        }}
      />
      {editOpen && <EditDialog trip={trip} onClose={() => setEditOpen(false)} />}
      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        trip={trip}
        onDelete={(reason) => {
          deleteTrip(trip.id, reason);
          setDeleteOpen(false);
          onOpenChange(false);
          toast(t("trips.deleted"), {
            action: {
              label: t("trips.undo"),
              onClick: () => {
                restoreTrip(trip.id);
                toast.success(t("trips.restored"));
              },
            },
          });
        }}
      />
    </>
  );
}

function UnlockDialog({
  open,
  onOpenChange,
  status,
  onUnlocked,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  status: TripStatus;
  onUnlocked: () => void;
}) {
  const t = useT();
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const submit = () => {
    if (pin === "1234") {
      setPin("");
      setWrong(false);
      onUnlocked();
    } else setWrong(true);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <span className="mb-2 grid size-11 place-items-center rounded-xl bg-primary-soft text-primary">
            <LockSimpleIcon weight="duotone" className="size-6" />
          </span>
          <DialogTitle>{t("trips.lockedTitle")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {t("trips.lockedBody", { status: t(`status.${status}`).toLowerCase() })}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="pin" className="text-sm font-semibold text-body">
            {t("trips.pin")}
          </label>
          <Input
            id="pin"
            inputMode="numeric"
            type="password"
            maxLength={4}
            autoFocus
            value={pin}
            aria-invalid={wrong || undefined}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, ""));
              setWrong(false);
            }}
            className="tnum text-center text-2xl tracking-[0.5em]"
          />
          <p className={cn("text-sm", wrong ? "font-medium text-destructive" : "text-muted-foreground")}>
            {wrong ? t("trips.pinWrong") : t("trips.pinHint")}
          </p>
          <DialogFooter className="mt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pin.length < 4}>
              {t("trips.unlock")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const editTrip = useApp((s) => s.editTrip);
  const { material } = useLookups();
  const line = trip.lines[0];
  const m = material(line.materialId)!;
  const [qty, setQty] = useState(String(line.qty));
  const [rate, setRate] = useState(String(line.rate));
  const [pay, setPay] = useState<PaymentMode>(trip.paymentMode === "partial" ? "credit" : trip.paymentMode);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");

  const q = Number.parseFloat(qty) || 0;
  const r = Number.parseFloat(rate) || 0;
  const changes: string[] = [];
  if (round2(q) !== line.qty)
    changes.push(`${t("Qty")} ${formatNum(line.qty)} → ${formatNum(q)} ${t(`units.${line.unit}`)}`);
  if (r !== line.rate) changes.push(`${t("Rate")} ${formatINR(line.rate)} → ${formatINR(r)}`);
  const origPay = trip.paymentMode === "partial" ? "credit" : trip.paymentMode;
  if (pay !== origPay) changes.push(`${t(`payment.${trip.paymentMode}`)} → ${t(`payment.${pay}`)}`);
  const reasons = ["qty", "rate", "payment", "other"].map((k) => ({
    value: k,
    label: t(`trips.editReasons.${k}`),
  }));

  const save = () => {
    const newLine = { ...line, qty: round2(q), rate: r };
    newLine.amount = lineAmount(newLine, m);
    const lines = [newLine, ...trip.lines.slice(1)];
    const totals = computeTotals({
      lines,
      freightMode: trip.freightMode,
      freightAmount: trip.freightAmount,
      discount: trip.discount,
      royalty: trip.royalty,
      gstRate: trip.gst > 0 ? settings.gstRate : 0,
    });
    const reasonText = `${t(`trips.editReasons.${reason}`)}${note.trim() ? ` – ${note.trim()}` : ""}`;
    editTrip(
      trip.id,
      {
        lines,
        subtotal: totals.subtotal,
        gst: totals.gst,
        total: totals.total,
        paymentMode: pay,
        paidAmount: pay === trip.paymentMode ? trip.paidAmount : 0,
      },
      { reason: reasonText, change: changes.join(" · ") },
    );
    toast.success(t("trips.edited", { no: trip.challanNo }));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="tnum">{t("trips.editTitle", { no: trip.challanNo })}</DialogTitle>
          <DialogDescription className="text-[15px]">{t("trips.editSub")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="e-qty" className="mb-1.5 block text-sm font-semibold text-body">
              {t(`materials.${m.key}`)} · {t(`units.${line.unit}`)}
            </label>
            <Input
              id="e-qty"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))}
              className="tnum font-semibold"
            />
          </div>
          <div>
            <label htmlFor="e-rate" className="mb-1.5 block text-sm font-semibold text-body">
              {t("trip.rate")} ({line.rateUnit === "brass" ? t("units.perBrass") : t("units.perTon")})
            </label>
            <Input
              id="e-rate"
              inputMode="numeric"
              value={rate}
              onChange={(e) => setRate(e.target.value.replace(/[^\d]/g, ""))}
              className="tnum font-semibold"
            />
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-semibold text-body">{t("trip.payment")}</p>
          <div className="grid grid-cols-3 gap-2">
            {(["cash", "upi", "credit"] as PaymentMode[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPay(p)}
                aria-pressed={pay === p}
                className={cn(
                  "min-h-11 rounded-xl border text-sm font-semibold",
                  pay === p
                    ? "border-primary bg-primary-soft text-primary-strong shadow-[inset_0_0_0_1px_var(--primary)]"
                    : "border-input hover:bg-surface",
                )}
              >
                {t(`payment.${p}`)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-semibold text-body">{t("trips.reason")}</p>
          <ReasonChips options={reasons} value={reason} onChange={setReason} />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("trips.reasonNote")}
            className="mt-2"
          />
        </div>
        {changes.length > 0 && (
          <p className="tnum rounded-xl bg-surface px-3.5 py-2.5 text-sm font-medium">
            {changes.join(" · ")}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={save} disabled={!changes.length || !reason || q <= 0}>
            {changes.length ? t("trips.saveChanges") : t("trips.noChange")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  open,
  onOpenChange,
  trip,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  trip: Trip;
  onDelete: (reason: string) => void;
}) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const reasons = ["duplicate", "empty", "wrong", "other"].map((k) => ({
    value: k,
    label: t(`trips.deleteReasons.${k}`),
  }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <span className="mb-2 grid size-11 place-items-center rounded-xl bg-danger-soft text-destructive">
            <TrashIcon weight="duotone" className="size-6" />
          </span>
          <DialogTitle className="tnum">{t("trips.deleteTitle", { no: trip.challanNo })}</DialogTitle>
          <DialogDescription className="text-[15px]">{t("trips.deleteSub")}</DialogDescription>
        </DialogHeader>
        <div>
          <p className="mb-1.5 text-sm font-semibold text-body">{t("trips.reason")}</p>
          <ReasonChips options={reasons} value={reason} onChange={setReason} />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("trips.reasonNote")}
            className="mt-2"
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={!reason}
            onClick={() => {
              onDelete(`${t(`trips.deleteReasons.${reason}`)}${note.trim() ? ` – ${note.trim()}` : ""}`);
              setReason("");
              setNote("");
            }}
          >
            <TrashIcon className="size-5" />
            {t("trips.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
