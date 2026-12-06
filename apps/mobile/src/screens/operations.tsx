import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { can, PAY_METHODS, type PayMethod } from "@crusherdesk/shared";
import { useEffect, useRef, useState } from "react";
import { ScrollView, TextInput } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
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
  canEndTrip,
  endTrip,
  lookupUnsigned,
  operationMessage,
  operationParties,
  ownerDashboard,
  resetOperator,
  saveBoulder,
  saveCash,
  savePass,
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
  testID,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  max?: number;
  caps?: boolean;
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
            {receipt?.slip.challanNo && (
              <CabinButton
                disabled={printing}
                title={t(receipt.status === "entered" ? "cabin.retryPrint" : "cabin.reprint")}
                onPress={() => onPrint(receipt)}
              />
            )}
            {canEndTrip(session, row) && (
              <ChipRow>
                <CabinButton title={t("cabin.cancelTrip")} onPress={() => open(id, "cancel")} />
                <CabinButton title={t("cabin.returnLoad")} onPress={() => open(id, "reject")} />
              </ChipRow>
            )}
          </CabinCard>
        );
      })}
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
                await engine.tick();
                await endTrip(session, target.id, target.kind, reason);
                setTarget(undefined);
                await engine.tick();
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
                setTrip(await lookupUnsigned(session.api, number));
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

export function CashScreen({ t, session, plant, engine, photos }: Props & { photos: boolean }) {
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
  const [choice, setChoice] = useState<(typeof actions)[number]>();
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
            <Field label={t("cabin.expenseCategory")} value={extra} set={setExtra} max={60} />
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
          {kind === "expense" && (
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
                const record = saveCash(
                  session,
                  plant.id,
                  kind === "expense"
                    ? { kind, amount, method, category: extra }
                    : kind === "handover"
                      ? { kind, amount, note: extra, recipient: party }
                      : { kind, amount, method, party },
                );
                setAmount("");
                setExtra("");
                setPhoto(undefined);
                engine.update();
                void engine.tick();
                if (kind === "expense" && photo) {
                  try {
                    await engine.expensePhoto(record, plant.id, photo);
                  } catch {
                    setFeedback(t("cabin.recordSavedPhotoFailed"));
                    return;
                  }
                }
                setFeedback(t("cabin.recordSaved"));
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

export function BoulderScreen({ t, session, plant, engine }: Props) {
  const [draft, setDraft] = useState<BoulderDraft>({
    reg: "",
    supplier: "",
    mode: "per_ton",
    trips: "",
    tons: "",
    rate: "",
  });
  const [mode, setMode] = useState<"intake" | "qr">("intake");
  const [raw, setRaw] = useState("");
  const [pass, setPass] = useState("");
  const [brass, setBrass] = useState("");
  const [camera, setCamera] = useState(false);
  const { busy, feedback, run, setFeedback } = useOperation(t);
  const update = <K extends keyof BoulderDraft>(field: K, value: BoulderDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const suppliers = operationParties(session.db, "supplier");
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <ChipRow>
        <CabinButton
          title={t("cabin.boulderIntake")}
          selected={mode === "intake"}
          onPress={() => setMode("intake")}
        />
        {plant.royaltyMode === "per_trip" && (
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
            />
          )}
          <Field label={t("cabin.ton")} value={draft.tons} set={(v) => update("tons", v)} max={10} />
          {!session.me.membership.hideMoney && (
            <Field label={t("cabin.rate")} value={draft.rate} set={(v) => update("rate", v)} max={12} />
          )}
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy}
            onPress={() =>
              run(() => {
                saveBoulder(session, plant.id, draft);
                update("reg", "");
                update("trips", "");
                update("tons", "");
                setFeedback(t("cabin.recordSaved"));
                engine.update();
                void engine.tick();
              })
            }
          />
        </>
      ) : (
        <>
          <CabinButton title={t(raw ? "cabin.qrCaptured" : "cabin.scanQr")} onPress={() => setCamera(true)} />
          <Field label={t("cabin.passNumber")} value={pass} set={setPass} max={40} />
          <Field label={t("units.brass")} value={brass} set={setBrass} max={10} />
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy || !raw || !pass || !brass}
            onPress={() =>
              run(() => {
                savePass(session, plant.id, raw, pass, brass);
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
      {camera && (
        <CabinCamera
          t={t}
          mode="qr"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setRaw}
        />
      )}
    </ScrollView>
  );
}

export function OwnerScreen({ t, session, plant, unlocked }: Props & { unlocked: () => boolean }) {
  type Data = Awaited<ReturnType<typeof ownerDashboard>>;
  const [data, setData] = useState<Data>();
  const [target, setTarget] = useState<Data["operators"][number]>();
  const [password, setPassword] = useState<string>();
  const { busy, feedback, run } = useOperation(t);
  const loader = useRef(() => {});
  loader.current = () =>
    run(async () => {
      setData(await ownerDashboard(session, plant.id, unlocked));
    });
  useEffect(() => {
    loader.current();
  }, []);
  const metrics = data
    ? ([
        ["cabin.page.today", data.dashboard.trips],
        ["cabin.todaySales", formatPaise(data.dashboard.sales_paise)],
        ["cabin.cashInHand", formatPaise(data.cash.cash_in_hand_paise)],
        ["cabin.cash.expense", formatPaise(data.dashboard.expenses_paise)],
      ] as const)
    : [];
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
      <CabinText strong>{t("cabin.page.owner")}</CabinText>
      <CabinButton title={t("cabin.refresh")} disabled={busy} onPress={() => loader.current()} />
      {metrics.map(([name, value]) => (
        <CabinCard key={name} className="p-3">
          <CabinText>{t(name)}</CabinText>
          <CabinText strong>{value}</CabinText>
        </CabinCard>
      ))}
      {data && (
        <>
          <CabinText strong>{t("cabin.needsAttention")}</CabinText>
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
