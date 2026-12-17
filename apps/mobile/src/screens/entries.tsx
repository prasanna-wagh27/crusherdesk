import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { businessDateIST, can, newId, PAY_METHODS, type PayMethod } from "@crusherdesk/shared";
import { trustedNow } from "@crusherdesk/sync";
import { useEffect, useState } from "react";
import { BackHandler, Pressable, StyleSheet, View } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
import {
  BigNumericPad,
  CabinButton,
  CabinSheet,
  CabinText,
  Icon,
  type IconName,
  palette,
  type ToneName,
  tones,
} from "../components/cabin.tsx";
import { RangeField, RangeSheet } from "../components/dates.tsx";
import {
  Choices,
  DateBand,
  FormField,
  IconTile,
  kit,
  Notice,
  Page,
  Row,
  Section,
  Segmented,
  SummaryCard,
} from "../components/kit.tsx";
import { SelectField, SelectionSheet, type SelectOption } from "../components/selection.tsx";
import { byDate, dayLabel } from "../core/dates.ts";
import {
  type BoulderDraft,
  boulderPreview,
  boulderTare,
  boulderTonsPerTrip,
  DEFAULT_TONS_PER_BRASS_MILLI,
  dieselPrefill,
  expenseCategories,
  type FuelDraft,
  fuelLog,
  fuelMachinery,
  fuelVehicles,
  isDieselCategory,
  numberKeyboard,
  operationParties,
  paymentParties,
  photoRequired,
  proofPhoto,
  recentIntake,
  saveBoulder,
  saveCash,
  saveFuel,
  savePass,
  todayFuel,
} from "../core/operations.ts";
import { appendDigit } from "../core/trip.ts";
import { MachineEditor, PartyEditor } from "./masters.tsx";
import { type EntryProps, PhotoButton, useOperation } from "./operations.tsx";

type PartyKind = "customer" | "supplier" | "transporter";
const PARTY_ICON: Record<string, IconName> = { customer: "user", supplier: "package", transporter: "truck" };
const PARTY_TONE: Record<string, ToneName> = { customer: "green", supplier: "amber", transporter: "blue" };
const METHOD_ICON: Record<PayMethod, IconName> = {
  cash: "layers",
  upi: "smartphone",
  cheque: "file-text",
  bank: "home",
};

/** Opens a "new customer / supplier" form from a dropdown and hands the new party back. */
function useNewParty(props: Pick<EntryProps, "t" | "session" | "engine">) {
  const [form, setForm] = useState<{
    types: PartyKind[];
    name: string;
    done: (id: string, name: string) => void;
  }>();
  const open = (types: PartyKind[], name: string, done: (id: string, name: string) => void) =>
    setForm({ types, name, done });
  const sheet = form && (
    <PartyEditor
      t={props.t}
      session={props.session}
      engine={props.engine}
      types={form.types}
      initialName={form.name}
      close={() => setForm(undefined)}
      created={form.done}
    />
  );
  return { open, sheet, active: !!form };
}

// ---------------------------------------------------------------- Cash & expenses

type CashKind = "expense" | "in" | "out" | "handover";
const CASH_LOOK: Record<CashKind | "diesel", { icon: IconName; tone: ToneName }> = {
  expense: { icon: "file-text", tone: "amber" },
  in: { icon: "arrow-down-circle", tone: "green" },
  out: { icon: "arrow-up-circle", tone: "red" },
  handover: { icon: "send", tone: "blue" },
  diesel: { icon: "droplet", tone: "purple" },
};

