"use client";
import {
  CaretRightIcon,
  DownloadSimpleIcon,
  PlusIcon,
  ScanIcon,
  SealCheckIcon,
  StackIcon,
  UsersThreeIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChipFilter,
  EmptyState,
  Field,
  NumberInput,
  num,
  Page,
  PageHeader,
  SearchField,
  Segmented,
  StatTile,
  TableHead,
} from "@/components/page-bits";
import { CustomerPicker } from "@/components/screens/new-trip/pickers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DAY_MS, isActive, isSameDay, matchPlant, round2, startOfDay } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useLookups, useRoyaltyBalance } from "@/lib/selectors";
import { passNumber } from "@/lib/seed";
import { useApp } from "@/lib/store";
import type { Customer, RoyaltyInfo, Trip } from "@/lib/types";
import { cn } from "@/lib/utils";

type Tab = "passes" | "party" | "purchases";
type Range = "today" | "yesterday" | "week";
type Kind = "all" | "scan" | "manual" | "party" | "none";

function SourcePill({ source }: { source: RoyaltyInfo["source"] }) {
  const t = useT();
  if (source === "scan")
    return (
      <Badge variant="success">
        <ScanIcon weight="bold" />
        {t("Scanned")}
      </Badge>
    );
  if (source === "party")
    return (
      <Badge variant="info">
        <UsersThreeIcon weight="bold" />
        {t("Party pass")}
      </Badge>
    );
  return (
    <Badge variant="warning" dot>
      {t("Typed")}
    </Badge>
  );
}

