"use client";
import { ImageIcon, LightningIcon, SparkleIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { formatDate, formatQty, formatTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface ScannedPass {
  passNo: string;
  vehicleNo: string;
  mineral: string;
  qtyBrass: number;
  validTill: string;
}

/**
 * Simulated camera that "reads" a DigiTP pass. The pass shown in the
 * viewfinder is a sample drawing; after capture it waits ~1.5 s and
 * returns the details as if read by OCR.
 */
export function ScanSheet({
  open,
  onOpenChange,
  pass,
  wrongVehicle,
  onResult,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** pass the "camera" will see (correct vehicle) */
  pass: ScannedPass;
  /** vehicle number to print when the mismatch demo is on */
  wrongVehicle: string;
  onResult: (p: ScannedPass) => void;
}) {
  const t = useT();
  const [reading, setReading] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [flash, setFlash] = useState(false);
  const shown = mismatch ? { ...pass, vehicleNo: wrongVehicle } : pass;

  useEffect(() => {
    if (!open) setReading(false);
  }, [open]);

  useEffect(() => {
    if (!reading) return;
    const id = setTimeout(() => {
      onResult(shown);
      onOpenChange(false);
    }, 1500);
    return () => clearTimeout(id);
  }, [reading, shown, onResult, onOpenChange]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="full"
        hideClose
        className="bg-[#111] text-white md:inset-6 md:mx-auto md:max-w-md md:rounded-3xl"
        overlayClassName="bg-black/70"
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-3 pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="grid size-11 place-items-center rounded-xl hover:bg-white/10"
            aria-label={t("scan.cancel")}
          >
            <XIcon className="size-6" />
          </button>
          <SheetTitle className="text-base font-semibold text-white">{t("scan.title")}</SheetTitle>
          <button
            type="button"
            onClick={() => setFlash((f) => !f)}
            className={cn(
              "grid size-11 place-items-center rounded-xl hover:bg-white/10",
              flash && "text-[#ffd24d]",
            )}
            aria-label={t("scan.flash")}
            aria-pressed={flash}
          >
            <LightningIcon weight={flash ? "fill" : "regular"} className="size-6" />
          </button>
        </div>

        <div className="relative flex flex-1 items-center justify-center overflow-hidden px-6">
          {/* blurred "camera" backdrop */}
          <div
            className={cn("absolute inset-0 transition-colors", flash ? "bg-[#2e2e2e]" : "bg-[#1b1b1b]")}
          />
          <div className="relative aspect-[3/4] w-full max-w-[320px]">
            <Corners />
            <div className="absolute inset-5 flex items-center justify-center">
              <PassDrawing pass={shown} />
            </div>
            {reading && (
              <div className="absolute inset-5 overflow-hidden rounded-lg">
                <div className="animate-scan-y left-0 h-1 w-full bg-primary shadow-[0_0_16px_4px_rgba(247,107,21,0.6)]" />
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 px-6 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
          {reading ? (
            <div className="flex h-[132px] flex-col items-center justify-center gap-1.5 text-center">
              <p className="flex items-center gap-2 text-base font-semibold">
                <SparkleIcon weight="fill" className="size-5 text-primary" />
                {t("scan.reading")}
              </p>
              <p className="text-sm text-white/60">{t("scan.readingSub")}</p>
            </div>
          ) : (
            <>
              <p className="text-center text-sm text-white/70">{t("scan.hint")}</p>
              <div className="mt-4 grid grid-cols-3 items-center">
                <button
                  type="button"
                  className="flex flex-col items-center gap-1 justify-self-start text-xs text-white/70"
                  onClick={() => setReading(true)}
                >
                  <span className="grid size-11 place-items-center rounded-xl bg-white/10">
                    <ImageIcon className="size-5" />
                  </span>
                  {t("scan.gallery")}
                </button>
                <button
                  type="button"
                  onClick={() => setReading(true)}
                  aria-label={t("scan.capture")}
                  className="grid size-[72px] place-items-center justify-self-center rounded-full border-4 border-white/90"
                >
                  <span className="size-14 rounded-full bg-white" />
                </button>
                <span />
              </div>
              <label className="mt-5 flex items-center justify-center gap-3 text-xs text-white/60">
                <Switch
                  checked={mismatch}
                  onCheckedChange={setMismatch}
                  className="data-[state=unchecked]:bg-white/20"
                />
                {t("scan.demoMismatch")}
              </label>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Corners() {
  const c = "absolute size-9 border-primary";
  return (
    <>
      <span className={cn(c, "top-0 left-0 rounded-tl-2xl border-t-4 border-l-4")} />
      <span className={cn(c, "top-0 right-0 rounded-tr-2xl border-t-4 border-r-4")} />
      <span className={cn(c, "bottom-0 left-0 rounded-bl-2xl border-b-4 border-l-4")} />
      <span className={cn(c, "right-0 bottom-0 rounded-br-2xl border-r-4 border-b-4")} />
    </>
  );
}

/** A sample transit pass as it might look through the camera */
function PassDrawing({ pass }: { pass: ScannedPass }) {
  const t = useT();
  const rows: [string, string][] = [
    [t("trip.passNo"), pass.passNo],
    [t("trip.passVehicle"), pass.vehicleNo],
    [t("trip.mineral"), t(pass.mineral)],
    [t("trip.passQty"), formatQty(pass.qtyBrass)],
    [t("trip.validTill"), `${formatDate(pass.validTill, "en")} ${formatTime(pass.validTill, "en")}`],
  ];
  return (
    <div className="relative w-full -rotate-2 rounded-md bg-[#fbfaf6] p-3.5 text-[#222] shadow-[0_10px_30px_rgba(0,0,0,0.5)]">
      <div className="border-b border-dashed border-[#bbb] pb-2 text-center">
        <p className="text-[9px] font-semibold tracking-wide text-[#555] uppercase">{t("scan.passHeader")}</p>
        <p className="text-[13px] font-bold">{t("scan.passTitle")}</p>
        <p className="text-[9px] text-[#666]">{t("scan.passDept")}</p>
      </div>
      <dl className="mt-2 flex flex-col gap-1 font-mono text-[10.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2">
            <dt className="text-[#666]">{k}</dt>
            <dd className="truncate font-bold">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2.5 flex items-end justify-between">
        <div className="grid size-12 grid-cols-6 grid-rows-6 gap-px bg-white p-0.5">
          {Array.from({ length: 36 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static pattern
            <span key={i} className={(i * 7 + (i >> 2)) % 3 === 0 ? "bg-[#222]" : "bg-transparent"} />
          ))}
        </div>
        <span className="rotate-[-8deg] rounded border-2 border-[#c33] px-1.5 text-[10px] font-bold tracking-widest text-[#c33]">
          {t("scan.sample")}
        </span>
      </div>
    </div>
  );
}
