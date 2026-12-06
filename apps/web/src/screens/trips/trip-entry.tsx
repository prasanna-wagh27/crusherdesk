import { ApiError, type Trip, type TripCreate } from "@crusherdesk/api-client";
import { apiQuery } from "@crusherdesk/api-client/query";
import { businessDateIST, newId, normalizeReg, type UnitCode } from "@crusherdesk/shared";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  AddChip,
  Button,
  Field,
  FormDrawer,
  Input,
  KpiCard,
  NumberInput,
  StatusBadge,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useLang, useT } from "@/lib/i18n.tsx";
import { allowed, type PlantInfo } from "@/lib/identity.ts";
import { useReady } from "@/lib/session.tsx";
import {
  type Choice,
  invalidInput,
  MasterPicker,
  namedChoice,
  PlantField,
  Select,
  scaled,
} from "../operations.tsx";
import { blankLine, buildDraft, type DraftLine, type DraftRate, type Material } from "./trip-draft.ts";

type Vehicle = { id?: string; registration: string; capacity?: number | null };
type Chip = "freight" | "discount" | "other" | "gate" | "pass";
type Freight = NonNullable<TripCreate["freight"]>;

function Amount({
  label,
  value,
  onChange,
  currency = false,
  integer = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  currency?: boolean;
  integer?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <NumberInput
        id={id}
        className="h-14"
        value={value}
        onChange={onChange}
        prefix={currency ? "₹" : undefined}
        decimal={!integer}
      />
    </Field>
  );
}

export function TripEntry({
  plants,
  onClose,
  onSaved,
}: {
  plants: PlantInfo[];
  onClose: () => void;
  onSaved: (trip: Trip, flags: string[]) => void;
}) {
  const t = useT();
  const [plantId, setPlantId] = useState(plants[0]?.id ?? "");
  const plant = plants.find((p) => p.id === plantId) ?? plants[0];
  if (!plant) return null;
  return (
    <TripEntryForm
      key={plant.id}
      plant={plant}
      plants={plants}
      setPlantId={setPlantId}
      onClose={onClose}
      onSaved={onSaved}
      title={t("nav.newTrip")}
    />
  );
}

