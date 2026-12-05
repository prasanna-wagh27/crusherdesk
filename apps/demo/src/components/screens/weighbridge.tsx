"use client";
import { useT } from "@/lib/i18n";
import {
  ArrowRightIcon,
  CheckCircleIcon,
  KeyboardIcon,
  PlugsConnectedIcon,
  ScalesIcon,
  TruckIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  EmptyState,
  Field,
  NumberInput,
  num,
  Page,
  PageHeader,
  Segmented,
  TableHead,
} from "@/components/page-bits";
import { Plate, VehiclePicker } from "@/components/screens/new-trip/pickers";
import { AttentionPill } from "@/components/trip-bits";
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
import { isActive, isSameDay } from "@/lib/calc";
import { formatInt, formatNum, formatTime } from "@/lib/format";
import { useLookups } from "@/lib/selectors";
import { useApp } from "@/lib/store";
import type { PlantId, Vehicle, Weighing } from "@/lib/types";
import { cn } from "@/lib/utils";

const SCALE: Record<PlantId, string> = {
  p1: "Essae 60 t · COM3",
  p2: "Leotronic 50 t · COM1",
};

interface OnScale {
  vehicle: Vehicle;
  mode: "tare" | "gross";
  weighing?: Weighing;
  target: number;
}

/** Deterministic empty weight per truck so the demo reads the same each time */
function tareFor(v: Vehicle) {
  let h = 0;
  for (const ch of v.number) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return 6800 + (h % 470) * 10;
}