export function CashScreen({
  t,
  session,
  plant,
  engine,
  photos,
  entry,
  openDiesel,
  onSaved,
}: EntryProps & {
  entry?: "expense" | "in" | "handover";
  openDiesel?: (prefill: Pick<FuelDraft, "amount" | "payMethod">) => void;
}) {
  const member = session.me.membership;
  const actions: CashKind[] = [
    ...(can(member, "expense.create", plant.id) ? ["expense" as const] : []),
    ...(!member.hideMoney &&
    ["owner", "partner"].includes(member.role) &&
    can(member, "payment.in.create", plant.id)
      ? ["in" as const]
      : []),
    ...(!member.hideMoney &&
    ["owner", "partner"].includes(member.role) &&
    can(member, "payment.out.create", plant.id)
      ? ["out" as const]
      : []),
    ...(!member.hideMoney && can(member, "transfer.handover", plant.id) ? ["handover" as const] : []),
  ];
  const diesel = !!openDiesel && can(member, "fuel.create", plant.id);
  const [choice, setChoice] = useState<CashKind | undefined>(entry);
  const [selecting, setSelecting] = useState<"type" | "party" | "category" | "recipient">();
  const kind = choice && actions.includes(choice) ? choice : actions[0];
  const [amount, setAmount] = useState("");
  const [extra, setExtra] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [party, setParty] = useState("");
  const [partyLabel, setPartyLabel] = useState("");
  const [camera, setCamera] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const { busy, notice, setFeedback, run } = useOperation(t);
  const newParty = useNewParty({ t, session, engine });
  const recipients = session.me.plants.find((p) => p.id === plant.id)?.handoverRecipients ?? [];
  const save = () =>
    run(async () => {
      if (!kind) return;
      // "Diesel" is not a plain expense: it opens the Diesel Log.
      if (kind === "expense" && diesel && isDieselCategory(extra)) {
        setExtra("");
        openDiesel?.(dieselPrefill(amount, method));
        return;
      }
      const id = newId();
      const owner = kind === "expense" ? "expense" : "payment";
      const { attachment, dropped } = await proofPhoto(
        kind !== "handover" ? photo : undefined,
        photoRequired(session, plant.id, owner),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: owner, owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveCash(
        session,
        plant.id,
        kind === "expense"
          ? { kind, amount, method, category: extra }
          : kind === "handover"
            ? { kind, amount, note: extra, recipient: party }
            : { kind, amount, method, party },
        new Date(trustedNow(session.db)),
        { id, attachment },
      );
      engine.update();
      void engine.tick();
      onSaved(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
    });
  if (!kind)
    return (
      <Page title={t("cabin.page.cash")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const look = CASH_LOOK[kind];
  const [strong, soft] = tones[look.tone];
  const kinds: SelectOption[] = [
    ...actions.map((key) => ({
      id: key,
      title: t(`mobile.cash.${key}`),
      hint: t(`mobile.cash.${key}Hint`),
      ...CASH_LOOK[key],
    })),
    ...(diesel
      ? [
          {
            id: "diesel",
            title: t("mobile.cash.diesel"),
            hint: t("mobile.cash.dieselHint"),
            ...CASH_LOOK.diesel,
          },
        ]
      : []),
  ];
  const categories = [
    ...new Set([...expenseCategories(session.db, plant.id), ...t("mobile.cash.categories").split(",")]),
  ];
  const parties = kind === "in" || kind === "out" ? paymentParties(session.db, kind, "", 500).rows : [];
  const ready = !!amount && (kind === "expense" ? !!extra.trim() : kind === "handover" ? !!party : !!party);
  return (
    <Page
      title={t("cabin.page.cash")}
      footer={
        <>
          {notice}
          <CabinButton
            tone="primary"
            icon="check"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !ready}
            onPress={save}
          />
        </>
      }
    >
      <SelectField
        label={t("mobile.cabin.type")}
        title={t(`mobile.cash.${kind}`)}
        hint={t(`mobile.cash.${kind}Hint`)}
        icon={look.icon}
        tone={look.tone}
        disabled={kinds.length < 2}
        onPress={() => setSelecting("type")}
      />
      {selecting === "type" && (
        <SelectionSheet
          t={t}
          searchable={false}
          title={t("mobile.cabin.type")}
          current={kind}
          options={kinds}
          close={() => setSelecting(undefined)}
          choose={(key) => {
            setSelecting(undefined);
            if (key === "diesel") {
              openDiesel?.(dieselPrefill(amount, method));
              return;
            }
            if (key === kind) return;
            setChoice(key as CashKind);
            setExtra("");
            setPhoto(undefined);
            setParty("");
            setPartyLabel("");
            setFeedback("");
          }}
        />
      )}
      {kind === "expense" && (
        <SelectField
          label={t("cabin.expenseCategory")}
          title={extra.trim() || t("mobile.cash.category")}
          empty={!extra.trim()}
          icon="tag"
          tone="amber"
          onPress={() => setSelecting("category")}
        />
      )}
      {selecting === "category" && (
        <SelectionSheet
          t={t}
          title={t("cabin.expenseCategory")}
          icon="tag"
          current={categories.find((c) => c.toLowerCase() === extra.trim().toLowerCase())}
          options={categories.map((c) => ({ id: c, title: c, tone: "amber" }))}
          addLabel={t("mobile.cash.newCategory")}
          add={(term) => {
            setExtra(term);
            setSelecting(undefined);
          }}
          close={() => setSelecting(undefined)}
          choose={(c) => {
            setExtra(c);
            setSelecting(undefined);
          }}
        />
      )}
      {(kind === "in" || kind === "out") && (
        <SelectField
          label={t(kind === "in" ? "mobile.cash.from" : "mobile.cash.to")}
          title={party ? partyLabel : t("cabin.chooseParty")}
          empty={!party}
          icon="user"
          tone={look.tone}
          onPress={() => setSelecting("party")}
        />
      )}
      {selecting === "party" && !newParty.active && (
        <SelectionSheet
          t={t}
          title={t(kind === "in" ? "mobile.cash.from" : "mobile.cash.to")}
          placeholder={t("trip.searchCustomer")}
          current={party}
          options={parties.map((p) => ({
            id: p.id,
            title: p.name,
            hint: p.type ? t(`cabin.partyType.${p.type}`) : undefined,
            icon: PARTY_ICON[p.type ?? ""] ?? "user",
            tone: PARTY_TONE[p.type ?? ""] ?? "brand",
          }))}
          add={(term) =>
            newParty.open(kind === "in" ? ["customer"] : ["supplier", "transporter"], term, (id, name) => {
              setParty(id);
              setPartyLabel(name);
              setSelecting(undefined);
            })
          }
          close={() => setSelecting(undefined)}
          choose={(id) => {
            setParty(id);
            setPartyLabel(parties.find((p) => p.id === id)?.name ?? "");
            setSelecting(undefined);
          }}
        />
      )}
      {newParty.sheet}
      {kind === "handover" && (
        <>
          <SelectField
            label={t("web.cash.recipient")}
            title={recipients.find((r) => r.id === party)?.name ?? t("mobile.cash.recipient")}
            empty={!party}
            icon="user-check"
            tone="blue"
            onPress={() => setSelecting("recipient")}
          />
          {selecting === "recipient" && (
            <SelectionSheet
              t={t}
              title={t("web.cash.recipient")}
              icon="user-check"
              current={party}
              options={recipients.map((r) => ({ id: r.id, title: r.name, tone: "blue" }))}
              empty={t("mobile.cash.noRecipient")}
              close={() => setSelecting(undefined)}
              choose={(id) => {
                setParty(id);
                setSelecting(undefined);
              }}
            />
          )}
          <FormField label={t("cabin.handoverNote")} value={extra} set={setExtra} max={300} />
        </>
      )}
      <Section title={t("common.amount")} icon={look.icon} tone={look.tone}>
        <View style={[styles.readout, { backgroundColor: soft, borderColor: strong }]}>
          <CabinText strong style={[styles.amount, { color: amount ? strong : palette.secondary }]}>
            {["₹", amount || "0"].join(" ")}
          </CabinText>
          {!amount && <CabinText style={[styles.small, kit.muted]}>{t("cabin.positiveAmount")}</CabinText>}
        </View>
        <BigNumericPad t={t} decimal onKey={(key) => setAmount((value) => appendDigit(value, key, 2))} />
      </Section>
      {kind !== "handover" && (
        <Section title={t("trip.paidVia")} icon="credit-card" tone="blue">
          <Choices
            t={t}
            columns={2}
            options={PAY_METHODS.map((key) => ({
              id: key,
              title: t(`payment.${key}`),
              icon: METHOD_ICON[key],
            }))}
            value={method}
            onChange={(key) => setMethod(key as PayMethod)}
          />
          <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
        </Section>
      )}
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- Diesel

export function DieselScreen({
  t,
  session,
  plant,
  engine,
  photos,
  prefill,
  onSaved,
}: EntryProps & { prefill?: Pick<FuelDraft, "amount" | "payMethod"> }) {
  const member = session.me.membership;
  const [picking, setPicking] = useState<"target" | "pump">();
  const [log, setLog] = useState(false);
  const [machineForm, setMachineForm] = useState<string>();
  const [target, setTarget] = useState<"truck" | "machine">("truck");
  const [draft, setDraft] = useState<FuelDraft>({ target: "truck", litres: "", ...prefill });
  const [open, setOpen] = useState<"" | "amount" | "more">(prefill?.amount ? "amount" : "");
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const { busy, notice, run } = useOperation(t);
  const newParty = useNewParty({ t, session, engine });
  const update = <K extends keyof FuelDraft>(field: K, value: FuelDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const trucks = fuelVehicles(session.db);
  const picked = trucks.find((v) => v.id === draft.vehicle);
  const machines = fuelMachinery(session.db, plant.id);
  const pumps = operationParties(session.db, "supplier");
  const entries = todayFuel(session, plant.id);
  const litres = entries.filter((e) => !e.cancelled).reduce((n, e) => n + e.litresMilli, 0);
  const manageMachines = can(member, "machinery.manage", plant.id);
  if (!can(member, "fuel.create", plant.id))
    return (
      <Page title={t("cabin.page.diesel")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  if (log) return <DieselLog t={t} session={session} plantId={plant.id} close={() => setLog(false)} />;
  const save = () =>
    run(async () => {
      const id = newId();
      const { attachment, dropped } = await proofPhoto(
        photo,
        photoRequired(session, plant.id, "fuel"),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: "fuel", owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveFuel(session, plant.id, draft, new Date(trustedNow(session.db)), { id, attachment });
      engine.update();
      void engine.tick();
      onSaved(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
    });
  const targetName =
    target === "truck" ? picked?.reg_no || draft.reg : machines.find((m) => m.id === draft.machinery)?.name;
  const pumpName = pumps.find((p) => p.id === draft.pump)?.name;
  return (
    <Page
      title={t("mobile.cabin.fuel")}
      right={<CabinButton ghost icon="list" title={t("mobile.diesel.log")} onPress={() => setLog(true)} />}
      footer={
        <>
          {notice}
          <CabinButton
            testID="cabin-diesel-save"
            tone="primary"
            icon="check"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !draft.litres || !targetName}
            onPress={save}
          />
        </>
      }
    >
      <Pressable accessibilityRole="button" onPress={() => setLog(true)}>
        <SummaryCard
          icon="droplet"
          tone="purple"
          title={t("cabin.diesel.today")}
          lines={[t("mobile.diesel.count", { n: entries.length })]}
          value={`${formatQuantity(litres)} L`}
        />
      </Pressable>
      <Segmented
        options={(["truck", "machine"] as const).map((kind) => ({
          id: kind,
          testID: `cabin-diesel-${kind}`,
          icon: kind === "truck" ? "truck" : "tool",
          title: t(kind === "truck" ? "common.vehicle" : "cabin.diesel.machine"),
        }))}
        value={target}
        onChange={(id) => {
          const kind = id as "truck" | "machine";
          if (kind === target) return;
          setTarget(kind);
          setDraft((old) => ({
            ...old,
            target: kind,
            vehicle: undefined,
            reg: "",
            machinery: undefined,
            odometer: "",
            hours: "",
            meterChanged: false,
          }));
        }}
      />
      <SelectField
        label={t(target === "truck" ? "common.vehicle" : "cabin.diesel.machine")}
        icon={target === "truck" ? "truck" : "tool"}
        tone={target === "truck" ? "brand" : "blue"}
        empty={!targetName}
        title={targetName || t(target === "truck" ? "trip.selectVehicle" : "mobile.cabin.machine")}
        onPress={() => setPicking("target")}
      />
      {picking === "target" && !machineForm && (
        <SelectionSheet
          t={t}
          title={t(target === "truck" ? "trip.selectVehicle" : "mobile.cabin.machine")}
          placeholder={target === "truck" ? t("mobile.cabin.plateSearch") : undefined}
          close={() => setPicking(undefined)}
          plate={target === "truck"}
          icon="tool"
          current={target === "truck" ? draft.vehicle : draft.machinery}
          testID="cabin-diesel-reg"
          empty={target === "machine" ? t("mobile.add.askOffice") : undefined}
          options={
            target === "truck"
              ? trucks.map((v) => ({ id: v.id, title: v.reg_no }))
              : machines.map((m) => ({ id: m.id, title: m.name, tone: "blue" }))
          }
          addLabel={target === "machine" ? t("mobile.add.machine") : undefined}
          add={
            target === "truck"
              ? (reg) => {
                  setDraft((old) => ({ ...old, vehicle: undefined, reg, odometer: "", meterChanged: false }));
                  setPicking(undefined);
                }
              : manageMachines
                ? (name) => setMachineForm(name)
                : undefined
          }
          choose={(id) => {
            setPicking(undefined);
            setDraft((old) =>
              target === "truck"
                ? old.vehicle === id
                  ? old
                  : { ...old, vehicle: id, reg: "", odometer: "", meterChanged: false }
                : old.machinery === id
                  ? old
                  : { ...old, machinery: id, hours: "", meterChanged: false },
            );
          }}
        />
      )}
      {machineForm !== undefined && (
        <MachineEditor
          t={t}
          session={session}
          engine={engine}
          plantId={plant.id}
          initialName={machineForm}
          close={() => setMachineForm(undefined)}
          created={(id) => {
            setPicking(undefined);
            update("machinery", id);
          }}
        />
      )}
      <Section title={t("cabin.diesel.litres")} icon="droplet" tone="purple">
        <View style={kit.pair}>
          <FormField
            testID="cabin-diesel-litres"
            label={t("cabin.diesel.litres")}
            value={draft.litres}
            set={(v) => update("litres", v)}
            max={10}
            keyboard={numberKeyboard(3)}
            big
            style={kit.grow}
          />
          <FormField
            testID="cabin-diesel-meter"
            label={t(target === "truck" ? "cabin.diesel.odometer" : "cabin.diesel.hours")}
            value={(target === "truck" ? draft.odometer : draft.hours) ?? ""}
            set={(v) => update(target === "truck" ? "odometer" : "hours", v)}
            max={10}
            keyboard={numberKeyboard(target === "truck" ? 0 : 1)}
            big
            style={kit.grow}
          />
        </View>
        <CabinButton
          icon={draft.meterChanged ? "check-square" : "square"}
          ghost
          title={t("cabin.diesel.meterChanged")}
          selected={!!draft.meterChanged}
          onPress={() => update("meterChanged", !draft.meterChanged)}
        />
      </Section>
      <View style={kit.pair}>
        <CabinButton
          testID="cabin-diesel-amount-chip"
          icon={open === "amount" ? "minus" : "plus"}
          title={t("cabin.diesel.amount")}
          selected={open === "amount"}
          onPress={() => setOpen(open === "amount" ? "" : "amount")}
          style={kit.grow}
        />
        <CabinButton
          icon={open === "more" ? "minus" : "plus"}
          title={t("cabin.diesel.more")}
          selected={open === "more"}
          onPress={() => setOpen(open === "more" ? "" : "more")}
          style={kit.grow}
        />
      </View>
      {open === "amount" && (
        <Section title={t("cabin.diesel.amount")} icon="credit-card" tone="green">
          <FormField
            testID="cabin-diesel-amount"
            label={t("cabin.diesel.amountPaid")}
            value={draft.amount ?? ""}
            set={(v) => update("amount", v)}
            max={12}
            keyboard={numberKeyboard(2)}
            big
          />
          <Segmented
            options={(["cash", "upi", "credit"] as const).map((method) => ({
              id: method,
              icon: method === "cash" ? "layers" : method === "upi" ? "smartphone" : "clock",
              title: t(`cabin.diesel.pay.${method}`),
            }))}
            value={draft.payMethod ?? "cash"}
            onChange={(id) => update("payMethod", id as "cash" | "upi" | "credit")}
          />
          <SelectField
            label={t("mobile.diesel.pump")}
            icon="map-pin"
            tone="green"
            empty={!pumpName}
            title={pumpName ?? t("mobile.diesel.choosePump")}
            onPress={() => setPicking("pump")}
          />
        </Section>
      )}
      {picking === "pump" && !newParty.active && (
        <SelectionSheet
          t={t}
          title={t("mobile.diesel.pump")}
          icon="map-pin"
          current={draft.pump}
          options={pumps.map((p) => ({ id: p.id, title: p.name, tone: "green" }))}
          addLabel={t("mobile.add.supplier")}
          add={(term) =>
            newParty.open(["supplier"], term, (id) => {
              update("pump", id);
              setPicking(undefined);
            })
          }
          close={() => setPicking(undefined)}
          choose={(id) => {
            update("pump", draft.pump === id ? undefined : id);
            setPicking(undefined);
          }}
        />
      )}
      {newParty.sheet}
      {open === "more" && (
        <Section title={t("cabin.diesel.more")} icon="user" tone="blue">
          <FormField
            label={t("cabin.diesel.driver")}
            value={draft.driver ?? ""}
            set={(v) => update("driver", v)}
            max={80}
          />
          <FormField
            label={t("cabin.diesel.slip")}
            value={draft.slip ?? ""}
            set={(v) => update("slip", v)}
            max={40}
          />
        </Section>
      )}
      <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </Page>
  );
}

/** Diesel entries by day, for a chosen range, trucks or machines or both. */
function DieselLog({
  t,
  session,
  plantId,
  close,
}: Pick<EntryProps, "t" | "session"> & { plantId: string; close: () => void }) {
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [dates, setDates] = useState(false);
  const [filter, setFilter] = useState<"all" | "truck" | "machine">("all");
  useEffect(() => {
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => handler.remove();
  }, [close]);
  const rows = fuelLog(session, plantId, from, to, filter === "all" ? undefined : filter);
  const live = rows.filter((r) => !r.cancelled);
  const total = live.reduce((n, r) => n + r.litresMilli, 0);
  const paid = live.reduce((n, r) => n + (r.amountPaise ?? 0), 0);
  return (
    <Page
      title={t("mobile.diesel.logTitle")}
      right={<CabinButton ghost icon="arrow-left" title={t("common.back")} onPress={close} />}
    >
      <RangeField t={t} today={today} from={from} to={to} onPress={() => setDates(true)} />
      {dates && (
        <RangeSheet
          t={t}
          today={today}
          from={from}
          to={to}
          close={() => setDates(false)}
          pick={(f, e) => {
            setFrom(f);
            setTo(e);
            setDates(false);
          }}
        />
      )}
      <Segmented
        options={[
          { id: "all", title: t("common.all"), icon: "grid" },
          { id: "truck", title: t("mobile.diesel.trucks"), icon: "truck" },
          { id: "machine", title: t("mobile.diesel.machines"), icon: "tool" },
        ]}
        value={filter}
        onChange={(id) => setFilter(id as typeof filter)}
      />
      <SummaryCard
        icon="droplet"
        tone="purple"
        title={t("mobile.diesel.total")}
        lines={[
          t("mobile.diesel.count", { n: live.length }),
          paid && !session.me.membership.hideMoney ? formatPaise(paid) : "",
        ]}
        value={`${formatQuantity(total)} L`}
      />
      {!rows.length && (
        <View style={styles.emptyBox}>
          <IconTile icon="droplet" tone="purple" size={52} />
          <CabinText strong style={kit.center}>
            {t("mobile.diesel.none")}
          </CabinText>
        </View>
      )}
      {byDate(rows, (r) => r.date).map((group) => (
        <View key={group.date} style={styles.group}>
          <DateBand
            title={dayLabel(group.date, today, t)}
            right={`${formatQuantity(
              group.rows.filter((r) => !r.cancelled).reduce((n, r) => n + r.litresMilli, 0),
            )} L`}
          />
          <Section>
            {group.rows.map((e, i) => (
              <View key={e.id} style={[styles.logRow, i > 0 && styles.rowLine]}>
                <IconTile icon={e.machine ? "tool" : "truck"} tone={e.machine ? "blue" : "brand"} size={38} />
                <View style={kit.grow}>
                  <CabinText strong numberOfLines={1} style={e.cancelled && styles.struck}>
                    {e.name || "—"}
                  </CabinText>
                  <CabinText style={styles.detail} numberOfLines={2}>
                    {[
                      e.odometer !== null
                        ? `${e.odometer} km`
                        : e.hoursTenth !== null
                          ? `${e.hoursTenth / 10} h`
                          : "",
                      e.amountPaise === null ? "" : formatPaise(e.amountPaise),
                      e.payMethod ? t(`cabin.diesel.pay.${e.payMethod}`) : "",
                      e.cancelled ? t("web.boulder.status.cancelled") : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </CabinText>
                </View>
                <View style={styles.litres}>
                  <CabinText strong style={[styles.litresText, e.cancelled && styles.struck]}>
                    {[formatQuantity(e.litresMilli), "L"].join(" ")}
                  </CabinText>
                </View>
              </View>
            ))}
          </Section>
        </View>
      ))}
    </Page>
  );
}

// ---------------------------------------------------------------- Boulder & DigiTP

const BASES = [
  { id: "per_ton", icon: "bar-chart-2", title: "mobile.boulder.byTon" },
  { id: "per_brass", icon: "box", title: "mobile.boulder.byBrass" },
  { id: "per_trip", icon: "truck", title: "mobile.boulder.byTrip" },
] as const;
type Basis = (typeof BASES)[number]["id"];

export function BoulderScreen({ t, session, plant, engine, photos, onSaved }: EntryProps) {
  const basisKey = `cabin.boulderBasis:${plant.id}`;
  const savedBasis = session.db.state(basisKey);
  const [history, showHistory] = useState(false);
  const [picking, setPicking] = useState<"vehicle" | "supplier" | "transporter">();
  const [draft, setDraft] = useState<BoulderDraft>({
    reg: "",
    supplier: "",
    mode: BASES.some((b) => b.id === savedBasis) ? (savedBasis as Basis) : "per_ton",
    bulk: false,
    trips: "",
    tons: "",
    brass: "",
    rate: "",
    gross: "",
    tare: "",
    transporter: "",
    transport: "",
  });
  const [open, setOpen] = useState<"" | "weigh" | "transport">("");
  const [typeTons, setTypeTons] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const [activeMode, setMode] = useState<"intake" | "qr">("intake");
  const boulder = plant.boulderIntake === true && can(session.me.membership, "boulder.create", plant.id);
  const loads = history && boulder ? recentIntake(session, plant.id) : [];
  const digiTp = plant.royaltyMode === "per_trip" && can(session.me.membership, "trip.create", plant.id);
  const mode = !boulder ? "qr" : !digiTp ? "intake" : activeMode;
  const [raw, setRaw] = useState("");
  const [kind, setKind] = useState<"tp" | "zrtp">("tp");
  const [scan, setScan] = useState<{ id: string; job: string } | undefined>(
    () => JSON.parse(session.db.state(`cabin.digitp:${plant.id}`) || "null") ?? undefined,
  );
  const [readApplied, setReadApplied] = useState(false);
  const scanState = scan ? engine.mediaState(scan.job) : undefined;
  const suggested =
    scan && (scanState === "done" || scanState === "unclear") ? engine.passFields(scan.job) : undefined;
  const [passCamera, setPassCamera] = useState(false);
  const [pass, setPass] = useState("");
  const [brass, setBrass] = useState("");
  const [camera, setCamera] = useState(false);
  const { busy, notice, run } = useOperation(t);
  const newParty = useNewParty({ t, session, engine });
  const update = <K extends keyof BoulderDraft>(field: K, value: BoulderDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const suppliers = operationParties(session.db, "supplier");
  const transporters = operationParties(session.db, "transporter");
  const hideMoney = session.me.membership.hideMoney;
  const perBrass = plant.boulderTonsPerBrassMilli ?? DEFAULT_TONS_PER_BRASS_MILLI;
  const tare = draft.tare || (boulderTare(session.db, draft.reg)?.toString() ?? "");
  const truckTons = boulderTonsPerTrip(session.db, draft.reg);
  const basis = draft.mode as Basis;
  const weighing = open === "weigh" && basis === "per_ton" && !draft.bulk;
  const preview = boulderPreview(
    { ...draft, weighed: weighing, tons: basis === "per_trip" && !typeTons ? "" : draft.tons },
    perBrass,
    tare ? Number(tare) : null,
  );
  const ownQuarry = !draft.supplier;
  const supplierName = suppliers.find((p) => p.id === draft.supplier)?.name;
  const transporterName = transporters.find((p) => p.id === draft.transporter)?.name;
  if (!boulder && !digiTp)
    return (
      <Page title={t("cabin.page.royalty")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const setBasis = (id: Basis) => {
    session.db.setState(basisKey, id);
    setOpen((old) => (old === "weigh" ? "" : old));
    setTypeTons(false);
    setDraft((old) => ({ ...old, mode: id, tons: "", brass: "", gross: "", tare: "", rate: "" }));
  };
  const saveIntake = () =>
    run(async () => {
      const id = newId();
      const { attachment, dropped } = await proofPhoto(
        photo,
        photoRequired(session, plant.id, "boulder"),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: "boulder", owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveBoulder(
        session,
        plant.id,
        {
          ...draft,
          tare,
          weighed: weighing,
          gross: weighing ? draft.gross : "",
          tons: weighing || (basis === "per_trip" && !typeTons) ? "" : draft.tons,
          rate: ownQuarry ? "" : draft.rate,
        },
        new Date(trustedNow(session.db)),
        { id, attachment },
      );
      engine.update();
      void engine.tick();
      onSaved(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"), draft.bulk ? undefined : id);
    });
  const savePassEntry = () =>
    run(() => {
      savePass(session, plant.id, raw, pass, brass, new Date(trustedNow(session.db)), {
        id: scan?.id,
        type: kind,
        fromOcr: readApplied,
      });
      session.db.setState(`cabin.digitp:${plant.id}`, "");
      engine.update();
      void engine.tick();
      onSaved(t("cabin.recordSaved"));
    });
  const qtyText = (p: NonNullable<typeof preview>) =>
    [
      p.loads > 1 ? t("common.trips", { n: p.loads }) : "",
      p.brassMilli !== null ? `${formatQuantity(p.brassMilli)} ${t("units.brass")}` : "",
      p.tonsMilli !== null
        ? `${p.brassMilli !== null ? "≈ " : ""}${formatQuantity(p.tonsMilli)} ${t("cabin.ton")}`
        : truckTons !== null
          ? `≈ ${formatQuantity(truckTons * p.loads)} ${t("cabin.ton")}`
          : t("mobile.boulder.tonsLater"),
    ]
      .filter(Boolean)
      .join(" · ");
  const rateLabel =
    basis === "per_ton"
      ? "cabin.boulder.ratePerTon"
      : basis === "per_brass"
        ? "mobile.boulder.ratePerBrass"
        : "cabin.boulder.ratePerTrip";
  return (
    <Page
      title={t(mode === "intake" ? "cabin.boulderIntake" : "cabin.digiQr")}
      right={
        mode === "intake" ? (
          <CabinButton
            ghost
            icon="clock"
            title={t("mobile.cabin.recent")}
            onPress={() => showHistory(true)}
          />
        ) : undefined
      }
      footer={
        <>
          {notice}
          {mode === "intake" ? (
            <CabinButton
              tone="primary"
              icon="check"
              height={60}
              title={t("cabin.save")}
              disabled={busy || !draft.reg || !preview}
              onPress={saveIntake}
            />
          ) : (
            <CabinButton
              tone="primary"
              icon="check"
              height={60}
              title={t("cabin.save")}
              disabled={busy || !pass || !brass}
              onPress={savePassEntry}
            />
          )}
        </>
      }
    >
      {history && boulder && (
        <CabinSheet title={t("mobile.cabin.recent")} t={t} onClose={() => showHistory(false)}>
          {!loads.length && <CabinText>{t("web.ops.noMatches")}</CabinText>}
          {byDate(loads, (l) =>
            l.stamp && Number.isFinite(Date.parse(l.stamp)) ? businessDateIST(new Date(l.stamp)) : "",
          ).map((group) => (
            <View key={group.date || "unknown"} style={styles.group}>
              {!!group.date && (
                <DateBand
                  title={dayLabel(group.date, businessDateIST(new Date()), t)}
                  right={t("common.trips", { n: group.rows.length })}
                />
              )}
              {group.rows.map((load, i) => (
                <Row
                  key={load.id}
                  first={i === 0}
                  title={
                    <View style={styles.plateLine}>
                      <View style={styles.plate}>
                        <CabinText strong style={styles.plateText}>
                          {load.reg || "—"}
                        </CabinText>
                      </View>
                      {!!load.entry && <CabinText style={styles.detail}>{load.entry}</CabinText>}
                    </View>
                  }
                  detail={[
                    load.gross != null && load.tare != null ? `${load.gross} − ${load.tare} kg` : "",
                    load.status === "cancelled"
                      ? t("web.boulder.status.cancelled")
                      : load.status === "pending"
                        ? t("mobile.cabin.pending")
                        : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  right={
                    load.tons != null ? (
                      <CabinText strong style={{ color: palette.brand }}>
                        {[formatQuantity(load.tons), t("cabin.ton")].join(" ")}
                      </CabinText>
                    ) : undefined
                  }
                />
              ))}
            </View>
          ))}
        </CabinSheet>
      )}
      {digiTp && boulder && (
        <Segmented
          options={[
            { id: "intake", title: t("cabin.boulderIntake"), icon: "download", disabled: !boulder },
            { id: "qr", title: t("cabin.digiQr"), icon: "maximize" },
          ]}
          value={mode}
          onChange={(id) => setMode(id as "intake" | "qr")}
        />
      )}
      {mode === "intake" ? (
        <>
          <SelectField
            label={t("trip.vehicle")}
            icon="truck"
            empty={!draft.reg}
            title={draft.reg || t("trip.selectVehicle")}
            hint={
              truckTons !== null
                ? t("mobile.boulder.truckTons", { tons: formatQuantity(truckTons) })
                : undefined
            }
            onPress={() => setPicking("vehicle")}
          />
          {picking === "vehicle" && (
            <SelectionSheet
              title={t("trip.selectVehicle")}
              t={t}
              plate
              placeholder={t("mobile.cabin.plateSearch")}
              options={fuelVehicles(session.db).map((v) => ({ id: v.reg_no, title: v.reg_no }))}
              close={() => setPicking(undefined)}
              current={draft.reg}
              add={(reg) => {
                setDraft((old) => (reg === old.reg ? old : { ...old, reg, tare: "", gross: "" }));
                setPicking(undefined);
              }}
              choose={(reg) => {
                setDraft((old) => (reg === old.reg ? old : { ...old, reg, tare: "", gross: "" }));
                setPicking(undefined);
              }}
            />
          )}
          <SelectField
            label={t("web.master.field.supplier_id")}
            icon={ownQuarry ? "home" : "package"}
            tone={ownQuarry ? "green" : "amber"}
            title={supplierName ?? t("cabin.ownQuarry")}
            onPress={() => setPicking("supplier")}
          />
          {picking === "supplier" && !newParty.active && (
            <SelectionSheet
              t={t}
              title={t("web.master.field.supplier_id")}
              current={draft.supplier}
              options={[
                {
                  id: "",
                  title: t("cabin.ownQuarry"),
                  hint: t("mobile.boulder.ownHint"),
                  icon: "home",
                  tone: "green",
                },
                ...suppliers.map((p) => ({
                  id: p.id,
                  title: p.name,
                  icon: "package" as const,
                  tone: "amber" as const,
                })),
              ]}
              addLabel={t("mobile.add.supplier")}
              add={(term) =>
                newParty.open(["supplier"], term, (id) => {
                  update("supplier", id);
                  setPicking(undefined);
                })
              }
              close={() => setPicking(undefined)}
              choose={(id) => {
                setDraft((old) => ({ ...old, supplier: id, rate: id ? old.rate : "" }));
                setPicking(undefined);
              }}
            />
          )}
          <Section title={t("mobile.boulder.basis")} icon="sliders" tone="blue">
            <Segmented
              options={BASES.map((b) => ({ id: b.id, icon: b.icon, title: t(b.title) }))}
              value={basis}
              onChange={(id) => setBasis(id as Basis)}
            />
            <CabinButton
              icon={draft.bulk ? "check-square" : "square"}
              ghost
              selected={draft.bulk}
              title={t("mobile.boulder.many")}
              onPress={() => {
                setOpen((old) => (old === "weigh" ? "" : old));
                setDraft((old) => ({ ...old, bulk: !old.bulk, trips: "", gross: "" }));
              }}
            />
            {draft.bulk && (
              <FormField
                label={t("cabin.tripQuantity")}
                value={draft.trips}
                set={(v) => update("trips", v)}
                max={3}
                keyboard={numberKeyboard(0)}
                big
              />
            )}
          </Section>
          <Section
            title={t(draft.bulk ? "mobile.boulder.qtyEach" : "mobile.boulder.qty")}
            icon="package"
            tone="amber"
          >
            {basis === "per_ton" && !weighing && (
              <FormField
                label={t("cabin.ton")}
                value={draft.tons}
                set={(v) => update("tons", v)}
                max={10}
                keyboard={numberKeyboard(3)}
                big
              />
            )}
            {weighing && (
              <>
                <View style={kit.pair}>
                  <FormField
                    label={t("cabin.boulder.gross")}
                    value={draft.gross ?? ""}
                    set={(v) => update("gross", v)}
                    max={7}
                    keyboard={numberKeyboard(0)}
                    big
                    style={kit.grow}
                  />
                  <FormField
                    label={t("cabin.boulder.tare")}
                    value={tare}
                    set={(v) => update("tare", v)}
                    max={7}
                    keyboard={numberKeyboard(0)}
                    big
                    style={kit.grow}
                  />
                </View>
                {preview?.tonsMilli != null && (
                  <View style={[styles.note, styles.noteGreen]}>
                    <Icon name="check-circle" color={palette.green} size={20} />
                    <CabinText strong style={{ color: palette.green }}>
                      {[`${t("cabin.boulder.net")}:`, formatQuantity(preview.tonsMilli), t("cabin.ton")].join(
                        " ",
                      )}
                    </CabinText>
                  </View>
                )}
              </>
            )}
            {basis === "per_ton" && !draft.bulk && (
              <CabinButton
                icon={weighing ? "x" : "maximize-2"}
                title={t(weighing ? "mobile.boulder.typeTons" : "cabin.boulder.weighed")}
                onPress={() => {
                  setOpen((old) => (old === "weigh" ? "" : "weigh"));
                  setDraft((old) => ({ ...old, gross: "", tare: "", tons: "" }));
                }}
              />
            )}
            {basis === "per_brass" && (
              <>
                <FormField
                  label={t("units.brass")}
                  value={draft.brass ?? ""}
                  set={(v) => update("brass", v)}
                  max={8}
                  keyboard={numberKeyboard(3)}
                  big
                />
                <View style={[styles.note, styles.noteBlue]}>
                  <Icon name="info" color={palette.blue} size={20} />
                  <CabinText style={{ color: palette.blue, flex: 1 }}>
                    {t("mobile.boulder.brassRule", { tons: formatQuantity(perBrass) })}
                  </CabinText>
                </View>
              </>
            )}
            {basis === "per_trip" && (
              <>
                <View style={[styles.note, truckTons !== null ? styles.noteGreen : styles.noteAmber]}>
                  <Icon
                    name={truckTons !== null ? "check-circle" : "info"}
                    color={truckTons !== null ? palette.green : palette.amber}
                    size={20}
                  />
                  <CabinText style={{ color: truckTons !== null ? palette.green : palette.amber, flex: 1 }}>
                    {truckTons !== null
                      ? t("mobile.boulder.truckTons", { tons: formatQuantity(truckTons) })
                      : t("mobile.boulder.tonsUnknown")}
                  </CabinText>
                </View>
                {typeTons ? (
                  <FormField
                    label={`${t("cabin.ton")} · ${t("mobile.add.optional")}`}
                    value={draft.tons}
                    set={(v) => update("tons", v)}
                    max={10}
                    keyboard={numberKeyboard(3)}
                    big
                  />
                ) : (
                  <CabinButton
                    icon="edit-2"
                    ghost
                    title={t("mobile.boulder.addTons")}
                    onPress={() => setTypeTons(true)}
                  />
                )}
              </>
            )}
          </Section>
          {!ownQuarry && (
            <Section title={t("cabin.rate")} icon="tag" tone="green">
              {!hideMoney ? (
                <FormField
                  label={t(rateLabel)}
                  value={draft.rate}
                  set={(v) => update("rate", v)}
                  max={12}
                  keyboard={numberKeyboard(2)}
                  big
                />
              ) : (
                <CabinText style={kit.muted}>{t("cabin.boulder.priceLater")}</CabinText>
              )}
            </Section>
          )}
          {ownQuarry && (
            <View style={[styles.note, styles.noteGreen]}>
              <Icon name="home" color={palette.green} size={20} />
              <CabinText style={{ color: palette.green, flex: 1 }}>{t("mobile.boulder.ownHint")}</CabinText>
            </View>
          )}
          <CabinButton
            icon={open === "transport" ? "minus" : "plus"}
            title={t("cabin.boulder.transport")}
            selected={open === "transport"}
            onPress={() => setOpen((old) => (old === "transport" ? "" : "transport"))}
          />
          {open === "transport" && (
            <Section title={t("cabin.boulder.transporter")} icon="truck" tone="blue">
              <SelectField
                label={t("cabin.boulder.transporter")}
                icon="truck"
                tone="blue"
                title={transporterName ?? t("cabin.boulder.sameAsSupplier")}
                onPress={() => setPicking("transporter")}
              />
              {!hideMoney && (
                <FormField
                  label={t(draft.bulk ? "cabin.boulder.transportEach" : "cabin.boulder.transportAmount")}
                  value={draft.transport ?? ""}
                  set={(v) => update("transport", v)}
                  max={12}
                  keyboard={numberKeyboard(2)}
                />
              )}
            </Section>
          )}
          {picking === "transporter" && !newParty.active && (
            <SelectionSheet
              t={t}
              title={t("cabin.boulder.transporter")}
              current={draft.transporter}
              options={[
                { id: "", title: t("cabin.boulder.sameAsSupplier"), icon: "package", tone: "amber" },
                ...transporters.map((p) => ({
                  id: p.id,
                  title: p.name,
                  icon: "truck" as const,
                  tone: "blue" as const,
                })),
              ]}
              addLabel={t("mobile.add.transporter")}
              add={(term) =>
                newParty.open(["transporter"], term, (id) => {
                  update("transporter", id);
                  setPicking(undefined);
                })
              }
              close={() => setPicking(undefined)}
              choose={(id) => {
                update("transporter", id);
                setPicking(undefined);
              }}
            />
          )}
          {newParty.sheet}
          <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
          {!!draft.reg && preview && (
            <SummaryCard
              icon="download"
              title={t("mobile.boulder.summary")}
              lines={[`${draft.reg} · ${supplierName ?? t("cabin.ownQuarry")}`, qtyText(preview)]}
              value={
                !ownQuarry && !hideMoney && preview.amountPaise !== null
                  ? formatPaise(preview.amountPaise)
                  : undefined
              }
            />
          )}
        </>
      ) : (
        <>
          <Section title={t("trip.scanPass")} icon="maximize" tone="blue">
            <View style={kit.pair}>
              <CabinButton
                icon={raw ? "check-circle" : "maximize"}
                title={raw ? t("cabin.qrCaptured") : t("cabin.scanQr")}
                selected={!!raw}
                onPress={() => setCamera(true)}
                style={kit.grow}
              />
              <CabinButton
                icon="camera"
                title={t("cabin.passPhoto")}
                lines={2}
                onPress={() => setPassCamera(true)}
                style={kit.grow}
              />
            </View>
            {suggested && !readApplied && (
              <CabinButton
                tone="primary"
                icon="check"
                title={t("cabin.usePassRead")}
                onPress={() => {
                  if (suggested.pass_no) setPass(suggested.pass_no);
                  if (typeof suggested.brass === "number") setBrass(String(suggested.brass));
                  const suggestedType = suggested.pass_type?.toLowerCase();
                  if (suggestedType === "tp" || suggestedType === "zrtp") setKind(suggestedType);
                  setReadApplied(true);
                }}
              />
            )}
            {scanState && !suggested && (
              <Notice
                tone={scanState === "failed" || scanState === "unclear" ? "warning" : "secondary"}
                text={t(
                  scanState === "failed" || scanState === "unclear" ? "cabin.passFields" : "web.working",
                )}
              />
            )}
          </Section>
          <Section title={t("trip.passNo")} icon="file-text" tone="amber">
            <Segmented
              options={(["tp", "zrtp"] as const).map((type) => ({ id: type, title: type.toUpperCase() }))}
              value={kind}
              onChange={(id) => setKind(id as "tp" | "zrtp")}
            />
            <FormField label={t("cabin.passNumber")} value={pass} set={setPass} max={40} caps />
            <FormField
              label={t("units.brass")}
              value={brass}
              set={setBrass}
              max={10}
              keyboard={numberKeyboard(3)}
              big
            />
          </Section>
        </>
      )}
      {passCamera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setPassCamera(false)}
          result={(image) =>
            run(async () => {
              setScan(await engine.scanPass(plant.id, image));
              setReadApplied(false);
            })
          }
        />
      )}
      {camera && (
        <CabinCamera
          t={t}
          mode={mode === "intake" ? "photo" : "qr"}
          device={session.device.id}
          close={() => setCamera(false)}
          result={mode === "intake" ? setPhoto : setRaw}
        />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  readout: {
    minHeight: 76,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  amount: { fontSize: 36, lineHeight: 46 },
  small: { fontSize: 13, textAlign: "center" },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  noteGreen: { backgroundColor: palette.greenSoft },
  noteBlue: { backgroundColor: palette.blueSoft },
  noteAmber: { backgroundColor: palette.amberSoft },
  group: { gap: 8 },
  logRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingVertical: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: palette.border },
  detail: { fontSize: 14, color: palette.secondary },
  litres: {
    minWidth: 72,
    alignItems: "center",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: palette.purpleSoft,
  },
  litresText: { color: palette.purple, fontSize: 16 },
  struck: { textDecorationLine: "line-through", color: palette.secondary },
  emptyBox: { alignItems: "center", gap: 12, paddingVertical: 28 },
  plateLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  plate: {
    borderWidth: 2,
    borderColor: "#1A1A1A",
    backgroundColor: "#FFD84D",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  plateText: { fontSize: 15, color: "#1A1A1A", letterSpacing: 0.5 },
});
