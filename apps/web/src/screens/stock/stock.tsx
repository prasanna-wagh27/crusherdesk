import type { ApiClient } from "@crusherdesk/api-client";
import { apiQuery } from "@crusherdesk/api-client/query";
import { addDays, businessDateIST, newId, normalizeReg } from "@crusherdesk/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Button, EmptyState, KpiCard, Money, Page, PageHeader, StatusBadge } from "@/components/ui/index.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed, type PlantInfo } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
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
import { ProofInput } from "../proof.tsx";
import { Period, RecordDrawer, Rows, TextField, upsert, useSaveRecords, value } from "../records.tsx";
import { BoulderEntries } from "./boulder-entries.tsx";

type Stock = Awaited<ReturnType<ApiClient["boulderStock"]>>;
type Royalty = Awaited<ReturnType<ApiClient["royaltyRegister"]>>;
type Entity = "boulder_entries" | "royalty_purchases" | "royalty_passes";

export function StockScreen({ royalty = false }: { royalty?: boolean }) {
  const t = useT();
  const { api, identity } = useReady();
  const { plants, choice } = usePlant();
  const [params] = useSearchParams();
  const [action, setAction] = useState<Entity | undefined>(() =>
    params.get("entry") === "boulder" &&
    !royalty &&
    plants.some((p) => identity.settings[p.id]?.boulderIntake && allowed(identity, "boulder.create", p.id))
      ? "boulder_entries"
      : undefined,
  );
  const [to, setTo] = useState(() => businessDateIST(new Date()));
  const [from, setFrom] = useState(() => addDays(businessDateIST(new Date()), -29));
  const plant = choice === "all" ? undefined : choice;
  const readMoney = !identity.hideMoney && allowed(identity, "reports.view");
  const book = useQuery({
    ...apiQuery(api, ["reports", "stock", plant, from, to], (a, o) => a.boulderStock({ from, to, plant }, o)),
    enabled: !royalty && readMoney && from !== "" && to !== "" && from <= to,
  });
  const register = useQuery({
    ...apiQuery(api, ["reports", "royalty", plant, from, to], (a, o) =>
      a.royaltyRegister({ from, to, plant }, o),
    ),
    enabled: royalty && readMoney && from !== "" && to !== "" && from <= to,
  });
  const passes = useQuery({
    ...apiQuery(api, ["masters", "royalty_passes", plant], (a, o) =>
      a.searchMasters("royalty_passes", { plant, limit: 100 }, o),
    ),
    enabled: royalty && !readMoney,
  });
  const passPlants = plants.filter((p) => identity.settings[p.id]?.royaltyMode === "per_trip");
  const purchasePlants = plants.filter(
    (p) => identity.settings[p.id]?.royaltyMode !== "off" && allowed(identity, "payment.out.create", p.id),
  );
  const boulderPlants = plants.filter(
    (p) => identity.settings[p.id]?.boulderIntake && allowed(identity, "boulder.create", p.id),
  );
  const plantName = (id: string) => identity.plants.find((p) => p.id === id)?.name ?? "—";
  return (
    <Page>
      <PageHeader
        title={t(royalty ? "nav.royalty" : "nav.stock")}
        actions={
          <>
            {!royalty && boulderPlants.length > 0 && (
              <Button onClick={() => setAction("boulder_entries")}>{t("web.stock.addBoulder")}</Button>
            )}
            {royalty && !identity.hideMoney && allowed(identity, "payment.out.create") && (
              <Button disabled={!purchasePlants.length} onClick={() => setAction("royalty_purchases")}>
                {t("web.stock.addPurchase")}
              </Button>
            )}
            {royalty && (allowed(identity, "trip.create") || allowed(identity, "settings")) && (
              <Button
                variant="outline"
                disabled={!passPlants.length}
                onClick={() => setAction("royalty_passes")}
              >
                {t("web.stock.addPass")}
              </Button>
            )}
          </>
        }
      />
      {(readMoney || (!royalty && boulderPlants.length > 0)) && (
        <Period from={from} to={to} onFrom={setFrom} onTo={setTo} />
      )}
      {readMoney && (!from || !to || from > to) ? (
        <EmptyState title={t("web.ops.dateRange")} />
      ) : royalty ? (
        readMoney ? (
          <RoyaltyResults
            data={register.data}
            loading={register.isPending}
            error={register.error}
            plantName={plantName}
          />
        ) : (
          <Rows
            rows={passes.data?.rows ?? []}
            rowKey={(row) => String(row.id)}
            loading={passes.isPending}
            error={passes.error}
            columns={[
              { key: "pass", header: t("challan.pass"), cell: (row) => String(row.passNo) },
              {
                key: "qty",
                header: t("units.brass"),
                cell: (row) => <Quantity amount={Number(row.brassMilli)} />,
              },
            ]}
          />
        )
      ) : readMoney ? (
        <StockResults data={book.data} loading={book.isPending} error={book.error} plantName={plantName} />
      ) : (
        // Without the money view the stock book is hidden; say so rather than leave the tab blank.
        boulderPlants.length === 0 && <EmptyState title={t("web.stock.notShown")} />
      )}
      {!royalty && boulderPlants.length > 0 && from !== "" && to !== "" && from <= to && (
        <BoulderEntries plant={plant} from={from} to={to} />
      )}
      {action && (
        <IntakeForm
          key={action}
          entity={action}
          plants={
            action === "royalty_passes"
              ? passPlants
              : action === "royalty_purchases"
                ? purchasePlants
                : boulderPlants
          }
          onClose={() => setAction(undefined)}
        />
      )}
    </Page>
  );
}

