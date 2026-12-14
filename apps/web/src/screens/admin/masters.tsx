import type { ApiClient } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import {
  addDays,
  businessDateIST,
  CreditPolicy,
  FreightRateBasis,
  MachineryCategory,
  newId,
  PARTY_TYPES,
  RATE_TYPES,
  UNIT_CODES,
  VEHICLE_OWNERS,
} from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  Button,
  Field,
  Input,
  KpiCard,
  Money,
  Page,
  PageHeader,
  SearchField,
  StatusBadge,
} from "@/components/ui/index.ts";
import { toPhoneE164 } from "@/lib/auth.ts";
import { useFormat, useLang, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import {
  type Choice,
  invalidInput,
  MasterPicker,
  namedChoice,
  Select,
  scaledIn,
  unscaled,
} from "../operations.tsx";
import { RecordDrawer, Rows, TextField, upsert, useSaveRecords, value } from "../records.tsx";

const entities = [
  "materials",
  "parties",
  "party_sites",
  "rates",
  "vehicles",
  "freight_rates",
  "boulder_rates",
  "machinery",
] as const;
type Entity = (typeof entities)[number];
type Row = Record<string, unknown>;
type Search = Parameters<ApiClient["searchMasters"]>[1];
type Spec = {
  name: string;
  type?: "date" | "tel" | "bool" | "plant" | "ref";
  scale?: 0 | 1 | 2 | 3;
  required?: boolean;
  choices?: readonly string[];
  prefix?: string;
  ref?: "parties" | "party_sites" | "materials";
  filter?: Search;
  initial?: string | boolean;
  blank?: "omit" | "zero";
  max?: number;
  /** Allowed stored values (after scaling), e.g. GST 0-2800 basis points = 0-28 %, and the reason shown. */
  range?: readonly [number, number, string];
};
const expiry = ["puc_until", "tax_until", "insurance_until", "fitness_until", "gps_until"] as const;
const units = { choices: UNIT_CODES, prefix: "units." };
const money = { scale: 2 } as const;
const qty = { scale: 3 } as const;
const ref = (name: string, entity: Spec["ref"], required = false, filter?: Search): Spec => ({
  name,
  type: "ref",
  ref: entity,
  required,
  filter,
});

const fields: Record<Entity, Spec[]> = {
  materials: [
    { name: "name_mr", required: true, max: 120 },
    { name: "name_en", max: 120 },
    { name: "plant_id", type: "plant" },
    { name: "sell_unit", ...units, initial: "brass" },
    { name: "tons_per_brass_milli", blank: "omit", ...qty },
    { name: "default_rate_paise", blank: "zero", ...money },
    { name: "hsn", blank: "omit", initial: "2517", max: 8 },
    // Percent on screen, basis points stored: "18" → 1800, "2.5" → 250.
    { name: "gst_bp", blank: "zero", scale: 2, initial: "5", range: [0, 2800, "gst_range"] },
    { name: "royalty_rate_paise", ...money },
    { name: "yield_bp", scale: 2, range: [1, 10_000, "yield_range"] },
    { name: "opening_stock_milli", blank: "zero", ...qty, initial: "0" },
    { name: "low_stock_milli", ...qty },
    { name: "active", type: "bool", initial: true },
  ],
  parties: [
    { name: "name", required: true, max: 120 },
    { name: "type", choices: PARTY_TYPES, prefix: "web.ledger.party.", initial: "customer" },
    { name: "phone", type: "tel" },
    { name: "gstin", max: 15 },
    { name: "address", max: 300 },
    { name: "state_code", max: 2 },
    { name: "gst_enabled", type: "bool" },
    { name: "credit_limit_paise", ...money },
    { name: "credit_days", scale: 0 },
    {
      name: "credit_policy",
      choices: CreditPolicy.options,
      prefix: "web.settings.royalty.",
      initial: "warn",
    },
    { name: "active", type: "bool", initial: true },
  ],
  party_sites: [
    ref("party_id", "parties", true, { type: "customer", active: "true" }),
    { name: "name", required: true, max: 120 },
    { name: "contact_name", max: 120 },
    { name: "contact_phone", type: "tel" },
    { name: "distance_km_x10", scale: 1 },
    { name: "active", type: "bool", initial: true },
  ],
  rates: [
    { name: "plant_id", type: "plant" },
    ref("material_id", "materials", true, { active: "true" }),
    ref("party_id", "parties", false, { type: "customer", active: "true" }),
    ref("site_id", "party_sites", false, { active: "true" }),
    { name: "type", choices: RATE_TYPES, prefix: "web.master.option.", initial: "ex_plant" },
    { name: "rate_paise", ...money, required: true },
    { name: "freight_rate_paise", ...money },
    { name: "effective_from", required: true, type: "date" },
  ],
  vehicles: [
    { name: "reg_no", required: true, max: 20 },
    { name: "owner_type", choices: VEHICLE_OWNERS, prefix: "web.master.option.", initial: "hired" },
    ref("owner_party_id", "parties"),
    { name: "tare_kg", scale: 0 },
    { name: "capacity_brass_milli", ...qty },
    { name: "capacity_ton_milli", ...qty },
    { name: "boulder_tons_per_trip_milli", ...qty },
    ...expiry.map((name) => ({ name, type: "date" as const })),
  ],
  boulder_rates: [
    { name: "plant_id", type: "plant" },
    ref("supplier_id", "parties", true, { type: "supplier", active: "true" }),
    { name: "billing", choices: ["per_ton", "per_trip"], prefix: "web.stock.basis.", initial: "per_ton" },
    { name: "rate_paise", ...money, required: true },
    { name: "transport_paise", ...money },
    { name: "effective_from", required: true, type: "date" },
  ],
  machinery: [
    { name: "name", required: true, max: 80 },
    {
      name: "category",
      choices: MachineryCategory.options,
      prefix: "web.diesel.category.",
      initial: "loader",
    },
    { name: "plant_id", type: "plant" },
    { name: "active", type: "bool", initial: true },
  ],
  freight_rates: [
    ref("transporter_id", "parties", true, { type: "transporter", active: "true" }),
    { name: "basis", choices: FreightRateBasis.options, prefix: "web.master.option.", initial: "per_trip" },
    { name: "unit", ...units },
    { name: "amount_paise", ...money, required: true },
    { name: "effective_from", required: true, type: "date" },
  ],
};

const LIMIT = 30;
const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const rowId = (row: Row) => String(row.id);
const amountColumn = (entity: Entity) =>
  entity === "materials"
    ? "defaultRatePaise"
    : entity === "rates"
      ? "ratePaise"
      : entity === "freight_rates"
        ? "amountPaise"
        : entity === "boulder_rates"
          ? "ratePaise"
          : undefined;
const importEntities = [
  "customers",
  "suppliers",
  "sites",
  "materials",
  "vehicles",
  "rates",
  "boulder_rates",
  "machinery",
  "opening_dues",
] as const;

export function MastersScreen() {
  const { t, lang } = useLang();
  const f = useFormat();
  const { api, identity } = useReady();
  const { choice } = usePlant();
  // Without settings (an accountant) only the sale rates list is open here.
  const shown: readonly Entity[] = allowed(identity, "settings") ? entities : ["rates"];
  const [entity, setEntity] = useState<Entity>(shown[0]!);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Row | "new">();
  const [importing, setImporting] = useState(false);
  const plant = choice === "all" ? undefined : choice;
  const searchable = entity !== "rates" && entity !== "freight_rates" && entity !== "boulder_rates";
  const filter = { plant, limit: LIMIT, offset, q: searchable ? search.trim() || undefined : undefined };
  const result = useQuery(
    apiQuery(api, ["masters", entity, filter], (a, o) => a.searchMasters(entity, filter, o)),
  );
  const price = amountColumn(entity);
  return (
    <Page>
      <PageHeader
        title={t("web.master.title")}
        actions={
          <>
            {!identity.hideMoney && <Button onClick={() => setEditing("new")}>{t("web.master.new")}</Button>}
            {identity.role === "owner" && !identity.hideMoney && (
              <Button variant="outline" onClick={() => setImporting(true)}>
                {t("web.master.import")}
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <Select
          label={t("web.work.recordType")}
          value={entity}
          options={shown.map((id) => ({ id, label: t(`web.entity.${id}`) }))}
          onChange={(id) => {
            setEntity(id as Entity);
            setOffset(0);
            setSearch("");
          }}
        />
        {searchable && (
          <SearchField
            placeholder={t("web.master.search")}
            value={search}
            onChange={(text) => {
              setSearch(text.slice(0, 60));
              setOffset(0);
            }}
          />
        )}
      </div>
      <Rows
        stacked
        rows={result.data?.rows ?? []}
        error={result.error}
        loading={result.isPending}
        rowKey={rowId}
        columns={[
          {
            key: "record",
            header: t("web.work.recordType"),
            cell: (row) =>
              entity === "rates" ? (
                <MasterName entity="materials" id={String(row.materialId)} />
              ) : entity === "freight_rates" ? (
                <MasterName entity="parties" id={String(row.transporterId)} />
              ) : entity === "boulder_rates" ? (
                <MasterName entity="parties" id={String(row.supplierId)} />
              ) : (
                String(
                  entity === "materials"
                    ? lang === "en"
                      ? (row.nameEn ?? row.nameMr)
                      : row.nameMr
                    : entity === "vehicles"
                      ? row.regNo
                      : row.name,
                )
              ),
          },
          ...(entity === "machinery"
            ? [
                {
                  key: "category",
                  header: t("web.master.field.category"),
                  cell: (row: Row) => (
                    <span>
                      {t(`web.diesel.category.${row.category}`)}
                      {row.active === false && (
                        <>
                          {" "}
                          <StatusBadge tone="neutral">{t("web.diesel.archived")}</StatusBadge>
                        </>
                      )}
                    </span>
                  ),
                },
              ]
            : []),
          ...(entity === "vehicles"
            ? [
                {
                  key: "expiry",
                  header: t("web.master.documents"),
                  cell: (row: Row) => <ExpiryBadges row={row} />,
                },
              ]
            : []),
          ...(price && !identity.hideMoney
            ? [
                {
                  key: "rate",
                  header: t("web.trips.rate"),
                  cell: (row: Row) => <Money paise={Number(row[price])} />,
                },
              ]
            : []),
          ...(entity === "rates" || entity === "freight_rates" || entity === "boulder_rates"
            ? [
                {
                  key: "date",
                  header: t("web.master.field.effective_from"),
                  cell: (row: Row) => f.date(String(row.effectiveFrom)),
                },
              ]
            : []),
          ...(!identity.hideMoney
            ? [
                {
                  key: "action",
                  header: t("web.work.actions"),
                  cell: (row: Row) => (
                    <Button size="sm" variant="outline" onClick={() => setEditing(row)}>
                      {t("web.work.edit")}
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
      {(offset > 0 || result.data?.has_more) && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(offset - LIMIT)}>
            {t("web.ops.previous")}
          </Button>
          <Button
            variant="outline"
            disabled={!result.data?.has_more}
            onClick={() => setOffset(offset + LIMIT)}
          >
            {t("web.ops.next")}
          </Button>
        </div>
      )}
      {editing && (
        <MasterEditor
          key={editing === "new" ? entity : rowId(editing)}
          entity={entity}
          row={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {importing && <ImportDrawer onClose={() => setImporting(false)} />}
    </Page>
  );
}

function MasterName({ entity, id }: { entity: "materials" | "parties"; id: string }) {
  const { api } = useReady();
  const { lang } = useLang();
  const data = useQuery(apiQuery(api, ["masters", entity, id], (a, o) => a.searchMasters(entity, { id }, o)));
  const row = data.data?.rows[0];
  if (!row) return <>—</>;
  return (
    <>
      {String(entity === "materials" ? (lang === "en" ? (row.nameEn ?? row.nameMr) : row.nameMr) : row.name)}
    </>
  );
}

function ExpiryBadges({ row }: { row: Row }) {
  const t = useT();
  const f = useFormat();
  const today = businessDateIST(new Date());
  const soon = addDays(today, 30);
  if (row.ownerType !== "own" && row.ownerType !== "hired") return null;
  return (
    <div className="flex flex-wrap gap-1">
      {expiry.map((name) => {
        const date = row[camel(name)];
        const state =
          typeof date !== "string" ? "missing" : date < today ? "expired" : date <= soon ? "soon" : "valid";
        return (
          <StatusBadge
            key={name}
            tone={
              { missing: "neutral", expired: "danger", soon: "warning", valid: "success" }[state] as
                | "neutral"
                | "danger"
                | "warning"
                | "success"
            }
          >
            {t(`web.master.field.${name}`)} · {t(`web.master.expiry.${state}`)}
            {typeof date === "string" && <> · {f.date(date)}</>}
          </StatusBadge>
        );
      })}
    </div>
  );
}

function MasterEditor({ entity, row, onClose }: { entity: Entity; row?: Row; onClose: () => void }) {
  const t = useT();
  const { identity } = useReady();
  const { formPlant } = usePlant();
  const defaults = formPlant ? identity.settings[formPlant.id] : undefined;
  const fieldsOf = fields[entity];
  const stored = (spec: Spec) =>
    row?.[camel(spec.name)] ??
    (row
      ? undefined
      : entity === "materials" && spec.name === "sell_unit"
        ? (defaults?.defaultUnit ?? spec.initial)
        : entity === "materials" && spec.name === "gst_bp"
          ? (defaults?.defaultGstBp ?? spec.initial)
          : spec.initial);

  const [selected, setSelected] = useState<Record<string, string | boolean | null>>(() =>
    Object.fromEntries(
      fieldsOf
        .filter((f) => f.choices || f.type === "bool" || f.type === "plant" || f.type === "ref")
        .map((f) => [f.name, (stored(f) as string | boolean | undefined) ?? null]),
    ),
  );
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState<unknown>();
  const mutation = useSaveRecords([["masters"], ["bin"], ["reports"], ["dashboard"]], onClose);
  const change = (name: string, id: string | boolean | null) =>
    setSelected((old) => ({
      ...old,
      [name]: id,
      ...(entity === "rates" && name === "party_id" ? { site_id: null } : {}),
    }));
  function save(form: FormData) {
    if (mutation.retrying) {
      mutation.mutate([]);
      return;
    }
    const payload: Record<string, unknown> = {};
    for (const spec of fieldsOf) {
      const v = value(form, spec.name);
      const fromState = selected[spec.name];
      const result = Object.hasOwn(selected, spec.name)
        ? (fromState ?? (spec.type === "bool" ? false : null))
        : !v
          ? null
          : spec.scale !== undefined
            ? scaledIn(v, spec.scale, spec.range?.[0] ?? 0, spec.range?.[1])
            : spec.type === "tel"
              ? (toPhoneE164(v) ?? undefined)
              : v;
      if (result === undefined || (spec.required && (result === null || result === ""))) {
        setError(invalidInput([spec.name], result === undefined && spec.range ? [spec.range[2]] : []));
        return;
      }
      if (spec.choices && result === null && spec.name !== "unit") continue;
      if (result === null && spec.blank === "omit") continue;
      payload[spec.name] = result === null && spec.blank === "zero" ? 0 : result;
    }
    setError(undefined);
    mutation.mutate([
      upsert(entity, payload, row ? rowId(row) : undefined, row ? Number(row.version) : undefined),
    ]);
  }
  return (
    <RecordDrawer
      title={t(remove ? "web.bin.confirmDelete" : row ? "web.work.edit" : "web.master.new")}
      onClose={onClose}
      busy={mutation.isPending}
      error={error ?? mutation.error}
      action={mutation.retrying ? t("web.ops.retry") : remove ? t("web.bin.confirmDelete") : undefined}
      onSave={
        remove && row
          ? () =>
              mutation.mutate([
                {
                  op_id: newId(),
                  entity,
                  entity_id: rowId(row),
                  action: "delete",
                  base_version: Number(row.version),
                },
              ])
          : save
      }
    >
      {remove ? (
        <p>{t("trips.deleteSub")}</p>
      ) : (
        <fieldset className="grid gap-4" disabled={mutation.isPending || mutation.retrying}>
          {fieldsOf.map((spec) => {
            const label = t(`web.master.field.${spec.name}`);
            const id = selected[spec.name];
            if (spec.type === "ref")
              return entity === "rates" && spec.name === "site_id" && !selected.party_id ? null : (
                <Reference
                  key={`${spec.name}:${spec.name === "site_id" ? selected.party_id : ""}`}
                  spec={spec}
                  label={label}
                  id={typeof id === "string" ? id : null}
                  onChange={(next) => change(spec.name, next)}
                  filter={
                    spec.name === "site_id"
                      ? { ...spec.filter, party_id: String(selected.party_id) }
                      : spec.filter
                  }
                />
              );
            if (spec.type === "bool")
              return (
                <label key={spec.name} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={id === true}
                    onChange={(e) => change(spec.name, e.target.checked)}
                  />
                  {label}
                </label>
              );
            if (spec.type === "plant" || spec.choices) {
              const opts =
                spec.type === "plant"
                  ? identity.plants.map((p) => ({ id: p.id, label: p.name }))
                  : (spec.choices ?? []).map((v) => ({ id: v, label: t(`${spec.prefix}${v}`) }));
              return (
                <Select
                  key={spec.name}
                  name={spec.name}
                  label={label}
                  value={String(id ?? "")}
                  options={opts}
                  placeholder={
                    spec.type === "plant" ? t("plant.all") : spec.name === "unit" ? "—" : undefined
                  }
                  onChange={(v) => change(spec.name, v || null)}
                />
              );
            }
            const original = stored(spec);
            const initial =
              typeof original === "number" && spec.scale !== undefined
                ? unscaled(original, spec.scale)
                : String(original ?? (spec.name === "effective_from" ? businessDateIST(new Date()) : ""));
            return (
              <TextField
                key={spec.name}
                name={spec.name}
                label={label}
                type={spec.type === "date" ? "date" : spec.type === "tel" ? "tel" : "text"}
                defaultValue={initial}
                required={spec.required}
                maxLength={spec.max}
                inputMode={spec.scale === undefined ? undefined : "decimal"}
              />
            );
          })}
          {row && allowed(identity, "record.delete") && (
            <Button variant="outline" className="justify-self-start" onClick={() => setRemove(true)}>
              {t("web.bin.delete")}
            </Button>
          )}
        </fieldset>
      )}
    </RecordDrawer>
  );
}

function Reference({
  spec,
  id,
  label,
  filter,
  onChange,
}: {
  spec: Spec;
  id: string | null;
  label: string;
  filter?: Search;
  onChange: (value: string | null) => void;
}) {
  const { api } = useReady();
  const [picked, setPicked] = useState<Choice | null>(null);
  const entity = spec.ref!;
  const ref = useQuery({
    ...apiQuery(api, ["masters", entity, id], (a, o) => a.searchMasters(entity, { id: id ?? undefined }, o)),
    enabled: Boolean(id && id !== picked?.id),
  });
  const option = (row: Row) =>
    entity === "materials" ? { id: rowId(row), label: String(row.nameEn ?? row.nameMr) } : namedChoice(row);
  const matched = ref.data?.rows[0];
  return (
    <MasterPicker
      entity={entity}
      label={label}
      name={spec.name}
      filters={filter}
      selected={id ? (picked?.id === id ? picked : matched ? option(matched) : { id, label: "—" }) : null}
      option={option}
      onSelect={(r) => {
        setPicked(r ? option(r) : null);
        onChange(r ? rowId(r) : null);
      }}
    />
  );
}

function ImportDrawer({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { api } = useReady();
  const cache = useQueryClient();
  const id = useId();
  const [entity, setEntity] = useState<(typeof importEntities)[number]>("customers");
  const [file, setFile] = useState<File>();
  const dry = useMutation({ mutationFn: (input: File) => api.importWorkbook(entity, input) });
  const commit = useMutation({
    mutationFn: (job: string) => api.commitImport(job),
    onSuccess: async () => {
      for (const key of [["masters"], ["reports"], ["ledger"], ["ageing"]])
        await cache.invalidateQueries({ queryKey: apiQueryKey(api, key) });
    },
  });
  return (
    <RecordDrawer
      title={t("web.master.import")}
      onClose={onClose}
      busy={dry.isPending || commit.isPending}
      error={dry.error ?? commit.error}
    >
      <div className="grid gap-4">
        <Select
          label={t("web.work.recordType")}
          value={entity}
          options={importEntities.map((id) => ({ id, label: t(`web.master.import.${id}`) }))}
          onChange={(id) => {
            setEntity(id as typeof entity);
            dry.reset();
            commit.reset();
          }}
        />
        <Field htmlFor={id} label={t("web.master.workbook")}>
          <Input
            id={id}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setFile(e.target.files?.[0]);
              dry.reset();
              commit.reset();
            }}
            disabled={dry.isPending || commit.isPending}
          />
        </Field>
        {file && file.size > 5 * 1024 * 1024 && <p role="alert">{t("web.master.fileSize")}</p>}
        <Button
          disabled={!file || file.size > 5 * 1024 * 1024 || dry.isPending || commit.isPending}
          onClick={() => {
            if (file) {
              commit.reset();
              dry.mutate(file);
            }
          }}
        >
          {t(dry.isPending ? "web.working" : "web.master.dryRun")}
        </Button>
        {dry.data && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <KpiCard label={t("web.work.records")} value={dry.data.total_rows} />
              <KpiCard label={t("web.master.errors")} value={dry.data.error_count} />
            </div>
            {dry.data.errors.length > 0 && (
              <Rows
                rows={dry.data.errors}
                rowKey={(r) => `${r.row}:${r.column}:${r.code}`}
                columns={[
                  { key: "row", header: t("web.master.row"), cell: (r) => r.row },
                  { key: "column", header: t("web.master.column"), cell: (r) => r.column },
                  { key: "reason", header: t("web.ops.reason"), cell: (r) => r.code },
                ]}
              />
            )}
            {!commit.isSuccess && (
              <Button
                disabled={!dry.data.can_commit || commit.isPending}
                onClick={() => commit.mutate(dry.data.id)}
              >
                {t("web.master.commit")}
              </Button>
            )}
          </>
        )}
        {commit.data && (
          <StatusBadge tone="success">{t("web.master.imported", { count: commit.data.created })}</StatusBadge>
        )}
      </div>
    </RecordDrawer>
  );
}
