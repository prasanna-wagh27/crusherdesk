import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, can, newId, PAY_METHODS, type PayMethod } from "@crusherdesk/shared";
import { readLocalRow, trustedNow } from "@crusherdesk/sync";
import { useEffect, useRef, useState } from "react";
import { type KeyboardTypeOptions, ScrollView, TextInput } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
import { shareCustomerPdf } from "../adapters/platform.android.ts";
import {
  BigNumericPad,
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  ChipRow,
  palette,
  type T,
} from "../components/cabin.tsx";
import type { Engine } from "../core/engine.ts";
import {
  type BoulderDraft,
  boulderTare,
  cabinEditItems,
  canEndTrip,
  customerPdf,
  dieselPrefill,
  editCabinTrip,
  endTrip,
  type FuelDraft,
  findUnsigned,
  fuelMachinery,
  fuelVehicles,
  isDieselCategory,
  type lookupUnsigned,
  numberKeyboard,
  operationMessage,
  operationParties,
  ownerDashboard,
  ownerSections,
  photoRequired,
  proofPhoto,
  resetOperator,
  saveBoulder,
  saveCash,
  saveFuel,
  savePass,
  statementRange,
  todayFuel,
  todayTrips,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import { appendDigit, type Plant, type Receipt } from "../core/trip.ts";

interface Props {
  t: T;
  session: CabinSession;
  plant: Plant;
  engine: Engine;
}
const fieldStyle = "min-h-14 rounded-lg border-[1.5px] border-border bg-card px-2 text-base text-foreground";

function Field({
  label,
  value,
  set,
  max = 200,
  caps = false,
  keyboard,
  testID,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  max?: number;
  caps?: boolean;
  keyboard?: KeyboardTypeOptions;
  testID?: string;
}) {
  return (
    <TextInput
      testID={testID}
      className={fieldStyle}
      value={value}
      onChangeText={set}
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={palette.secondary}
      maxLength={max}
      keyboardType={keyboard}
      autoCapitalize={caps ? "characters" : "sentences"}
    />
  );
}

function useOperation(t: T) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  function run(action: () => void | Promise<void>) {
    if (running.current) return;
    running.current = true;
    setFeedback("");
    setBusy(true);
    void Promise.resolve()
      .then(action)
      .catch((error: unknown) => setFeedback(t(operationMessage(error))))
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }
  return { busy, feedback, setFeedback, run };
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
  const [target, setTarget] = useState<{ id: string; kind: "cancel" | "reject" }>();
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<string>();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const editItems = editing ? cabinEditItems(session.db, editing) : [];
  const { busy, feedback, run } = useOperation(t);
  function open(id: string, kind: "cancel" | "reject") {
    setReason("");
    setTarget({ id, kind });
  }
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
      <CabinText strong>{t("cabin.page.today")}</CabinText>
      {entries.length === 0 && <CabinText>{t("cabin.noTripsToday")}</CabinText>}
      {entries.map(({ id, row, receipt, mismatch }) => {
        const ref = row.challanNo ?? receipt?.slip.challanNo;
        const detail = [row.vehicleReg, row.partyName].filter(Boolean).join(" · ");
        return (
          <CabinCard key={id} className="gap-2 p-3">
            {typeof ref === "string" ? (
              <CabinText strong>{ref}</CabinText>
            ) : (
              <CabinCard className="self-start px-3 py-2">
                <CabinText strong>{t("cabin.numberPending")}</CabinText>
              </CabinCard>
            )}
            <CabinText>{detail}</CabinText>
            <CabinCard className="self-start px-3 py-2">
              <CabinText strong>
                {t(
                  row.status === "cancelled"
                    ? "cabin.cancelledTrip"
                    : row.status === "rejected"
                      ? "cabin.loadReturned"
                      : row.status === "entered"
                        ? "cabin.notPrinted"
                        : "cabin.printed",
                )}
              </CabinText>
            </CabinCard>
            {mismatch && (
              <CabinText strong accessibilityRole="alert">
                {t("cabin.ocrMismatch")}
              </CabinText>
            )}
            {receipt?.slip.challanNo &&
              !["cancelled", "rejected"].includes(String(row.status)) &&
              !session.db.one(
                "SELECT op_id FROM outbox WHERE entity = 'trips' AND entity_id = ? AND json_type(payload, '$.cabin_edit') IS NOT NULL",
                id,
              ) && (
                <CabinButton
                  disabled={printing}
                  title={t(receipt.status === "entered" ? "cabin.retryPrint" : "cabin.reprint")}
                  onPress={() => onPrint(receipt)}
                />
              )}
            {canEndTrip(session, row) && (
              <ChipRow>
                {cabinEditItems(session.db, id).length > 0 && (
                  <CabinButton
                    title={t("web.work.edit")}
                    onPress={() => {
                      setQuantities({});
                      setEditing(id);
                    }}
                  />
                )}
                <CabinButton title={t("cabin.cancelTrip")} onPress={() => open(id, "cancel")} />
                {plant.rejectedLoadTracking && (
                  <CabinButton title={t("cabin.returnLoad")} onPress={() => open(id, "reject")} />
                )}
              </ChipRow>
            )}
          </CabinCard>
        );
      })}
      {editing && (
        <CabinSheet t={t} title={t("web.work.edit")} onClose={() => setEditing(undefined)}>
          {editItems.map((line) => (
            <Field
              key={line.id}
              label={`${line.name} · ${t(`units.${line.unit}`)}`}
              value={quantities[line.id] ?? String(line.quantity / 1000)}
              set={(value) => setQuantities((current) => ({ ...current, [line.id]: value }))}
              keyboard={numberKeyboard(3)}
            />
          ))}
          {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
          <CabinButton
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
          <Field label={t("cabin.reason")} value={reason} set={setReason} />
          {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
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
    </ScrollView>
  );
}

export function SignScreen({ t, session, engine, photos }: Omit<Props, "plant"> & { photos: boolean }) {
  const [number, setNumber] = useState("");
  const [trip, setTrip] = useState<Awaited<ReturnType<typeof lookupUnsigned>>>();
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const [job, setJob] = useState<string>();
  const { busy, feedback, run } = useOperation(t);
  const canSign = session.me.membership.plantIds.some((id) => can(session.me.membership, "trip.sign", id));
  const state = job ? engine.mediaState(job) : undefined;
  const vehicle = trip ? [trip.vehicle_reg, trip.party_name, trip.business_date].join(" · ") : "";
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <CabinText strong>{t("cabin.page.sign")}</CabinText>
      {!canSign ? (
        <CabinText>{t("cabin.forbidden")}</CabinText>
      ) : (
        <>
          <Field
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
          {trip && (
            <CabinCard className="gap-2 p-3">
              <CabinText strong>{trip.challan_no}</CabinText>
              <CabinText>{vehicle}</CabinText>
              {trip.items.map((item) => (
                <CabinText key={JSON.stringify(item)}>
                  {[item.material_name, formatQuantity(item.qty_milli), t(`units.${item.unit}`)].join(" · ")}
                </CabinText>
              ))}
              {!job && (
                <>
                  <CabinButton
                    title={t(photo ? "trip.retake" : "trip.addPhoto")}
                    disabled={!photos || busy}
                    onPress={() => setCamera(true)}
                  />
                  <CabinButton
                    tone="primary"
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
                <CabinText accessibilityRole="alert">
                  {t(
                    state === "done"
                      ? "cabin.slipSigned"
                      : state === "failed"
                        ? "cabin.operationFailed"
                        : "cabin.sendPending",
                  )}
                </CabinText>
              )}
            </CabinCard>
          )}
        </>
      )}
      {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </ScrollView>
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
  const { busy, feedback, setFeedback, run } = useOperation(t);
  const parties = kind === "in" || kind === "out" ? operationParties(session.db, null, search) : [];
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <CabinText strong>{t("cabin.page.cash")}</CabinText>
      {!kind ? (
        <CabinText>{t("cabin.forbidden")}</CabinText>
      ) : (
        <>
          <ChipRow>
            {actions.map((key) => (
              <CabinButton
                key={key}
                selected={kind === key}
                title={t(`cabin.cash.${key}`)}
                onPress={() => {
                  setChoice(key);
                  setExtra("");
                  setPhoto(undefined);
                  setAmount("");
                  setParty("");
                  setSearch("");
                  setFeedback("");
                }}
              />
            ))}
          </ChipRow>
          {kind === "expense" && (
            <>
              {!!openDiesel && can(member, "fuel.create", plant.id) && (
                <CabinButton
                  testID="cabin-expense-diesel"
                  title={t("cabin.page.diesel")}
                  onPress={() => openDiesel(dieselPrefill(amount, method))}
                />
              )}
              <Field label={t("cabin.expenseCategory")} value={extra} set={setExtra} max={60} />
            </>
          )}
          {kind === "handover" && (
            <>
              <CabinText>{t("web.cash.recipient")}</CabinText>
              <ChipRow>
                {(session.me.plants.find((p) => p.id === plant.id)?.handoverRecipients ?? []).map((r) => (
                  <CabinButton
                    key={r.id}
                    title={r.name}
                    selected={party === r.id}
                    onPress={() => setParty(r.id)}
                  />
                ))}
              </ChipRow>
              <Field label={t("cabin.handoverNote")} value={extra} set={setExtra} max={300} />
            </>
          )}
          {(kind === "in" || kind === "out") && (
            <>
              <Field label={t("cabin.chooseParty")} value={search} set={setSearch} />
              <ChipRow>
                {parties.map((p) => (
                  <CabinButton
                    key={p.id}
                    selected={party === p.id}
                    title={p.name}
                    onPress={() => setParty(p.id)}
                  />
                ))}
              </ChipRow>
            </>
          )}
          {kind !== "handover" && (
            <ChipRow>
              {PAY_METHODS.map((key) => (
                <CabinButton
                  key={key}
                  selected={method === key}
                  title={t(`payment.${key}`)}
                  onPress={() => setMethod(key)}
                />
              ))}
            </ChipRow>
          )}
          {kind !== "handover" && (
            <CabinButton
              title={t(photo ? "trip.retake" : "trip.addPhoto")}
              disabled={!photos || busy}
              onPress={() => setCamera(true)}
            />
          )}
          <CabinText strong>{amount || t("cabin.positiveAmount")}</CabinText>
          <BigNumericPad t={t} decimal onKey={(key) => setAmount((value) => appendDigit(value, key, 2))} />
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy || !amount}
            onPress={() =>
              run(async () => {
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
                setFeedback(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
              })
            }
          />
        </>
      )}
      {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </ScrollView>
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
  const { busy, feedback, run, setFeedback } = useOperation(t);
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
  if (!can(member, "fuel.create", plant.id)) return <CabinText>{t("cabin.forbidden")}</CabinText>;
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <CabinText strong>{t("cabin.page.diesel")}</CabinText>
      <ChipRow>
        {(["truck", "machine"] as const).map((kind) => (
          <CabinButton
            key={kind}
            testID={`cabin-diesel-${kind}`}
            title={t(`cabin.diesel.${kind}`)}
            selected={target === kind}
            onPress={() => {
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
        ))}
      </ChipRow>
      {target === "truck" ? (
        <>
          <Field
            testID="cabin-diesel-reg"
            label={t("cabin.diesel.truckNo")}
            value={draft.reg ?? ""}
            set={(v) => setDraft((old) => ({ ...old, reg: v, vehicle: undefined }))}
            max={20}
            caps
          />
          <ChipRow>
            {trucks.map((v) => (
              <CabinButton
                key={v.id}
                title={v.reg_no}
                selected={draft.vehicle === v.id}
                onPress={() => setDraft((old) => ({ ...old, vehicle: v.id, reg: "" }))}
              />
            ))}
          </ChipRow>
        </>
      ) : (
        <ChipRow>
          {machines.map((m) => (
            <CabinButton
              key={m.id}
              title={m.name}
              selected={draft.machinery === m.id}
              onPress={() => update("machinery", m.id)}
            />
          ))}
        </ChipRow>
      )}
      <Field
        testID="cabin-diesel-litres"
        label={t("cabin.diesel.litres")}
        value={draft.litres}
        set={(v) => update("litres", v)}
        max={10}
        keyboard={numberKeyboard(3)}
      />
      <Field
        testID="cabin-diesel-meter"
        label={t(target === "truck" ? "cabin.diesel.odometer" : "cabin.diesel.hours")}
        value={(target === "truck" ? draft.odometer : draft.hours) ?? ""}
        set={(v) => update(target === "truck" ? "odometer" : "hours", v)}
        max={10}
        keyboard={numberKeyboard(target === "truck" ? 0 : 1)}
      />
      <ChipRow>
        <CabinButton
          title={t("cabin.diesel.meterChanged")}
          selected={!!draft.meterChanged}
          onPress={() => update("meterChanged", !draft.meterChanged)}
        />
        <CabinButton
          testID="cabin-diesel-amount-chip"
          title={t("cabin.diesel.amount")}
          selected={open === "amount"}
          onPress={() => setOpen(open === "amount" ? "" : "amount")}
        />
        <CabinButton
          title={t("cabin.diesel.more")}
          selected={open === "more"}
          onPress={() => setOpen(open === "more" ? "" : "more")}
        />
      </ChipRow>
      {open === "amount" && (
        <>
          <Field
            testID="cabin-diesel-amount"
            label={t("cabin.diesel.amountPaid")}
            value={draft.amount ?? ""}
            set={(v) => update("amount", v)}
            max={12}
            keyboard={numberKeyboard(2)}
          />
          <ChipRow>
            {(["cash", "upi", "credit"] as const).map((method) => (
              <CabinButton
                key={method}
                title={t(`cabin.diesel.pay.${method}`)}
                selected={(draft.payMethod ?? "cash") === method}
                onPress={() => update("payMethod", method)}
              />
            ))}
          </ChipRow>
          <ChipRow>
            {pumps.map((p) => (
              <CabinButton
                key={p.id}
                title={p.name}
                selected={draft.pump === p.id}
                onPress={() => update("pump", draft.pump === p.id ? undefined : p.id)}
              />
            ))}
          </ChipRow>
        </>
      )}
      {open === "more" && (
        <>
          <Field
            label={t("cabin.diesel.driver")}
            value={draft.driver ?? ""}
            set={(v) => update("driver", v)}
            max={80}
          />
          <Field
            label={t("cabin.diesel.slip")}
            value={draft.slip ?? ""}
            set={(v) => update("slip", v)}
            max={40}
          />
        </>
      )}
      <CabinButton
        title={t(photo ? "trip.retake" : "trip.addPhoto")}
        disabled={!photos || busy}
        onPress={() => setCamera(true)}
      />
      <CabinButton
        testID="cabin-diesel-save"
        tone="primary"
        title={t("cabin.save")}
        disabled={busy || !draft.litres}
        onPress={() =>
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
            setFeedback(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
            engine.update();
            void engine.tick();
          })
        }
      />
      {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
      <CabinText strong>{[t("cabin.diesel.today"), `${formatQuantity(litres)} L`].join(": ")}</CabinText>
      {entries.map((e) => (
        <CabinCard key={e.id}>
          <CabinText strong>{e.name}</CabinText>
          <CabinText>
            {[
              `${formatQuantity(e.litresMilli)} L`,
              e.amountPaise === null ? "" : formatPaise(e.amountPaise),
              e.cancelled ? t("web.boulder.status.cancelled") : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </CabinText>
        </CabinCard>
      ))}
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </ScrollView>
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
  const { busy, feedback, run, setFeedback } = useOperation(t);
  const update = <K extends keyof BoulderDraft>(field: K, value: BoulderDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const suppliers = operationParties(session.db, "supplier");
  const hideMoney = session.me.membership.hideMoney;
  const transporters = open === "transport" ? operationParties(session.db, "transporter") : [];
  const tare = draft.tare || (boulderTare(session.db, draft.reg)?.toString() ?? "");
  const net = Number(draft.gross) > Number(tare) ? Number(draft.gross) - Number(tare) : null;
  const slipNo = lastSaved ? readLocalRow(session.db, "boulder_entries", lastSaved)?.entryNo : null;
  const netLabel = net === null ? "" : `${t("cabin.boulder.net")}: ${net} kg`;
  const toggle = (what: "weigh" | "transport") => setOpen((old) => (old === what ? "" : what));
  if (!boulder && !digiTp) return <CabinText>{t("cabin.forbidden")}</CabinText>;
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <ChipRow>
        <CabinButton
          title={t("cabin.boulderIntake")}
          disabled={!boulder}
          selected={mode === "intake"}
          onPress={() => setMode("intake")}
        />
        {digiTp && (
          <CabinButton title={t("cabin.digiQr")} selected={mode === "qr"} onPress={() => setMode("qr")} />
        )}
      </ChipRow>
      {mode === "intake" ? (
        <>
          <ChipRow>
            {(["per_ton", "per_trip", "bulk"] as const).map((kind) => (
              <CabinButton
                key={kind}
                selected={draft.mode === kind}
                title={t(`cabin.boulder.${kind}`)}
                onPress={() => update("mode", kind)}
              />
            ))}
          </ChipRow>
          <Field
            label={t("web.trips.newPlate")}
            value={draft.reg}
            set={(v) => update("reg", v)}
            max={20}
            caps
          />
          <ChipRow>
            <CabinButton
              title={t("cabin.ownQuarry")}
              selected={!draft.supplier}
              onPress={() => update("supplier", "")}
            />
            {suppliers.map((p) => (
              <CabinButton
                key={p.id}
                title={p.name}
                selected={draft.supplier === p.id}
                onPress={() => update("supplier", p.id)}
              />
            ))}
          </ChipRow>
          {draft.mode === "bulk" && (
            <Field
              label={t("cabin.tripQuantity")}
              value={draft.trips}
              set={(v) => update("trips", v)}
              max={3}
              keyboard={numberKeyboard(0)}
            />
          )}
          {open !== "weigh" && (
            <Field
              label={t("cabin.ton")}
              value={draft.tons}
              set={(v) => update("tons", v)}
              max={10}
              keyboard={numberKeyboard(3)}
            />
          )}
          {open === "weigh" && draft.mode !== "bulk" && (
            <>
              <Field
                label={t("cabin.boulder.gross")}
                value={draft.gross ?? ""}
                set={(v) => update("gross", v)}
                max={7}
                keyboard={numberKeyboard(0)}
              />
              <Field
                label={t("cabin.boulder.tare")}
                value={tare}
                set={(v) => update("tare", v)}
                max={7}
                keyboard={numberKeyboard(0)}
              />
              {netLabel !== "" && <CabinText>{netLabel}</CabinText>}
            </>
          )}
          {!hideMoney && (
            <Field
              label={t("cabin.rate")}
              value={draft.rate}
              set={(v) => update("rate", v)}
              max={12}
              keyboard={numberKeyboard(2)}
            />
          )}
          {hideMoney && <CabinText>{t("cabin.boulder.priceLater")}</CabinText>}
          <ChipRow>
            {draft.mode !== "bulk" && (
              <CabinButton
                title={t("cabin.boulder.weighed")}
                selected={open === "weigh"}
                onPress={() => {
                  toggle("weigh");
                  update("gross", "");
                  update("tare", "");
                }}
              />
            )}
            <CabinButton
              title={t("cabin.boulder.transport")}
              selected={open === "transport"}
              onPress={() => toggle("transport")}
            />
          </ChipRow>
          {open === "transport" && (
            <>
              <ChipRow>
                <CabinButton
                  title={t("cabin.boulder.sameAsSupplier")}
                  selected={!draft.transporter}
                  onPress={() => update("transporter", "")}
                />
                {transporters.map((p) => (
                  <CabinButton
                    key={p.id}
                    title={p.name}
                    selected={draft.transporter === p.id}
                    onPress={() => update("transporter", p.id)}
                  />
                ))}
              </ChipRow>
              {!hideMoney && (
                <Field
                  label={t("cabin.boulder.transportAmount")}
                  value={draft.transport ?? ""}
                  set={(v) => update("transport", v)}
                  max={12}
                  keyboard={numberKeyboard(2)}
                />
              )}
            </>
          )}
          <CabinButton
            title={t(photo ? "trip.retake" : "trip.addPhoto")}
            disabled={!photos || busy}
            onPress={() => setCamera(true)}
          />
          {!!lastSaved && !!printSlip && !!plant.boulderSlipPrint && !!slipNo && (
            <CabinButton title={t("cabin.print")} onPress={() => printSlip(lastSaved)} />
          )}
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy}
            onPress={() =>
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
                saveBoulder(session, plant.id, { ...draft, tare }, new Date(trustedNow(session.db)), {
                  id,
                  attachment,
                });
                setLastSaved(draft.mode === "bulk" ? undefined : id);
                setPhoto(undefined);
                update("reg", "");
                update("trips", "");
                update("tons", "");
                update("gross", "");
                update("tare", "");
                update("transport", "");
                setOpen("");
                setFeedback(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
                engine.update();
                void engine.tick();
              })
            }
          />
        </>
      ) : (
        <>
          <CabinButton title={t(raw ? "cabin.qrCaptured" : "cabin.scanQr")} onPress={() => setCamera(true)} />
          <CabinButton title={t("cabin.passPhoto")} onPress={() => setPassCamera(true)} />
          {suggested && !readApplied && (
            <CabinButton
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
            <CabinText>
              {t(scanState === "failed" || scanState === "unclear" ? "cabin.passFields" : "web.working")}
            </CabinText>
          )}
          <ChipRow>
            {(["tp", "zrtp"] as const).map((type) => (
              <CabinButton
                key={type}
                title={type.toUpperCase()}
                selected={type === kind}
                onPress={() => setKind(type)}
              />
            ))}
          </ChipRow>
          <Field label={t("cabin.passNumber")} value={pass} set={setPass} max={40} />
          <Field
            label={t("units.brass")}
            value={brass}
            set={setBrass}
            max={10}
            keyboard={numberKeyboard(3)}
          />
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy || !pass || !brass}
            onPress={() =>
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
              })
            }
          />
        </>
      )}
      {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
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
    </ScrollView>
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
  const { busy, feedback, run } = useOperation(t);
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
  const metrics = data
    ? ([
        ["cabin.page.today", data.dashboard.trips],
        ["cabin.todaySales", formatPaise(data.dashboard.sales_paise)],
        ["cabin.cashInHand", formatPaise(data.cash.cash_in_hand_paise)],
        ["cabin.cash.expense", formatPaise(data.dashboard.expenses_paise)],
        ["units.brass", formatQuantity(data.dashboard.qty_brass_milli)],
        ["units.ton", formatQuantity(data.dashboard.qty_ton_milli)],
        ["web.dash.cashVsUpi", formatPaise(data.dashboard.upi_paise + data.dashboard.other_paise)],
        ["web.dash.udhari", formatPaise(data.dashboard.udhari_paise)],
      ] as const)
    : [];
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
      <CabinText strong>{t("cabin.page.owner")}</CabinText>
      <ChipRow>
        {quick
          .filter(([, , show]) => show)
          .map(([action, label]) => (
            <CabinButton key={action} title={t(label)} onPress={() => open(action)} />
          ))}
      </ChipRow>
      <ChipRow>
        {[{ id: "all", name: t("plant.all") }, ...session.me.plants].map((p) => (
          <CabinButton
            key={p.id}
            title={p.name}
            selected={p.id === selectedPlant}
            disabled={busy}
            onPress={() => {
              if (p.id === selectedPlant) return;
              setData(undefined);
              setPlant(p.id);
            }}
          />
        ))}
      </ChipRow>
      <CabinButton title={t("cabin.refresh")} disabled={busy} onPress={() => loader.current(selectedPlant)} />
      {metrics.map(([name, value]) => (
        <CabinCard key={name} className="p-3">
          <CabinText>{t(name)}</CabinText>
          <CabinText strong>{value}</CabinText>
        </CabinCard>
      ))}
      {data && (
        <>
          {sections?.overdue && <CabinText strong>{t("dashboard.overdueTitle")}</CabinText>}
          {data.dashboard.top_overdue.map((row) => {
            const detail = [
              row.party_name,
              formatPaise(row.balance_paise),
              t("dashboard.overdueDays", { n: row.overdue_days }),
            ].join(" · ");
            return <CabinText key={row.party_id}>{detail}</CabinText>;
          })}
          {sections?.attention && <CabinText strong>{t("cabin.needsAttention")}</CabinText>}
          {data.dashboard.alerts.some((alert) => alert.type === "low_royalty") && (
            <CabinText>{t("cabin.lowRoyalty")}</CabinText>
          )}
          {data.dashboard.alerts.some((alert) => alert.type === "low_stock") && (
            <CabinText>{t("cabin.lowStock")}</CabinText>
          )}
          {data.items.map((item) => {
            const key = `cabin.attention.${item.category}`;
            const translated = t(key);
            const label = translated === key ? t("cabin.needsAttention") : translated;
            return (
              <CabinCard
                key={JSON.stringify([item.entity, item.entity_id, item.code, item.at])}
                className="p-3"
              >
                <CabinText strong>{label}</CabinText>
                {item.ref && <CabinText>{item.ref}</CabinText>}
              </CabinCard>
            );
          })}
          <CabinText strong>{t("web.admin.resetPassword")}</CabinText>
          {data.operators.map((operator) => (
            <CabinButton
              key={operator.id}
              title={operator.name}
              onPress={() => {
                setTarget(operator);
                setPassword(undefined);
              }}
            />
          ))}
        </>
      )}
      {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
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
          <CabinText>{target.name}</CabinText>
          {!!feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
          {password ? (
            <CabinText strong>{password}</CabinText>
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
    </ScrollView>
  );
}

export function CustomerShare({
  t,
  session,
  active,
}: {
  t: T;
  session: CabinSession;
  active: () => boolean;
}) {
  const [search, setSearch] = useState("");
  const [party, setParty] = useState<string>();
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const { busy, feedback, setFeedback, run } = useOperation(t);
  const customers = operationParties(session.db, "customer", search);
  const rangeError = statementRange(from, to);
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <CabinText strong>{t("nav.customers")}</CabinText>
      <Field label={t("cabin.chooseParty")} value={search} set={setSearch} />
      <ChipRow>
        {customers.map((p) => (
          <CabinButton key={p.id} title={p.name} selected={party === p.id} onPress={() => setParty(p.id)} />
        ))}
      </ChipRow>
      <CabinText>{t("cabin.dateFrom")}</CabinText>
      <Field label={t("cabin.dateFrom")} value={from} set={setFrom} max={10} />
      <CabinText>{t("cabin.dateTo")}</CabinText>
      <Field label={t("cabin.dateTo")} value={to} set={setTo} max={10} />
      {rangeError && <CabinText accessibilityRole="alert">{t(rangeError)}</CabinText>}
      {(["statement", "trips"] as const).map((kind) => (
        <CabinButton
          key={kind}
          title={t(kind === "statement" ? "web.ledger.statement" : "web.ledger.tripListPdf")}
          disabled={!party || busy || rangeError !== null}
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
      {feedback && <CabinText accessibilityRole="alert">{feedback}</CabinText>}
    </ScrollView>
  );
}