const Quantity = ({ amount }: { amount: number }) => <>{useFormat().qty(amount)}</>;

export function StockResults({
  data,
  loading,
  error,
  plantName,
}: {
  data?: Stock;
  loading?: boolean;
  error?: unknown;
  plantName: (id: string) => string;
}) {
  const t = useT();
  return (
    <>
      {data && (
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard label={t("web.stock.loads")} value={data.intake.loads} />
          <KpiCard label={t("units.ton")} value={<Quantity amount={data.intake.tons_milli} />} />
          <KpiCard label={t("common.amount")} value={<Money paise={data.intake.amount_paise} />} />
        </div>
      )}
      {data?.intake_vs_dispatch && (
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard
            label={t("web.stock.dispatchTons")}
            value={<Quantity amount={data.intake_vs_dispatch.dispatch_tons_milli} />}
          />
          <KpiCard
            label={t("web.stock.dispatchRatio")}
            value={
              data.intake_vs_dispatch.ratio_bp === null
                ? "—"
                : `${(data.intake_vs_dispatch.ratio_bp / 100).toFixed(1)}%`
            }
          />
          <div className="flex flex-col justify-center gap-2">
            {data.intake_vs_dispatch.unknown_tons_loads > 0 && (
              <StatusBadge tone="warning">
                {t("web.stock.unknownLoads", { count: data.intake_vs_dispatch.unknown_tons_loads })}
              </StatusBadge>
            )}
            {data.intake.rate_missing_loads > 0 && (
              <StatusBadge tone="danger">
                {t("web.stock.rateMissingLoads", { count: data.intake.rate_missing_loads })}
              </StatusBadge>
            )}
          </div>
        </div>
      )}
      <Rows
        rows={data?.stock ?? []}
        loading={loading}
        error={error}
        rowKey={(row) => `${row.plant_id}:${row.material_id}`}
        columns={[
          { key: "plant", header: t("plant.label"), cell: (row) => plantName(row.plant_id) },
          { key: "material", header: t("web.trips.material"), cell: (row) => row.material_name },
          {
            key: "opening",
            header: t("web.ledger.opening"),
            cell: (row) => <Quantity amount={row.opening_brass_milli + row.opening_stock_brass_milli} />,
          },
          {
            key: "produced",
            header: t("web.stock.produced"),
            cell: (row) => <Quantity amount={row.produced_est_brass_milli} />,
          },
          {
            key: "sold",
            header: t("web.stock.sold"),
            cell: (row) => <Quantity amount={row.sold_brass_milli} />,
          },
          {
            key: "adjusted",
            header: t("web.stock.adjusted"),
            cell: (row) => <Quantity amount={row.adjusted_brass_milli} />,
          },
          {
            key: "balance",
            header: t("web.stock.brassBalance"),
            cell: (row) => <Quantity amount={row.closing_brass_milli} />,
          },
        ]}
      />
    </>
  );
}

