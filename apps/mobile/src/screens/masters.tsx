import type { SyncOperation } from "@crusherdesk/api-client";
import { formatPaise } from "@crusherdesk/i18n";
import {
  businessDateIST,
  can,
  canEditCustomer,
  canEditMaterial,
  canEditVehicle,
  canSetCustomerRate,
  formatReg,
  isValidReg,
  lookupRate,
  newId,
  normalizeReg,
  UNIT_CODES,
  type UnitCode,
  type VehicleOwner,
} from "@crusherdesk/shared";
// The server prices a queued trip when it arrives, at the material's price and unit of that moment:
// price and unit changes wait until this phone has uploaded everything, so challan and ledger agree.
import { pendingCount } from "@crusherdesk/sync";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { ListSection } from "../components/blocks.tsx";
import {
  CabinButton,
  CabinSheet,
  CabinText,
  Icon,
  type IconName,
  Money,
  palette,
  type T,
} from "../components/cabin.tsx";
import { Choices, FormField, kit, Notice, Page, Row, Section, Segmented } from "../components/kit.tsx";
import { phoneNumber } from "../core/activity.ts";
import { rates } from "../core/catalog.ts";
import type { Engine } from "../core/engine.ts";
import type { CabinSession } from "../core/session.ts";
import { decimal, materialPayload, type Plant, rupees } from "../core/trip.ts";

type Customer = { id: string; version: number; name: string; phone: string | null; address: string | null };
type Props = { t: T; session: CabinSession; engine: Engine; customer?: Customer };
// Keep the operation ID across retries when the server may already have accepted it.
function useMasterSave({ session, engine, t }: Props, close: () => void) {
  const [busy, setBusy] = useState(false);
  const [failure, error] = useState("");
  const pending = useRef<SyncOperation | undefined>(undefined);
  const running = useRef(false);
  async function save(op: SyncOperation) {
    if (running.current || !engine.active) return;
    running.current = true;
    setBusy(true);
    error("");
    pending.current ??= op;
    try {
      const { results } = await session.api.push([pending.current]);
      const result = results[0];
      if (!result) throw Error("missing result");
      pending.current = undefined;
      if (result.status === "rejected") {
        error(t(result.code === "duplicate_key" ? "mobile.duplicate" : "cabin.operationFailed"));
        return;
      }
      if (engine.active) await engine.tick();
      if (engine.active) close();
    } catch {
      error(t("web.error.network"));
    } finally {
      setBusy(false);
      running.current = false;
    }
  }
  return { busy, save, feedback: <Notice tone="danger" text={failure} />, retry: !!pending.current };
}
type PartyKind = "customer" | "supplier" | "transporter";
const PARTY_ICON: Record<PartyKind, IconName> = {
  customer: "user",
  supplier: "package",
  transporter: "truck",
};

/**
 * Add a customer, supplier or transporter (anyone who can enter a trip or a payment may add one, as the
 * server allows), or edit a customer's name, phone and village (settings holders and operators).
 * `created` gets the new party's id.
 */
