import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { addDays, businessDateIST, newId, normalizeReg } from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, EmptyState, KpiCard, Money, Page, PageHeader, StatusBadge } from "@/components/ui/index.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed, type PlantInfo } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import {
  type Choice,
  invalidInput,
  LoadMore,
  MasterPicker,
  namedChoice,
  PlantField,
  Select,
  scaled,
  usePagedList,
} from "../operations.tsx";
import { ProofInput, uploadProof } from "../proof.tsx";
import { Period, RecordDrawer, Rows, TextField, value } from "../records.tsx";

type Row = Record<string, unknown> & { id: string; version: number };
type Target = "truck" | "machine";

const num = (v: unknown) => (typeof v === "number" ? v : null);
const rupees = (paise: unknown) => (typeof paise === "number" && paise > 0 ? String(paise / 100) : "");
const PAY = ["cash", "upi", "credit"] as const;
const PAGE = 100;

/**
 * Litres for the KPI: the loaded rows (cancelled left out) when they are the whole list, else the
 * server's total for the dates; without one the sum is marked partial rather than shown as the total.
 */
export function dieselTotal(rows: readonly Record<string, unknown>[], more: boolean, serverLitres?: number) {
  if (more && serverLitres !== undefined) return { litres: serverLitres, partial: false };
  const litres = rows
    .filter((r) => r.status !== "cancelled")
    .reduce((n, r) => n + (num(r.litresMilli) ?? 0), 0);
  return { litres, partial: more };
}

/** Keys of everything a diesel entry changes: the log itself, the cash book, the pump's ledger, dashboard, alerts. */
function useRefresh() {
  const { api } = useReady();
  const cache = useQueryClient();
  return () =>
    Promise.all(
      ["diesel", "reports", "dashboard", "ledger", "attention", "cashbook"].map((key) =>
        cache.invalidateQueries({ queryKey: apiQueryKey(api, [key]) }),
      ),
    );
}