export function RoyaltyResults({
  data,
  loading,
  error,
  plantName,
}: {
  data?: Royalty;
  loading?: boolean;
  error?: unknown;
  plantName: (id: string) => string;
}) {
  const t = useT();
  const f = useFormat();
  return (
    <>
      {data?.trips_without_pass != null && (
        <KpiCard label={t("web.stock.withoutPass")} value={data.trips_without_pass} />
      )}
      <Rows
        rows={data?.balances ?? []}
        rowKey={(row) => row.plant_id}
        loading={loading}
        error={error}
        columns={[
          { key: "plant", header: t("plant.label"), cell: (row) => plantName(row.plant_id) },
          {
            key: "bought",
            header: t("web.stock.purchases"),
            cell: (row) => f.qty(row.purchased_brass_milli),
          },
          { key: "used", header: t("web.stock.passes"), cell: (row) => f.qty(row.passes_brass_milli) },
          {
            key: "balance",
            header: t("web.stock.brassBalance"),
            cell: (row) => f.qty(row.balance_brass_milli),
          },
        ]}
      />
      {data && (
        <>
          <h2 className="font-bold">{t("web.stock.purchases")}</h2>
          <Rows
            rows={data.purchases}
            rowKey={(row) => row.id}
            columns={[
              { key: "date", header: t("challan.date"), cell: (row) => f.date(row.business_date) },
              { key: "plant", header: t("plant.label"), cell: (row) => plantName(row.plant_id) },
              { key: "reference", header: t("web.ledger.reference"), cell: (row) => row.reference ?? "—" },
              { key: "brass", header: t("units.brass"), cell: (row) => f.qty(row.brass_milli) },
              {
                key: "amount",
                header: t("common.amount"),
                cell: (row) => <Money paise={row.amount_paise} />,
              },
            ]}
          />
          <h2 className="font-bold">{t("web.stock.passes")}</h2>
          <Rows
            rows={data.passes}
            rowKey={(row) => row.id}
            columns={[
              { key: "pass", header: t("challan.pass"), cell: (row) => row.pass_no },
              { key: "plant", header: t("plant.label"), cell: (row) => plantName(row.plant_id) },
              {
                key: "date",
                header: t("challan.date"),
                cell: (row) => (row.issued_at ? f.dateTime(row.issued_at) : "—"),
              },
              { key: "brass", header: t("units.brass"), cell: (row) => f.qty(row.brass_milli) },
            ]}
          />
        </>
      )}
    </>
  );
}