export function PartyEditor(
  props: Props & {
    types: PartyKind[];
    initialName?: string;
    close: () => void;
    created?: (id: string, name: string) => void;
  },
) {
  const { t, session, customer, close, types } = props;
  const [type, setType] = useState<PartyKind>(types[0] ?? "customer");
  const [name, setName] = useState(customer?.name ?? props.initialName ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [address, setAddress] = useState(customer?.address ?? "");
  const id = useRef(customer?.id ?? newId()).current;
  const { busy, save, feedback, retry } = useMasterSave(props, () => {
    props.created?.(id, name.trim());
    close();
  });
  const normalized = phoneNumber(phone);
  const invalid = !!phone.trim() && !normalized;
  if (customer && !canEditCustomer(session.me.membership)) return null;
  return (
    <CabinSheet
      t={t}
      title={t(customer ? "mobile.contact" : `mobile.add.${type}`)}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {!retry && (
        <>
          {!customer && types.length > 1 && (
            <Segmented
              options={types.map((k) => ({ id: k, title: t(`cabin.partyType.${k}`), icon: PARTY_ICON[k] }))}
              value={type}
              onChange={(k) => setType(k as PartyKind)}
            />
          )}
          <FormField label={t("web.master.field.name")} value={name} set={setName} max={120} />
          <FormField
            label={`${t("web.master.field.phone")} · ${t("mobile.add.optional")}`}
            keyboard="phone-pad"
            value={phone}
            set={setPhone}
            max={20}
          />
          {invalid && <Notice tone="warning" text={t("web.error.phoneInvalid")} />}
          <FormField
            label={`${t("mobile.add.village")} · ${t("mobile.add.optional")}`}
            value={address}
            set={setAddress}
            max={300}
          />
        </>
      )}
      {feedback}
      <CabinButton
        title={t(retry ? "web.retry" : "common.save")}
        tone="primary"
        icon="check"
        height={58}
        loading={busy}
        disabled={!name.trim() || invalid}
        onPress={() =>
          void save({
            op_id: newId(),
            action: "upsert",
            entity: "parties",
            entity_id: id,
            base_version: customer?.version,
            // An edit sends the name and only a changed phone or village, so a phone that has not
            // synced yet never rewinds the other field.
            payload: {
              name: name.trim(),
              type: customer ? "customer" : type,
              ...(!customer || normalized !== customer.phone ? { phone: normalized } : {}),
              ...(!customer || (address.trim() || null) !== customer.address
                ? { address: address.trim() || null }
                : {}),
            },
          })
        }
      />
    </CabinSheet>
  );
}

export function CustomerEditor(
  props: Props & { initialName?: string; close: () => void; created?: (id: string, name: string) => void },
) {
  return <PartyEditor {...props} types={["customer"]} />;
}

const MACHINE_KINDS = [
  { id: "excavator", icon: "tool" },
  { id: "loader", icon: "truck" },
  { id: "dg_set", icon: "zap" },
  { id: "other", icon: "settings" },
] as const;

/** Add a machine to this plant's diesel list (owner, or a partner allowed to manage machines). */
export function MachineEditor(
  props: Props & {
    plantId: string;
    initialName?: string;
    close: () => void;
    created?: (id: string) => void;
  },
) {
  const { t, session, close, plantId } = props;
  const [name, setName] = useState(props.initialName ?? "");
  const [category, setCategory] = useState<(typeof MACHINE_KINDS)[number]["id"]>("excavator");
  const id = useRef(newId()).current;
  const { busy, save, feedback, retry } = useMasterSave(props, () => {
    props.created?.(id);
    close();
  });
  if (!can(session.me.membership, "machinery.manage", plantId)) return null;
  return (
    <CabinSheet
      t={t}
      title={t("mobile.add.machine")}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {!retry && (
        <>
          <FormField label={t("web.master.field.name")} value={name} set={setName} max={80} />
          <CabinText strong>{t("web.master.field.category")}</CabinText>
          <Choices
            t={t}
            options={MACHINE_KINDS.map((k) => ({
              id: k.id,
              icon: k.icon,
              title: t(k.id === "other" ? "mobile.add.otherMachine" : `web.diesel.category.${k.id}`),
            }))}
            value={category}
            onChange={(k) => setCategory(k as typeof category)}
          />
        </>
      )}
      {feedback}
      <CabinButton
        title={t(retry ? "web.retry" : "common.save")}
        tone="primary"
        icon="check"
        height={58}
        loading={busy}
        disabled={!name.trim()}
        onPress={() =>
          void save({
            op_id: newId(),
            action: "upsert",
            entity: "machinery",
            entity_id: id,
            payload: { plant_id: plantId, name: name.trim(), category },
          })
        }
      />
    </CabinSheet>
  );
}

type Material = { id: string; name: string; unit: string; rate: number | null };
export function RateEditor(props: Props & { plant: Plant }) {
  const { t, session, plant, customer } = props;
  const [expanded, toggle] = useState(false);
  const [material, select] = useState<Material>();
  const [input, setInput] = useState("");
  const member = session.me.membership;
  if (
    member.hideMoney ||
    !(
      can(member, "rates.manage") ||
      can(member, "settings") ||
      (customer && canSetCustomerRate(member, plant.id))
    )
  )
    return null;
  const today = businessDateIST(new Date());
  const list = expanded
    ? session.db.all<Material>(
        `SELECT id,CASE WHEN ?='en' THEN coalesce(name_en,name_mr) ELSE name_mr END AS name,sell_unit AS unit,default_rate_paise AS rate FROM materials WHERE active=1 AND deleted_at IS NULL AND (plant_id IS NULL OR plant_id=?) ORDER BY name`,
        session.me.user.language ?? "mr",
        plant.id,
      )
    : [];
  const records = expanded ? rates(session.db, plant.id) : [];
  const current = (m: Material) =>
    lookupRate(
      records.filter((r) => r.materialId === m.id),
      { plantId: plant.id, partyId: customer?.id ?? "", siteId: null, businessDate: today },
    );
  return (
    <>
      <CabinButton
        title={t(customer ? "trip.rateCustomer" : "mobile.rates")}
        icon="tag"
        hint={plant.name}
        onPress={() => toggle(!expanded)}
      />
      {expanded && (
        <Section title={t(customer ? "trip.rateCustomer" : "mobile.rates")} hint={t("mobile.optional")}>
          {!list.length && <CabinText style={kit.muted}>{t("common.noResults")}</CabinText>}
          {list.map((m, i) => {
            const rate = current(m)?.ratePaise ?? m.rate;
            return (
              <Pressable
                accessibilityRole="button"
                key={m.id}
                onPress={() => {
                  select(m);
                  setInput("");
                }}
              >
                <Row
                  first={!i}
                  title={m.name}
                  detail={t(`units.${m.unit}`)}
                  right={
                    <View style={kit.pair}>
                      <Money value={rate ? formatPaise(rate) : "—"} size={16} />
                      <Icon name="edit-2" size={16} color={palette.brand} />
                    </View>
                  }
                />
              </Pressable>
            );
          })}
        </Section>
      )}
      {material && (
        <NewRate
          {...props}
          material={material}
          input={input}
          set={setInput}
          today={today}
          existing={records.find(
            (r) =>
              r.materialId === material.id &&
              r.plantId === plant.id &&
              r.partyId === (customer?.id ?? null) &&
              r.siteId === null &&
              r.effectiveFrom === today,
          )}
          close={() => select(undefined)}
        />
      )}
    </>
  );
}
function NewRate(
  props: Props & {
    plant: Plant;
    material: Material;
    input: string;
    set: (v: string) => void;
    today: string;
    existing: ReturnType<typeof rates>[number] | undefined;
    close: () => void;
  },
) {
  const { t, customer, plant, material, input, set, today, existing, close } = props;
  const { save, feedback, busy, retry } = useMasterSave(props, close);
  const paise = decimal(input, 2);
  const waiting = pendingCount(props.session.db) > 0;
  return (
    <CabinSheet
      t={t}
      title={material.name}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <Row first title={customer?.name ?? plant.name} detail={today} />
      {existing && (!customer || existing.type !== "ex_plant") ? (
        <Notice tone="warning" text={t("mobile.noPriceEdit")} />
      ) : (
        <>
          <CabinText style={kit.muted}>{t("mobile.priceNote")}</CabinText>
          {!retry && (
            <FormField
              label={`${t("web.master.field.rate_paise")} / ${t(`units.${material.unit}`)}`}
              keyboard="decimal-pad"
              value={input}
              set={set}
              max={12}
            />
          )}
          {waiting && <Notice tone="warning" text={t("mobile.priceSyncFirst")} />}
          {feedback}
          <CabinButton
            tone="primary"
            title={t(retry ? "web.retry" : "mobile.newRate")}
            disabled={!paise || waiting}
            loading={busy}
            onPress={() => {
              // Queued trips are priced when they reach the server: a new price would re-price them.
              if (paise && pendingCount(props.session.db) === 0)
                void save({
                  op_id: newId(),
                  action: "upsert",
                  entity: "rates",
                  entity_id: existing?.id ?? newId(),
                  base_version: existing?.version,
                  payload: {
                    plant_id: plant.id,
                    material_id: material.id,
                    party_id: customer?.id ?? null,
                    site_id: null,
                    type: "ex_plant",
                    rate_paise: paise,
                    effective_from: today,
                  },
                });
            }}
          />
        </>
      )}
    </CabinSheet>
  );
}

type MaterialRow = {
  id: string;
  version: number;
  plantId: string | null;
  nameMr: string;
  nameEn: string | null;
  unit: UnitCode;
  rate: number;
};

/** A row in a `ListSection` (which draws the dividers) with a visible Edit button. */
function EditRow({
  t,
  title,
  detail,
  amount,
  edit,
}: {
  t: T;
  title: string;
  detail: string;
  amount?: string;
  edit?: () => void;
}) {
  return (
    <Row
      first
      title={title}
      detail={detail}
      right={
        <View style={kit.pair}>
          {amount !== undefined && <Money value={amount} size={16} />}
          {edit && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t("common.edit")} ${title}`}
              onPress={edit}
              hitSlop={4}
              className="min-h-11 flex-row items-center gap-1.5 rounded-lg border border-primary-border bg-primary-soft px-3 active:bg-muted"
            >
              <Icon name="edit-2" size={15} color={palette.brand} />
              <CabinText medium className="text-sm text-accent-foreground">
                {t("common.edit")}
              </CabinText>
            </Pressable>
          )}
        </View>
      }
    />
  );
}

/**
 * More > Materials: this plant's materials and the all-plant ones, each with Edit (name, sale unit and
 * default price), and New material for this plant. Hidden from those who cannot edit (canEditMaterial).
 */
export function MaterialList(props: Props & { plant: Plant }) {
  const { t, session, plant } = props;
  const [editing, edit] = useState<MaterialRow | "new">();
  const member = session.me.membership;
  if (!canEditMaterial(member, plant.id))
    return (
      <Page title={t("web.entity.materials")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const english = (session.me.user.language ?? "mr") === "en";
  // Re-read on every render: the page re-renders when a save syncs.
  const list = session.db.all<MaterialRow>(
    `SELECT id, version, plant_id AS plantId, name_mr AS nameMr, name_en AS nameEn, sell_unit AS unit,
    default_rate_paise AS rate FROM materials
    WHERE active=1 AND deleted_at IS NULL AND (plant_id IS NULL OR plant_id=?) ORDER BY name_mr`,
    plant.id,
  );
  return (
    <Page
      title={t("web.entity.materials")}
      subtitle={plant.name}
      footer={
        <CabinButton
          tone="primary"
          icon="plus"
          title={t("mobile.add.material")}
          onPress={() => edit("new")}
        />
      }
    >
      {list.length ? (
        <ListSection>
          {list.map((m) => (
            <View key={m.id} className="px-4">
              <EditRow
                t={t}
                title={(english && m.nameEn) || m.nameMr}
                detail={t(`units.${m.unit}`)}
                amount={formatPaise(m.rate)}
                edit={canEditMaterial(member, m.plantId) ? () => edit(m) : undefined}
              />
            </View>
          ))}
        </ListSection>
      ) : (
        <Notice tone="secondary" text={t("mobile.add.none")} />
      )}
      {editing && (
        <MaterialEditor
          {...props}
          material={editing === "new" ? undefined : editing}
          close={() => edit(undefined)}
        />
      )}
    </Page>
  );
}

function MaterialEditor(props: Props & { plant: Plant; material?: MaterialRow; close: () => void }) {
  const { t, plant, material, close } = props;
  const [nameMr, setNameMr] = useState(material?.nameMr ?? "");
  const [nameEn, setNameEn] = useState(material?.nameEn ?? "");
  const [unit, setUnit] = useState<UnitCode>(material?.unit ?? "brass");
  const [price, setPrice] = useState(material ? rupees(material.rate) : "");
  const id = useRef(material?.id ?? newId()).current;
  const { busy, save, feedback, retry } = useMasterSave(props, close);
  const payload = materialPayload({ nameMr, nameEn, unit, price }, material, plant.id);
  // Only a price or unit change of an existing material can re-price trips still queued on this phone.
  const repricing = !!material && !!payload && ("sell_unit" in payload || "default_rate_paise" in payload);
  const waiting = repricing && pendingCount(props.session.db) > 0;
  return (
    <CabinSheet
      t={t}
      title={material ? material.nameMr : t("mobile.add.material")}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {!retry && (
        <>
          <FormField label={t("web.master.field.name_mr")} value={nameMr} set={setNameMr} max={120} />
          <FormField
            label={`${t("web.master.field.name_en")} · ${t("mobile.add.optional")}`}
            value={nameEn}
            set={setNameEn}
            max={120}
          />
          <CabinText strong>{t("web.master.field.sell_unit")}</CabinText>
          <Segmented
            options={UNIT_CODES.map((id) => ({ id, title: t(`units.${id}`) }))}
            value={unit}
            onChange={(id) => setUnit(id as UnitCode)}
          />
          {material && unit !== material.unit && (
            <Notice tone="warning" text={t("mobile.unitChangeNote", { unit: t(`units.${unit}`) })} />
          )}
          <FormField
            label={`${t("web.master.field.default_rate_paise")} / ${t(`units.${unit}`)}`}
            keyboard="decimal-pad"
            value={price}
            set={setPrice}
            max={12}
          />
        </>
      )}
      {waiting && <Notice tone="warning" text={t("mobile.priceSyncFirst")} />}
      {feedback}
      <CabinButton
        title={t(retry ? "web.retry" : "common.save")}
        tone="primary"
        icon="check"
        height={58}
        loading={busy}
        disabled={!payload || waiting}
        onPress={() => {
          // Queued trips are priced when they reach the server: a new price or unit would re-price them.
          if (payload && !(repricing && pendingCount(props.session.db) > 0))
            void save({
              op_id: newId(),
              action: "upsert",
              entity: "materials",
              entity_id: id,
              base_version: material?.version,
              payload,
            });
        }}
      />
    </CabinSheet>
  );
}

type VehicleRow = {
  id: string;
  version: number;
  reg: string;
  owner: VehicleOwner;
  capacity: number | null;
  tare: number | null;
};
/** Milli-units as typed text: 4500 → "4.5". Display only. */
const milli = (n: number | null) => (n == null ? "" : String(n / 1000));

/**
 * More > Vehicles: every vehicle of the account (they are not per plant), searchable by number, each
 * with Edit (number, ownership, capacity and tare), and New vehicle. Settings holders and operators.
 */
export function VehicleList(props: Props) {
  const { t, session } = props;
  const [editing, edit] = useState<VehicleRow | "new">();
  const [query, setQuery] = useState("");
  if (!canEditVehicle(session.me.membership))
    return (
      <Page title={t("web.entity.vehicles")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const all = session.db.all<VehicleRow>(
    `SELECT id, version, reg_no AS reg, owner_type AS owner, capacity_brass_milli AS capacity, tare_kg AS tare
    FROM vehicles WHERE deleted_at IS NULL ORDER BY reg_no`,
  );
  const typed = normalizeReg(query);
  const list = typed ? all.filter((v) => v.reg.includes(typed)) : all;
  return (
    <Page
      title={t("web.entity.vehicles")}
      footer={
        <CabinButton tone="primary" icon="plus" title={t("mobile.add.vehicle")} onPress={() => edit("new")} />
      }
    >
      {all.length > 0 && <FormField label={t("common.search")} value={query} set={setQuery} caps max={20} />}
      {list.length ? (
        <ListSection>
          {list.map((v) => (
            <View key={v.id} className="px-4">
              <EditRow
                t={t}
                title={formatReg(v.reg)}
                detail={[
                  t(`web.master.option.${v.owner}`),
                  v.capacity ? t("trip.capacity", { n: milli(v.capacity) }) : "",
                  v.tare ? `${t("challan.tare")} ${v.tare} ${t("units.kg")}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                edit={() => edit(v)}
              />
            </View>
          ))}
        </ListSection>
      ) : (
        <Notice tone="secondary" text={t(all.length ? "common.noResults" : "mobile.add.none")} />
      )}
      {editing && (
        <VehicleEditor
          {...props}
          vehicle={editing === "new" ? undefined : editing}
          taken={(reg) => all.some((v) => v.reg === reg && v.id !== (editing === "new" ? "" : editing.id))}
          close={() => edit(undefined)}
        />
      )}
    </Page>
  );
}