/** The Diesel Log (Fuel & Boulder spec v1.5 §4): list, add, edit and cancel with a reason. */
export function DieselScreen() {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { plants, choice } = usePlant();
  const [to, setTo] = useState(() => businessDateIST(new Date()));
  const [from, setFrom] = useState(() => addDays(businessDateIST(new Date()), -6));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Row>();
  const [cancelling, setCancelling] = useState<Row>();
  const plant = choice === "all" ? undefined : choice;
  const addPlants = plants.filter((p) => allowed(identity, "fuel.create", p.id));
  const validRange = from !== "" && to !== "" && from <= to;
  const list = usePagedList(
    ["diesel", "entries", plant, from, to],
    PAGE,
    (a, offset, o) => a.fuelEntries({ plant, from, to, limit: PAGE, offset }, o),
    validRange,
  );
  const more = Boolean(list.hasNextPage);
  // Past one page, the exact total comes from the Diesel Report (money viewers); otherwise it is marked partial.
  const report = useQuery({
    ...apiQuery(api, ["diesel", "total", plant, from, to], (a, o) => a.fuelReport({ plant, from, to }, o)),
    enabled: validRange && more && !identity.hideMoney,
  });
  const machines = useQuery(
    apiQuery(api, ["diesel", "machinery", plant], (a, o) => a.machinery({ plant }, o)),
  );
  const machineName = (id: unknown) => machines.data?.machinery.find((m) => m.id === id)?.name ?? "—";
  const rows = (list.data?.pages.flatMap((p) => p.entries) ?? []) as Row[];
  const total = dieselTotal(rows, more, report.data?.totals.litres_milli);
  return (
    <Page>
      <PageHeader
        title={t("web.diesel.title")}
        actions={
          addPlants.length > 0 && <Button onClick={() => setAdding(true)}>{t("web.diesel.add")}</Button>
        }
      />
      <Period from={from} to={to} onFrom={setFrom} onTo={setTo} />
      {!validRange ? (
        <EmptyState title={t("web.ops.dateRange")} />
      ) : (
        <>
          <KpiCard
            label={t("web.diesel.litres")}
            value={`${f.qty(total.litres)} L`}
            sub={total.partial ? t("web.diesel.partialTotal", { count: rows.length }) : undefined}
          />
          <Rows
            stacked
            rows={rows}
            rowKey={(r) => r.id}
            loading={list.isPending}
            error={list.error}
            columns={[
              { key: "date", header: t("challan.date"), cell: (r) => f.date(String(r.businessDate)) },
              {
                key: "target",
                header: t("web.diesel.target"),
                cell: (r) => (r.machineryId ? machineName(r.machineryId) : String(r.vehicleReg ?? "—")),
              },
              {
                key: "litres",
                header: t("web.diesel.litres"),
                cell: (r) => (num(r.litresMilli) === null ? "—" : f.qty(num(r.litresMilli)!)),
              },
              {
                key: "meter",
                header: t("web.diesel.meter"),
                cell: (r) =>
                  num(r.odometerKm) !== null
                    ? `${f.number(num(r.odometerKm)!)} km`
                    : num(r.hourMeterTenth) !== null
                      ? `${f.qty(num(r.hourMeterTenth)! * 100)} h`
                      : "—",
              },
              ...(identity.hideMoney
                ? []
                : [
                    {
                      key: "amount",
                      header: t("common.amount"),
                      cell: (r: Row) =>
                        num(r.amountPaise) === null ? (
                          "—"
                        ) : (
                          <span>
                            <Money paise={num(r.amountPaise)!} /> · {t(`web.diesel.pay.${r.payMethod}`)}
                          </span>
                        ),
                    },
                  ]),
              {
                key: "status",
                header: "",
                cell: (r) =>
                  r.status === "cancelled" ? (
                    <StatusBadge tone="danger">{t("web.boulder.status.cancelled")}</StatusBadge>
                  ) : null,
              },
              {
                key: "actions",
                header: t("web.work.actions"),
                cell: (r) =>
                  r.status === "cancelled" || !allowed(identity, "fuel.create", String(r.plantId)) ? null : (
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                        {t("web.work.edit")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setCancelling(r)}>
                        {t("web.diesel.cancel")}
                      </Button>
                    </div>
                  ),
              },
            ]}
          />
          <LoadMore list={list} />
        </>
      )}
      {adding && <AddDrawer plants={addPlants} onClose={() => setAdding(false)} />}
      {editing && <EditDrawer row={editing} onClose={() => setEditing(undefined)} />}
      {cancelling && <CancelDrawer row={cancelling} onClose={() => setCancelling(undefined)} />}
    </Page>
  );
}