function minsSince(iso: string) {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

export function WeighbridgeScreen() {
  const t = useT();
  const router = useRouter();
  const globalPlant = useApp((s) => s.ui.plant);
  const weighings = useApp((s) => s.weighings);
  const trips = useApp((s) => s.trips);
  const startWeighing = useApp((s) => s.startWeighing);
  const finishWeighing = useApp((s) => s.finishWeighing);
  const cancelWeighing = useApp((s) => s.cancelWeighing);
  const { vehicle, customer } = useLookups();

  const [plantPick, setPlantPick] = useState<PlantId>("p1");
  const plant: PlantId = globalPlant === "all" ? plantPick : globalPlant;
  const [onScale, setOnScale] = useState<OnScale | null>(null);
  const [reading, setReading] = useState(0);
  const [stable, setStable] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [, tick] = useState(0);

  // keep "waiting 12 min" fresh
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  // simulated indicator: climbs, wobbles, then settles
  useEffect(() => {
    if (!onScale) {
      setReading(0);
      setStable(false);
      return;
    }
    setStable(false);
    let i = 0;
    const steps = 16;
    const id = setInterval(() => {
      i++;
      if (i >= steps) {
        setReading(onScale.target);
        setStable(true);
        clearInterval(id);
        return;
      }
      const p = i / steps;
      const eased = 1 - (1 - p) ** 3;
      const wobble = (Math.random() - 0.5) * 600 * (1 - p);
      setReading(Math.max(0, Math.round((onScale.target * eased + wobble) / 10) * 10));
    }, 110);
    return () => clearInterval(id);
  }, [onScale]);

  const inside = useMemo(
    () =>
      weighings
        .filter((w) => w.plantId === plant && w.grossKg === undefined)
        .sort((a, b) => a.tareAt.localeCompare(b.tareAt)),
    [weighings, plant],
  );
  const ready = useMemo(
    () => weighings.filter((w) => w.plantId === plant && w.grossKg !== undefined && !w.tripId),
    [weighings, plant],
  );
  const weighedToday = useMemo(
    () =>
      trips
        .filter((x) => isActive(x) && x.plantId === plant && x.weight && isSameDay(x.createdAt, new Date()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [trips, plant],
  );
  const netToday = weighedToday.reduce((s, x) => s + (x.weight?.netKg ?? 0), 0);

  const putOnScale = (v: Vehicle) => {
    const open = weighings.find(
      (w) => w.vehicleId === v.id && w.grossKg === undefined && w.plantId === plant,
    );
    if (open) {
      const load = Math.round((v.capacityBrass * 4.45 * 1000 * (0.92 + Math.random() * 0.1)) / 10) * 10;
      setOnScale({ vehicle: v, mode: "gross", weighing: open, target: open.tareKg + load });
    } else {
      setOnScale({ vehicle: v, mode: "tare", target: tareFor(v) });
    }
  };

  const save = (kg: number, manual: boolean) => {
    if (!onScale) return;
    if (onScale.mode === "tare") {
      startWeighing({ plantId: plant, vehicleId: onScale.vehicle.id, tareKg: kg, manual });
      toast.success(t("Tare saved for {no}", { no: onScale.vehicle.number }), {
        description: t("{kg} kg · send the truck for loading", { kg: formatInt(kg) }),
      });
    } else if (onScale.weighing) {
      finishWeighing(onScale.weighing.id, kg, manual);
      toast.success(
        t("Net {kg} kg for {no}", {
          kg: formatInt(kg - onScale.weighing.tareKg),
          no: onScale.vehicle.number,
        }),
        {
          description: t("Ready for challan"),
        },
      );
    }
    setOnScale(null);
  };

  const makeChallan = (w: Weighing) => router.push(`/trips/new/?weighing=${w.id}`);

  return (
    <Page>
      <PageHeader
        title={t("Weighbridge")}
        sub={t("{n} trucks weighed today · {tons} t net", {
          n: weighedToday.length,
          tons: formatNum(Math.round(netToday / 100) / 10),
        })}
        actions={
          globalPlant === "all" ? (
            <Segmented
              value={plantPick}
              onChange={(v) => {
                setPlantPick(v);
                setOnScale(null);
              }}
              options={[
                { value: "p1", label: t("plant.p1Short") },
                { value: "p2", label: t("plant.p2Short") },
              ]}
            />
          ) : undefined
        }
      />

      <section className="grid items-start gap-5 md:gap-6 lg:grid-cols-5">
        {/* Live indicator */}
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <div>
              <CardTitle>{t("Scale reading")}</CardTitle>
              <CardDescription className="flex items-center gap-1.5">
                <PlugsConnectedIcon weight="bold" className="size-4 text-success" />
                {t("Connected ·")} {SCALE[plant]}
              </CardDescription>
            </div>
            {onScale && (
              <Badge variant={stable ? "success" : "warning"} dot>
                {stable ? t("Stable") : t("Settling…")}
              </Badge>
            )}
          </CardHeader>
          <Panel className="px-5 py-6">
            <div className="flex items-end justify-center gap-2 rounded-2xl border border-border bg-surface px-4 py-6">
              <span
                className={cn(
                  "tnum font-mono text-[56px] leading-none font-bold tracking-tight md:text-[72px]",
                  !onScale && "text-[#c4c4c4]",
                )}
              >
                {formatInt(reading)}
              </span>
              <span className="pb-2 text-xl font-semibold text-muted-foreground">{t("kg")}</span>
            </div>

            {onScale ? (
              <div className="mt-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Plate number={onScale.vehicle.number} className="h-9 px-3 text-base" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold">
                      {onScale.mode === "tare" ? t("Empty truck coming in") : t("Loaded truck going out")}
                    </p>
                    <p className="tnum text-sm text-muted-foreground">
                      {onScale.mode === "tare"
                        ? `${t(onScale.vehicle.kind)} · ${onScale.vehicle.driver}`
                        : t("Tare {kg} kg at {time}", {
                            kg: formatInt(onScale.weighing?.tareKg ?? 0),
                            time: formatTime(onScale.weighing?.tareAt ?? "", "en"),
                          })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnScale(null)}
                    className="grid size-10 place-items-center rounded-lg text-muted-foreground hover:bg-muted"
                    aria-label={t("Cancel")}
                  >
                    <XIcon className="size-5" />
                  </button>
                </div>
                {onScale.mode === "gross" && onScale.weighing && stable && (
                  <div className="tnum flex items-center justify-between rounded-xl bg-primary-soft px-4 py-3 text-[15px]">
                    <span className="font-semibold">{t("Net load")}</span>
                    <span className="text-lg font-bold">
                      {formatInt(reading - onScale.weighing.tareKg)} {t("kg")}
                      <span className="text-sm font-semibold text-muted-foreground">
                        {" "}
                        · {formatNum(Math.round((reading - onScale.weighing.tareKg) / 10) / 100)} t
                      </span>
                    </span>
                  </div>
                )}
                <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                  <Button size="xl" disabled={!stable} onClick={() => save(reading, false)}>
                    <CheckCircleIcon weight="bold" className="size-5" />
                    {onScale.mode === "tare" ? t("Save tare") : t("Save gross")}
                    {stable && (
                      <span className="tnum">
                        · {formatInt(reading)} {t("kg")}
                      </span>
                    )}
                  </Button>
                  <Button size="xl" variant="outline" onClick={() => setManualOpen(true)}>
                    <KeyboardIcon className="size-5" />
                    {t("Type weight")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-col items-center gap-3 text-center">
                <p className="text-[15px] text-body">
                  {t("Scale is empty. Pick the truck that is on the platform.")}
                </p>
                <Button size="xl" className="w-full sm:w-auto" onClick={() => setPickOpen(true)}>
                  <TruckIcon weight="bold" className="size-5" />
                  {t("Truck on scale")}
                </Button>
              </div>
            )}
          </Panel>
        </Card>

        <div className="flex flex-col gap-5 md:gap-6 lg:col-span-2">
          {/* Ready for challan */}
          {ready.length > 0 && (
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>{t("Ready for challan")}</CardTitle>
                  <CardDescription>{t("Weighed out, challan not made yet")}</CardDescription>
                </div>
              </CardHeader>
              <Panel>
                <ul className="divide-y">
                  {ready.map((w) => {
                    const v = vehicle(w.vehicleId);
                    return (
                      <li key={w.id} className="flex items-center gap-3 px-5 py-3">
                        <Plate number={v?.number ?? ""} />
                        <span className="tnum min-w-0 flex-1 text-[15px] font-semibold whitespace-nowrap">
                          {formatInt((w.grossKg ?? 0) - w.tareKg)} {t("kg")}
                        </span>
                        <Button size="sm" onClick={() => makeChallan(w)}>
                          {t("Make challan")}
                          <ArrowRightIcon weight="bold" className="size-4" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            </Card>
          )}

          {/* Inside the plant */}
          <Card>
            <CardHeader>
              <div>
                <CardTitle>{t("Inside for loading")}</CardTitle>
                <CardDescription>{t("Tare taken, waiting to weigh out")}</CardDescription>
              </div>
              <span className="tnum grid h-7 min-w-7 shrink-0 place-items-center rounded-full bg-muted px-2 text-sm font-bold">
                {inside.length}
              </span>
            </CardHeader>
            <Panel>
              {inside.length === 0 ? (
                <EmptyState>{t("No trucks inside.")}</EmptyState>
              ) : (
                <ul className="divide-y">
                  {inside.map((w) => {
                    const v = vehicle(w.vehicleId);
                    const mins = minsSince(w.tareAt);
                    return (
                      <li key={w.id} className="flex items-center gap-3 px-5 py-3">
                        <div className="min-w-0 flex-1">
                          <Plate number={v?.number ?? ""} />
                          <p className="tnum mt-1 text-sm text-muted-foreground">
                            {t("Tare {kg} kg · in {time}", {
                              kg: formatInt(w.tareKg),
                              time:
                                mins < 60
                                  ? t("{n} min", { n: mins })
                                  : t("{n} h", { n: Math.floor(mins / 60) }),
                            })}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!onScale}
                          onClick={() => v && putOnScale(v)}
                        >
                          <ScalesIcon className="size-4" />
                          {t("Weigh out")}
                        </Button>
                        <button
                          type="button"
                          aria-label={t("Remove")}
                          onClick={() => {
                            cancelWeighing(w.id);
                            toast(t("{no} removed from the list", { no: v?.number ?? "" }));
                          }}
                          className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted"
                        >
                          <XIcon className="size-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </Card>
        </div>
      </section>

      {/* Today's weighments */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t("Weighed today")}</CardTitle>
            <CardDescription>{t("Every slip linked to its challan")}</CardDescription>
          </div>
        </CardHeader>
        <Panel>
          {weighedToday.length === 0 ? (
            <EmptyState>{t("No weighments yet today.")}</EmptyState>
          ) : (
            <>
              <ul className="divide-y md:hidden">
                {weighedToday.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      onClick={() => router.push(`/trips/?trip=${x.id}`)}
                      className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold">
                          {vehicle(x.vehicleId)?.number} · {customer(x.customerId)?.name}
                        </p>
                        <p className="tnum truncate text-sm text-muted-foreground">
                          {formatTime(x.createdAt, "en")} · {formatInt(x.weight!.grossKg)} −{" "}
                          {formatInt(x.weight!.tareKg)}
                        </p>
                        {x.weight?.manual && (
                          <div className="mt-1">
                            <AttentionPill kind="manual" />
                          </div>
                        )}
                      </div>
                      <span className="tnum shrink-0 text-[15px] font-bold">
                        {formatInt(x.weight!.netKg)} {t("kg")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <table className="hidden w-full text-[15px] md:table">
                <TableHead>
                  <th>{t("Time")}</th>
                  <th>{t("Challan")}</th>
                  <th>{t("Vehicle")}</th>
                  <th>{t("Customer")}</th>
                  <th className="text-right">{t("Gross")}</th>
                  <th className="text-right">{t("Tare")}</th>
                  <th className="text-right">{t("Net")}</th>
                  <th />
                </TableHead>
                <tbody className="divide-y">
                  {weighedToday.map((x) => (
                    <tr
                      key={x.id}
                      onClick={() => router.push(`/trips/?trip=${x.id}`)}
                      className="cursor-pointer hover:bg-surface"
                    >
                      <td className="tnum py-3 pr-3 pl-5 whitespace-nowrap text-muted-foreground">
                        {formatTime(x.createdAt, "en")}
                      </td>
                      <td className="tnum py-3 pr-3 whitespace-nowrap text-body">{x.challanNo}</td>
                      <td className="py-3 pr-3 font-semibold whitespace-nowrap">
                        {vehicle(x.vehicleId)?.number}
                      </td>
                      <td className="max-w-[200px] truncate py-3 pr-3">{customer(x.customerId)?.name}</td>
                      <td className="tnum py-3 pr-3 text-right text-body">{formatInt(x.weight!.grossKg)}</td>
                      <td className="tnum py-3 pr-3 text-right text-body">{formatInt(x.weight!.tareKg)}</td>
                      <td className="tnum py-3 pr-3 text-right font-bold">
                        {formatInt(x.weight!.netKg)} {t("kg")}
                      </td>
                      <td className="py-3 pr-5">{x.weight?.manual && <AttentionPill kind="manual" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Panel>
      </Card>

      <VehiclePicker open={pickOpen} onOpenChange={setPickOpen} onPick={(v) => putOnScale(v)} />
      <ManualDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        mode={onScale?.mode ?? "tare"}
        onSave={(kg) => {
          setManualOpen(false);
          save(kg, true);
        }}
      />
    </Page>
  );
}

function ManualDialog({
  open,
  onOpenChange,
  mode,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: "tare" | "gross";
  onSave: (kg: number) => void;
}) {
  const t = useT();
  const [kg, setKg] = useState("");
  const [err, setErr] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setKg("");
          setErr(false);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{mode === "tare" ? t("Type tare weight") : t("Type gross weight")}</DialogTitle>
          <DialogDescription className="text-[15px]">
            {t("Use only when the scale is not reading. The owner sees every typed weight.")}
          </DialogDescription>
        </DialogHeader>
        <Field label={mode === "tare" ? t("Empty truck") : t("Loaded truck")} htmlFor="mw-kg">
          <NumberInput
            id="mw-kg"
            value={kg}
            onChange={(v) => {
              setKg(v);
              setErr(false);
            }}
            suffix="kg"
            className="h-14 text-xl"
            aria-invalid={err || undefined}
            autoFocus
          />
        </Field>
        {err && (
          <p className="-mt-2 text-sm font-semibold text-destructive">{t("Enter a weight above 1,000 kg")}</p>
        )}
        <DialogFooter>
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="lg"
            onClick={() => {
              const n = num(kg);
              if (n < 1000) {
                setErr(true);
                return;
              }
              setKg("");
              onSave(Math.round(n));
            }}
          >
            {t("Save")} {mode}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
