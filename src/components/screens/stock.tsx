"use client";
import {
  ArrowsDownUpIcon,
  FactoryIcon,
  MinusIcon,
  PackageIcon,
  PlusIcon,
  TruckIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChoiceGrid,
  Field,
  NumberInput,
  num,
  Page,
  PageHeader,
  Segmented,
  StatTile,
  TableHead,
} from "@/components/page-bits";
import { Badge } from "@/components/ui/badge";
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
import { round2 } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { type StockLine, stockSummary } from "@/lib/ledgers";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { OwnerOnly } from "./cashbook";

const LOW_DAYS = 3;
const q1 = (n: number) => formatNum(Math.round(n * 10) / 10);

function level(line: StockLine) {
  if (line.closing <= 0) return "out" as const;
  if (line.daysLeft !== null && line.daysLeft < LOW_DAYS) return "low" as const;
  return "ok" as const;
}

function LevelPill({ line }: { line: StockLine }) {
  const t = useT();
  const l = level(line);
  if (l === "out")
    return (
      <Badge variant="danger" dot>
        {t("Out of stock")}
      </Badge>
    );
  if (l === "low")
    return (
      <Badge variant="warning">
        <WarningIcon weight="fill" />
        {t("Low")}
      </Badge>
    );
  return null;
}

export function StockScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "owner" ? <Stock /> : <OwnerOnly />;
}