function AddDrawer({ plants, onClose }: { plants: PlantInfo[]; onClose: () => void }) {
  const t = useT();
  const { api, identity } = useReady();
  const refresh = useRefresh();
  const [plant, setPlant] = useState(plants[0]?.id ?? "");
  const [target, setTarget] = useState<Target>("truck");
  const [vehicle, setVehicle] = useState<Choice | null>(null);
  const [machine, setMachine] = useState("");
  const [pump, setPump] = useState<Choice | null>(null);
  const [method, setMethod] = useState<string>("cash");
  const [changed, setChanged] = useState("no");
  const [proof, setProof] = useState<File>();
  const [error, setError] = useState<unknown>();
  const entryId = useState(newId)[0]; // one entry ID across retries
  const machines = useQuery(
    apiQuery(api, ["diesel", "machinery", plant], (a, o) => a.machinery({ plant, active: "true" }, o)),
  );
  const save = useMutation({
    mutationFn: async (body: Parameters<typeof api.createFuelEntry>[0]) => {
      if (proof) await uploadProof(api, proof, "fuel", entryId, plant, newId());
      return api.createFuelEntry({ ...body, id: entryId });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <RecordDrawer
      title={t("web.diesel.add")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      onSave={(form) => {
        const litres = scaled(value(form, "litres"), 3);
        const amountInput = value(form, "amount");
        const amount = amountInput ? scaled(amountInput, 2) : null;
        const meterInput = value(form, "meter");
        const meter = meterInput ? scaled(meterInput, target === "truck" ? 0 : 1) : null;
        const registration = normalizeReg(value(form, "vehicle"));
        if (
          !plant ||
          !litres ||
          amount === undefined ||
          meter === undefined ||
          (target === "truck" ? !vehicle && !registration : !machine) ||
          (amount !== null && method === "credit" && !pump)
        )
          return setError(invalidInput());
        setError(undefined);
        save.mutate({
          plant_id: plant,
          vehicle_id: target === "truck" ? vehicle?.id : undefined,
          vehicle_reg: target === "truck" && !vehicle ? registration : undefined,
          machinery_id: target === "machine" ? machine : undefined,
          litres_milli: litres,
          amount_paise: amount ?? undefined,
          pay_method: amount ? (method as (typeof PAY)[number]) : undefined,
          supplier_id: amount ? pump?.id : undefined,
          odometer_km: target === "truck" ? (meter ?? undefined) : undefined,
          hour_meter_tenth: target === "machine" ? (meter ?? undefined) : undefined,
          meter_changed: meter !== null && changed === "yes",
          driver_name: value(form, "driver") || undefined,
          pump_slip_no: value(form, "slip") || undefined,
        });
      }}
    >
      <fieldset className="grid gap-4" disabled={save.isPending}>
        <PlantField plants={plants} value={plant} onChange={setPlant} />
        <Select
          label={t("web.diesel.target")}
          value={target}
          onChange={(v) => setTarget(v as Target)}
          options={(["truck", "machine"] as const).map((id) => ({ id, label: t(`web.diesel.target.${id}`) }))}
        />
        {target === "truck" ? (
          <>
            <MasterPicker
              entity="vehicles"
              label={t("web.trips.vehicle")}
              selected={vehicle}
              option={(r) => ({ id: String(r.id), label: String(r.regNo) })}
              onSelect={(r) => setVehicle(r ? { id: String(r.id), label: String(r.regNo) } : null)}
            />
            {!vehicle && <TextField name="vehicle" label={t("web.trips.newPlate")} maxLength={20} required />}
          </>
        ) : (
          <Select
            label={t("web.diesel.machine")}
            value={machine}
            onChange={setMachine}
            placeholder="—"
            options={(machines.data?.machinery ?? []).map((m) => ({ id: m.id, label: m.name }))}
          />
        )}
        <TextField name="litres" label={t("web.diesel.litres")} inputMode="decimal" required />
        <TextField
          name="meter"
          label={t(target === "truck" ? "web.diesel.odometer" : "web.diesel.hours")}
          inputMode="decimal"
        />
        <Select
          label={t("web.diesel.meterChanged")}
          value={changed}
          onChange={setChanged}
          options={["no", "yes"].map((id) => ({ id, label: t(`web.diesel.${id}`) }))}
        />
        <TextField name="amount" label={t("web.diesel.amount")} inputMode="decimal" />
        <Select
          label={t("web.diesel.paidHow")}
          value={method}
          onChange={setMethod}
          options={PAY.map((id) => ({ id, label: t(`web.diesel.pay.${id}`) }))}
        />
        <MasterPicker
          entity="parties"
          label={t("web.diesel.pump")}
          filters={{ type: "supplier", active: "true" }}
          option={namedChoice}
          selected={pump}
          onSelect={(r) => setPump(r ? namedChoice(r) : null)}
        />
        <TextField name="driver" label={t("web.diesel.driver")} maxLength={80} />
        <TextField name="slip" label={t("web.diesel.slip")} maxLength={40} />
        {plant && <ProofInput onChange={setProof} required={identity.settings[plant]?.photoRequired?.fuel} />}
      </fieldset>
    </RecordDrawer>
  );
}

function EditDrawer({ row, onClose }: { row: Row; onClose: () => void }) {
  const t = useT();
  const { api, identity } = useReady();
  const refresh = useRefresh();
  const [error, setError] = useState<unknown>();
  const machine = typeof row.machineryId === "string";
  const [method, setMethod] = useState(String(row.payMethod ?? "cash"));
  const [changed, setChanged] = useState(row.meterChanged ? "yes" : "no");
  const [pump, setPump] = useState<Choice | null>(null);
  const save = useMutation({
    mutationFn: (body: Parameters<typeof api.patchFuelEntry>[1]) => api.patchFuelEntry(row.id, body),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <RecordDrawer
      title={t("web.diesel.edit")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      onSave={(form) => {
        const litres = scaled(value(form, "litres"), 3);
        const meterInput = value(form, "meter");
        const meter = meterInput ? scaled(meterInput, machine ? 1 : 0) : null;
        const amountInput = value(form, "amount");
        const amount = amountInput ? scaled(amountInput, 2) : null;
        if (!litres || meter === undefined || amount === undefined) return setError(invalidInput());
        const pumpId = pump?.id ?? (typeof row.supplierId === "string" ? row.supplierId : null);
        if (!identity.hideMoney && amount !== null && method === "credit" && !pumpId)
          return setError(invalidInput());
        setError(undefined);
        const body: Parameters<typeof api.patchFuelEntry>[1] = {
          litres_milli: litres,
          meter_changed: meter !== null && changed === "yes",
          driver_name: value(form, "driver") || null,
          pump_slip_no: value(form, "slip") || null,
          base_version: row.version,
          [machine ? "hour_meter_tenth" : "odometer_km"]: meter,
        };
        // Hide Money logins never see the stored amount, so they leave it as it is.
        if (!identity.hideMoney) {
          body.amount_paise = amount;
          body.pay_method = amount === null ? null : (method as (typeof PAY)[number]);
          body.supplier_id = amount === null ? null : pumpId;
        }
        save.mutate(body);
      }}
    >
      <fieldset className="grid gap-4" disabled={save.isPending}>
        <TextField
          name="litres"
          label={t("web.diesel.litres")}
          inputMode="decimal"
          defaultValue={num(row.litresMilli) === null ? "" : String(num(row.litresMilli)! / 1000)}
        />
        <TextField
          name="meter"
          label={t(machine ? "web.diesel.hours" : "web.diesel.odometer")}
          inputMode="decimal"
          defaultValue={
            machine
              ? num(row.hourMeterTenth) === null
                ? ""
                : String(num(row.hourMeterTenth)! / 10)
              : String(num(row.odometerKm) ?? "")
          }
        />
        <Select
          label={t("web.diesel.meterChanged")}
          value={changed}
          onChange={setChanged}
          options={["no", "yes"].map((id) => ({ id, label: t(`web.diesel.${id}`) }))}
        />
        {!identity.hideMoney && (
          <>
            <TextField
              name="amount"
              label={t("web.diesel.amount")}
              inputMode="decimal"
              defaultValue={rupees(row.amountPaise)}
            />
            <Select
              label={t("web.diesel.paidHow")}
              value={method}
              onChange={setMethod}
              options={PAY.map((id) => ({ id, label: t(`web.diesel.pay.${id}`) }))}
            />
            <MasterPicker
              entity="parties"
              label={t("web.diesel.pump")}
              filters={{ type: "supplier", active: "true" }}
              option={namedChoice}
              selected={pump}
              onSelect={(r) => setPump(r ? namedChoice(r) : null)}
            />
          </>
        )}
        <TextField
          name="driver"
          label={t("web.diesel.driver")}
          maxLength={80}
          defaultValue={String(row.driverName ?? "")}
        />
        <TextField
          name="slip"
          label={t("web.diesel.slip")}
          maxLength={40}
          defaultValue={String(row.pumpSlipNo ?? "")}
        />
      </fieldset>
    </RecordDrawer>
  );
}

function CancelDrawer({ row, onClose }: { row: Row; onClose: () => void }) {
  const t = useT();
  const { api } = useReady();
  const refresh = useRefresh();
  const [error, setError] = useState<unknown>();
  const cancel = useMutation({
    mutationFn: (reason: string) => api.cancelFuelEntry(row.id, { reason }),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <RecordDrawer
      title={t("web.diesel.cancel")}
      onClose={onClose}
      busy={cancel.isPending}
      error={error ?? cancel.error}
      action={t("web.diesel.cancel")}
      onSave={(form) => {
        const reason = value(form, "reason");
        if (!reason) return setError(invalidInput());
        setError(undefined);
        cancel.mutate(reason);
      }}
    >
      <p>{t("web.diesel.cancelNote")}</p>
      <TextField name="reason" label={t("web.boulder.cancelReason")} maxLength={200} required />
    </RecordDrawer>
  );
}
