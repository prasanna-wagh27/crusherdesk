"use client";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CoffeeIcon,
  DotsThreeCircleIcon,
  GasPumpIcon,
  type Icon,
  LightningIcon,
  LockSimpleIcon,
  PaperclipIcon,
  PlusIcon,
  ReceiptIcon,
  UsersThreeIcon,
  WrenchIcon,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChoiceGrid,
  EmptyState,
  Field,
  NumberInput,
  num,
  Page,
  PageHeader,
  StatTile,
  TableHead,
} from "@/components/page-bits";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DAY_MS, isSameDay, startOfDay } from "@/lib/calc";
import { formatDate, formatINR, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { type CashRow, cashDay } from "@/lib/ledgers";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { ExpenseCategory, PlantId } from "@/lib/types";
import { cn } from "@/lib/utils";

export const EXPENSE: Record<ExpenseCategory, { label: string; icon: Icon }> = {
  diesel: { label: "Diesel", icon: GasPumpIcon },
  labour: { label: "Labour", icon: UsersThreeIcon },
  tea: { label: "Tea & food", icon: CoffeeIcon },
  repairs: { label: "Repairs", icon: WrenchIcon },
  electricity: { label: "Electricity", icon: LightningIcon },
  other: { label: "Other", icon: DotsThreeCircleIcon },
};

export function OwnerOnly() {
  const t = useT();
  return (
    <Page>
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-muted">
          <LockSimpleIcon className="size-6 text-muted-foreground" />
        </span>
        <p className="text-lg font-bold">{t("Owner only")}</p>
        <p className="text-[15px] text-body">
          {t("Switch to the owner role from the demo menu to see this screen.")}
        </p>
      </div>
    </Page>
  );
}

export function CashbookScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "owner" ? <Cashbook /> : <OwnerOnly />;
}

