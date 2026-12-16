import { formatIST, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, can, newId, PAY_METHODS, type PayMethod } from "@crusherdesk/shared";
import { readLocalRow, trustedNow } from "@crusherdesk/sync";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
import { shareCustomerPdf } from "../adapters/platform.android.ts";
import {
  BigNumericPad,
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  Loading,
  palette,
  type T,
} from "../components/cabin.tsx";
import {
  Badge,
  Choices,
  FormField,
  kit,
  Notice,
  type NoticeTone,
  Page,
  Row,
  Section,
  Segmented,
  Stat,
  StatGrid,
} from "../components/kit.tsx";
import type { Engine } from "../core/engine.ts";
import {
  type BoulderDraft,
  boulderBatch,
  boulderTare,
  cabinEditItems,
  canEndTrip,
  customerPdf,
  dieselPrefill,
  editCabinTrip,
  endedTrip,
  endTrip,
  expenseCategories,
  type FuelDraft,
  findUnsigned,
  fuelMachinery,
  fuelVehicles,
  isDieselCategory,
  type lookupUnsigned,
  netToday,
  numberKeyboard,
  operationMessage,
  operationParties,
  ownerDashboard,
  ownerSections,
  paymentParties,
  photoRequired,
  proofPhoto,
  resetOperator,
  saveBoulder,
  saveCash,
  saveFuel,
  savePass,
  statementPresets,
  statementRange,
  todayFuel,
  todayTrips,
  tripCounts,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import { appendDigit, type Plant, type Receipt } from "../core/trip.ts";

interface Props {
  t: T;
  session: CabinSession;
  plant: Plant;
  engine: Engine;
}

function useOperation(t: T) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: NoticeTone }>({ text: "", tone: "success" });
  const setFeedback = (text: string, tone: NoticeTone = "success") => setMessage({ text, tone });
  function run(action: () => void | Promise<void>) {
    if (running.current) return;
    running.current = true;
    setFeedback("");
    setBusy(true);
    void Promise.resolve()
      .then(action)
      .catch((error: unknown) => setFeedback(t(operationMessage(error)), "danger"))
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }
  const notice = <Notice text={message.text} tone={message.tone} />;
  return { busy, feedback: message.text, notice, setFeedback, run };
}

/** "Add photo" / "Retake" with a tick once a photo is taken. */
function PhotoButton({
  t,
  photo,
  disabled,
  onPress,
}: {
  t: T;
  photo: string | undefined;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <CabinButton
      title={photo ? `✓ ${t("trip.photoAdded")} · ${t("trip.retake")}` : `📷 ${t("trip.addPhoto")}`}
      disabled={disabled}
      onPress={onPress}
    />
  );
}

function tripStatus(status: unknown): { key: string; tone: "success" | "warning" | "danger" | "secondary" } {
  if (status === "cancelled") return { key: "cabin.cancelledTrip", tone: "secondary" };
  if (status === "rejected") return { key: "cabin.loadReturned", tone: "danger" };
  if (status === "entered") return { key: "cabin.notPrinted", tone: "warning" };
  return { key: "cabin.printed", tone: "success" };
}

