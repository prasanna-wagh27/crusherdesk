"use client";
import {
  ArrowLeftIcon,
  CheckCircleIcon,
  PlusIcon,
  PrinterIcon,
  SquaresFourIcon,
  WhatsappLogoIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { DemoPill } from "@/components/layout/demo-pill";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { tripPaid } from "@/lib/calc";
import { formatDate, formatINR, formatNum, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { COMPANY } from "@/lib/seed";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { Trip } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ChallanScreen() {
  const t = useT();
  const params = useSearchParams();
  const id = params.get("id");
  const trip = useApp((s) => s.trips.find((x) => x.id === id));
  const settings = useApp((s) => s.settings);
  const updateSettings = useApp((s) => s.updateSettings);
  const markPrinted = useApp((s) => s.markPrinted);
  const { customer } = useLookups();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  if (!trip) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-base text-body">{t("challan.notFound")}</p>
        <Button asChild className="mt-6">
          <Link href="/">{t("challan.done")}</Link>
        </Button>
      </div>
    );
  }
  const c = customer(trip.customerId);

  const print = () => {
    toast(t("challan.printing"));
    markPrinted(trip.id);
    setTimeout(() => window.print(), 300);
  };
  const whatsapp = () => {
    setSending(true);
    setTimeout(() => {
      setSending(false);
      setSent(true);
      toast.success(t("challan.whatsappSent", { name: c?.name ?? "" }));
    }, 1100);
  };

  return (
    <>
      <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-2 bg-card px-2 pt-[env(safe-area-inset-top)] shadow-[0_2px_10px_rgba(0,0,0,0.06)] md:hidden">
        <Link
          href="/"
          aria-label={t("challan.done")}
          className="grid size-11 place-items-center rounded-xl hover:bg-surface"
        >
          <ArrowLeftIcon className="size-6" />
        </Link>
        <h1 className="flex-1 text-lg font-bold">{t("challan.title")}</h1>
        <DemoPill inline />
      </header>

      <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-5 pb-10 md:grid-cols-[auto_minmax(0,1fr)] md:gap-10 md:px-8 md:pt-10">
        <div className="no-print flex items-center gap-3 md:col-span-2">
          <CheckCircleIcon weight="fill" className="animate-pop-in size-10 shrink-0 text-success" />
          <div>
            <h2 className="text-[22px] leading-tight font-bold md:text-[28px]">{t("challan.savedTitle")}</h2>
            <p className="tnum text-[15px] text-body">{t("challan.savedSub", { no: trip.challanNo })}</p>
          </div>
        </div>

        <div className="flex justify-center md:justify-start">
          <ChallanPaper trip={trip} />
        </div>

        <div className="no-print flex flex-col gap-3 md:pt-2">
          <Button size="xl" onClick={print}>
            <PrinterIcon weight="bold" className="size-5" />
            {t("challan.print")}
          </Button>
          {settings.whatsappAddon && (
            <>
              <Button
                size="xl"
                variant="outline"
                onClick={whatsapp}
                disabled={sending}
                className={cn(sent && "border-success text-success")}
              >
                {sent ? (
                  <CheckCircleIcon weight="fill" className="size-5" />
                ) : (
                  <WhatsappLogoIcon weight="fill" className="size-5 text-[#25d366]" />
                )}
                {sending ? t("challan.whatsappSending") : sent ? t("challan.sentOk") : t("challan.whatsapp")}
              </Button>
              <label className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[15px]">
                <span>
                  {t("challan.whatsappAuto")}
                  <span className="ml-2 text-xs font-medium text-muted-foreground">
                    {t("challan.whatsappAddon")}
                  </span>
                </span>
                <Switch
                  checked={settings.whatsappAutoSend}
                  onCheckedChange={(v) => updateSettings({ whatsappAutoSend: v })}
                />
              </label>
            </>
          )}
          <div className="mt-3 grid grid-cols-2 gap-3 border-t pt-5">
            <Button asChild variant="outline" size="lg">
              <Link href="/trips/new/">
                <PlusIcon weight="bold" className="size-5" />
                {t("challan.newTrip")}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="lg">
              <Link href="/">
                <SquaresFourIcon className="size-5" />
                {t("challan.backHome")}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/** 80 mm thermal challan */
export function ChallanPaper({ trip }: { trip: Trip }) {
  const t = useT();
  const { customer, vehicle, material } = useLookups();
  const plants = useApp((s) => s.plants);
  const c = customer(trip.customerId);
  const v = vehicle(trip.vehicleId);
  const site = c?.sites.find((s) => s.id === trip.siteId);
  const plant = plants.find((p) => p.id === trip.plantId);
  const paid = tripPaid(trip);
  const due = trip.total - paid;
  const royaltyOnBill = trip.royalty?.onBill ? trip.royalty.amount : 0;

  const Row = ({ k, v: val, bold }: { k: string; v: string; bold?: boolean }) => (
    <div className={cn("flex justify-between gap-3", bold && "font-bold")}>
      <span>{k}</span>
      <span className="text-right">{val}</span>
    </div>
  );
  const Rule = () => <div className="my-2 border-t border-dashed border-[#999]" />;

  return (
    <div className="print-area w-[302px] shrink-0 border border-[#e6e6e6] bg-white px-4 py-5 font-mono text-[12px] leading-[1.45] text-[#111] shadow-[0_6px_24px_rgba(0,0,0,0.08)]">
      <div className="text-center">
        <p className="text-[14px] font-bold">{COMPANY.name}</p>
        <p>{plant?.name}</p>
        <p className="text-[11px]">{COMPANY.phone}</p>
        <p className="text-[11px]">
          {t("GSTIN")} {COMPANY.gstin}
        </p>
        <p className="mt-2 font-bold tracking-wide uppercase">{t("challan.delivery")}</p>
        {trip.printCount > 1 && <p className="text-[11px]">({t("challan.duplicate")})</p>}
      </div>
      <Rule />
      <Row k={t("challan.challanNo")} v={trip.challanNo} />
      <Row
        k={t("challan.date")}
        v={`${formatDate(trip.createdAt, "en", { year: "numeric" })} ${formatTime(trip.createdAt, "en")}`}
      />
      <Row k={t("challan.vehicle")} v={v?.number ?? ""} />
      <Row k={t("challan.driver")} v={v?.driver ?? ""} />
      <Rule />
      <p className="font-bold">{c?.name}</p>
      {site ? <p>{site.name}</p> : <p>{c?.city}</p>}
      <Rule />
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-2 font-bold">
        <span>{t("challan.item")}</span>
        <span className="text-right">{t("challan.qty")}</span>
        <span className="w-[68px] text-right">{t("challan.amount")}</span>
      </div>
      {trip.lines.map((l) => {
        const m = material(l.materialId);
        return (
          <div key={l.materialId}>
            <div className="grid grid-cols-[1fr_auto_auto] gap-x-2">
              <span>{m ? t(`materials.${m.key}`) : ""}</span>
              <span className="text-right">
                {formatNum(l.qty)} {l.unit === "brass" ? "br" : "t"}
              </span>
              <span className="w-[68px] text-right">{formatNum(l.amount)}</span>
            </div>
            <p className="text-[11px] text-[#555]">
              @ ₹{formatNum(l.rate)}/{l.rateUnit}
            </p>
          </div>
        );
      })}
      <Rule />
      {trip.freightMode === "separate" && trip.freightAmount > 0 && (
        <Row k={t("challan.freight")} v={formatNum(trip.freightAmount)} />
      )}
      {trip.discount > 0 && <Row k={t("challan.discount")} v={`-${formatNum(trip.discount)}`} />}
      {royaltyOnBill > 0 && <Row k={t("challan.royalty")} v={formatNum(royaltyOnBill)} />}
      {trip.gst > 0 && <Row k={t("challan.gst")} v={formatNum(trip.gst)} />}
      <div className="flex justify-between gap-3 text-[15px] font-bold">
        <span>{t("challan.total")}</span>
        <span>{formatINR(trip.total)}</span>
      </div>
      <Row k={`${t("challan.paymentMode")}`} v={t(`payment.${trip.paymentMode}`)} />
      {paid > 0 && trip.paymentMode === "partial" && <Row k={t("challan.paid")} v={formatINR(paid)} />}
      {due > 0 && <Row k={t("challan.balanceDue")} v={formatINR(due)} bold />}
      {trip.royalty && (
        <>
          <Rule />
          <Row k={t("challan.pass")} v={trip.royalty.passNo} />
          <Row k={t("challan.validTill")} v={formatTime(trip.royalty.validTill, "en")} />
        </>
      )}
      {trip.weight && (
        <>
          <Rule />
          <Row k={t("challan.gross")} v={`${formatNum(trip.weight.grossKg)} {t("kg")}`} />
          <Row k={t("challan.tare")} v={`${formatNum(trip.weight.tareKg)} kg`} />
          <Row k={t("challan.net")} v={`${formatNum(trip.weight.netKg)} kg`} bold />
        </>
      )}
      <div className="mt-8 border-t border-[#999] pt-1 text-center text-[11px]">{t("challan.signature")}</div>
      <p className="mt-3 text-center text-[11px]">{t("challan.thanks")}</p>
    </div>
  );
}
