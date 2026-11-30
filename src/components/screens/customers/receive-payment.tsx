"use client";
import { useT } from "@/lib/i18n";
import { BankIcon, MoneyIcon, QrCodeIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGrid, Field, NumberInput, num } from "@/components/page-bits";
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
import { formatINR } from "@/lib/format";
import { useApp } from "@/lib/store";
import type { Customer, PlantId } from "@/lib/types";
import { cn } from "@/lib/utils";

type Mode = "cash" | "upi" | "cheque";

export function ReceivePaymentDialog({
  customer,
  balance,
  overdueAmount,
  open,
  onOpenChange,
}: {
  customer: Customer;
  balance: number;
  overdueAmount: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const addPayment = useApp((s) => s.addPayment);
  const globalPlant = useApp((s) => s.ui.plant);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<Mode>("cash");
  const [ref, setRef] = useState("");
  const [plant, setPlant] = useState<PlantId>(globalPlant === "all" ? "p1" : globalPlant);
  const [error, setError] = useState(false);

  const amt = num(amount);
  const after = balance - amt;
  const quick = [
    balance > 0 && { label: t("Full {amount}", { amount: formatINR(balance) }), value: balance },
    overdueAmount > 0 &&
      overdueAmount < balance && {
        label: t("Overdue {amount}", { amount: formatINR(overdueAmount) }),
        value: overdueAmount,
      },
    balance > 50000 && { label: formatINR(50000), value: 50000 },
  ].filter(Boolean) as { label: string; value: number }[];

  const reset = () => {
    setAmount("");
    setMode("cash");
    setRef("");
    setError(false);
  };

  const save = () => {
    if (amt <= 0) {
      setError(true);
      return;
    }
    addPayment({
      customerId: customer.id,
      plantId: plant,
      amount: Math.round(amt),
      mode,
      reference: ref.trim() || undefined,
      isAdvance: after < 0 || undefined,
    });
    toast.success(t("{amount} received from {name}", { amount: formatINR(amt), name: customer.name }), {
      description:
        after > 0
          ? t("Balance now {amount}", { amount: formatINR(after) })
          : after < 0
            ? t("{amount} kept as advance", { amount: formatINR(-after) })
            : t("Account settled"),
    });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Receive payment")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {t("{name} owes", { name: customer.name })}{" "}
            <span className="tnum font-semibold text-foreground">{formatINR(Math.max(0, balance))}</span>
          </DialogDescription>
        </DialogHeader>

        <Field
          label={t("Amount")}
          htmlFor="rp-amt"
          hint={
            amt > 0
              ? after > 0
                ? t("Balance after this: {amount}", { amount: formatINR(after) })
                : after < 0
                  ? t("{amount} more than due – kept as advance", { amount: formatINR(-after) })
                  : t("This settles the account")
              : undefined
          }
        >
          <NumberInput
            id="rp-amt"
            prefix="₹"
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setError(false);
            }}
            aria-invalid={error || undefined}
            className="h-14 text-xl"
            autoFocus
          />
          {error && (
            <p className="mt-1.5 text-sm font-semibold text-destructive">{t("Enter the amount received")}</p>
          )}
        </Field>
        {quick.length > 0 && (
          <div className="-mt-1 flex flex-wrap gap-2">
            {quick.map((x) => (
              <button
                key={x.label}
                type="button"
                onClick={() => {
                  setAmount(String(x.value));
                  setError(false);
                }}
                className={cn(
                  "tnum h-9 rounded-full border px-3 text-sm font-semibold",
                  amt === x.value
                    ? "border-primary bg-primary-soft text-primary-strong"
                    : "border-input hover:bg-surface",
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}

        <Field label={t("Paid by")}>
          <ChoiceGrid
            value={mode}
            onChange={setMode}
            options={[
              { value: "cash", label: t("payment.cash"), icon: MoneyIcon },
              { value: "upi", label: t("payment.upi"), icon: QrCodeIcon },
              { value: "cheque", label: t("payment.cheque"), icon: BankIcon },
            ]}
          />
        </Field>

        {mode !== "cash" && (
          <Field label={mode === "upi" ? t("UPI reference") : t("Cheque no. and bank")} htmlFor="rp-ref">
            <Input
              id="rp-ref"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder={mode === "upi" ? t("e.g. 612345678901") : t("e.g. 400231 · SBI Chakan")}
            />
          </Field>
        )}

        {globalPlant === "all" && (
          <Field label={t("Received at")}>
            <ChoiceGrid
              cols={2}
              value={plant}
              onChange={setPlant}
              options={[
                { value: "p1", label: t("plant.p1Short") },
                { value: "p2", label: t("plant.p2Short") },
              ]}
            />
          </Field>
        )}

        <DialogFooter className="mt-1">
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button size="lg" onClick={save}>
            {t("Save payment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