export function TodayScreen({
  t,
  session,
  plant,
  engine,
  onPrint,
  printing,
}: Props & { onPrint: (r: Receipt) => void; printing: boolean }) {
  const entries = todayTrips(session.db, plant.id);
  const [menu, setMenu] = useState<string>();
  const [target, setTarget] = useState<{ id: string; kind: "cancel" | "reject" }>();
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<string>();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const editItems = editing ? cabinEditItems(session.db, editing) : [];
  const { busy, notice, run } = useOperation(t);
  const { live, unprinted } = tripCounts(entries);
  function open(id: string, kind: "cancel" | "reject") {
    setMenu(undefined);
    setReason("");
    setTarget({ id, kind });
  }
  return (
    <Page
      title={t("cabin.page.today")}
      subtitle={[
        t("common.trips", { n: live }),
        unprinted > 0 ? `${t("cabin.notPrinted")}: ${unprinted}` : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {entries.length === 0 && (
        <Section>
          <CabinText style={kit.muted}>{t("cabin.noTripsToday")}</CabinText>
        </Section>
      )}
      {entries.map(({ id, row, receipt, mismatch }) => {
        const ref = row.challanNo ?? receipt?.slip.challanNo;
        const detail = [row.vehicleReg, row.partyName].filter(Boolean).join(" · ");
        const status = tripStatus(row.status);
        const items = (receipt?.slip.items ?? []).map((item) =>
          [item.materialName, `${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}`].join(" · "),
        );
        const ended = endedTrip(row.status);
        // A slip printed before a quantity change uploads would show the old figures, so it waits, and says why.
        const editWaiting =
          !ended &&
          session.db.one(
            "SELECT op_id FROM outbox WHERE entity = 'trips' AND entity_id = ? AND json_type(payload, '$.cabin_edit') IS NOT NULL",
            id,
          ) !== undefined;
        const canPrint = Boolean(receipt?.slip.challanNo && !ended && !editWaiting);
        return (
          <CabinCard key={id} style={[styles.trip, ended && styles.ended]}>
            <View style={styles.tripHead}>
              <View style={styles.flex}>
                {typeof ref === "string" ? (
                  <CabinText strong style={styles.challan}>
                    {ref}
                  </CabinText>
                ) : (
                  <Badge title={t("cabin.numberPending")} tone="secondary" />
                )}
              </View>
              <Badge title={t(status.key)} tone={status.tone} />
            </View>
            {!!detail && (
              <CabinText strong numberOfLines={1} style={styles.detail}>
                {detail}
              </CabinText>
            )}
            {items.map((line) => (
              <CabinText key={line} numberOfLines={1} style={kit.muted}>
                {line}
              </CabinText>
            ))}
            {mismatch && <Notice tone="warning" text={t("cabin.ocrMismatch")} />}
            {editWaiting && receipt && <Notice tone="secondary" text={t("cabin.printAfterEdit")} />}
            {(canPrint || canEndTrip(session, row)) && (
              <View style={kit.pair}>
                {canPrint && receipt && (
                  <CabinButton
                    tone={receipt.status === "entered" ? "primary" : "secondary"}
                    disabled={printing}
                    title={t(receipt.status === "entered" ? "cabin.retryPrint" : "cabin.reprint")}
                    onPress={() => onPrint(receipt)}
                    style={kit.grow}
                  />
                )}
                {canEndTrip(session, row) && (
                  <CabinButton
                    title={`⋯ ${t("nav.more")}`}
                    label={`${t("nav.more")} ${typeof ref === "string" ? ref : ""}`}
                    onPress={() => setMenu(id)}
                    style={canPrint ? styles.more : kit.grow}
                  />
                )}
              </View>
            )}
          </CabinCard>
        );
      })}
      {menu && (
        <CabinSheet t={t} title={t("nav.more")} onClose={() => setMenu(undefined)}>
          {cabinEditItems(session.db, menu).length > 0 && (
            <CabinButton
              title={t("web.work.edit")}
              onPress={() => {
                setQuantities({});
                setEditing(menu);
                setMenu(undefined);
              }}
            />
          )}
          <CabinButton title={t("cabin.cancelTrip")} onPress={() => open(menu, "cancel")} />
          {plant.rejectedLoadTracking && (
            <CabinButton title={t("cabin.returnLoad")} onPress={() => open(menu, "reject")} />
          )}
        </CabinSheet>
      )}
      {editing && (
        <CabinSheet t={t} title={t("web.work.edit")} onClose={() => setEditing(undefined)}>
          {editItems.map((line) => (
            <FormField
              key={line.id}
              label={`${line.name} · ${t(`units.${line.unit}`)}`}
              value={quantities[line.id] ?? String(line.quantity / 1000)}
              set={(value) => setQuantities((current) => ({ ...current, [line.id]: value }))}
              keyboard={numberKeyboard(3)}
              big
            />
          ))}
          {notice}
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy}
            onPress={() =>
              run(() => {
                editCabinTrip(session, editing, quantities);
                setEditing(undefined);
                engine.update();
                void engine.tick();
              })
            }
          />
        </CabinSheet>
      )}
      {target && (
        <CabinSheet
          t={t}
          title={t(target.kind === "cancel" ? "cabin.cancelTrip" : "cabin.returnLoad")}
          onClose={() => {
            if (!busy) setTarget(undefined);
          }}
        >
          <FormField label={t("cabin.reason")} value={reason} set={setReason} />
          {notice}
          <CabinButton
            tone="danger"
            title={t("cabin.confirm")}
            disabled={busy || !reason.trim()}
            onPress={() =>
              run(async () => {
                await endTrip(session, target.id, target.kind, reason);
                setTarget(undefined);
                engine.update();
                void engine.tick();
              })
            }
          />
        </CabinSheet>
      )}
    </Page>
  );
}

export function SignScreen({ t, session, engine, photos }: Omit<Props, "plant"> & { photos: boolean }) {
  const [number, setNumber] = useState("");
  const [trip, setTrip] = useState<Awaited<ReturnType<typeof lookupUnsigned>>>();
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const [job, setJob] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  const canSign = session.me.membership.plantIds.some((id) => can(session.me.membership, "trip.sign", id));
  const state = job ? engine.mediaState(job) : undefined;
  const vehicle = trip ? [trip.vehicle_reg, trip.party_name, trip.business_date].join(" · ") : "";
  return (
    <Page title={t("cabin.page.sign")}>
      {!canSign ? (
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      ) : (
        <>
          <Section>
            <FormField
              testID="cabin-challan-lookup"
              label={t("cabin.lookupNumber")}
              value={number}
              set={(text) => {
                setNumber(text);
                setTrip(undefined);
                setPhoto(undefined);
                setJob(undefined);
              }}
              max={20}
              caps
              big
            />
            <CabinButton
              title={t("cabin.findSlip")}
              disabled={busy || !number.trim()}
              onPress={() =>
                run(async () => {
                  setTrip(await findUnsigned(session, number));
                  setPhoto(undefined);
                  setJob(undefined);
                })
              }
            />
          </Section>
          {trip && (
            <Section title={trip.challan_no ?? undefined} hint={vehicle}>
              {trip.items.map((item) => (
                <Row
                  key={JSON.stringify(item)}
                  title={String(item.material_name)}
                  right={
                    <CabinText strong>
                      {[formatQuantity(item.qty_milli), t(`units.${item.unit}`)].join(" ")}
                    </CabinText>
                  }
                />
              ))}
              {!job && (
                <>
                  <PhotoButton
                    t={t}
                    photo={photo}
                    disabled={!photos || busy}
                    onPress={() => setCamera(true)}
                  />
                  <CabinButton
                    tone="primary"
                    height={60}
                    testID="cabin-sign-challan"
                    title={t("cabin.page.sign")}
                    disabled={busy}
                    onPress={() =>
                      run(async () => {
                        setJob(await engine.sign(trip, photo));
                      })
                    }
                  />
                </>
              )}
              {job && (
                <Notice
                  tone={state === "done" ? "success" : state === "failed" ? "danger" : "warning"}
                  text={t(
                    state === "done"
                      ? "cabin.slipSigned"
                      : state === "failed"
                        ? "cabin.operationFailed"
                        : "cabin.sendPending",
                  )}
                />
              )}
            </Section>
          )}
        </>
      )}
      {notice}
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

export function CashScreen({
  t,
  session,
  plant,
  engine,
  photos,
  entry,
  openDiesel,
}: Props & {
  photos: boolean;
  entry?: "expense" | "in" | "handover";
  openDiesel?: (prefill: Pick<FuelDraft, "amount" | "payMethod">) => void;
}) {
  const member = session.me.membership;
  const actions = [
    ...(can(member, "expense.create", plant.id) ? ["expense" as const] : []),
    ...(!member.hideMoney && can(member, "transfer.handover", plant.id) ? ["handover" as const] : []),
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
  ];
  const [choice, setChoice] = useState<(typeof actions)[number] | undefined>(entry);
  const kind = choice && actions.includes(choice) ? choice : actions[0];
  const [amount, setAmount] = useState("");
  const [extra, setExtra] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [party, setParty] = useState("");
  const [search, setSearch] = useState("");
  const [camera, setCamera] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const { busy, notice, setFeedback, run } = useOperation(t);
  const categories = kind === "expense" ? expenseCategories(session.db, plant.id) : [];
  const parties =
    kind === "in" || kind === "out" ? paymentParties(session.db, kind, search) : { rows: [], more: 0 };
  const recipients = session.me.plants.find((p) => p.id === plant.id)?.handoverRecipients ?? [];
  const save = () =>
    run(async () => {
      if (!kind) return;
      // "Diesel" is not a plain expense any more: it opens the Diesel Log.
      if (
        kind === "expense" &&
        openDiesel &&
        isDieselCategory(extra) &&
        can(member, "fuel.create", plant.id)
      ) {
        // Carry what was typed: the Diesel Log opens with the amount and method filled in.
        setExtra("");
        openDiesel(dieselPrefill(amount, method));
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
      setAmount("");
      setExtra("");
      setPhoto(undefined);
      engine.update();
      void engine.tick();
      setFeedback(
        t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"),
        dropped ? "warning" : "success",
      );
    });
  if (!kind)
    return (
      <Page title={t("cabin.page.cash")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  return (
    <Page
      title={t("cabin.page.cash")}
      footer={
        <>
          {notice}
          <CabinButton
            tone="primary"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !amount}
            onPress={save}
          />
        </>
      }
    >
      {actions.length > 1 && (
        <Choices
          t={t}
          options={actions.map((key) => ({ id: key, title: t(`cabin.cash.${key}`) }))}
          value={kind}
          onChange={(key) => {
            setChoice(key as typeof kind);
            setExtra("");
            setPhoto(undefined);
            setAmount("");
            setParty("");
            setSearch("");
            setFeedback("");
          }}
        />
      )}
      {kind === "expense" && (
        <Section title={t("cabin.expenseCategory")}>
          {categories.length > 0 && (
            <Choices
              t={t}
              options={categories.map((name) => ({ id: name, title: name }))}
              value={categories.find((name) => name.toLowerCase() === extra.trim().toLowerCase()) ?? ""}
              onChange={setExtra}
            />
          )}
          <FormField label={t("cabin.expenseCategory")} value={extra} set={setExtra} max={60} />
          {!!openDiesel && can(member, "fuel.create", plant.id) && (
            <CabinButton
              testID="cabin-expense-diesel"
              title={`⛽ ${t("cabin.page.diesel")}`}
              onPress={() => openDiesel(dieselPrefill(amount, method))}
            />
          )}
        </Section>
      )}
      {kind === "handover" && (
        <Section title={t("web.cash.recipient")}>
          <Choices
            t={t}
            options={recipients.map((r) => ({ id: r.id, title: r.name }))}
            value={party}
            onChange={setParty}
          />
          <FormField label={t("cabin.handoverNote")} value={extra} set={setExtra} max={300} />
        </Section>
      )}
      {(kind === "in" || kind === "out") && (
        <Section title={t("cabin.chooseParty")}>
          <FormField label={t("common.search")} value={search} set={setSearch} />
          <Choices
            t={t}
            options={parties.rows.map((p) => ({
              id: p.id,
              title: p.type ? `${p.name} · ${t(`cabin.partyType.${p.type}`)}` : p.name,
            }))}
            value={party}
            onChange={setParty}
          />
          {parties.more > 0 && (
            <CabinText style={kit.muted}>{t("cabin.morePartiesSearch", { n: parties.more })}</CabinText>
          )}
        </Section>
      )}
      <Section title={t("common.amount")}>
        <View style={styles.readout}>
          <CabinText strong style={[styles.amount, !amount && kit.muted]}>
            {["₹", amount || "0"].join(" ")}
          </CabinText>
          {!amount && <CabinText style={[styles.small, kit.muted]}>{t("cabin.positiveAmount")}</CabinText>}
        </View>
        <BigNumericPad t={t} decimal onKey={(key) => setAmount((value) => appendDigit(value, key, 2))} />
      </Section>
      {kind !== "handover" && (
        <Section title={t("trip.paidVia")}>
          <Choices
            t={t}
            columns={3}
            options={PAY_METHODS.map((key) => ({ id: key, title: t(`payment.${key}`) }))}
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

export function DieselScreen({
  t,
  session,
  plant,
  engine,
  photos,
  prefill,
}: Props & { photos: boolean; prefill?: Pick<FuelDraft, "amount" | "payMethod"> }) {
  const member = session.me.membership;
  const [target, setTarget] = useState<"truck" | "machine">("truck");
  const [draft, setDraft] = useState<FuelDraft>({ target: "truck", litres: "", ...prefill });
  const [open, setOpen] = useState<"" | "amount" | "more">(prefill?.amount ? "amount" : "");
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const { busy, notice, run, setFeedback } = useOperation(t);
  const update = <K extends keyof FuelDraft>(field: K, value: FuelDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const typed = (draft.reg ?? "").replace(/\s|-/g, "").toLowerCase();
  const trucks = fuelVehicles(session.db)
    .filter((v) => !typed || v.reg_no.toLowerCase().includes(typed))
    .slice(0, 12);
  const machines = fuelMachinery(session.db, plant.id);
  const pumps = open === "amount" ? operationParties(session.db, "supplier") : [];
  const entries = todayFuel(session, plant.id);
  const litres = entries.filter((e) => !e.cancelled).reduce((n, e) => n + e.litresMilli, 0);
  if (!can(member, "fuel.create", plant.id))
    return (
      <Page title={t("cabin.page.diesel")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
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
      setDraft((old) => ({
        ...old,
        vehicle: undefined,
        reg: "",
        machinery: undefined,
        litres: "",
        amount: "",
        pump: undefined,
        odometer: "",
        hours: "",
        meterChanged: false,
        slip: "",
      }));
      setPhoto(undefined);
      setOpen("");
      setFeedback(
        t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"),
        dropped ? "warning" : "success",
      );
      engine.update();
      void engine.tick();
    });
  return (
    <Page
      title={t("cabin.page.diesel")}
      subtitle={`${t("cabin.diesel.today")}: ${formatQuantity(litres)} L`}
      footer={
        <>
          {notice}
          <CabinButton
            testID="cabin-diesel-save"
            tone="primary"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !draft.litres}
            onPress={save}
          />
        </>
      }
    >
      <Segmented
        options={(["truck", "machine"] as const).map((kind) => ({
          id: kind,
          testID: `cabin-diesel-${kind}`,
          title: t(`cabin.diesel.${kind}`),
        }))}
        value={target}
        onChange={(id) => {
          const kind = id as "truck" | "machine";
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
      {target === "truck" ? (
        <Section title={t("cabin.diesel.truckNo")}>
          <FormField
            testID="cabin-diesel-reg"
            label={t("common.search")}
            value={draft.reg ?? ""}
            set={(v) => setDraft((old) => ({ ...old, reg: v, vehicle: undefined }))}
            max={20}
            caps
          />
          <Choices
            t={t}
            options={trucks.map((v) => ({ id: v.id, title: v.reg_no }))}
            value={draft.vehicle}
            onChange={(id) => setDraft((old) => ({ ...old, vehicle: id, reg: "" }))}
          />
        </Section>
      ) : (
        <Section title={t("web.entity.machinery")}>
          <Choices
            t={t}
            options={machines.map((m) => ({ id: m.id, title: m.name }))}
            value={draft.machinery}
            onChange={(id) => update("machinery", id)}
          />
        </Section>
      )}
      <Section>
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
          title={`${draft.meterChanged ? "✓ " : ""}${t("cabin.diesel.meterChanged")}`}
          selected={!!draft.meterChanged}
          onPress={() => update("meterChanged", !draft.meterChanged)}
        />
      </Section>
      <View style={kit.pair}>
        <CabinButton
          testID="cabin-diesel-amount-chip"
          title={`${open === "amount" ? "−" : "+"} ${t("cabin.diesel.amount")}`}
          selected={open === "amount"}
          onPress={() => setOpen(open === "amount" ? "" : "amount")}
          style={kit.grow}
        />
        <CabinButton
          title={`${open === "more" ? "−" : "+"} ${t("cabin.diesel.more")}`}
          selected={open === "more"}
          onPress={() => setOpen(open === "more" ? "" : "more")}
          style={kit.grow}
        />
      </View>
      {open === "amount" && (
        <Section title={t("cabin.diesel.amount")}>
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
              title: t(`cabin.diesel.pay.${method}`),
            }))}
            value={draft.payMethod ?? "cash"}
            onChange={(id) => update("payMethod", id as "cash" | "upi" | "credit")}
          />
          <Choices
            t={t}
            options={pumps.map((p) => ({ id: p.id, title: p.name }))}
            value={draft.pump}
            onChange={(id) => update("pump", draft.pump === id ? undefined : id)}
          />
        </Section>
      )}
      {open === "more" && (
        <Section title={t("cabin.diesel.more")}>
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
      {entries.length > 0 && (
        <Section
          title={t("cabin.diesel.today")}
          right={<CabinText strong>{[formatQuantity(litres), "L"].join(" ")}</CabinText>}
        >
          {entries.map((e, i) => (
            <Row
              key={e.id}
              first={i === 0}
              title={e.name}
              detail={[
                e.amountPaise === null ? "" : formatPaise(e.amountPaise),
                e.cancelled ? t("web.boulder.status.cancelled") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              right={
                <CabinText strong style={e.cancelled && styles.struck}>
                  {[formatQuantity(e.litresMilli), "L"].join(" ")}
                </CabinText>
              }
            />
          ))}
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

export function BoulderScreen({
  t,
  session,
  plant,
  engine,
  photos,
  printSlip,
}: Props & { photos: boolean; printSlip?: (id: string) => void }) {
  const [lastSaved, setLastSaved] = useState<string>();
  const [draft, setDraft] = useState<BoulderDraft>({
    reg: "",
    supplier: "",
    mode: "per_ton",
    trips: "",
    tons: "",
    rate: "",
    gross: "",
    tare: "",
    transporter: "",
    transport: "",
  });
  const [open, setOpen] = useState<"" | "weigh" | "transport">("");
  const [photo, setPhoto] = useState<string>();
  const [activeMode, setMode] = useState<"intake" | "qr">("intake");
  const boulder = plant.boulderIntake !== false && can(session.me.membership, "boulder.create", plant.id);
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
  const { busy, notice, run, setFeedback } = useOperation(t);
  const update = <K extends keyof BoulderDraft>(field: K, value: BoulderDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const suppliers = operationParties(session.db, "supplier");
  const hideMoney = session.me.membership.hideMoney;
  const transporters = open === "transport" ? operationParties(session.db, "transporter") : [];
  const tare = draft.tare || (boulderTare(session.db, draft.reg)?.toString() ?? "");
  const batch = boulderBatch(draft);
  const net = Number(draft.gross) > Number(tare) ? Number(draft.gross) - Number(tare) : null;
  const slipNo = lastSaved ? readLocalRow(session.db, "boulder_entries", lastSaved)?.entryNo : null;
  const netLabel = net === null ? "" : `${t("cabin.boulder.net")}: ${net} kg`;
  const toggle = (what: "weigh" | "transport") => setOpen((old) => (old === what ? "" : what));
  if (!boulder && !digiTp)
    return (
      <Page title={t("cabin.page.royalty")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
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
        { ...draft, tare, weighed: open === "weigh" },
        new Date(trustedNow(session.db)),
        {
          id,
          attachment,
        },
      );
      setLastSaved(draft.mode === "bulk" ? undefined : id);
      setPhoto(undefined);
      update("reg", "");
      update("trips", "");
      update("tons", "");
      update("gross", "");
      update("tare", "");
      update("transport", "");
      setOpen("");
      setFeedback(
        t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"),
        dropped ? "warning" : "success",
      );
      engine.update();
      void engine.tick();
    });
  const savePassEntry = () =>
    run(() => {
      savePass(session, plant.id, raw, pass, brass, new Date(trustedNow(session.db)), {
        id: scan?.id,
        type: kind,
        fromOcr: readApplied,
      });
      session.db.setState(`cabin.digitp:${plant.id}`, "");
      setScan(undefined);
      setReadApplied(false);
      setRaw("");
      setPass("");
      setBrass("");
      setFeedback(t("cabin.recordSaved"));
      engine.update();
      void engine.tick();
    });
  return (
    <Page
      title={t(mode === "intake" ? "cabin.boulderIntake" : "cabin.digiQr")}
      footer={
        <>
          {notice}
          {mode === "intake" && !!lastSaved && !!printSlip && !!plant.boulderSlipPrint && !!slipNo && (
            <CabinButton
              title={`${t("cabin.print")} · ${t("cabin.boulder.entryNo")} ${String(slipNo)}`}
              onPress={() => printSlip(lastSaved)}
            />
          )}
          {mode === "intake" ? (
            <CabinButton
              tone="primary"
              height={60}
              title={t("cabin.save")}
              disabled={busy}
              onPress={saveIntake}
            />
          ) : (
            <CabinButton
              tone="primary"
              height={60}
              title={t("cabin.save")}
              disabled={busy || !pass || !brass}
              onPress={savePassEntry}
            />
          )}
        </>
      }
    >
      {digiTp && (
        <Segmented
          options={[
            { id: "intake", title: t("cabin.boulderIntake"), disabled: !boulder },
            { id: "qr", title: t("cabin.digiQr") },
          ]}
          value={mode}
          onChange={(id) => setMode(id as "intake" | "qr")}
        />
      )}
      {mode === "intake" ? (
        <>
          <Segmented
            options={(["per_ton", "per_trip", "bulk"] as const).map((k) => ({
              id: k,
              title: t(`cabin.boulder.${k}`),
            }))}
            value={draft.mode}
            onChange={(id) => update("mode", id as BoulderDraft["mode"])}
          />
          <Section title={t("common.vehicle")}>
            <FormField
              label={t("web.trips.newPlate")}
              value={draft.reg}
              set={(v) => update("reg", v)}
              max={20}
              caps
              big
            />
          </Section>
          <Section title={t("web.master.field.supplier_id")}>
            <Choices
              t={t}
              options={[
                { id: "", title: t("cabin.ownQuarry") },
                ...suppliers.map((p) => ({ id: p.id, title: p.name })),
              ]}
              value={draft.supplier}
              onChange={(id) => update("supplier", id)}
            />
          </Section>
          <Section title={t("common.qty")}>
            {draft.mode === "bulk" && (
              <FormField
                label={t("cabin.tripQuantity")}
                value={draft.trips}
                set={(v) => update("trips", v)}
                max={3}
                keyboard={numberKeyboard(0)}
                big
              />
            )}
            {open !== "weigh" && (
              <FormField
                label={t(draft.mode === "bulk" ? "cabin.boulder.tonsEach" : "cabin.ton")}
                value={draft.tons}
                set={(v) => update("tons", v)}
                max={10}
                keyboard={numberKeyboard(3)}
                big
              />
            )}
            {open === "weigh" && draft.mode !== "bulk" && (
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
                {netLabel !== "" && (
                  <View style={styles.readout}>
                    <CabinText strong style={styles.net}>
                      {netLabel}
                    </CabinText>
                  </View>
                )}
              </>
            )}
            {draft.mode !== "bulk" && (
              <CabinButton
                title={`${open === "weigh" ? "−" : "+"} ${t("cabin.boulder.weighed")}`}
                selected={open === "weigh"}
                onPress={() => {
                  toggle("weigh");
                  update("gross", "");
                  update("tare", "");
                }}
              />
            )}
          </Section>
          <Section title={t("cabin.rate")}>
            {!hideMoney ? (
              <FormField
                label={t(draft.mode === "per_ton" ? "cabin.boulder.ratePerTon" : "cabin.boulder.ratePerTrip")}
                value={draft.rate}
                set={(v) => update("rate", v)}
                max={12}
                keyboard={numberKeyboard(2)}
              />
            ) : (
              <CabinText style={kit.muted}>{t("cabin.boulder.priceLater")}</CabinText>
            )}
            {batch && (
              <CabinText strong testID="cabin-boulder-batch">
                {batch.amountPaise !== null && !hideMoney
                  ? t("cabin.boulder.batchTotal", {
                      n: batch.trips,
                      tons: formatQuantity(batch.tonsMilli),
                      amount: formatPaise(batch.amountPaise),
                    })
                  : t("cabin.boulder.batchTons", { n: batch.trips, tons: formatQuantity(batch.tonsMilli) })}
              </CabinText>
            )}
          </Section>
          <CabinButton
            title={`${open === "transport" ? "−" : "+"} ${t("cabin.boulder.transport")}`}
            selected={open === "transport"}
            onPress={() => toggle("transport")}
          />
          {open === "transport" && (
            <Section title={t("cabin.boulder.transporter")}>
              <Choices
                t={t}
                options={[
                  { id: "", title: t("cabin.boulder.sameAsSupplier") },
                  ...transporters.map((p) => ({ id: p.id, title: p.name })),
                ]}
                value={draft.transporter}
                onChange={(id) => update("transporter", id)}
              />
              {!hideMoney && (
                <FormField
                  label={t(
                    draft.mode === "bulk" ? "cabin.boulder.transportEach" : "cabin.boulder.transportAmount",
                  )}
                  value={draft.transport ?? ""}
                  set={(v) => update("transport", v)}
                  max={12}
                  keyboard={numberKeyboard(2)}
                />
              )}
            </Section>
          )}
          <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
        </>
      ) : (
        <>
          <Section title={t("trip.scanPass")}>
            <View style={kit.pair}>
              <CabinButton
                title={raw ? `✓ ${t("cabin.qrCaptured")}` : t("cabin.scanQr")}
                selected={!!raw}
                onPress={() => setCamera(true)}
                style={kit.grow}
              />
              <CabinButton
                title={t("cabin.passPhoto")}
                lines={2}
                onPress={() => setPassCamera(true)}
                style={kit.grow}
              />
            </View>
            {suggested && !readApplied && (
              <CabinButton
                tone="primary"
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
          <Section title={t("trip.passNo")}>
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

export type QuickAction = "trip" | "royalty" | "diesel" | "expense" | "in" | "handover" | "customers";

export function OwnerScreen({
  t,
  session,
  plant,
  unlocked,
  open,
}: Props & { unlocked: () => boolean; open: (action: QuickAction) => void }) {
  const [selectedPlant, setPlant] = useState(plant.id);
  const actor = session.me.membership;
  const quick = [
    ["trip", "nav.newTrip", can(actor, "trip.create", plant.id)],
    ["royalty", "cabin.boulderIntake", plant.boulderIntake && can(actor, "boulder.create", plant.id)],
    ["diesel", "cabin.page.diesel", can(actor, "fuel.create", plant.id)],
    ["expense", "web.cash.expense", can(actor, "expense.create", plant.id)],
    ["in", "web.ledger.payment.in", can(actor, "payment.in.create", plant.id)],
    ["handover", "web.cash.transfer.handover", can(actor, "transfer.handover", plant.id)],
    ["customers", "nav.customers", can(actor, "exports") && !actor.hideMoney],
  ] as const;
  type Data = Awaited<ReturnType<typeof ownerDashboard>>;
  const [data, setData] = useState<Data>();
  const [target, setTarget] = useState<Data["operators"][number]>();
  const [password, setPassword] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  const loader = useRef((_plant: string) => {});
  loader.current = (id) =>
    run(async () => {
      const next = await ownerDashboard(session, id, unlocked);
      setData(next);
    });
  // Load again whenever another plant (or all plants) is chosen.
  useEffect(() => {
    loader.current(selectedPlant);
  }, [selectedPlant]);
  const sections = data ? ownerSections(data) : undefined;
  const d = data?.dashboard;
  const lowRoyalty = !!d?.alerts.some((alert) => alert.type === "low_royalty");
  const lowStock = !!d?.alerts.some((alert) => alert.type === "low_stock");
  const plants = [{ id: "all", name: t("plant.all") }, ...session.me.plants];
  const lang =
    session.me.user.language === "hi" || session.me.user.language === "en" ? session.me.user.language : "mr";
  const placeName = plants.find((p) => p.id === selectedPlant)?.name ?? plant.name;
  const today = formatIST(new Date(), lang, { weekday: "short", day: "numeric", month: "short" });
  const minus = (paise: number) => `− ${formatPaise(paise)}`;
  const money = d
    ? ([
        ["cabin.owner.cashIn", d.cash_paise, palette.green],
        ["cabin.owner.upiIn", d.upi_paise, "#0D74CE"],
        ["cabin.owner.cheques", d.other_paise, palette.secondary],
      ] as const)
    : [];
  return (
    <Page
      title={t("nav.dashboard")}
      subtitle={`${today} · ${placeName}`}
      right={
        <CabinButton
          ghost
          title={`↻ ${t("cabin.refresh")}`}
          disabled={busy}
          onPress={() => loader.current(selectedPlant)}
        />
      }
    >
      {plants.length > 2 && (
        <Choices
          t={t}
          options={plants.map((p) => ({ id: p.id, title: p.name, disabled: busy && p.id !== selectedPlant }))}
          value={selectedPlant}
          onChange={(id) => {
            if (id === selectedPlant) return;
            setData(undefined);
            setPlant(id);
          }}
        />
      )}
      {!data && busy && <Loading text={t("cabin.working")} />}
      {notice}
      {d && data && (
        <>
          {data.stale && (
            <Notice
              tone="warning"
              text={t("cabin.owner.stale", {
                time: formatIST(new Date(data.stale), lang, { hour: "numeric", minute: "2-digit" }),
              })}
            />
          )}
          {!data.stale && data.missing && <Notice tone="secondary" text={t("cabin.owner.partial")} />}
          {lowRoyalty && <Notice tone="warning" text={t("cabin.lowRoyalty")} />}
          {lowStock && <Notice tone="warning" text={t("cabin.lowStock")} />}
          <StatGrid>
            <Stat icon="truck" label={t("dashboard.tripsToday")} value={d.trips} />
            <Stat
              icon="layers"
              label={t("dashboard.brassSold")}
              value={formatQuantity(d.qty_brass_milli)}
              sub={d.qty_ton_milli > 0 ? `${formatQuantity(d.qty_ton_milli)} ${t("units.ton")}` : undefined}
            />
            <Stat icon="trending-up" label={t("cabin.todaySales")} value={formatPaise(d.sales_paise)} />
            <Stat
              icon="users"
              label={t("dashboard.totalUdhari")}
              value={formatPaise(d.udhari_paise)}
              tone={d.udhari_paise > 0 ? "danger" : undefined}
            />
          </StatGrid>
          <CabinCard style={styles.money}>
            <View style={styles.moneyHead}>
              <CabinText strong style={styles.moneyTitle}>
                {t("cabin.owner.money")}
              </CabinText>
            </View>
            {money.map(([label, value, dot]) => (
              <View key={label} style={styles.moneyRow}>
                <View style={[styles.dot, { backgroundColor: dot }]} />
                <CabinText style={kit.grow}>{t(label)}</CabinText>
                <CabinText strong>{formatPaise(value)}</CabinText>
              </View>
            ))}
            <View style={styles.moneyRow}>
              <View style={styles.dot} />
              <CabinText style={kit.grow}>{t("cabin.cash.expense")}</CabinText>
              <CabinText strong style={styles.owed}>
                {minus(d.expenses_paise)}
              </CabinText>
            </View>
            <View style={styles.moneyTotal}>
              <CabinText strong style={kit.grow}>
                {t("cabin.owner.netToday")}
              </CabinText>
              <CabinText strong style={styles.moneyTitle}>
                {formatPaise(netToday(d))}
              </CabinText>
            </View>
            {/* Cash in hand comes from the cash book (all days, all cash moves), so it stands apart from today's sum. */}
            {data.cash && (
              <View style={styles.moneyRow}>
                <View style={styles.dot} />
                <View style={kit.grow}>
                  <CabinText>{t("dashboard.cashInHand")}</CabinText>
                  <CabinText style={kit.muted}>{t("cabin.owner.cashBookNote")}</CabinText>
                </View>
                <CabinText strong>{formatPaise(data.cash.cash_in_hand_paise)}</CabinText>
              </View>
            )}
          </CabinCard>
          {data.items.length > 0 && (
            <Section
              title={t("cabin.needsAttention")}
              right={<Badge title={String(data.items.length)} tone="primary" />}
            >
              {data.items.map((item, i) => {
                const key = `cabin.attention.${item.category}`;
                const translated = t(key);
                return (
                  <Row
                    key={JSON.stringify([item.entity, item.entity_id, item.code, item.at])}
                    first={i === 0}
                    title={translated === key ? t("cabin.needsAttention") : translated}
                    detail={item.ref ?? undefined}
                  />
                );
              })}
            </Section>
          )}
          {sections?.overdue && (
            <Section title={t("dashboard.overdueTitle")} hint={t("dashboard.overdueSub")}>
              {d.top_overdue.map((row, i) => (
                <Row
                  key={row.party_id}
                  first={i === 0}
                  title={row.party_name}
                  right={
                    <View style={styles.owedBox}>
                      <CabinText strong>{formatPaise(row.balance_paise)}</CabinText>
                      <CabinText
                        strong
                        style={[
                          styles.overdue,
                          { color: row.overdue_days > 20 ? palette.red : palette.amber },
                        ]}
                      >
                        {t("dashboard.overdueDays", { n: row.overdue_days })}
                      </CabinText>
                    </View>
                  }
                />
              ))}
            </Section>
          )}
        </>
      )}
      <Choices
        t={t}
        limit={20}
        options={quick
          .filter(([, , show]) => show)
          .map(([action, label]) => ({ id: action, title: t(label) }))}
        value={undefined}
        onChange={(action) => open(action as QuickAction)}
      />
      {data && data.operators.length > 0 && (
        <Section title={t("web.admin.resetPassword")}>
          <Choices
            t={t}
            limit={20}
            options={data.operators.map((o) => ({ id: o.id, title: o.name }))}
            value={undefined}
            onChange={(id) => {
              setTarget(data.operators.find((o) => o.id === id));
              setPassword(undefined);
            }}
          />
        </Section>
      )}
      {target && (
        <CabinSheet
          t={t}
          title={t("web.admin.resetPassword")}
          onClose={() => {
            if (!busy) {
              setTarget(undefined);
              setPassword(undefined);
            }
          }}
        >
          <CabinText strong style={styles.detail}>
            {target.name}
          </CabinText>
          {notice}
          {password ? (
            <View style={styles.readout}>
              <CabinText strong selectable style={styles.amount}>
                {password}
              </CabinText>
            </View>
          ) : (
            <CabinButton
              tone="primary"
              title={t("web.admin.resetPassword")}
              disabled={busy}
              onPress={() =>
                run(async () => {
                  setPassword(await resetOperator(session, target, unlocked));
                })
              }
            />
          )}
        </CabinSheet>
      )}
    </Page>
  );
}

/** The Customers tab: every role can find a customer; statement and trip-list PDFs need `statements`. */
export function CustomerShare({
  t,
  session,
  statements,
  active,
}: {
  t: T;
  session: CabinSession;
  /** Money viewers with export access: date range and the two PDF buttons. */
  statements: boolean;
  active: () => boolean;
}) {
  const [search, setSearch] = useState("");
  const [party, setParty] = useState<string>();
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const { busy, notice, setFeedback, run } = useOperation(t);
  const customers = operationParties(session.db, "customer", search);
  const rangeError = statementRange(from, to);
  const presets = statementPresets(today);
  return (
    <Page
      title={t("nav.customers")}
      footer={
        statements && (
          <>
            {notice}
            <View style={kit.pair}>
              {(["statement", "trips"] as const).map((kind) => (
                <CabinButton
                  key={kind}
                  tone={kind === "statement" ? "primary" : "secondary"}
                  lines={2}
                  title={t(kind === "statement" ? "web.ledger.statement" : "web.ledger.tripListPdf")}
                  disabled={!party || busy || rangeError !== null}
                  style={kit.grow}
                  onPress={() =>
                    run(async () => {
                      const bytes = await customerPdf(
                        session,
                        party!,
                        from,
                        to,
                        kind,
                        active,
                        (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
                      );
                      if (!active()) return;
                      await shareCustomerPdf(session.device.id, kind, bytes);
                      if (active()) setFeedback(t("cabin.pdfShared"));
                    })
                  }
                />
              ))}
            </View>
          </>
        )
      }
    >
      <Section title={t("trip.customer")}>
        <FormField label={t("common.search")} value={search} set={setSearch} />
        <Choices
          t={t}
          options={customers.map((p) => ({ id: p.id, title: p.name }))}
          value={party}
          onChange={setParty}
        />
        {customers.length === 0 && <CabinText style={kit.muted}>{t("common.noResults")}</CabinText>}
      </Section>
      {statements && (
        <Section>
          <Choices
            t={t}
            options={presets.map((range) => ({ id: range.id, title: t(`cabin.range.${range.id}`) }))}
            value={presets.find((range) => range.from === from && range.to === to)?.id ?? ""}
            onChange={(id) => {
              const range = presets.find((r) => r.id === id);
              if (!range) return;
              setFrom(range.from);
              setTo(range.to);
            }}
          />
          <View style={kit.pair}>
            <FormField label={t("cabin.dateFrom")} value={from} set={setFrom} max={10} style={kit.grow} />
            <FormField label={t("cabin.dateTo")} value={to} set={setTo} max={10} style={kit.grow} />
          </View>
          {rangeError && <Notice tone="danger" text={t(rangeError)} />}
        </Section>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  trip: { padding: 14, gap: 6 },
  ended: { opacity: 0.7 },
  tripHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  challan: { fontSize: 18 },
  detail: { fontSize: 17 },
  more: { minWidth: 110 },
  readout: {
    minHeight: 72,
    borderRadius: 12,
    backgroundColor: palette.background,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  amount: { fontSize: 34, lineHeight: 42 },
  small: { fontSize: 13, textAlign: "center" },
  net: { fontSize: 22, lineHeight: 30 },
  owed: { color: palette.red },
  owedBox: { alignItems: "flex-end" },
  overdue: { fontSize: 13 },
  money: { overflow: "hidden" },
  moneyHead: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 6 },
  moneyTitle: { fontSize: 17 },
  moneyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  moneyTotal: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 14,
    backgroundColor: palette.brandSoft,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  struck: { textDecorationLine: "line-through", color: palette.secondary },
});