function Cashbook() {
  const t = useT();
  const router = useRouter();
  const plant = useApp((s) => s.ui.plant);
  const trips = useApp((s) => s.trips);
  const payments = useApp((s) => s.payments);
  const expenses = useApp((s) => s.expenses);
  const settings = useApp((s) => s.settings);
  const { customer } = useLookups();
  const [offset, setOffset] = useState(0);
  const [addOpen, setAddOpen] = useState(false);

  const day = new Date(startOfDay(new Date()).getTime() - offset * DAY_MS);
  const isToday = offset === 0;
  const openingToday =
    plant === "all" ? settings.openingCash.p1 + settings.openingCash.p2 : settings.openingCash[plant];
  const book = useMemo(
    () => cashDay(day, plant, openingToday, trips, payments, expenses),
    // biome-ignore lint/correctness/useExhaustiveDependencies: day is derived from offset
    [offset, plant, openingToday, trips, payments, expenses],
  );

  const byCategory = useMemo(() => {
    const m = new Map<ExpenseCategory, number>();
    for (const r of book.rows)
      if (r.expense) m.set(r.expense.category, (m.get(r.expense.category) ?? 0) + r.amountOut);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [book]);

  const describe = (r: CashRow) => {
    if (r.kind === "sale" && r.trip)
      return {
        title: customer(r.trip.customerId)?.name ?? "",
        sub: `${r.trip.paymentMode === "partial" ? t("Part payment") : t("Cash sale")} · ${r.trip.challanNo}`,
        icon: ArrowDownLeftIcon,
      };
    if (r.kind === "payment" && r.payment)
      return {
        title: customer(r.payment.customerId)?.name ?? "",
        sub: t("Udhari collected in cash"),
        icon: ArrowDownLeftIcon,
      };
    const e = r.expense!;
    return { title: t(EXPENSE[e.category].label), sub: e.note, icon: EXPENSE[e.category].icon };
  };
  const open = (r: CashRow) => {
    if (r.trip) router.push(`/trips/?trip=${r.trip.id}`);
    else if (r.payment) router.push(`/customers/view/?id=${r.payment.customerId}`);
  };

  const dayLabel = isToday
    ? t("Today, {date}", { date: formatDate(day, "en") })
    : offset === 1
      ? t("Yesterday, {date}", { date: formatDate(day, "en") })
      : formatDate(day, "en", { weekday: "long" });

  return (
    <Page>
      <PageHeader
        title={t("nav.cashbook")}
        sub={`${t("Cash at the plant only")} · ${plant === "all" ? t("plant.all") : t(`plant.${plant}`)}`}
        actions={
          <>
            <div className="inline-flex h-11 items-center rounded-xl border border-input bg-card">
              <button
                type="button"
                aria-label={t("Previous day")}
                disabled={offset >= 6}
                onClick={() => setOffset((o) => o + 1)}
                className="grid h-full w-11 place-items-center rounded-l-xl hover:bg-surface disabled:opacity-40"
              >
                <CaretLeftIcon weight="bold" className="size-4" />
              </button>
              <span className="tnum min-w-[150px] px-2 text-center text-[15px] font-semibold">
                {dayLabel}
              </span>
              <button
                type="button"
                aria-label={t("Next day")}
                disabled={isToday}
                onClick={() => setOffset((o) => o - 1)}
                className="grid h-full w-11 place-items-center rounded-r-xl hover:bg-surface disabled:opacity-40"
              >
                <CaretRightIcon weight="bold" className="size-4" />
              </button>
            </div>
            {isToday && (
              <Button onClick={() => setAddOpen(true)}>
                <PlusIcon weight="bold" className="size-4" />
                {t("Add expense")}
              </Button>
            )}
          </>
        }
      />

      <section className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <StatTile
          label={t("Opening cash")}
          value={formatINR(book.opening)}
          sub={t("From the previous day")}
        />
        <StatTile
          label={t("Cash in")}
          value={formatINR(book.cashIn)}
          sub={t("{n} entries", { n: book.rows.filter((r) => r.amountIn > 0).length })}
          icon={ArrowDownLeftIcon}
        />
        <StatTile
          label={t("Cash out")}
          value={formatINR(book.cashOut)}
          sub={t("{n} expenses", { n: book.rows.filter((r) => r.amountOut > 0).length })}
          icon={ArrowUpRightIcon}
        />
        <div className="flex min-w-0 flex-col rounded-2xl border border-primary bg-primary-soft p-4 md:p-5">
          <span className="truncate text-[15px] font-semibold text-body">
            {isToday ? t("Cash in hand") : t("Closing cash")}
          </span>
          <span className="tnum mt-1 truncate text-[24px] leading-tight font-bold tracking-[-0.02em] md:text-[28px]">
            {formatINR(book.closing)}
          </span>
          <span className="mt-0.5 truncate text-sm text-body">{t("Count the box against this")}</span>
        </div>
      </section>

      <section className="grid items-start gap-5 md:gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>{t("Entries")}</CardTitle>
              <CardDescription>{t("In the order the cash moved")}</CardDescription>
            </div>
          </CardHeader>
          <Panel>
            {book.rows.length === 0 ? (
              <EmptyState>{t("No cash moved on this day.")}</EmptyState>
            ) : (
              <>
                <ul className="divide-y md:hidden">
                  {book.rows.map((r) => {
                    const d = describe(r);
                    const RowIcon = d.icon;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => open(r)}
                          className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface"
                        >
                          <span
                            className={cn(
                              "grid size-9 shrink-0 place-items-center rounded-xl",
                              r.amountIn > 0 ? "bg-success-soft text-success" : "bg-muted text-body",
                            )}
                          >
                            <RowIcon weight="bold" className="size-4.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[15px] font-semibold">{d.title}</p>
                            <p className="tnum truncate text-sm text-muted-foreground">
                              {formatTime(r.date, "en")} · {d.sub}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p
                              className={cn(
                                "tnum text-[15px] font-bold",
                                r.amountIn > 0 ? "text-success-strong" : "text-foreground",
                              )}
                            >
                              {r.amountIn > 0 ? `+${formatINR(r.amountIn)}` : `−${formatINR(r.amountOut)}`}
                            </p>
                            <p className="tnum text-xs text-muted-foreground">{formatINR(r.balance)}</p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <table className="hidden w-full text-[15px] md:table">
                  <TableHead>
                    <th>{t("Time")}</th>
                    <th>{t("Particulars")}</th>
                    <th className="text-right">{t("In")}</th>
                    <th className="text-right">{t("Out")}</th>
                    <th className="text-right">{t("Balance")}</th>
                  </TableHead>
                  <tbody className="divide-y">
                    <tr className="text-body">
                      <td className="py-3 pr-3 pl-5" />
                      <td className="py-3 pr-3 font-semibold">{t("Opening cash")}</td>
                      <td className="py-3 pr-3" />
                      <td className="py-3 pr-3" />
                      <td className="tnum py-3 pr-5 text-right font-semibold">{formatINR(book.opening)}</td>
                    </tr>
                    {book.rows.map((r) => {
                      const d = describe(r);
                      const link = !!(r.trip || r.payment);
                      return (
                        <tr
                          key={r.id}
                          onClick={link ? () => open(r) : undefined}
                          className={cn(link && "cursor-pointer hover:bg-surface")}
                        >
                          <td className="tnum py-3 pr-3 pl-5 align-top whitespace-nowrap text-muted-foreground">
                            {formatTime(r.date, "en")}
                          </td>
                          <td className="py-3 pr-3">
                            <span className="flex items-center gap-1.5 font-semibold">
                              {d.title}
                              {r.expense?.billPhoto && (
                                <PaperclipIcon
                                  className="size-4 text-muted-foreground"
                                  aria-label={t("Bill attached")}
                                />
                              )}
                            </span>
                            <span className="tnum block text-sm text-muted-foreground">{d.sub}</span>
                          </td>
                          <td className="tnum py-3 pr-3 text-right align-top font-semibold text-success-strong">
                            {r.amountIn > 0 ? formatINR(r.amountIn) : ""}
                          </td>
                          <td className="tnum py-3 pr-3 text-right align-top font-semibold">
                            {r.amountOut > 0 ? formatINR(r.amountOut) : ""}
                          </td>
                          <td className="tnum py-3 pr-5 text-right align-top text-body">
                            {formatINR(r.balance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t bg-primary-soft font-bold">
                      <td className="py-3.5 pr-3 pl-5" />
                      <td className="py-3.5 pr-3">{isToday ? t("Cash in hand") : t("Closing cash")}</td>
                      <td className="tnum py-3.5 pr-3 text-right">{formatINR(book.cashIn)}</td>
                      <td className="tnum py-3.5 pr-3 text-right">{formatINR(book.cashOut)}</td>
                      <td className="tnum py-3.5 pr-5 text-right text-lg">{formatINR(book.closing)}</td>
                    </tr>
                  </tfoot>
                </table>
              </>
            )}
          </Panel>
        </Card>

        <div className="flex flex-col gap-5 md:gap-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>{t("Spent on")}</CardTitle>
                <CardDescription>{t("Expenses for the day")}</CardDescription>
              </div>
            </CardHeader>
            <Panel>
              {byCategory.length === 0 ? (
                <EmptyState>{t("No expenses.")}</EmptyState>
              ) : (
                <ul className="divide-y">
                  {byCategory.map(([cat, amt]) => {
                    const CatIcon = EXPENSE[cat].icon;
                    return (
                      <li key={cat} className="flex items-center gap-3 px-5 py-3">
                        <CatIcon weight="duotone" className="size-5 text-primary" />
                        <span className="flex-1 text-[15px]">{t(EXPENSE[cat].label)}</span>
                        <span className="tnum text-[15px] font-semibold">{formatINR(amt)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>{t("Not in the cash box")}</CardTitle>
                <CardDescription>{t("Went straight to the bank")}</CardDescription>
              </div>
            </CardHeader>
            <Panel className="divide-y">
              <div className="flex items-center justify-between gap-3 px-5 py-3">
                <span className="flex items-center gap-2.5 text-[15px] text-body">
                  <span className="size-2.5 rounded-full bg-info" />
                  {t("UPI")}
                </span>
                <span className="tnum text-[15px] font-semibold">{formatINR(book.upi)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 px-5 py-3">
                <span className="flex items-center gap-2.5 text-[15px] text-body">
                  <span className="size-2.5 rounded-full bg-[#a8a8a8]" />
                  {t("Cheques")}
                </span>
                <span className="tnum text-[15px] font-semibold">{formatINR(book.cheque)}</span>
              </div>
            </Panel>
          </Card>
        </div>
      </section>

      <ExpenseDialog open={addOpen} onOpenChange={setAddOpen} />
    </Page>
  );
}

function ExpenseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const addExpense = useApp((s) => s.addExpense);
  const globalPlant = useApp((s) => s.ui.plant);
  const expenses = useApp((s) => s.expenses);
  const [cat, setCat] = useState<ExpenseCategory>();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [plant, setPlant] = useState<PlantId>(globalPlant === "all" ? "p1" : globalPlant);
  const [bill, setBill] = useState(false);
  const [err, setErr] = useState<"cat" | "amt" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setCat(undefined);
    setAmount("");
    setNote("");
    setBill(false);
    setErr(null);
  };
  const spentToday = expenses
    .filter((e) => isSameDay(e.date, new Date()) && (globalPlant === "all" || e.plantId === globalPlant))
    .reduce((s, e) => s + e.amount, 0);

  const save = () => {
    if (!cat) return setErr("cat");
    if (num(amount) <= 0) return setErr("amt");
    addExpense({
      plantId: plant,
      category: cat,
      amount: Math.round(num(amount)),
      note: note.trim() || t(EXPENSE[cat].label),
      billPhoto: bill ? "attached" : undefined,
    });
    toast.success(
      t("{label} {amount} added", { label: t(EXPENSE[cat].label), amount: formatINR(num(amount)) }),
      {
        description: t("Spent today {amount}", { amount: formatINR(spentToday + num(amount)) }),
      },
    );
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
          <DialogTitle>{t("Add expense")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {t("Cash paid out from the plant today.")}
          </DialogDescription>
        </DialogHeader>
        <Field label={t("What for")}>
          <ChoiceGrid
            value={cat}
            onChange={(v) => {
              setCat(v);
              setErr(null);
            }}
            options={(Object.keys(EXPENSE) as ExpenseCategory[]).map((k) => ({
              value: k,
              label: t(EXPENSE[k].label),
              icon: EXPENSE[k].icon,
            }))}
          />
          {err === "cat" && (
            <p className="mt-1.5 text-sm font-semibold text-destructive">
              {t("Pick what the money was for")}
            </p>
          )}
        </Field>
        <Field label={t("Amount")} htmlFor="ex-amt">
          <NumberInput
            id="ex-amt"
            prefix="₹"
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setErr(null);
            }}
            className="h-14 text-xl"
            aria-invalid={err === "amt" || undefined}
          />
          {err === "amt" && (
            <p className="mt-1.5 text-sm font-semibold text-destructive">{t("Enter the amount")}</p>
          )}
        </Field>
        <Field label={t("Note")} htmlFor="ex-note">
          <Input
            id="ex-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("e.g. Loader diesel 60 L")}
          />
        </Field>
        {globalPlant === "all" && (
          <Field label={t("Plant")}>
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
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) setBill(true);
          }}
        />
        <button
          type="button"
          onClick={() => (bill ? setBill(false) : fileRef.current?.click())}
          className={cn(
            "flex h-12 items-center gap-2.5 rounded-xl border border-dashed px-3.5 text-[15px] font-semibold",
            bill ? "border-success text-success-strong" : "border-input text-body hover:bg-surface",
          )}
        >
          {bill ? <ReceiptIcon weight="fill" className="size-5" /> : <PaperclipIcon className="size-5" />}
          {bill ? t("Bill photo attached · tap to remove") : t("Attach bill photo")}
        </button>
        <DialogFooter className="mt-1">
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button size="lg" onClick={save}>
            {t("Save expense")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