export function RoyaltyScreen() {
  const t = useT();
  const router = useRouter();
  const trips = useApp((s) => s.trips);
  const plant = useApp((s) => s.ui.plant);
  const role = useApp((s) => s.ui.role);
  const settings = useApp((s) => s.settings);
  const partyPasses = useApp((s) => s.partyPasses);
  const purchases = useApp((s) => s.royaltyPurchases);
  const balance = useRoyaltyBalance();
  const { customer, vehicle } = useLookups();
  const [tab, setTab] = useState<Tab>("passes");
  const [range, setRange] = useState<Range>("today");
  const [kind, setKind] = useState<Kind>("all");
  const [q, setQ] = useState("");
  const [buyOpen, setBuyOpen] = useState(false);
  const [partyOpen, setPartyOpen] = useState(false);
  const isOwner = role === "owner";

  const now = new Date();
  const today0 = startOfDay(now).getTime();
  const active = useMemo(
    () => trips.filter((x) => isActive(x) && matchPlant(x.plantId, plant)),
    [trips, plant],
  );
  const todayTrips = active.filter((x) => isSameDay(x.createdAt, now));
  const todayPasses = todayTrips.filter((x) => x.royalty);
  const todayNoPass = todayTrips.filter((x) => !x.royalty);
  const todayBrass = todayPasses.reduce((s, x) => s + (x.royalty?.qtyBrass ?? 0), 0);

  // average own-pass use per day over the past 6 full days, both plants
  const pastUse =
    trips
      .filter(
        (x) =>
          isActive(x) &&
          x.royalty &&
          x.royalty.source !== "party" &&
          new Date(x.createdAt).getTime() < today0 &&
          new Date(x.createdAt).getTime() >= today0 - 6 * DAY_MS,
      )
      .reduce((s, x) => s + (x.royalty?.qtyBrass ?? 0), 0) / 6;
  const daysLeft = pastUse > 0 ? Math.floor(balance.balance / pastUse) : null;
  const low = balance.balance < 100;
  const usedPct = balance.bought > 0 ? Math.min(100, (balance.used / balance.bought) * 100) : 0;

  const partyRows = useMemo(
    () =>
      partyPasses
        .map((p) => {
          const used = round2(
            trips
              .filter((x) => isActive(x) && x.royalty?.partyPassId === p.id)
              .reduce((s, x) => s + (x.royalty?.qtyBrass ?? 0), 0),
          );
          const trucks = trips.filter((x) => isActive(x) && x.royalty?.partyPassId === p.id).length;
          return {
            pass: p,
            used,
            left: round2(p.qtyBrass - used),
            trucks,
            expired: p.validTill < now.toISOString(),
          };
        })
        .sort((a, b) => b.pass.issuedAt.localeCompare(a.pass.issuedAt)),
    [partyPasses, trips],
  );
  const activeParty = partyRows.filter((r) => !r.expired && r.left > 0);

  const rows = useMemo(() => {
    const from = range === "today" ? today0 : range === "yesterday" ? today0 - DAY_MS : today0 - 6 * DAY_MS;
    const to = range === "yesterday" ? today0 : today0 + DAY_MS;
    const query = q.trim().toLowerCase().replace(/\s+/g, "");
    return active
      .filter((x) => {
        const ts = new Date(x.createdAt).getTime();
        if (ts < from || ts >= to) return false;
        if (kind === "none") {
          if (x.royalty) return false;
        } else if (!x.royalty || (kind !== "all" && x.royalty.source !== kind)) return false;
        if (query) {
          const hay =
            `${x.royalty?.passNo ?? ""}${vehicle(x.vehicleId)?.number}${customer(x.customerId)?.name}`
              .toLowerCase()
              .replace(/\s+/g, "");
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [active, range, kind, q, today0, vehicle, customer]);

  const inRange = (x: Trip) => {
    const from = range === "today" ? today0 : range === "yesterday" ? today0 - DAY_MS : today0 - 6 * DAY_MS;
    const to = range === "yesterday" ? today0 : today0 + DAY_MS;
    const ts = new Date(x.createdAt).getTime();
    return ts >= from && ts < to;
  };
  const counts = {
    all: active.filter((x) => inRange(x) && x.royalty).length,
    scan: active.filter((x) => inRange(x) && x.royalty?.source === "scan").length,
    manual: active.filter((x) => inRange(x) && x.royalty?.source === "manual").length,
    party: active.filter((x) => inRange(x) && x.royalty?.source === "party").length,
    none: active.filter((x) => inRange(x) && !x.royalty).length,
  };

  return (
    <Page>
      <PageHeader
        title={t("Royalty register")}
        sub={t("Mahakhanij transit passes · {amount} per brass", {
          amount: formatINR(settings.royaltyRatePerBrass),
        })}
        actions={
          <>
            <Button variant="outline" onClick={() => toast.success(t("common.exported"))}>
              <DownloadSimpleIcon className="size-5" />
              {t("Export register")}
            </Button>
            {isOwner && (
              <Button onClick={() => setBuyOpen(true)}>
                <PlusIcon weight="bold" className="size-4" />
                {t("Record purchase")}
              </Button>
            )}
          </>
        }
      />

      {/* Balance */}
      <section className="grid gap-3 md:gap-4 lg:grid-cols-4">
        <div
          className={cn(
            "flex flex-col rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] md:p-5 lg:col-span-2",
            low ? "border-[#f7dfa6]" : "border-border",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[15px] font-semibold text-body">{t("Royalty balance")}</span>
            {low ? (
              <Badge variant="warning">
                <WarningIcon weight="fill" />
                {t("Running low")}
              </Badge>
            ) : (
              <Badge variant="success" dot>
                {t("Enough")}
              </Badge>
            )}
          </div>
          <p className="tnum mt-1 text-[30px] leading-tight font-bold tracking-[-0.02em]">
            {formatNum(round2(balance.balance))}{" "}
            <span className="text-lg font-semibold text-muted-foreground">{t("brass left")}</span>
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full", low ? "bg-warning" : "bg-[#8d8d8d]")}
              style={{ width: `${usedPct}%` }}
            />
          </div>
          <p className="tnum mt-2 text-sm text-muted-foreground">
            {t("{used} used of {bought} bought", {
              used: formatNum(round2(balance.used)),
              bought: formatNum(balance.bought),
            })}
            {daysLeft !== null &&
              (daysLeft < 1
                ? ` · ${t("not enough for a full day at this pace")}`
                : ` · ${t("lasts about {n} days at this pace", { n: daysLeft })}`)}
          </p>
        </div>
        <StatTile
          label={t("Passes today")}
          value={todayPasses.length}
          sub={t("{n} brass on passes", { n: formatNum(round2(todayBrass)) })}
          icon={SealCheckIcon}
        />
        <StatTile
          label={t("Trips without pass")}
          value={todayNoPass.length}
          sub={todayNoPass.length ? t("Today – check before audit") : t("All trips covered today")}
          icon={WarningIcon}
          tone={todayNoPass.length ? "warning" : undefined}
        />
      </section>

      <Segmented
        value={tab}
        onChange={setTab}
        className="w-full md:w-auto"
        options={[
          { value: "passes", label: t("Passes") },
          { value: "party", label: `${t("Party passes")} ${activeParty.length}` },
          { value: "purchases", label: t("Purchases") },
        ]}
      />

      {tab === "passes" && (
        <>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <Segmented
                value={range}
                onChange={setRange}
                options={[
                  { value: "today", label: t("trips.today") },
                  { value: "yesterday", label: t("trips.yesterday") },
                  { value: "week", label: t("trips.week") },
                ]}
              />
              <SearchField
                value={q}
                onChange={setQ}
                placeholder={t("Search pass no., vehicle or customer")}
                className="md:max-w-sm md:flex-1"
              />
            </div>
            <ChipFilter
              value={kind}
              onChange={setKind}
              options={[
                { value: "all", label: t("All passes"), count: counts.all },
                { value: "scan", label: t("Scanned"), count: counts.scan },
                { value: "manual", label: t("Typed"), count: counts.manual },
                { value: "party", label: t("Party pass"), count: counts.party },
                { value: "none", label: t("No pass"), count: counts.none },
              ]}
            />
          </div>

          <Card>
            {rows.length === 0 ? (
              <EmptyState>{t("No passes match.")}</EmptyState>
            ) : (
              <>
                <ul className="divide-y md:hidden">
                  {rows.map((x) => (
                    <li key={x.id}>
                      <button
                        type="button"
                        onClick={() => router.push(`/trips/?trip=${x.id}`)}
                        className="flex w-full items-start gap-3 px-5 py-3.5 text-left hover:bg-surface"
                      >
                        <div className="min-w-0 flex-1">
                          {x.royalty ? (
                            <p className="truncate font-mono text-[14px] font-bold">{x.royalty.passNo}</p>
                          ) : (
                            <p className="flex items-center gap-1.5 text-[15px] font-semibold text-warning-strong">
                              <WarningIcon weight="fill" className="size-4 text-warning" />
                              {t("No pass")}
                            </p>
                          )}
                          <p className="truncate text-sm text-body">
                            <span className="font-medium text-foreground">
                              {vehicle(x.vehicleId)?.number}
                            </span>{" "}
                            · {customer(x.customerId)?.name}
                          </p>
                          <p className="tnum text-xs text-muted-foreground">
                            {formatTime(x.createdAt, "en")} · {x.challanNo}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          {x.royalty && (
                            <span className="tnum text-[15px] font-bold">
                              {formatNum(x.royalty.qtyBrass)} {t("br")}
                            </span>
                          )}
                          {x.royalty && <SourcePill source={x.royalty.source} />}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
                <table className="hidden w-full text-[15px] md:table">
                  <TableHead>
                    <th>{t("Time")}</th>
                    <th>{t("Pass no.")}</th>
                    <th>{t("Vehicle")}</th>
                    <th>{t("Customer")}</th>
                    <th>{t("Mineral")}</th>
                    <th className="pr-6! text-right">{t("Brass")}</th>
                    <th>{t("Valid till")}</th>
                    <th>{t("Source")}</th>
                    <th className="w-10" />
                  </TableHead>
                  <tbody className="divide-y">
                    {rows.map((x) => (
                      <tr
                        key={x.id}
                        onClick={() => router.push(`/trips/?trip=${x.id}`)}
                        className="cursor-pointer hover:bg-surface"
                      >
                        <td className="tnum py-3 pr-3 pl-5 whitespace-nowrap text-muted-foreground">
                          {range === "week" && `${formatDate(x.createdAt, "en")}, `}
                          {formatTime(x.createdAt, "en")}
                        </td>
                        <td className="py-3 pr-3 font-mono text-sm font-bold whitespace-nowrap">
                          {x.royalty ? (
                            x.royalty.passNo
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-sans text-[15px] font-semibold text-warning-strong">
                              <WarningIcon weight="fill" className="size-4 text-warning" />
                              {t("No pass")}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 font-semibold whitespace-nowrap">
                          {vehicle(x.vehicleId)?.number}
                        </td>
                        <td className="max-w-[200px] truncate py-3 pr-3">{customer(x.customerId)?.name}</td>
                        <td className="py-3 pr-3 whitespace-nowrap text-body">
                          {x.royalty?.mineral ? t(x.royalty.mineral) : "—"}
                        </td>
                        <td className="tnum py-3 pr-6 text-right font-bold">
                          {x.royalty ? formatNum(x.royalty.qtyBrass) : "—"}
                        </td>
                        <td className="tnum py-3 pr-3 whitespace-nowrap text-body">
                          {x.royalty
                            ? x.royalty.source === "party"
                              ? formatDate(x.royalty.validTill, "en")
                              : formatTime(x.royalty.validTill, "en")
                            : "—"}
                        </td>
                        <td className="py-3 pr-3">{x.royalty && <SourcePill source={x.royalty.source} />}</td>
                        <td className="py-3 pr-5 text-muted-foreground">
                          <CaretRightIcon weight="bold" className="size-4" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </Card>
        </>
      )}

      {tab === "party" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-[15px] text-body">
              {t(
                "Passes a customer buys in their own name. Trucks for that customer use it until the brass runs out.",
              )}
            </p>
            {isOwner && (
              <Button variant="outline" onClick={() => setPartyOpen(true)}>
                <PlusIcon weight="bold" className="size-4" />
                {t("Add party pass")}
              </Button>
            )}
          </div>
          {partyRows.length === 0 ? (
            <Card>
              <EmptyState>{t("No party passes yet.")}</EmptyState>
            </Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 md:gap-4">
              {partyRows.map((r) => {
                const pct = r.pass.qtyBrass > 0 ? Math.min(100, (r.used / r.pass.qtyBrass) * 100) : 0;
                const c = customer(r.pass.customerId);
                return (
                  <Card key={r.pass.id} className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-[17px] font-bold">{c?.name}</p>
                        <p className="truncate font-mono text-sm font-semibold text-body">{r.pass.passNo}</p>
                      </div>
                      {r.expired ? (
                        <Badge variant="muted" dot>
                          {t("Expired")}
                        </Badge>
                      ) : r.left <= 0 ? (
                        <Badge variant="muted" dot>
                          {t("Used up")}
                        </Badge>
                      ) : (
                        <Badge variant="success" dot>
                          {t("Active")}
                        </Badge>
                      )}
                    </div>
                    <p className="tnum mt-4 text-[24px] leading-tight font-bold">
                      {formatNum(Math.max(0, r.left))}
                      <span className="text-base font-semibold text-muted-foreground">
                        {" "}
                        {t("of {qty} brass left", { qty: formatNum(r.pass.qtyBrass) })}
                      </span>
                    </p>
                    <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full", pct >= 85 ? "bg-warning" : "bg-[#8d8d8d]")}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="tnum mt-2 text-sm text-muted-foreground">
                      {t("{n} trucks · {mineral} · valid till {date}", {
                        n: r.trucks,
                        mineral: t(r.pass.mineral),
                        date: formatDate(r.pass.validTill, "en"),
                      })}
                    </p>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === "purchases" && (
        <Card>
          <ul className="divide-y">
            {[...purchases]
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                    <StackIcon weight="duotone" className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{p.reference}</p>
                    <p className="tnum text-sm text-muted-foreground">
                      {formatDate(p.date, "en", { year: "numeric" })}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tnum text-[15px] font-bold">
                      +{formatNum(p.qtyBrass)} {t("brass")}
                    </p>
                    <p className="tnum text-sm text-muted-foreground">{formatINR(p.amount)}</p>
                  </div>
                </li>
              ))}
          </ul>
        </Card>
      )}

      <BuyDialog open={buyOpen} onOpenChange={setBuyOpen} rate={settings.royaltyRatePerBrass} />
      <PartyPassDialog open={partyOpen} onOpenChange={setPartyOpen} />
    </Page>
  );
}

function BuyDialog({
  open,
  onOpenChange,
  rate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  rate: number;
}) {
  const t = useT();
  const add = useApp((s) => s.addRoyaltyPurchase);
  const [qty, setQty] = useState("");
  const [amount, setAmount] = useState("");
  const [ref, setRef] = useState("");
  const [err, setErr] = useState(false);
  const q = num(qty);
  const amt = amount ? num(amount) : q * rate;

  const save = () => {
    if (q <= 0) {
      setErr(true);
      return;
    }
    add({ qtyBrass: q, amount: Math.round(amt), reference: ref.trim() || t("Mahakhanij challan") });
    toast.success(t("{n} brass added to royalty balance", { n: formatNum(q) }));
    setQty("");
    setAmount("");
    setRef("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Record royalty purchase")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {t("Brass bought from Mahakhanij for this lease.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Brass bought")} htmlFor="rb-qty">
            <NumberInput
              id="rb-qty"
              decimal
              value={qty}
              onChange={(v) => {
                setQty(v);
                setErr(false);
              }}
              suffix="brass"
              aria-invalid={err || undefined}
              autoFocus
            />
          </Field>
          <Field label={t("Amount paid")} htmlFor="rb-amt">
            <NumberInput
              id="rb-amt"
              prefix="₹"
              value={amount}
              onChange={setAmount}
              placeholder={q > 0 ? String(Math.round(q * rate)) : ""}
            />
          </Field>
        </div>
        {err && (
          <p className="-mt-2 text-sm font-semibold text-destructive">
            {t("Enter how much brass was bought")}
          </p>
        )}
        <Field label={t("GRN / challan reference")} htmlFor="rb-ref">
          <Input
            id="rb-ref"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder={t("e.g. GRN 26110512")}
          />
        </Field>
        <DialogFooter className="mt-1">
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button size="lg" onClick={save}>
            {t("Add to balance")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PartyPassDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const add = useApp((s) => s.addPartyPass);
  const passCounter = useApp((s) => s.passCounter);
  const [customer, setCustomer] = useState<Customer>();
  const [pick, setPick] = useState(false);
  const [passNo, setPassNo] = useState("");
  const [qty, setQty] = useState("");
  const [days, setDays] = useState(7);
  const [err, setErr] = useState(false);

  const save = () => {
    if (!customer || num(qty) <= 0) {
      setErr(true);
      return;
    }
    add({
      passNo: passNo.trim().toUpperCase() || passNumber(passCounter + 900, new Date()),
      customerId: customer.id,
      mineral: "Stone (Khadi)",
      qtyBrass: num(qty),
      validTill: new Date(startOfDay(new Date()).getTime() + (days + 1) * DAY_MS - 60000).toISOString(),
    });
    toast.success(t("Party pass added for {name}", { name: customer.name }));
    setCustomer(undefined);
    setPassNo("");
    setQty("");
    setErr(false);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open && !pick} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Add party pass")}</DialogTitle>
            <DialogDescription className="text-[15px]">
              {t("The customer's own pass. Their trucks use it before your balance.")}
            </DialogDescription>
          </DialogHeader>
          <Field label={t("Customer")}>
            <button
              type="button"
              onClick={() => setPick(true)}
              className={cn(
                "flex h-12 w-full items-center justify-between rounded-xl border bg-card px-3.5 text-left text-base",
                err && !customer ? "border-destructive" : "border-input",
              )}
            >
              <span className={cn(!customer && "text-muted-foreground")}>
                {customer?.name ?? t("Choose customer")}
              </span>
              <CaretRightIcon weight="bold" className="size-4 text-muted-foreground" />
            </button>
          </Field>
          <Field label={t("Pass no.")} htmlFor="pp-no">
            <Input
              id="pp-no"
              value={passNo}
              onChange={(e) => setPassNo(e.target.value)}
              placeholder={t("TP2611PUN00…")}
              className="font-mono uppercase"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Brass on pass")} htmlFor="pp-qty">
              <NumberInput
                id="pp-qty"
                decimal
                value={qty}
                onChange={setQty}
                suffix="brass"
                aria-invalid={(err && num(qty) <= 0) || undefined}
              />
            </Field>
            <Field label={t("Valid for")}>
              <Segmented
                size="lg"
                className="w-full"
                value={String(days)}
                onChange={(v) => setDays(Number(v))}
                options={[
                  { value: "3", label: "3 d" },
                  { value: "7", label: "7 d" },
                  { value: "15", label: "15 d" },
                ]}
              />
            </Field>
          </div>
          <DialogFooter className="mt-1">
            <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button size="lg" onClick={save}>
              {t("Save pass")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CustomerPicker
        open={pick}
        onOpenChange={setPick}
        selectedId={customer?.id}
        onPick={(c) => {
          setCustomer(c);
          setErr(false);
        }}
      />
    </>
  );
}