function TripEntryForm({
  plant,
  plants,
  setPlantId,
  title,
  onClose,
  onSaved,
}: {
  plant: PlantInfo;
  plants: PlantInfo[];
  setPlantId: (id: string) => void;
  title: string;
  onClose: () => void;
  onSaved: (trip: Trip, flags: string[]) => void;
}) {
  const { api, identity } = useReady();
  const { t, lang } = useLang();
  const f = useFormat();
  const config = identity.settings[plant.id]!;
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [vehicleError, setVehicleError] = useState<unknown>(null);
  const [plate, setPlate] = useState("");
  const [partySelection, setParty] = useState<Choice | null | undefined>();
  const [siteSelection, setSite] = useState<Choice | null | undefined>();
  const [lines, setLines] = useState<(DraftLine & { id: string })[]>(() => [{ ...blankLine, id: newId() }]);
  const [chips, setChips] = useState<Chip[]>([]);
  const [gross, setGross] = useState("");
  const [tare, setTare] = useState("");
  const [discount, setDiscount] = useState("");
  const [freightBasis, setFreightBasis] = useState<Freight["basis"]>("fixed");
  const [freightAmount, setFreightAmount] = useState("");
  const [freightKm, setFreightKm] = useState("");
  const [freightUnit, setFreightUnit] = useState<UnitCode>("ton");
  const [freightBilled, setFreightBilled] = useState(true);
  const [transporter, setTransporter] = useState<Choice | null>(null);
  const [gateAmount, setGateAmount] = useState("");
  const [gateMethod, setGateMethod] = useState<"cash" | "upi">("cash");
  const [pass, setPass] = useState<Choice | null>(null);
  const [override, setOverride] = useState(false);
  const selected = chips.includes.bind(chips);
  const money = !identity.hideMoney;
  const asOf = businessDateIST(new Date());
  const recent = useQuery(
    apiQuery(api, ["trips", "recent-vehicles", plant.id], (a, opts) =>
      a.trips({ plant: plant.id, limit: 30 }, opts),
    ),
  );
  const recentVehicles = [
    ...new Map(
      (recent.data?.trips ?? [])
        .filter((row) => row.vehicleId)
        .reverse()
        .map((row) => [row.vehicleId, row]),
    ).values(),
  ]
    .reverse()
    .slice(0, 5);
  const last = useQuery({
    ...apiQuery(api, ["trips", "vehicle-last", plant.id, vehicle?.registration], (a, opts) =>
      a.trips({ plant: plant.id, vehicle: vehicle?.registration, limit: 10 }, opts),
    ),
    enabled: Boolean(vehicle),
  }).data?.trips.find(
    (row) =>
      row.vehicleReg === vehicle?.registration && row.status !== "cancelled" && row.status !== "rejected",
  );
  const party =
    partySelection === undefined && last ? { id: last.partyId, label: last.partyName } : partySelection;
  const site =
    siteSelection === undefined && last?.siteId && last.siteName && last.partyId === party?.id
      ? { id: last.siteId, label: last.siteName }
      : siteSelection;
  const partyDetails = useQuery({
    ...apiQuery(api, ["masters", "party", party?.id], (a, opts) =>
      a.searchMasters("parties", { id: party?.id, limit: 1 }, opts),
    ),
    enabled: Boolean(party),
  });
  const rateResults = useQueries({
    queries: lines.map(({ material }) => ({
      ...apiQuery(
        api,
        ["masters", "rate", plant.id, party?.id, site?.id, material?.id, asOf],
        async (a, opts) => {
          const { rows } = await a.searchMasters(
            "rates",
            {
              plant: plant.id,
              party_id: party?.id,
              site_id: site?.id,
              material_id: material?.id,
              as_of: asOf,
              with_defaults: "true",
              limit: 1,
            },
            opts,
          );
          const row = rows[0];
          return row ? ({ ratePaise: row.ratePaise, type: row.type } as DraftRate) : null;
        },
      ),
      enabled: money && Boolean(material && party),
    })),
  });
  const save = useMutation({
    mutationFn: (draft: TripCreate) => api.createTrip(draft),
    onSuccess: ({ trip, items, flags }) => onSaved({ ...trip, items }, flags),
  });

  function chooseVehicle(value: Vehicle | null, vehicleTare?: number) {
    setVehicleError(null);
    setVehicle(value);
    setParty(undefined);
    setSite(undefined);
    setTare(vehicleTare === undefined ? "" : String(vehicleTare));
  }

  function chooseVehicleRow(row: Record<string, unknown> | null) {
    chooseVehicle(
      row
        ? {
            id: String(row.id),
            registration: String(row.regNo),
            capacity: typeof row.capacityBrassMilli === "number" ? row.capacityBrassMilli : null,
          }
        : null,
      typeof row?.tareKg === "number" ? row.tareKg : undefined,
    );
  }

  async function pickVehicle(registration: string, id?: string) {
    try {
      const { rows } = await api.searchMasters(
        "vehicles",
        id ? { id, limit: 1 } : { q: registration, limit: 50 },
      );
      const row = rows.find((candidate) => candidate.regNo === registration);
      if (row) chooseVehicleRow(row);
      else if (!id) chooseVehicle({ registration });
      else setVehicleError(new ApiError(404, "not_found", "errors.not_found", {}, "", null));
    } catch (error) {
      setVehicleError(error);
    }
  }

  const dateTime = new Date().toISOString();
  const customer = partyDetails.data?.rows[0];
  const amount = scaled(freightAmount, 2);
  const distance = scaled(freightKm, 1);
  const freight: Freight | undefined =
    money && selected("freight")
      ? {
          basis: freightBasis,
          amount_paise: freightBasis === "fixed" ? amount : undefined,
          rate_paise: freightBasis !== "fixed" ? amount : undefined,
          km_x10: freightBasis === "per_ton_km" ? distance : undefined,
          unit: freightBasis === "per_unit" ? freightUnit : undefined,
          billed: freightBilled,
          payee: transporter ? "transporter" : undefined,
          transporter_id: transporter?.id,
        }
      : undefined;
  let draft: ReturnType<typeof buildDraft> | undefined;
  let formError: unknown;
  if (vehicle && party && lines.every((l) => l.material)) {
    try {
      if (money && (!customer || rateResults.some((r) => r.data === undefined)))
        throw rateResults.find((r) => r.isError)?.error ?? partyDetails.error ?? invalidInput();
      if (freight && (amount === undefined || (freight.basis === "per_ton_km" && !distance)))
        throw invalidInput();
      draft = buildDraft({
        plant,
        settings: config,
        vehicle,
        party: {
          id: party.id,
          gst: customer?.gstEnabled === true,
          stateCode: customer?.stateCode as string | null | undefined,
        },
        siteId: site?.id,
        lines,
        rates: rateResults.map((r) => r.data),
        gross,
        tare,
        hideMoney: !money,
        discount: selected("discount") ? discount : "",
        freight,
        gateMethod,
        gateAmount: selected("gate") ? gateAmount : "",
        passId: selected("pass") ? pass?.id : undefined,
      });
    } catch (error) {
      formError = error;
    }
  }
  const creditBlocked = save.error instanceof ApiError && save.error.code === "credit_limit_block";
  const showValidation =
    Boolean(formError) && (gross || lines[0]?.quantity || (lines.length === 1 && vehicle?.capacity));
  const activeLines = lines.length > 1;
  const changeLine = (index: number, patch: Partial<DraftLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const availableChips: Chip[] = [
    ...(money ? (["freight", "discount"] as const) : []),
    "other",
    ...(allowed(identity, "payment.in.gate", plant.id) ? (["gate"] as const) : []),
    ...(config.royaltyMode === "per_trip" ? (["pass"] as const) : []),
  ];

  return (
    <FormDrawer
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
      footer={
        <Button
          form="web-trip-entry"
          type="submit"
          size="xl"
          className="w-full"
          disabled={!draft || save.isPending}
        >
          {save.isPending ? t("web.working") : t("web.trips.save")}
        </Button>
      }
    >
      <form
        id="web-trip-entry"
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft && !save.isPending)
            save.mutate({ ...draft.body, device_at: dateTime, credit_override: override });
        }}
      >
        <PlantField plants={plants} value={plant.id} onChange={setPlantId} />
        <MasterPicker
          entity="vehicles"
          label={t("web.trips.vehicle")}
          selected={
            vehicle
              ? {
                  id: vehicle.id ?? vehicle.registration,
                  label: vehicle.registration,
                }
              : null
          }
          option={(r) => ({ id: String(r.id), label: String(r.regNo) })}
          onSelect={chooseVehicleRow}
        />
        {!vehicle && (
          <div className="grid gap-2">
            {recentVehicles.length > 0 && (
              <fieldset className="flex flex-wrap gap-2">
                <legend className="sr-only">{t("web.trips.recent")}</legend>
                {recentVehicles.map((row) => (
                  <Button
                    type="button"
                    size="xl"
                    variant="secondary"
                    key={row.id}
                    onClick={() => {
                      void pickVehicle(row.vehicleReg, row.vehicleId ?? undefined);
                    }}
                  >
                    {row.vehicleReg}
                  </Button>
                ))}
              </fieldset>
            )}
            <Field label={t("web.trips.newPlate")} htmlFor="new-web-plate">
              <div className="flex gap-2">
                <Input
                  id="new-web-plate"
                  value={plate}
                  maxLength={20}
                  onChange={(e) => setPlate(e.target.value)}
                />
                <Button
                  type="button"
                  size="xl"
                  variant="outline"
                  disabled={!normalizeReg(plate)}
                  onClick={() => {
                    void pickVehicle(normalizeReg(plate));
                  }}
                >
                  {t("web.trips.usePlate")}
                </Button>
              </div>
            </Field>
          </div>
        )}
        {Boolean(vehicleError) && <p role="alert">{errorText(t, vehicleError)}</p>}
        {vehicle && (
          <>
            <MasterPicker
              entity="parties"
              label={t("web.trips.customer")}
              selected={party ?? null}
              option={namedChoice}
              filters={{ type: "customer", active: "true" }}
              onSelect={(r) => {
                setParty(r ? namedChoice(r) : null);
                setSite(null);
                setOverride(false);
              }}
            />
            {party && (
              <>
                <MasterPicker
                  key={party.id}
                  entity="party_sites"
                  label={t("web.trips.site")}
                  selected={site ?? null}
                  option={namedChoice}
                  filters={{ party_id: party.id, active: "true" }}
                  onSelect={(r) => setSite(r ? namedChoice(r) : null)}
                />
                {lines.map((line, i) => (
                  <div key={line.id} className="grid gap-3 border-t pt-3">
                    <MasterPicker
                      entity="materials"
                      label={t("web.trips.material")}
                      selected={line.material}
                      filters={{ plant: plant.id, active: "true" }}
                      option={(r) => ({
                        id: String(r.id),
                        label: String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr),
                      })}
                      onSelect={(r) =>
                        changeLine(i, {
                          material: r
                            ? {
                                ...(r as unknown as Material),
                                id: String(r.id),
                                label: String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr),
                              }
                            : null,
                          rate: "",
                        })
                      }
                    />
                    {line.material && (plant.mode === "brass_only" || activeLines) && (
                      <Amount
                        label={t(
                          plant.mode === "brass_only" ? "web.trips.brass" : `units.${line.material.sellUnit}`,
                        )}
                        value={line.quantity}
                        onChange={(quantity) => changeLine(i, { quantity })}
                      />
                    )}
                    {money && line.material && (
                      <details
                        open={(rateResults[i]?.data === null && !line.material.defaultRatePaise) || undefined}
                      >
                        <summary className="min-h-10 cursor-pointer font-semibold">
                          {t("web.trips.rate")}
                        </summary>
                        <Amount
                          currency
                          label={t("web.trips.rate")}
                          value={line.rate}
                          onChange={(rate) => changeLine(i, { rate })}
                        />
                        {(rateResults[i]?.data?.ratePaise ?? line.material.defaultRatePaise ?? 0) > 0 && (
                          <p className="text-sm text-muted-foreground">
                            {f.paise(rateResults[i]?.data?.ratePaise ?? line.material.defaultRatePaise!)}
                          </p>
                        )}
                      </details>
                    )}
                    {i > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setLines((all) => all.filter((_, n) => i !== n))}
                      >
                        {t("web.trips.removeMaterial")}
                      </Button>
                    )}
                  </div>
                ))}
                {lines[0]?.material && plant.mode === "weighbridge" && (
                  <div className="grid grid-cols-2 gap-2">
                    <Amount integer label={t("web.trips.gross")} value={gross} onChange={setGross} />
                    <Amount integer label={t("web.trips.tare")} value={tare} onChange={setTare} />
                  </div>
                )}
                {lines[0]?.material &&
                  plant.mode === "brass_only" &&
                  vehicle.capacity &&
                  !activeLines &&
                  !lines[0].quantity && <p>{t("web.trips.capacity", { qty: f.qty(vehicle.capacity) })}</p>}
                {lines[0]?.material && (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {availableChips.map((chip) => (
                        <AddChip
                          key={chip}
                          open={chip === "other" ? activeLines : selected(chip)}
                          disabled={chip === "other" && lines.length >= 10}
                          onClick={() => {
                            if (chip === "other") setLines((all) => [...all, { ...blankLine, id: newId() }]);
                            else
                              setChips((all) =>
                                all.includes(chip) ? all.filter((c) => c !== chip) : [...all, chip],
                              );
                          }}
                        >
                          {t(`web.trips.chip.${chip}`)}
                        </AddChip>
                      ))}
                    </div>
                    {selected("discount") && (
                      <Amount
                        currency
                        label={t("challan.discount")}
                        value={discount}
                        onChange={setDiscount}
                      />
                    )}
                    {selected("freight") && (
                      <>
                        <Select
                          label={t("web.trips.freightBasis")}
                          value={freightBasis}
                          onChange={(v) => setFreightBasis(v as Freight["basis"])}
                          options={["fixed", "per_unit", "per_ton_km"].map((id) => ({
                            id,
                            label: t(`web.trips.freight.${id}`),
                          }))}
                        />
                        {freightBasis === "per_ton_km" && (
                          <Amount label={t("web.trips.distance")} value={freightKm} onChange={setFreightKm} />
                        )}
                        {freightBasis === "per_unit" && (
                          <Select
                            label={t("web.trips.freightUnit")}
                            value={freightUnit}
                            onChange={(unit) => setFreightUnit(unit as UnitCode)}
                            options={["brass", "ton", "cft"].map((id) => ({ id, label: t(`units.${id}`) }))}
                          />
                        )}
                        <Amount
                          currency
                          label={t(freightBasis === "fixed" ? "challan.freight" : "web.trips.rate")}
                          value={freightAmount}
                          onChange={setFreightAmount}
                        />
                        <label className="flex min-h-12 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={freightBilled}
                            onChange={(e) => setFreightBilled(e.target.checked)}
                          />
                          {t("web.trips.billFreight")}
                        </label>
                        <MasterPicker
                          entity="parties"
                          label={t("web.trips.transporter")}
                          selected={transporter}
                          option={namedChoice}
                          filters={{ type: "transporter", active: "true" }}
                          onSelect={(row) => setTransporter(row ? namedChoice(row) : null)}
                        />
                      </>
                    )}
                    {selected("gate") && (
                      <div className="grid grid-cols-2 gap-2">
                        <Select
                          label={t("web.ops.method")}
                          value={gateMethod}
                          onChange={(v) => setGateMethod(v as "cash" | "upi")}
                          options={["cash", "upi"].map((id) => ({ id, label: t(`payment.${id}`) }))}
                        />
                        <Amount
                          currency
                          label={t("challan.paid")}
                          value={gateAmount}
                          onChange={setGateAmount}
                        />
                      </div>
                    )}
                    {selected("pass") && (
                      <MasterPicker
                        entity="royalty_passes"
                        label={t("challan.pass")}
                        selected={pass}
                        option={(r) => ({ id: String(r.id), label: String(r.passNo) })}
                        filters={{ plant: plant.id }}
                        onSelect={(r) => setPass(r ? { id: String(r.id), label: String(r.passNo) } : null)}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {draft?.price && <KpiCard label={t("challan.total")} value={f.paise(draft.price.totalPaise)} />}
        {showValidation && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("web.trips.checkFields")}
          </p>
        )}
        {save.isError && <p role="alert">{errorText(t, save.error)}</p>}
        {creditBlocked && allowed(identity, "credit.override", plant.id) && (
          <label className="flex min-h-12 items-center gap-2">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
            {t("web.trips.creditOverride")}
          </label>
        )}
        {customer?.creditState === "warn" || customer?.creditState === "block" ? (
          <StatusBadge tone={customer.creditState === "warn" ? "warning" : "danger"}>
            {t(`web.ledger.credit.${customer.creditState}`)}
          </StatusBadge>
        ) : null}
      </form>
    </FormDrawer>
  );
}