function Stock() {
  const t = useT();
  const materials = useApp((s) => s.materials);
  const trips = useApp((s) => s.trips);
  const entries = useApp((s) => s.stockEntries);
  const purchases = useApp((s) => s.purchases);
  const { material } = useLookups();
  const [dialog, setDialog] = useState<"production" | "adjust" | null>(null);

  const lines = useMemo(() => stockSummary(materials, trips, entries), [materials, trips, entries]);
  const total = lines.reduce((s, l) => s + Math.max(0, l.closing), 0);
  const producedToday = lines.reduce((s, l) => s + l.producedToday, 0);
  const soldToday = lines.reduce((s, l) => s + l.soldToday, 0);
  const low = lines.filter((l) => level(l) !== "ok");
  const boulderTons = purchases.reduce((s, p) => s + p.qtyTon, 0);
  const recent = [...entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);

  return (
    <Page>
      <PageHeader
        title={t("nav.stock")}
        sub={t("Both plants together · in brass")}
        actions={
          <>
            <Button variant="outline" onClick={() => setDialog("adjust")}>
              <ArrowsDownUpIcon className="size-5" />
              {t("Adjust")}
            </Button>
            <Button onClick={() => setDialog("production")}>
              <PlusIcon weight="bold" className="size-4" />
              {t("Add production")}
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <StatTile
          label={t("In stock")}
          value={`${q1(total)} ${t("br")}`}
          sub={t("{n} materials", { n: materials.length })}
          icon={PackageIcon}
        />
        <StatTile
          label={t("Made today")}
          value={`${q1(producedToday)} ${t("br")}`}
          sub={t("Entered by the supervisor")}
          icon={FactoryIcon}
        />
        <StatTile
          label={t("Sold today")}
          value={`${q1(soldToday)} ${t("br")}`}
          sub={t("From today's challans")}
          icon={TruckIcon}
        />
        <StatTile
          label={t("Running low")}
          value={low.length}
          sub={
            low.length
              ? low.map((l) => t(`materials.${l.material.key}`)).join(", ")
              : t("All above {n} days", { n: LOW_DAYS })
          }
          icon={WarningIcon}
          tone={low.length ? "warning" : undefined}
        />
      </section>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t("Material stock")}</CardTitle>
            <CardDescription>{t("Days left at the last 6 days' selling pace")}</CardDescription>
          </div>
        </CardHeader>
        <Panel>
          <ul className="divide-y md:hidden">
            {lines.map((l) => (
              <li key={l.material.id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-[15px] font-semibold">
                    {t(`materials.${l.material.key}`)}
                    {level(l) !== "ok" && <LevelPill line={l} />}
                  </p>
                  <p className="tnum text-sm text-muted-foreground">
                    {t("+{made} made · −{sold} sold today", {
                      made: q1(l.producedToday),
                      sold: q1(l.soldToday),
                    })}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="tnum text-[17px] font-bold">
                    {q1(l.closing)} {t("br")}
                  </p>
                  <p className="tnum text-sm text-muted-foreground">
                    {l.daysLeft === null
                      ? "—"
                      : `≈ ${t("{n} days", { n: Math.max(0, Math.floor(l.daysLeft)) })}`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full text-[15px] md:table">
            <TableHead>
              <th>{t("Material")}</th>
              <th className="text-right">{t("In stock")}</th>
              <th className="text-right">{t("Made today")}</th>
              <th className="text-right">{t("Sold today")}</th>
              <th className="text-right">{t("Sells per day")}</th>
              <th className="w-[180px]">{t("Days left")}</th>
              <th />
            </TableHead>
            <tbody className="divide-y">
              {lines.map((l) => {
                const days = l.daysLeft === null ? null : Math.max(0, l.daysLeft);
                const lv = level(l);
                return (
                  <tr key={l.material.id}>
                    <td className="py-3 pr-3 pl-5 font-semibold">{t(`materials.${l.material.key}`)}</td>
                    <td className="tnum py-3 pr-3 text-right font-bold">
                      {q1(l.closing)} {t("br")}
                    </td>
                    <td className="tnum py-3 pr-3 text-right text-body">+{q1(l.producedToday)}</td>
                    <td className="tnum py-3 pr-3 text-right text-body">−{q1(l.soldToday)}</td>
                    <td className="tnum py-3 pr-3 text-right text-body">{q1(l.avgDailySold)}</td>
                    <td className="py-3 pr-6">
                      {days === null ? (
                        <span className="text-muted-foreground">{t("No sales")}</span>
                      ) : (
                        <div className="flex items-center gap-2.5">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                lv === "ok" ? "bg-[#8d8d8d]" : lv === "low" ? "bg-warning" : "bg-destructive",
                              )}
                              style={{ width: `${Math.min(100, (days / 14) * 100)}%` }}
                            />
                          </div>
                          <span className="tnum w-14 text-right text-sm font-semibold">
                            {days >= 30 ? "30+" : Math.floor(days)} d
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-5">
                      <LevelPill line={l} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      </Card>

      <section className="grid items-start gap-5 md:gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("Stock entries")}</CardTitle>
              <CardDescription>{t("Production and corrections, newest first")}</CardDescription>
            </div>
          </CardHeader>
          <Panel>
            <ul className="divide-y">
              {recent.map((e) => {
                const m = material(e.materialId);
                return (
                  <li key={e.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold">{t(`materials.${m?.key}`)}</p>
                      <p className="tnum truncate text-sm text-muted-foreground">
                        {formatDate(e.date, "en")}, {formatTime(e.date, "en")} · {e.note}
                      </p>
                    </div>
                    {e.kind === "adjust" && (
                      <Badge variant="muted" dot>
                        {t("Correction")}
                      </Badge>
                    )}
                    <span
                      className={cn(
                        "tnum w-20 shrink-0 text-right text-[15px] font-bold",
                        e.qtyBrass < 0 && "text-destructive",
                      )}
                    >
                      {e.qtyBrass > 0 ? "+" : "−"}
                      {q1(Math.abs(e.qtyBrass))} {t("br")}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("Boulder bought")}</CardTitle>
              <CardDescription className="tnum">
                {t("{n} tons this week", { n: formatNum(boulderTons) })}
              </CardDescription>
            </div>
          </CardHeader>
          <Panel>
            <ul className="divide-y">
              {[...purchases]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold">{p.supplier}</p>
                      <p className="tnum text-sm text-muted-foreground">
                        {formatDate(p.date, "en")} · {t(`plant.${p.plantId}Short`)} · {formatINR(p.rate)}
                        {t("/ton")}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tnum text-[15px] font-bold">{formatNum(p.qtyTon)} t</p>
                      <p className="tnum text-sm text-muted-foreground">{formatINR(p.amount)}</p>
                    </div>
                  </li>
                ))}
            </ul>
          </Panel>
        </Card>
      </section>

      {dialog && <StockDialog mode={dialog} lines={lines} onClose={() => setDialog(null)} />}
    </Page>
  );
}

const ADJUST_REASONS = ["Physical count", "Wastage", "Rain loss", "Other"];

function StockDialog({
  mode,
  lines,
  onClose,
}: {
  mode: "production" | "adjust";
  lines: StockLine[];
  onClose: () => void;
}) {
  const t = useT();
  const add = useApp((s) => s.addStockEntry);
  const [materialId, setMaterialId] = useState<string>();
  const [qty, setQty] = useState("");
  const [dir, setDir] = useState<"add" | "remove">("remove");
  const [reason, setReason] = useState<string>();
  const [note, setNote] = useState("");
  const [err, setErr] = useState(false);
  const line = lines.find((l) => l.material.id === materialId);
  const signed = mode === "production" || dir === "add" ? num(qty) : -num(qty);

  const save = () => {
    if (!materialId || num(qty) <= 0 || (mode === "adjust" && !reason)) {
      setErr(true);
      return;
    }
    const label = t(`materials.${line?.material.key}`);
    add({
      materialId,
      qtyBrass: round2(signed),
      kind: mode,
      note:
        mode === "production"
          ? note.trim() || t("Shift production")
          : `${reason}${note.trim() ? ` – ${note.trim()}` : ""}`,
    });
    toast.success(
      mode === "production"
        ? t("{qty} brass {label} added", { qty: formatNum(num(qty)), label })
        : t("{label} corrected by {diff} brass", {
            label,
            diff: `${signed > 0 ? "+" : ""}${formatNum(signed)}`,
          }),
      { description: t("Now {n} brass in stock", { n: q1((line?.closing ?? 0) + signed) }) },
    );
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mode === "production" ? t("Add production") : t("Adjust stock")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {mode === "production"
              ? t("Brass made in this shift, from the crusher log.")
              : t("Correct the stock after a physical count. A reason is saved.")}
          </DialogDescription>
        </DialogHeader>
        <Field label={t("Material")}>
          <div className="grid grid-cols-4 gap-2">
            {lines.map((l) => (
              <button
                key={l.material.id}
                type="button"
                onClick={() => {
                  setMaterialId(l.material.id);
                  setErr(false);
                }}
                aria-pressed={materialId === l.material.id}
                className={cn(
                  "min-h-11 rounded-xl border px-1 text-sm font-semibold",
                  materialId === l.material.id
                    ? "border-primary bg-primary-soft text-primary-strong shadow-[inset_0_0_0_1px_var(--primary)]"
                    : err && !materialId
                      ? "border-destructive"
                      : "border-input hover:bg-surface",
                )}
              >
                {t(`materials.${l.material.key}`)}
              </button>
            ))}
          </div>
        </Field>
        {mode === "adjust" && (
          <Segmented
            size="lg"
            className="w-full"
            value={dir}
            onChange={setDir}
            options={[
              {
                value: "remove",
                label: (
                  <>
                    <MinusIcon weight="bold" className="size-4" /> {t("Less than shown")}
                  </>
                ),
              },
              {
                value: "add",
                label: (
                  <>
                    <PlusIcon weight="bold" className="size-4" /> {t("More than shown")}
                  </>
                ),
              },
            ]}
          />
        )}
        <Field
          label={mode === "production" ? t("Quantity made") : t("Difference")}
          htmlFor="st-qty"
          hint={
            line
              ? `${t("In stock now: {n} brass", { n: q1(line.closing) })}${num(qty) > 0 ? ` → ${q1(line.closing + signed)}` : ""}`
              : undefined
          }
        >
          <NumberInput
            id="st-qty"
            decimal
            value={qty}
            onChange={(v) => {
              setQty(v);
              setErr(false);
            }}
            suffix="brass"
            className="h-14 text-xl"
            aria-invalid={(err && num(qty) <= 0) || undefined}
          />
        </Field>
        {mode === "adjust" && (
          <Field label={t("Reason")}>
            <ChoiceGrid
              cols={2}
              value={reason}
              onChange={(v) => {
                setReason(v);
                setErr(false);
              }}
              options={ADJUST_REASONS.map((r) => ({ value: r, label: t(r) }))}
            />
          </Field>
        )}
        <Field label={t("Note")} htmlFor="st-note">
          <Input
            id="st-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={mode === "production" ? t("e.g. Day shift, 9 hours") : t("common.optional")}
          />
        </Field>
        {err && (
          <p className="-mt-2 text-sm font-semibold text-destructive">
            {t("Fill in the highlighted fields")}
          </p>
        )}
        <DialogFooter className="mt-1">
          <Button variant="outline" size="lg" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button size="lg" onClick={save}>
            {mode === "production" ? t("Add to stock") : t("Save correction")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
