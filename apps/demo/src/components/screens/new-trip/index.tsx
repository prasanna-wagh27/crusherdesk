"use client";
import {
  CameraIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CheckIcon,
  CoinsIcon,
  KeyboardIcon,
  MapPinIcon,
  MoneyIcon,
  NotebookIcon,
  PlusIcon,
  PrinterIcon,
  QrCodeIcon,
  ScanIcon,
  SealCheckIcon,
  SparkleIcon,
  TrashIcon,
  TruckIcon,
  UserIcon,
  ScalesIcon,
  WarningIcon,
  XCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DemoPill } from "@/components/layout/demo-pill";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { computeTotals, convertQty, findRate, isActive, lineAmount, round2 } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { challanNumber, passNumber } from "@/lib/seed";
import { useAccounts } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type {
  Customer,
  Material,
  PaymentMode,
  PlantId,
  RoyaltyInfo,
  TripLine,
  Unit,
  Vehicle,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { CustomerPicker, Plate, recentVehicles, VehiclePicker, vehicleOwnerLabel } from "./pickers";
import { type ScannedPass, ScanSheet } from "./scan-sheet";

/* ------------------------------------------------------------------ */
/* Draft state                                                         */
/* ------------------------------------------------------------------ */
interface LineDraft {
  key: number;
  materialId?: string;
  qty: string;
  unit: Unit;
  rate: string;
  rateUnit: Unit;
  rateSource: "site" | "customer" | "default" | "manual";
  rateSince?: string;
}

type FieldError = "vehicle" | "customer" | "qty";

const num = (s: string) => {
  const n = Number.parseFloat(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

function withRate(
  line: LineDraft,
  customer: Customer | undefined,
  siteId: string | undefined,
  mats: Material[],
) {
  if (!line.materialId || line.rateSource === "manual") return line;
  const m = mats.find((x) => x.id === line.materialId);
  if (!m) return line;
  const r = findRate(customer, siteId, m);
  return {
    ...line,
    rate: String(r.rate),
    rateUnit: r.unit,
    rateSource: r.source,
    rateSince: r.effectiveFrom,
  };
}

const PAY_ICON: Record<PaymentMode, typeof MoneyIcon> = {
  cash: MoneyIcon,
  upi: QrCodeIcon,
  credit: NotebookIcon,
  partial: CoinsIcon,
};

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */
function Section({
  id,
  step,
  title,
  done,
  error,
  right,
  children,
}: {
  id: string;
  step: number;
  title: string;
  done?: boolean;
  error?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-24 rounded-2xl border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
        error ? "border-destructive" : "border-border",
      )}
    >
      <header className="flex items-center gap-3 px-4 pt-4 pb-3 md:px-5 md:pt-5">
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold",
            done ? "bg-primary text-white" : "border border-input text-muted-foreground",
          )}
        >
          {done ? <CheckIcon weight="bold" className="size-3.5" /> : step}
        </span>
        <h2 className="min-w-0 flex-1 text-[17px] font-bold">{title}</h2>
        {right}
      </header>
      <div className="px-4 pb-4 md:px-5 md:pb-5">
        {children}
        {error && (
          <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-destructive">
            <WarningIcon weight="fill" className="size-4" />
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

function Choice({
  active,
  onClick,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 text-[15px] font-semibold transition-colors",
        active
          ? "border-primary bg-primary-soft text-primary-strong shadow-[inset_0_0_0_1px_var(--primary)]"
          : "border-input bg-card text-foreground hover:bg-surface",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cn("inline-flex h-12 shrink-0 rounded-xl border border-input bg-surface p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "flex-1 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors",
            value === o.value
              ? "bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
              : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function RupeeInput({
  value,
  onChange,
  suffix,
  invalid,
  ...props
}: Omit<React.ComponentProps<"input">, "onChange" | "value"> & {
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  invalid?: boolean;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base text-muted-foreground">
        ₹
      </span>
      <Input
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
        aria-invalid={invalid || undefined}
        className={cn("tnum pl-8 font-semibold", suffix && "pr-16")}
        {...props}
      />
      {suffix && (
        <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-sm text-muted-foreground">
          {suffix}
        </span>
      )}
    </div>
  );
}

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-body">
      {children}
    </label>
  );
}

function PickButton({
  icon: Icon,
  label,
  onClick,
  invalid,
}: {
  icon: typeof TruckIcon;
  label: string;
  onClick: () => void;
  invalid?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-14 w-full items-center gap-3 rounded-xl border border-dashed px-4 text-left text-base font-semibold text-body hover:bg-surface",
        invalid ? "border-destructive" : "border-[#c9c9c9]",
      )}
    >
      <Icon weight="duotone" className="size-6 text-primary" />
      <span className="flex-1">{label}</span>
      <CaretDownIcon weight="bold" className="size-4 text-muted-foreground" />
    </button>
  );
}

function ChangeLink({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-lg px-2 py-1 text-[15px] font-semibold text-primary hover:bg-primary-soft"
    >
      {t("common.change")}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */
export function NewTripScreen() {
  const t = useT();
  const router = useRouter();
  const role = useApp((s) => s.ui.role);
  const globalPlant = useApp((s) => s.ui.plant);
  const offline = useApp((s) => s.ui.offline);
  const plants = useApp((s) => s.plants);
  const materials = useApp((s) => s.materials);
  const customers = useApp((s) => s.customers);
  const vehicles = useApp((s) => s.vehicles);
  const trips = useApp((s) => s.trips);
  const partyPasses = useApp((s) => s.partyPasses);
  const settings = useApp((s) => s.settings);
  const challanCounter = useApp((s) => s.challanCounter);
  const passCounter = useApp((s) => s.passCounter);
  const addTrip = useApp((s) => s.addTrip);
  const linkWeighing = useApp((s) => s.linkWeighing);
  const params = useSearchParams();
  const weighingId = params.get("weighing");
  const weighing = useApp((s) =>
    s.weighings.find((w) => w.id === weighingId && w.grossKg !== undefined && !w.tripId),
  );
  const netKg = weighing ? (weighing.grossKg ?? 0) - weighing.tareKg : 0;
  const nextPassNo = useApp((s) => s.nextPassNo);
  const accounts = useAccounts();

  const [plantOverride, setPlantOverride] = useState<PlantId | null>(weighing?.plantId ?? null);
  const plant: PlantId = plantOverride ?? (globalPlant === "all" ? "p1" : globalPlant);

  const [vehicleId, setVehicleId] = useState<string>();
  const [customerId, setCustomerId] = useState<string>();
  const [autoCustomer, setAutoCustomer] = useState(false);
  const [siteId, setSiteId] = useState<string>();
  const keyRef = useRef(1);
  const [lines, setLines] = useState<LineDraft[]>([
    { key: 0, qty: "", unit: "brass", rate: "", rateUnit: "brass", rateSource: "default" },
  ]);
  const [royalty, setRoyalty] = useState<RoyaltyInfo>();
  const [manualPass, setManualPass] = useState<{ passNo: string; qty: string } | null>(null);
  const [payMode, setPayMode] = useState<PaymentMode>("cash");
  const [paidNow, setPaidNow] = useState("");
  const [paidVia, setPaidVia] = useState<"cash" | "upi">("cash");
  const [freightMode, setFreightMode] = useState<"included" | "separate">("included");
  const [freightAmount, setFreightAmount] = useState("");
  const [discount, setDiscount] = useState("");
  const [photo, setPhoto] = useState<string>();
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [errors, setErrors] = useState<Set<FieldError>>(new Set());
  const [saving, setSaving] = useState(false);
  const [pickVehicle, setPickVehicle] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const customer = customers.find((c) => c.id === customerId);
  const account = accounts.find((a) => a.customer.id === customerId);
  const site = customer?.sites.find((s) => s.id === siteId);
  const challanNo = challanNumber(plant, challanCounter[plant] + 1, new Date());
  const matOf = (id?: string) => materials.find((m) => m.id === id);

  const clearError = (f: FieldError) =>
    setErrors((e) => {
      if (!e.has(f)) return e;
      const n = new Set(e);
      n.delete(f);
      return n;
    });

  /* ---- derived money ---- */
  const tripLines: TripLine[] = lines
    .filter((l) => l.materialId && num(l.qty) > 0)
    .map((l) => {
      const base = {
        materialId: l.materialId!,
        qty: num(l.qty),
        unit: l.unit,
        rate: num(l.rate),
        rateUnit: l.rateUnit,
      };
      return { ...base, amount: lineAmount(base, matOf(l.materialId)!) };
    });
  const brass = round2(
    tripLines.reduce((s, l) => s + convertQty(l.qty, l.unit, "brass", matOf(l.materialId)!.tonsPerBrass), 0),
  );
  const gstRate = settings.gstByPlant[plant] ? settings.gstRate : 0;
  const totals = computeTotals({
    lines: tripLines,
    freightMode,
    freightAmount: num(freightAmount),
    discount: num(discount),
    royalty,
    gstRate,
  });
  const paidAmount = payMode === "partial" ? Math.min(num(paidNow), totals.total) : 0;
  const creditPart =
    payMode === "credit" ? totals.total : payMode === "partial" ? totals.total - paidAmount : 0;

  /* ---- party passes for this customer ---- */
  const partyPass = useMemo(() => {
    if (!customerId) return undefined;
    const now = new Date().toISOString();
    return partyPasses
      .filter((p) => p.customerId === customerId && p.validTill > now)
      .map((p) => {
        const used = trips
          .filter((tr) => isActive(tr) && tr.royalty?.partyPassId === p.id)
          .reduce((s, tr) => s + (tr.royalty?.qtyBrass ?? 0), 0);
        return { pass: p, left: round2(p.qtyBrass - used) };
      })
      .find((x) => x.left > 0);
  }, [customerId, partyPasses, trips]);

  /* ---- handlers ---- */
  const pickCustomerFor = useCallback(
    (c: Customer, auto: boolean) => {
      setCustomerId(c.id);
      setAutoCustomer(auto);
      const firstSite = c.sites[0];
      setSiteId(firstSite?.id);
      setFreightMode(firstSite?.freightMode ?? "included");
      setFreightAmount(firstSite?.freightMode === "separate" ? String(firstSite.freightAmount) : "");
      setLines((ls) => ls.map((l) => withRate(l, c, firstSite?.id, materials)));
      setPayMode(c.creditLimit > 0 ? "credit" : "cash");
      setRoyalty((r) => (r?.source === "party" ? undefined : r));
      clearError("customer");
    },
    [materials],
  );

  const onPickVehicle = (v: Vehicle) => {
    setVehicleId(v.id);
    clearError("vehicle");
    if (v.customerId && (!customerId || autoCustomer)) {
      const c = customers.find((x) => x.id === v.customerId);
      if (c) pickCustomerFor(c, true);
    }
    setRoyalty((r) => (r && r.source !== "party" ? { ...r } : r));
  };

  // Coming from the weighbridge: start with that truck selected
  const weighedVehicle = vehicles.find((v) => v.id === weighing?.vehicleId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once for the weighed truck
  useEffect(() => {
    if (weighedVehicle && !vehicleId) onPickVehicle(weighedVehicle);
  }, [weighedVehicle?.id]);

  const onPickSite = (id?: string) => {
    setSiteId(id);
    const s = customer?.sites.find((x) => x.id === id);
    setFreightMode(s?.freightMode ?? "included");
    setFreightAmount(s?.freightMode === "separate" ? String(s.freightAmount) : "");
    setLines((ls) => ls.map((l) => withRate(l, customer, id, materials)));
  };

  const updateLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const pickMaterial = (key: number, materialId: string) => {
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = withRate({ ...l, materialId, rateSource: "default" }, customer, siteId, materials);
        const m = matOf(materialId);
        // Weighed truck: fill the first line's quantity from the net weight
        const qty =
          weighing && !l.qty && ls[0].key === key && m
            ? String(round2(convertQty(netKg / 1000, "ton", next.rateUnit, m.tonsPerBrass)))
            : next.qty;
        return { ...next, qty, unit: next.rateUnit };
      }),
    );
  };

  const setUnit = (key: number, unit: Unit) =>
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key || l.unit === unit) return l;
        const m = matOf(l.materialId);
        const q = num(l.qty);
        const qty = q && m ? String(round2(convertQty(q, l.unit, unit, m.tonsPerBrass))) : l.qty;
        return { ...l, unit, qty };
      }),
    );

  /* scan */
  const previewPass: ScannedPass = {
    passNo: passNumber(passCounter, new Date()),
    vehicleNo: vehicle?.number ?? "MH 12 KQ 4821",
    mineral: matOf(lines[0].materialId)?.mineral ?? "Stone (Khadi)",
    qtyBrass: Math.max(1, Math.ceil(brass || vehicle?.capacityBrass || 3)),
    validTill: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
  };
  const wrongVehicle =
    vehicles.find((v) => v.id !== vehicleId && v.owner === "transporter")?.number ?? "MH 14 GT 7710";
  const onScanned = useCallback(
    (p: ScannedPass) => {
      const passNo = nextPassNo();
      setRoyalty({
        ...p,
        passNo,
        source: "scan",
        onBill: settings.royaltyOnBillDefault,
        amount: Math.round(p.qtyBrass * settings.royaltyRatePerBrass),
      });
      toast.success(t("scan.success"));
    },
    [nextPassNo, settings.royaltyOnBillDefault, settings.royaltyRatePerBrass, t],
  );

  const startScan = () => {
    if (!vehicle) {
      setErrors((e) => new Set(e).add("vehicle"));
      toast.error(t("trip.needVehicle"));
      return;
    }
    setScanOpen(true);
  };

  const addManualPass = () => {
    if (!manualPass || !vehicle) return;
    const qty = num(manualPass.qty) || Math.ceil(brass) || 1;
    setRoyalty({
      passNo: manualPass.passNo.trim().toUpperCase() || passNumber(passCounter, new Date()),
      vehicleNo: vehicle.number,
      mineral: matOf(lines[0].materialId)?.mineral ?? "Stone (Khadi)",
      qtyBrass: qty,
      validTill: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
      source: "manual",
      onBill: settings.royaltyOnBillDefault,
      amount: Math.round(qty * settings.royaltyRatePerBrass),
    });
    setManualPass(null);
  };

  const applyPartyPass = () => {
    if (!partyPass || !vehicle) {
      if (!vehicle) toast.error(t("trip.needVehicle"));
      return;
    }
    const qty = Math.max(brass, 0) || vehicle.capacityBrass;
    setRoyalty({
      passNo: partyPass.pass.passNo,
      vehicleNo: vehicle.number,
      mineral: partyPass.pass.mineral,
      qtyBrass: qty,
      validTill: partyPass.pass.validTill,
      source: "party",
      partyPassId: partyPass.pass.id,
      onBill: false,
      amount: Math.round(qty * settings.royaltyRatePerBrass),
    });
  };

  /* save */
  const save = () => {
    const errs = new Set<FieldError>();
    if (!vehicle) errs.add("vehicle");
    if (!customer) errs.add("customer");
    if (!tripLines.length || lines.some((l) => !l.materialId || num(l.qty) <= 0)) errs.add("qty");
    setErrors(errs);
    if (errs.size) {
      const first = errs.has("vehicle")
        ? "sec-vehicle"
        : errs.has("customer")
          ? "sec-customer"
          : "sec-material";
      document.getElementById(first)?.scrollIntoView({ behavior: "smooth", block: "start" });
      toast.error(t("trip.itemsMissing"));
      return;
    }
    setSaving(true);
    setTimeout(() => {
      const royaltyFinal = royalty && royalty.source === "party" ? { ...royalty, qtyBrass: brass } : royalty;
      const trip = addTrip({
        plantId: plant,
        vehicleId: vehicle!.id,
        customerId: customer!.id,
        siteId,
        lines: tripLines,
        freightMode,
        freightAmount: freightMode === "separate" ? num(freightAmount) : 0,
        discount: num(discount),
        royalty: royaltyFinal,
        gst: totals.gst,
        subtotal: totals.subtotal,
        total: totals.total,
        paymentMode: payMode,
        paidAmount,
        paidVia,
        photo,
        weight: weighing
          ? { tareKg: weighing.tareKg, grossKg: weighing.grossKg ?? 0, netKg, manual: weighing.manual }
          : undefined,
        createdBy: role,
      });
      if (weighing) linkWeighing(weighing.id, trip.id);
      if (offline) toast(t("trip.savedOffline"));
      router.push(`/trips/challan/?id=${trip.id}`);
    }, 650);
  };

  const recent = recentVehicles(vehicles, 4);
  const plantName = (p: PlantId) => plants.find((x) => x.id === p)?.name ?? p;

  const plantMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={role === "operator"}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input bg-card px-2.5 text-sm font-semibold outline-none hover:bg-surface disabled:opacity-100"
      >
        {t(`plant.${plant}Short`)}
        {role !== "operator" && <CaretDownIcon weight="bold" className="size-3 text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>{t("trip.plantLabel")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={plant} onValueChange={(v) => setPlantOverride(v as PlantId)}>
          {(["p1", "p2"] as PlantId[]).map((p) => (
            <DropdownMenuRadioItem key={p} value={p}>
              {plantName(p)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {/* Phone header */}
      <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-2 bg-card px-2 pt-[env(safe-area-inset-top)] shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:hidden">
        <Link
          href="/"
          aria-label={t("trip.close")}
          className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-surface"
        >
          <XIcon className="size-6" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg leading-tight font-bold">{t("trip.title")}</h1>
          <p className="tnum truncate text-xs text-muted-foreground">{challanNo}</p>
        </div>
        {plantMenu}
        <DemoPill inline />
      </header>

      <div className="mx-auto w-full max-w-6xl px-4 pt-4 pb-[calc(112px+env(safe-area-inset-bottom))] md:px-8 md:pt-8 lg:pb-12">
        {/* Desktop title */}
        <div className="mb-6 hidden items-end justify-between gap-4 md:flex">
          <div>
            <h1 className="text-[34px] leading-tight font-bold tracking-[-0.02em]">{t("trip.title")}</h1>
            <p className="tnum mt-1 text-base text-body">
              {t("trip.subtitle", { no: challanNo })} · {plantName(plant)}
            </p>
          </div>
          {role !== "operator" && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {t("trip.plantLabel")} {plantMenu}
            </div>
          )}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6">
          <div className="flex min-w-0 flex-col gap-4">
            {/* 1 Vehicle */}
            <Section
              id="sec-vehicle"
              step={1}
              title={t("trip.vehicle")}
              done={!!vehicle}
              error={errors.has("vehicle") ? t("trip.needVehicle") : undefined}
              right={vehicle && <ChangeLink onClick={() => setPickVehicle(true)} />}
            >
              {weighing && vehicle?.id === weighing.vehicleId && (
                <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-[15px]">
                  <ScalesIcon weight="duotone" className="size-5 shrink-0 text-primary" />
                  <span className="tnum min-w-0 flex-1">
                    {t("Weighbridge net")}{" "}
                    <span className="font-bold">
                      {formatNum(netKg)} {t("kg")}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      {t("· gross")} {formatNum(weighing.grossKg ?? 0)} {t("− tare")}{" "}
                      {formatNum(weighing.tareKg)}
                    </span>
                  </span>
                </div>
              )}
              {vehicle ? (
                <div className="flex items-center gap-3">
                  <Plate number={vehicle.number} className="h-9 px-3 text-base" />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold">{vehicleOwnerLabel(vehicle, t)}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {vehicle.kind} · {t("trip.driver", { name: vehicle.driver })}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <PickButton
                    icon={TruckIcon}
                    label={t("trip.selectVehicle")}
                    onClick={() => setPickVehicle(true)}
                    invalid={errors.has("vehicle")}
                  />
                  {recent.length > 0 && (
                    <>
                      <p className="mt-4 mb-2 text-[13px] font-semibold text-muted-foreground">
                        {t("trip.recentTap")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {recent.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => onPickVehicle(v)}
                            className="rounded-lg hover:opacity-80"
                          >
                            <Plate number={v.number} className="h-9 px-2.5" />
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </Section>

            {/* 2 Customer */}
            <Section
              id="sec-customer"
              step={2}
              title={t("trip.customer")}
              done={!!customer}
              error={errors.has("customer") ? t("trip.needCustomer") : undefined}
              right={customer && <ChangeLink onClick={() => setPickCustomer(true)} />}
            >
              {customer && account ? (
                <>
                  <div className="flex items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-sm font-bold text-body">
                      {customer.name
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((w) => w[0])
                        .join("")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold">{customer.name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {customer.city}
                        {account.balance > 0 && (
                          <> · {t("trip.balance", { amt: formatINR(account.balance) })}</>
                        )}
                      </p>
                      {autoCustomer && (
                        <p className="mt-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          <SparkleIcon weight="fill" className="size-3.5 text-primary" />
                          {t("trip.autoCustomer")}
                        </p>
                      )}
                    </div>
                  </div>
                  {account.overLimit ? (
                    <div className="mt-3 flex gap-2.5 rounded-xl border border-destructive/30 bg-danger-soft p-3">
                      <WarningIcon weight="fill" className="mt-0.5 size-5 shrink-0 text-destructive" />
                      <div className="text-sm">
                        <p className="font-semibold text-danger-strong">{t("trip.overLimitTitle")}</p>
                        <p className="mt-0.5 text-body">
                          {t("trip.overLimitBody", {
                            name: customer.name,
                            bal: formatINR(account.balance),
                            limit: formatINR(customer.creditLimit),
                          })}
                        </p>
                      </div>
                    </div>
                  ) : account.limitUsedPct >= 75 ? (
                    <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-warning-strong">
                      <WarningIcon weight="fill" className="size-4 text-warning" />
                      {t("trip.nearLimit", { pct: Math.round(account.limitUsedPct) })}
                    </p>
                  ) : null}

                  {customer.sites.length > 0 && (
                    <div className="mt-4">
                      <FieldLabel>{t("trip.site")}</FieldLabel>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {customer.sites.map((s) => (
                          <Choice
                            key={s.id}
                            active={siteId === s.id}
                            onClick={() => onPickSite(s.id)}
                            className="justify-start text-left"
                          >
                            <MapPinIcon
                              weight={siteId === s.id ? "fill" : "regular"}
                              className="size-5 shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="block truncate">{s.name}</span>
                              <span className="block text-xs font-medium text-muted-foreground">
                                {s.distanceKm} {t("units.km")}
                              </span>
                            </span>
                          </Choice>
                        ))}
                        <Choice
                          active={!siteId}
                          onClick={() => onPickSite(undefined)}
                          className="justify-start"
                        >
                          {t("trip.noSite")}
                        </Choice>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <PickButton
                  icon={UserIcon}
                  label={t("trip.selectCustomer")}
                  onClick={() => setPickCustomer(true)}
                  invalid={errors.has("customer")}
                />
              )}
            </Section>

            {/* 3 Material */}
            <Section
              id="sec-material"
              step={3}
              title={t("trip.material")}
              done={tripLines.length > 0 && lines.every((l) => l.materialId && num(l.qty) > 0)}
              error={errors.has("qty") ? t("trip.needQty") : undefined}
            >
              <div className="flex flex-col gap-5">
                {lines.map((l, i) => (
                  <LineEditor
                    key={l.key}
                    line={l}
                    index={i}
                    count={lines.length}
                    materials={materials}
                    vehicle={vehicle}
                    invalid={errors.has("qty")}
                    onPickMaterial={(id) => {
                      pickMaterial(l.key, id);
                      clearError("qty");
                    }}
                    onQty={(qty) => {
                      updateLine(l.key, { qty });
                      clearError("qty");
                    }}
                    onUnit={(u) => setUnit(l.key, u)}
                    onRate={(rate) => updateLine(l.key, { rate, rateSource: "manual" })}
                    onRemove={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  />
                ))}
                {lines.length < 2 && !!lines[0].materialId && (
                  <button
                    type="button"
                    onClick={() =>
                      setLines((ls) => [
                        ...ls,
                        {
                          key: keyRef.current++,
                          qty: "",
                          unit: "brass",
                          rate: "",
                          rateUnit: "brass",
                          rateSource: "default",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 self-start rounded-lg py-1 text-[15px] font-semibold text-primary hover:text-primary-hover"
                  >
                    <PlusIcon weight="bold" className="size-4" />
                    {t("trip.addMaterial")}
                  </button>
                )}
              </div>
            </Section>

            {/* 4 Royalty */}
            <Section id="sec-royalty" step={4} title={t("trip.royalty")} done={!!royalty}>
              {royalty ? (
                <RoyaltyCard
                  royalty={royalty}
                  vehicle={vehicle}
                  brass={brass}
                  partyLeft={partyPass?.left}
                  onToggleBill={(onBill) => setRoyalty({ ...royalty, onBill })}
                  onRemove={() => setRoyalty(undefined)}
                />
              ) : manualPass ? (
                <div className="flex flex-col gap-3">
                  <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                    <div>
                      <FieldLabel htmlFor="passNo">{t("trip.passNo")}</FieldLabel>
                      <Input
                        id="passNo"
                        autoFocus
                        value={manualPass.passNo}
                        onChange={(e) => setManualPass({ ...manualPass, passNo: e.target.value })}
                        placeholder={passNumber(passCounter, new Date())}
                        className="font-mono uppercase"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="passQty">{t("trip.passQty")}</FieldLabel>
                      <Input
                        id="passQty"
                        inputMode="decimal"
                        value={manualPass.qty}
                        onChange={(e) =>
                          setManualPass({ ...manualPass, qty: e.target.value.replace(/[^\d.]/g, "") })
                        }
                        placeholder={String(Math.ceil(brass) || 3)}
                        className="tnum"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button onClick={addManualPass} disabled={!vehicle}>
                      {t("trip.addPassManually")}
                    </Button>
                    <Button variant="ghost" onClick={() => setManualPass(null)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                  {!vehicle && <p className="text-sm text-muted-foreground">{t("trip.needVehicle")}</p>}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={startScan}
                      className="h-14 border-primary text-primary-strong hover:bg-primary-soft"
                    >
                      <ScanIcon weight="bold" className="size-5" />
                      {t("trip.scanPass")}
                    </Button>
                    <Button
                      variant="outline"
                      size="lg"
                      className="h-14"
                      onClick={() => setManualPass({ passNo: "", qty: "" })}
                    >
                      <KeyboardIcon className="size-5" />
                      {t("trip.enterManually")}
                    </Button>
                  </div>
                  {partyPass && (
                    <Button
                      variant="outline"
                      size="lg"
                      className="h-14 justify-between"
                      onClick={applyPartyPass}
                    >
                      <span className="flex items-center gap-2">
                        <SealCheckIcon weight="duotone" className="size-5 text-primary" />
                        {t("trip.usePartyPass")}
                      </span>
                      <span className="tnum text-sm font-medium text-muted-foreground">
                        {t("trip.partyPassLeft", { n: formatNum(partyPass.left) })}
                      </span>
                    </Button>
                  )}
                  <p className="mt-1 text-sm text-muted-foreground">{t("trip.scanPassSub")}</p>
                </div>
              )}
            </Section>

            {/* 5 Payment */}
            <Section id="sec-payment" step={5} title={t("trip.payment")} done={!!customer}>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {(["cash", "upi", "credit", "partial"] as PaymentMode[]).map((m) => {
                  const Icon = PAY_ICON[m];
                  const disabled = (m === "credit" || m === "partial") && customer?.creditLimit === 0;
                  return (
                    <button
                      key={m}
                      type="button"
                      disabled={disabled}
                      onClick={() => setPayMode(m)}
                      aria-pressed={payMode === m}
                      className={cn(
                        "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors disabled:opacity-40",
                        payMode === m
                          ? "border-primary bg-primary-soft shadow-[inset_0_0_0_1px_var(--primary)]"
                          : "border-input bg-card hover:bg-surface",
                      )}
                    >
                      <Icon
                        weight={payMode === m ? "fill" : "regular"}
                        className={cn("size-6", payMode === m ? "text-primary" : "text-muted-foreground")}
                      />
                      <span
                        className={cn("text-[15px] font-semibold", payMode === m && "text-primary-strong")}
                      >
                        {t(`payment.${m}`)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t(`trip.pay${m[0].toUpperCase()}${m.slice(1)}Sub`)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {payMode === "partial" && (
                <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
                  <div>
                    <FieldLabel htmlFor="paidNow">{t("trip.paidNow")}</FieldLabel>
                    <RupeeInput id="paidNow" value={paidNow} onChange={setPaidNow} placeholder="0" />
                  </div>
                  <div>
                    <FieldLabel>{t("trip.paidVia")}</FieldLabel>
                    <Segmented
                      value={paidVia}
                      onChange={setPaidVia}
                      className="w-full sm:w-44"
                      options={[
                        { value: "cash", label: t("payment.cash") },
                        { value: "upi", label: t("payment.upi") },
                      ]}
                    />
                  </div>
                  {totals.total > 0 && (
                    <p className="tnum text-sm font-medium text-warning-strong sm:col-span-2">
                      {t("trip.creditLeft", { amt: formatINR(creditPart) })}
                    </p>
                  )}
                </div>
              )}
            </Section>

            {/* Extras */}
            <section className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
              <button
                type="button"
                onClick={() => setExtrasOpen((o) => !o)}
                aria-expanded={extrasOpen}
                className="flex w-full items-center gap-3 px-4 py-4 text-left md:px-5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-bold">{t("trip.extras")}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {[
                      freightMode === "separate" && num(freightAmount) > 0
                        ? `${t("trip.freight")} ${formatINR(num(freightAmount))}`
                        : null,
                      num(discount) > 0 ? `${t("trip.discount")} ${formatINR(num(discount))}` : null,
                      photo ? t("trip.photoAdded") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || t("trip.extrasNone")}
                  </span>
                </span>
                <CaretDownIcon
                  weight="bold"
                  className={cn(
                    "size-4 text-muted-foreground transition-transform",
                    extrasOpen && "rotate-180",
                  )}
                />
              </button>
              {extrasOpen && (
                <div className="flex flex-col gap-5 border-t px-4 py-4 md:px-5 md:py-5">
                  <div>
                    <FieldLabel>{t("trip.freight")}</FieldLabel>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Segmented
                        value={freightMode}
                        onChange={setFreightMode}
                        className="w-full sm:w-auto"
                        options={[
                          { value: "included", label: t("trip.freightIncluded") },
                          { value: "separate", label: t("trip.freightSeparate") },
                        ]}
                      />
                      {freightMode === "separate" && (
                        <div className="sm:w-44">
                          <RupeeInput
                            value={freightAmount}
                            onChange={setFreightAmount}
                            placeholder="0"
                            aria-label={t("trip.freightAmount")}
                          />
                        </div>
                      )}
                    </div>
                    {site && site.freightMode === "separate" && (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {site.name} · {site.distanceKm} {t("units.km")}
                      </p>
                    )}
                  </div>
                  <div className="sm:w-60">
                    <FieldLabel htmlFor="discount">{t("trip.discount")}</FieldLabel>
                    <RupeeInput id="discount" value={discount} onChange={setDiscount} placeholder="0" />
                  </div>
                  <PhotoField photo={photo} onChange={setPhoto} />
                </div>
              )}
            </section>

            {/* Bill on phones / tablets */}
            <div className="lg:hidden">
              <BillCard
                lines={tripLines}
                materials={materials}
                totals={totals}
                gstRate={gstRate}
                royalty={royalty}
                payMode={payMode}
                paidAmount={paidAmount}
                creditPart={creditPart}
              />
            </div>
          </div>

          {/* Bill on desktop */}
          <aside className="sticky top-24 hidden lg:block">
            <BillCard
              lines={tripLines}
              materials={materials}
              totals={totals}
              gstRate={gstRate}
              royalty={royalty}
              payMode={payMode}
              paidAmount={paidAmount}
              creditPart={creditPart}
              footer={
                <Button size="xl" className="w-full" onClick={save} disabled={saving}>
                  <PrinterIcon weight="bold" className="size-5" />
                  {saving ? t("trip.saving") : t("trip.saveAndPrint")}
                </Button>
              }
            />
          </aside>
        </div>
      </div>

      {/* Sticky save bar (phones, tablets) */}
      <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t bg-card px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] md:left-60 md:px-8 lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-muted-foreground">
              {t("trip.total")}
              {brass > 0 && (
                <>
                  {" "}
                  · {formatNum(brass)} {t("units.brass")}
                </>
              )}
            </p>
            <p className="tnum truncate text-[22px] leading-tight font-bold">{formatINR(totals.total)}</p>
          </div>
          <Button size="xl" onClick={save} disabled={saving} className="px-5">
            <PrinterIcon weight="bold" className="size-5" />
            {saving ? t("trip.saving") : t("trip.saveAndPrint")}
          </Button>
        </div>
      </div>

      <VehiclePicker
        open={pickVehicle}
        onOpenChange={setPickVehicle}
        selectedId={vehicleId}
        onPick={onPickVehicle}
      />
      <CustomerPicker
        open={pickCustomer}
        onOpenChange={setPickCustomer}
        selectedId={customerId}
        onPick={(c) => pickCustomerFor(c, false)}
      />
      <ScanSheet
        open={scanOpen}
        onOpenChange={setScanOpen}
        pass={previewPass}
        wrongVehicle={wrongVehicle}
        onResult={onScanned}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Material line                                                       */
/* ------------------------------------------------------------------ */
function LineEditor({
  line,
  index,
  count,
  materials,
  vehicle,
  invalid,
  onPickMaterial,
  onQty,
  onUnit,
  onRate,
  onRemove,
}: {
  line: LineDraft;
  index: number;
  count: number;
  materials: Material[];
  vehicle?: Vehicle;
  invalid?: boolean;
  onPickMaterial: (id: string) => void;
  onQty: (q: string) => void;
  onUnit: (u: Unit) => void;
  onRate: (r: string) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const m = materials.find((x) => x.id === line.materialId);
  const q = num(line.qty);
  const other: Unit = line.unit === "brass" ? "ton" : "brass";
  const amount =
    m && q > 0
      ? lineAmount({ qty: q, unit: line.unit, rate: num(line.rate), rateUnit: line.rateUnit }, m)
      : 0;
  const fullTruck =
    vehicle && m ? round2(convertQty(vehicle.capacityBrass, "brass", line.unit, m.tonsPerBrass)) : 0;
  const rateHint =
    line.rateSource === "manual"
      ? t("trip.changeRate")
      : line.rateSource === "default"
        ? t("trip.rateDefault")
        : `${t(line.rateSource === "site" ? "trip.rateSite" : "trip.rateCustomer")}${
            line.rateSince
              ? ` · ${t("trip.rateSince", { date: formatDate(line.rateSince, "en", { year: "numeric" }) })}`
              : ""
          }`;

  return (
    <div className={cn(index > 0 && "border-t pt-5")}>
      {count > 1 && (
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-semibold text-body">{t("trip.line", { n: index + 1 })}</p>
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-destructive hover:bg-danger-soft"
          >
            <TrashIcon className="size-4" />
            {t("trip.removeMaterial")}
          </button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {materials.map((mat) => (
          <Choice key={mat.id} active={line.materialId === mat.id} onClick={() => onPickMaterial(mat.id)}>
            {t(`materials.${mat.key}`)}
          </Choice>
        ))}
      </div>

      {m && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor={`qty-${line.key}`}>{t("trip.quantity")}</FieldLabel>
            <div className="flex gap-2">
              <Input
                id={`qty-${line.key}`}
                inputMode="decimal"
                value={line.qty}
                onChange={(e) => onQty(e.target.value.replace(/[^\d.]/g, ""))}
                placeholder="0"
                aria-invalid={(invalid && q <= 0) || undefined}
                className="tnum min-w-0 flex-1 text-lg font-semibold"
              />
              <Segmented
                value={line.unit}
                onChange={onUnit}
                options={[
                  { value: "brass", label: t("units.Brass") },
                  { value: "ton", label: t("units.Ton") },
                ]}
              />
            </div>
            <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
              {q > 0 && (
                <span className="tnum text-sm text-muted-foreground">
                  {t("trip.converted", {
                    qty: formatNum(round2(convertQty(q, line.unit, other, m.tonsPerBrass))),
                    unit: t(`units.${other}`),
                  })}
                </span>
              )}
              {fullTruck > 0 && q !== fullTruck && (
                <button
                  type="button"
                  onClick={() => onQty(String(fullTruck))}
                  className="tnum rounded-full border border-input px-2.5 py-0.5 text-xs font-semibold text-body hover:bg-surface"
                >
                  {t("trip.fullTruck", { n: formatNum(vehicle!.capacityBrass) })}
                </button>
              )}
            </div>
          </div>
          <div>
            <FieldLabel htmlFor={`rate-${line.key}`}>{t("trip.rate")}</FieldLabel>
            <RupeeInput
              id={`rate-${line.key}`}
              value={line.rate}
              onChange={onRate}
              suffix={line.rateUnit === "brass" ? t("units.perBrass") : t("units.perTon")}
            />
            <p className="mt-1.5 flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-muted-foreground">{rateHint}</span>
              {amount > 0 && <span className="tnum shrink-0 font-semibold">{formatINR(amount)}</span>}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Royalty                                                             */
/* ------------------------------------------------------------------ */
function RoyaltyCard({
  royalty,
  vehicle,
  brass,
  partyLeft,
  onToggleBill,
  onRemove,
}: {
  royalty: RoyaltyInfo;
  vehicle?: Vehicle;
  brass: number;
  partyLeft?: number;
  onToggleBill: (b: boolean) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const party = royalty.source === "party";
  const vehicleOk = !vehicle || royalty.vehicleNo === vehicle.number;
  const qtyOk = party ? brass <= (partyLeft ?? 0) + 0.001 : brass <= royalty.qtyBrass + 0.001;
  const notExpired = new Date(royalty.validTill).getTime() > Date.now();
  const checks: [boolean, string][] = party
    ? [
        [
          qtyOk,
          qtyOk
            ? t("trip.checkQty")
            : t("trip.checkQtyBad", { trip: formatNum(brass), pass: formatNum(partyLeft ?? 0) }),
        ],
      ]
    : [
        [
          vehicleOk,
          vehicleOk
            ? t("trip.checkVehicle")
            : t("trip.checkVehicleBad", { pass: royalty.vehicleNo, truck: vehicle!.number }),
        ],
        [
          qtyOk,
          qtyOk
            ? t("trip.checkQty")
            : t("trip.checkQtyBad", { trip: formatNum(brass), pass: formatNum(royalty.qtyBrass) }),
        ],
        [notExpired, notExpired ? t("trip.checkExpiry") : t("trip.checkExpiryBad")],
      ];
  const sourceLabel =
    royalty.source === "scan"
      ? t("trip.readFromPass")
      : party
        ? t("trip.usePartyPass")
        : t("trip.enterManually");

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-border">
        <div className="flex items-start gap-3 p-3.5">
          <SealCheckIcon weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-[15px] font-bold">{royalty.passNo}</p>
            <p className="tnum truncate text-sm text-muted-foreground">
              {t(royalty.mineral)} ·{" "}
              {party
                ? t("trip.partyPassLeft", { n: formatNum(partyLeft ?? 0) })
                : `${formatNum(royalty.qtyBrass)} ${t("units.brass")}`}{" "}
              · {t("trip.passValid", { time: formatTime(royalty.validTill, "en") })}
            </p>
          </div>
          <span className="hidden shrink-0 text-xs font-medium text-muted-foreground sm:block">
            {sourceLabel}
          </span>
        </div>
        <ul className="flex flex-col gap-2 border-t px-3.5 py-3">
          {checks.map(([ok, label]) => (
            <li key={label} className="flex items-center gap-2 text-sm">
              {ok ? (
                <CheckCircleIcon weight="fill" className="size-5 shrink-0 text-success" />
              ) : (
                <XCircleIcon weight="fill" className="size-5 shrink-0 text-destructive" />
              )}
              <span className={cn(ok ? "text-body" : "font-semibold text-danger-strong")}>{label}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-between gap-3">
        {!party ? (
          <label className="flex items-center gap-3 text-[15px]">
            <Switch checked={royalty.onBill} onCheckedChange={onToggleBill} />
            {t("trip.royaltyOnBill")}
          </label>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onRemove}
          className="rounded-lg px-2 py-1 text-sm font-semibold text-muted-foreground hover:bg-surface hover:text-foreground"
        >
          {t("trip.removePass")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Photo                                                               */
/* ------------------------------------------------------------------ */
async function shrinkImage(file: File, max = 480): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.6);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PhotoField({ photo, onChange }: { photo?: string; onChange: (p?: string) => void }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <FieldLabel>{t("trip.photo")}</FieldLabel>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) onChange(await shrinkImage(f));
          e.target.value = "";
        }}
      />
      {photo ? (
        <div className="flex items-center gap-3">
          {/* biome-ignore lint/performance/noImgElement: data URL preview */}
          <img src={photo} alt="" className="size-20 rounded-xl border object-cover" />
          <Button variant="outline" onClick={() => ref.current?.click()}>
            <CameraIcon className="size-5" />
            {t("trip.retake")}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onChange(undefined)}
            aria-label={t("common.remove")}
          >
            <TrashIcon className="size-5" />
          </Button>
        </div>
      ) : (
        <Button variant="outline" onClick={() => ref.current?.click()}>
          <CameraIcon className="size-5" />
          {t("trip.addPhoto")}
        </Button>
      )}
      <p className="mt-1.5 text-xs text-muted-foreground">{t("trip.photoSub")}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bill                                                                */
/* ------------------------------------------------------------------ */
function BillRow({ label, value, muted }: { label: React.ReactNode; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[15px]">
      <span className={cn("min-w-0 truncate", muted ? "text-muted-foreground" : "text-body")}>{label}</span>
      <span className="tnum shrink-0 font-semibold">{value}</span>
    </div>
  );
}

function BillCard({
  lines,
  materials,
  totals,
  gstRate,
  royalty,
  payMode,
  paidAmount,
  creditPart,
  footer,
}: {
  lines: TripLine[];
  materials: Material[];
  totals: ReturnType<typeof computeTotals>;
  gstRate: number;
  royalty?: RoyaltyInfo;
  payMode: PaymentMode;
  paidAmount: number;
  creditPart: number;
  footer?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div className="px-5 pt-5 pb-3">
        <h2 className="text-[17px] font-bold">{t("trip.bill")}</h2>
      </div>
      <div className="flex flex-col gap-2.5 px-5 pb-4">
        {lines.length === 0 && <p className="text-[15px] text-muted-foreground">{t("trip.pickMaterial")}</p>}
        {lines.map((l) => {
          const m = materials.find((x) => x.id === l.materialId)!;
          return (
            <BillRow
              key={l.materialId}
              label={
                <>
                  {t(`materials.${m.key}`)}{" "}
                  <span className="tnum text-muted-foreground">
                    · {formatNum(l.qty)} {t(`units.${l.unit}`)}
                  </span>
                </>
              }
              value={formatINR(l.amount)}
            />
          );
        })}
        {totals.freight > 0 && <BillRow label={t("trip.freightLine")} value={formatINR(totals.freight)} />}
        {totals.discount > 0 && (
          <BillRow label={t("trip.discountLine")} value={`− ${formatINR(totals.discount)}`} />
        )}
        {totals.royalty > 0 && royalty && (
          <BillRow
            label={t("trip.royaltyLine", {
              qty: formatNum(royalty.qtyBrass),
              rate: formatNum(royalty.amount / royalty.qtyBrass),
            })}
            value={formatINR(totals.royalty)}
          />
        )}
        {gstRate > 0 && <BillRow label={t("trip.gst", { rate: gstRate })} value={formatINR(totals.gst)} />}
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t px-5 py-4">
        <span className="text-base font-bold">{t("trip.total")}</span>
        <span className="tnum text-[26px] leading-none font-bold tracking-[-0.01em]">
          {formatINR(totals.total)}
        </span>
      </div>
      {totals.total > 0 && (payMode === "partial" || payMode === "credit") && (
        <div className="flex flex-col gap-2 border-t px-5 py-3.5">
          {payMode === "partial" && (
            <BillRow label={t("trip.paidNowLine")} value={formatINR(paidAmount)} muted />
          )}
          <BillRow label={t("trip.udhariLine")} value={formatINR(creditPart)} muted />
        </div>
      )}
      {footer && <div className="border-t p-4">{footer}</div>}
    </div>
  );
}