function IntakeForm({
  entity,
  plants,
  onClose,
}: {
  entity: Entity;
  plants: PlantInfo[];
  onClose: () => void;
}) {
  const t = useT();
  const { identity } = useReady();
  const [plant, setPlant] = useState(plants[0]?.id ?? "");
  const [billing, setBilling] = useState("per_ton");
  const [vehicle, setVehicle] = useState<Choice | null>(null);
  const [supplier, setSupplier] = useState<Choice | null>(null);
  const [vehicleHasTons, setVehicleHasTons] = useState(false);
  const [measure, setMeasure] = useState("typed");
  const [gross, setGross] = useState("");
  const [tare, setTare] = useState("");
  const [transporter, setTransporter] = useState<Choice | null>(null);
  const [paidMethod, setPaidMethod] = useState("cash");
  const [passType, setPassType] = useState("tp");
  const [error, setError] = useState<unknown>();
  const boulder = entity === "boulder_entries";
  const pass = entity === "royalty_passes";
  const [tons, setTons] = useState("");
  const [proof, setProof] = useState<File>();
  const save = useSaveRecords(
    [["reports"], ["masters"], ["dashboard"], ["ledger"], ["ageing"]],
    onClose,
    proof,
  );
  if (!plants.length)
    return (
      <RecordDrawer title={t("web.trips.noPlant")} onClose={onClose}>
        {t("web.trips.noPlant")}
      </RecordDrawer>
    );
  return (
    <RecordDrawer
      title={t(boulder ? "web.stock.addBoulder" : pass ? "web.stock.addPass" : "web.stock.addPurchase")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      action={save.retrying ? t("web.ops.retry") : undefined}
      onSave={
        save.partial
          ? undefined
          : (form) => {
              if (save.retrying) {
                save.mutate([]);
                return;
              }
              const now = new Date().toISOString();
              const amountInput = value(form, "amount");
              const amount = scaled(amountInput, 2);
              const brass = scaled(value(form, "brass"), 3);
              const ton = scaled(tons, 3);
              const loads = billing === "bulk" ? scaled(value(form, "loads"), 0) : 1;
              const registration = normalizeReg(value(form, "vehicle"));
              const weighed = boulder && measure === "weighed" && billing !== "bulk";
              const grossKg = scaled(gross, 0);
              const tareKg = scaled(tare, 0);
              const transportInput = value(form, "transport");
              const transport = scaled(transportInput, 2);
              const paidInput = value(form, "paid");
              const paid = paidInput ? scaled(paidInput, 2) : 0;
              const weightsBad =
                weighed && (grossKg === undefined || tareKg === undefined || grossKg <= tareKg);
              const payBad =
                paid === undefined ||
                (Boolean(paid) && !supplier) ||
                (Boolean(transportInput) && transport === undefined);
              if (
                !plant ||
                (boulder
                  ? (!vehicle && !registration) ||
                    (!weighed && tons && !ton) ||
                    weightsBad ||
                    payBad ||
                    !loads ||
                    loads > 200 ||
                    (Boolean(amountInput) && amount === undefined)
                  : !brass || (pass ? !value(form, "pass") : amount === undefined))
              ) {
                setError(invalidInput());
                return;
              }
              setError(undefined);
              const payload = { plant_id: plant, device_at: now };
              if (boulder) {
                const batch_id = billing === "bulk" ? newId() : null;
                const firstId = batch_id ?? newId();
                const entries = Array.from({ length: loads! }, (_, index) =>
                  upsert(
                    entity,
                    {
                      ...payload,
                      billing: billing === "bulk" ? "per_trip" : billing,
                      batch_id,
                      vehicle_id: vehicle?.id,
                      vehicle_reg: vehicle ? undefined : registration,
                      supplier_id: supplier?.id,
                      transporter_id: transporter?.id,
                      tons_milli: weighed ? undefined : ton,
                      gross_kg: weighed ? grossKg : undefined,
                      tare_kg: weighed ? tareKg : undefined,
                      rate_paise: identity.hideMoney ? undefined : amount,
                      transport_paise: identity.hideMoney ? undefined : transport,
                      // One payment for the whole batch: the snapshot sits on the first row only.
                      paid_now_paise: index === 0 ? paid : 0,
                      slip_no: value(form, "reference") || null,
                    },
                    index === 0 ? firstId : undefined,
                  ),
                );
                if (paid)
                  entries.push(
                    upsert("payments", {
                      plant_id: plant,
                      party_id: supplier?.id,
                      direction: "out",
                      method: paidMethod,
                      amount_paise: paid,
                      boulder_entry_id: firstId,
                      device_at: now,
                    }),
                  );
                save.mutate(entries);
              } else {
                save.mutate([
                  upsert(
                    entity,
                    pass
                      ? {
                          ...payload,
                          pass_no: value(form, "pass"),
                          brass_milli: brass,
                          pass_type: passType,
                          capture_method: "typed",
                          vehicle_reg: registration || null,
                          issued_at: value(form, "issued")
                            ? new Date(`${value(form, "issued")}:00+05:30`).toISOString()
                            : null,
                        }
                      : {
                          ...payload,
                          brass_milli: brass,
                          amount_paise: amount,
                          reference: value(form, "reference") || null,
                        },
                  ),
                ]);
              }
            }
      }
    >
      <fieldset className="grid gap-4" disabled={save.isPending || save.retrying || save.partial}>
        <PlantField plants={plants} value={plant} onChange={setPlant} />
        {boulder ? (
          <>
            <Select
              label={t("web.stock.basis")}
              value={billing}
              onChange={setBilling}
              options={["per_ton", "per_trip", "bulk"].map((id) => ({
                id,
                label: t(`web.stock.basis.${id}`),
              }))}
            />
            {billing === "bulk" && (
              <TextField name="loads" label={t("web.stock.loads")} type="number" min={1} max={200} required />
            )}
            <MasterPicker
              entity="vehicles"
              label={t("web.trips.vehicle")}
              selected={vehicle}
              option={(r) => ({ id: String(r.id), label: String(r.regNo) })}
              onSelect={(r) => {
                setVehicle(r ? { id: String(r.id), label: String(r.regNo) } : null);
                setVehicleHasTons(typeof r?.boulderTonsPerTripMilli === "number");
                setTare(typeof r?.tareKg === "number" ? String(r.tareKg) : "");
              }}
            />
            {!vehicle && <TextField name="vehicle" label={t("web.trips.newPlate")} maxLength={20} required />}
            <MasterPicker
              entity="parties"
              label={t("web.ledger.party.supplier")}
              filters={{ type: "supplier", active: "true" }}
              option={namedChoice}
              selected={supplier}
              onSelect={(r) => setSupplier(r ? namedChoice(r) : null)}
            />
            {billing !== "bulk" && (
              <Select
                label={t("web.stock.measure")}
                value={measure}
                onChange={setMeasure}
                options={["typed", "weighed"].map((id) => ({ id, label: t(`web.stock.measure.${id}`) }))}
              />
            )}
            {measure === "weighed" && billing !== "bulk" ? (
              <>
                <TextField
                  name="gross"
                  label={t("web.stock.gross")}
                  inputMode="numeric"
                  value={gross}
                  onChange={(e) => setGross(e.target.value)}
                />
                <TextField
                  name="tare"
                  label={t("web.stock.tare")}
                  inputMode="numeric"
                  value={tare}
                  onChange={(e) => setTare(e.target.value)}
                />
                {Number(gross) > Number(tare) && (
                  <StatusBadge tone="neutral">{`${t("web.stock.net")}: ${Number(gross) - Number(tare)}`}</StatusBadge>
                )}
              </>
            ) : (
              <>
                <TextField
                  name="tons"
                  label={t("units.ton")}
                  inputMode="decimal"
                  value={tons}
                  onChange={(e) => setTons(e.target.value)}
                />
                {!tons && !vehicleHasTons && (
                  <StatusBadge tone="warning">{t("web.stock.unknownTons")}</StatusBadge>
                )}
              </>
            )}
            {!identity.hideMoney && (
              <TextField name="amount" label={t("web.trips.rate")} inputMode="decimal" />
            )}
            {identity.hideMoney && (
              <p className="text-sm text-muted-foreground">{t("web.stock.priceSetByOffice")}</p>
            )}
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold">{t("web.stock.transport")}</summary>
              <div className="mt-3 grid gap-4">
                <MasterPicker
                  entity="parties"
                  label={t("web.stock.transporter")}
                  filters={{ type: "transporter", active: "true" }}
                  option={namedChoice}
                  selected={transporter}
                  onSelect={(r) => setTransporter(r ? namedChoice(r) : null)}
                />
                {!identity.hideMoney && (
                  <TextField name="transport" label={t("web.stock.transportAmount")} inputMode="decimal" />
                )}
              </div>
            </details>
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold">{t("web.stock.paidNow")}</summary>
              <div className="mt-3 grid gap-4">
                {supplier ? (
                  <>
                    <Select
                      label={t("web.stock.paidMethod")}
                      value={paidMethod}
                      onChange={setPaidMethod}
                      options={["cash", "upi"].map((id) => ({ id, label: t(`payment.${id}`) }))}
                    />
                    <TextField name="paid" label={t("web.stock.paidAmount")} inputMode="decimal" />
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("web.stock.ownQuarryNoPay")}</p>
                )}
              </div>
            </details>
          </>
        ) : (
          <>
            {pass && (
              <>
                <TextField name="pass" label={t("web.stock.passNo")} maxLength={40} required />
                <Select
                  label={t("web.stock.passType")}
                  value={passType}
                  onChange={setPassType}
                  options={[
                    { id: "tp", label: "DigiTP" },
                    { id: "zrtp", label: "ZRTP" },
                  ]}
                />
                <TextField name="vehicle" label={t("web.trips.vehicle")} maxLength={20} />
                <TextField name="issued" label={t("web.stock.issuedIst")} type="datetime-local" />
              </>
            )}
            <TextField name="brass" label={t("units.brass")} inputMode="decimal" required />
            {!pass && <TextField name="amount" label={t("common.amount")} inputMode="decimal" required />}
          </>
        )}
        {boulder && plant && (
          <ProofInput
            onChange={setProof}
            required={identity.settings[plant]?.photoRequired?.boulder && !save.retrying}
          />
        )}
        {!pass && (
          <TextField name="reference" label={t("web.ledger.reference")} maxLength={boulder ? 40 : 60} />
        )}
      </fieldset>
    </RecordDrawer>
  );
}