const OWNERS: VehicleOwner[] = ["own", "customer", "hired"];

function VehicleEditor(
  props: Props & { vehicle?: VehicleRow; taken: (reg: string) => boolean; close: () => void },
) {
  const { t, vehicle, close } = props;
  const [reg, setReg] = useState(vehicle ? formatReg(vehicle.reg) : "");
  const [owner, setOwner] = useState<VehicleOwner>(vehicle?.owner ?? "own");
  const [capacity, setCapacity] = useState(milli(vehicle?.capacity ?? null));
  const [tare, setTare] = useState(vehicle?.tare == null ? "" : String(vehicle.tare));
  const id = useRef(vehicle?.id ?? newId()).current;
  const { busy, save, feedback, retry } = useMasterSave(props, close);
  const plain = normalizeReg(reg);
  const capacityMilli = capacity.trim() ? decimal(capacity.trim().replace(",", "."), 3) : null;
  const tareKg = tare.trim() ? decimal(tare.trim(), 0) : null;
  const badReg = !!plain && !isValidReg(plain);
  const taken = !!plain && props.taken(plain);
  const badNumber = (!!capacity.trim() && !capacityMilli) || (!!tare.trim() && !tareKg);
  return (
    <CabinSheet
      t={t}
      title={vehicle ? formatReg(vehicle.reg) : t("mobile.add.vehicle")}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {!retry && (
        <>
          <FormField label={t("web.master.field.reg_no")} value={reg} set={setReg} caps max={20} />
          {badReg && <Notice tone="warning" text={t("mobile.add.plateHint")} />}
          {taken && <Notice tone="warning" text={t("mobile.vehicleExists")} />}
          <CabinText strong>{t("web.master.field.owner_type")}</CabinText>
          <Segmented
            options={OWNERS.map((id) => ({ id, title: t(`web.master.option.${id}`) }))}
            value={owner}
            onChange={(id) => setOwner(id as VehicleOwner)}
          />
          <FormField
            label={`${t("web.master.field.capacity_brass_milli")} · ${t("mobile.add.optional")}`}
            keyboard="decimal-pad"
            value={capacity}
            set={setCapacity}
            max={8}
          />
          <FormField
            label={`${t("web.master.field.tare_kg")} · ${t("mobile.add.optional")}`}
            keyboard="number-pad"
            value={tare}
            set={setTare}
            max={6}
          />
        </>
      )}
      {feedback}
      <CabinButton
        title={t(retry ? "web.retry" : "common.save")}
        tone="primary"
        icon="check"
        height={58}
        loading={busy}
        disabled={!plain || badReg || taken || badNumber}
        onPress={() =>
          void save({
            op_id: newId(),
            action: "upsert",
            entity: "vehicles",
            entity_id: id,
            base_version: vehicle?.version,
            // Number and ownership always (the server needs them); capacity and tare only when changed,
            // so an edit from a phone that has not synced yet never rewinds them.
            payload: {
              reg_no: plain,
              owner_type: owner,
              ...(!vehicle || capacityMilli !== vehicle.capacity
                ? { capacity_brass_milli: capacityMilli }
                : {}),
              ...(!vehicle || tareKg !== vehicle.tare ? { tare_kg: tareKg } : {}),
            },
          })
        }
      />
    </CabinSheet>
  );
}
