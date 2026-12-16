import type { SyncOperation } from "@crusherdesk/api-client";
import { formatPaise } from "@crusherdesk/i18n";
import { businessDateIST, can, lookupRate, newId } from "@crusherdesk/shared";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { CabinButton, CabinSheet, CabinText, Icon, palette, type T } from "../components/cabin.tsx";
import { FormField, kit, Notice, Row, Section } from "../components/kit.tsx";
import { phoneNumber } from "../core/activity.ts";
import { rates } from "../core/catalog.ts";
import type { Engine } from "../core/engine.ts";
import type { CabinSession } from "../core/session.ts";
import { decimal, type Plant } from "../core/trip.ts";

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
export function CustomerEditor(props: Props & { initialName?: string; close: () => void }) {
  const { t, session, customer, close } = props;
  const [name, setName] = useState(customer?.name ?? props.initialName ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [address, setAddress] = useState(customer?.address ?? "");
  const { busy, save, feedback, retry } = useMasterSave(props, close);
  const normalized = phoneNumber(phone);
  const invalid = !!phone.trim() && !normalized;
  if (!can(session.me.membership, "settings")) return null;
  return (
    <CabinSheet
      t={t}
      title={t(customer ? "mobile.contact" : "Add customer")}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {!retry && (
        <>
          <FormField label={t("web.master.field.name")} value={name} set={setName} max={120} />
          <FormField
            label={t("web.master.field.phone")}
            keyboard="phone-pad"
            value={phone}
            set={setPhone}
            max={20}
          />
          {invalid && <Notice tone="warning" text={t("web.error.phoneInvalid")} />}
          <FormField label={t("web.master.field.address")} value={address} set={setAddress} max={300} />
        </>
      )}
      {feedback}
      <CabinButton
        title={t(retry ? "web.retry" : "common.save")}
        tone="primary"
        loading={busy}
        disabled={!name.trim() || invalid}
        onPress={() =>
          void save({
            op_id: newId(),
            action: "upsert",
            entity: "parties",
            entity_id: customer?.id ?? newId(),
            base_version: customer?.version,
            payload: {
              name: name.trim(),
              type: "customer",
              phone: normalized,
              address: address.trim() || null,
            },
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
  if (member.hideMoney || !(can(member, "rates.manage") || can(member, "settings"))) return null;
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
                      <CabinText strong>{rate ? formatPaise(rate) : "—"}</CabinText>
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
          exists={records.some(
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
    exists: boolean;
    close: () => void;
  },
) {
  const { t, customer, plant, material, input, set, today, exists, close } = props;
  const { save, feedback, busy, retry } = useMasterSave(props, close);
  const paise = decimal(input, 2);
  return (
    <CabinSheet
      t={t}
      title={material.name}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <Row first title={customer?.name ?? plant.name} detail={today} />
      {exists ? (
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
          {feedback}
          <CabinButton
            tone="primary"
            title={t(retry ? "web.retry" : "mobile.newRate")}
            disabled={!paise}
            loading={busy}
            onPress={() => {
              if (paise)
                void save({
                  op_id: newId(),
                  action: "upsert",
                  entity: "rates",
                  entity_id: newId(),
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
