import { formatISTTime, operatorLanguage, translator } from "@crusherdesk/i18n";
import { printerProfile } from "@crusherdesk/print";
import { can, newId } from "@crusherdesk/shared";
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from "expo-network";
import { useEffect, useRef, useState } from "react";
import { AppState, Modal, ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSlipCapture } from "../adapters/capture.tsx";
import {
  askBluetooth,
  bluetoothEvents,
  bluetoothSettings,
  imageFiles,
  printerPort,
  takePhoto,
} from "../adapters/platform.android.ts";
import {
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  ChipRow,
  palette,
  ScreenShell,
  type T,
} from "../components/cabin.tsx";
import { catalog } from "../core/catalog.ts";
import { cabinEngine, type Engine, type EngineState, plantsFrom } from "../core/engine.ts";
import { checkPin, createPin, mustLock, type Pin } from "../core/pin.ts";
import { type PairedPrinter, printerController, printReceipt } from "../core/printer.ts";
import { type CabinSession, PIN_KEY, readPin, type SupportCase } from "../core/session.ts";
import { type Receipt, receiptOf, TripIssue } from "../core/trip.ts";
import { PinScreen } from "./access.tsx";
import { TripScreen } from "./trip-screen.tsx";

type Page = "trip" | "today" | "sign" | "cash" | "royalty" | "owner" | "settings" | "support";
type Exit = "expired" | "revoked" | "scope" | "logout";
type Pref = { address: string | null; profile: "58mm" | "80mm" };
const initialState: EngineState = {
  online: false,
  pending: 0,
  initializing: true,
  storageWarning: false,
  photosAllowed: false,
};
const tabs: Page[] = ["trip", "today", "sign", "cash", "royalty", "owner", "settings", "support"];

export function Workspace({
  session,
  leave,
}: {
  session: CabinSession;
  leave: (session: CabinSession, reason: Exit) => Promise<void>;
}) {
  const { db, vault } = session;
  const lockedRole = session.me.membership.role === "owner" || session.me.membership.role === "partner";
  const language =
    lockedRole && (session.me.user.language === "hi" || session.me.user.language === "en")
      ? session.me.user.language
      : operatorLanguage;
  const t = translator(language);
  const [engine, setEngine] = useState<Engine>();
  const [closing, setClosing] = useState(false);
  const [state, setState] = useState(initialState);
  const [printOnline, setPrintOnline] = useState(false);
  const [page, setPage] = useState<Page>("trip");
  const [plantId, setPlantId] = useState(db.state("cabin.plant"));
  const [pin, setPin] = useState<Pin | null>(null);
  const [pinLoading, setPinLoading] = useState(lockedRole);
  const [locked, setLocked] = useState(lockedRole);
  const [pinBusy, setPinBusy] = useState(false);
  const checkingPin = useRef(false);
  const denying = useRef(lockedRole);
  const [pinError, setPinError] = useState("");
  const [prefs, setPrefs] = useState<Pref>(() => {
    const raw = db.state("cabin.printer");
    return raw ? (JSON.parse(raw) as Pref) : { address: null, profile: "58mm" };
  });
  const pref = useRef(prefs);
  const [printer] = useState(() =>
    printerController(printerPort, () => pref.current.address, setPrintOnline),
  );
  const [pages, setPages] = useState(false);
  const [slips, setSlips] = useState(false);
  const [receiptId, setReceiptId] = useState<string>();
  const [job, setJob] = useState(false);
  const [failedPrint, setFailedPrint] = useState(false);
  const sending = useRef(false);
  const { capture, document } = useSlipCapture();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compact = height - insets.top - insets.bottom < 640;

  useEffect(() => {
    let relevant = true;
    let backgroundAt: number | null = null;
    const live = cabinEngine({
      session,
      files: imageFiles(session.device.id),
      onChange: setState,
      onIdentity: () => undefined,
      onClosing: () => {
        denying.current = true;
        setClosing(true);
      },
      onExit: (reason) => leave(session, reason),
    });
    setEngine(live);
    const setReachability = (network: NetworkState) => {
      if (relevant) live.network(network.isConnected === true && network.isInternetReachable !== false);
    };
    live.update();
    void getNetworkStateAsync()
      .then(setReachability)
      .catch(() => live.network(false));
    const internet = addNetworkStateListener(setReachability);
    const bluetooth = bluetoothEvents(() => setPrintOnline(false));
    const app = AppState.addEventListener("change", (status) => {
      if (status !== "active") {
        backgroundAt ??= Date.now();
        return;
      }
      if (lockedRole && mustLock(backgroundAt, Date.now())) {
        denying.current = true;
        setLocked(true);
        setReceiptId(undefined);
        setSlips(false);
        setPages(false);
      }
      backgroundAt = null;
      void live.tick();
      void printer.reconnect();
    });
    if (lockedRole)
      void readPin(vault)
        .then((saved) => {
          if (relevant) {
            setPin(saved);
            setPinLoading(false);
          }
        })
        .catch(() => {
          if (relevant) setPinError("cabin.setup");
        });
    void printer.reconnect();
    return () => {
      relevant = false;
      app.remove();
      bluetooth();
      internet.remove();
      void live.stop();
    };
  }, [leave, lockedRole, printer, session, vault]);

  const plants = plantsFrom(session.me);
  const plant = plants.find((item) => item.id === plantId) ?? plants[0];
  const current = receiptId && !locked ? receiptOf(db, receiptId) : undefined;
  const receiptLabel = current ? `${current.slip.vehicleReg} · ${current.slip.partyName}` : "";
  const hideMoney = session.me.membership.hideMoney;
  const openPages = () => setPages(true);

  function go(route: Page) {
    setPages(false);
    setPage(route);
  }

  function savePrinter(next: Pref) {
    db.setState("cabin.printer", JSON.stringify(next));
    pref.current = next;
    setPrefs(next);
    setPrintOnline(false);
    void printer.reconnect();
  }

  function showPrinter() {
    if (!pref.current.address) go("settings");
    else void printer.reconnect();
  }

  function makePrint(receipt: Receipt) {
    const receiptPlant = plants.find((item) => item.id === receipt.plantId);
    if (!receiptPlant || !engine?.active || denying.current || sending.current || !receipt.slip.challanNo)
      return;
    sending.current = true;
    setJob(true);
    setFailedPrint(false);
    void printReceipt({
      db,
      id: receipt.id,
      plant: receiptPlant,
      hideMoney,
      printer,
      capture,
      profile: printerProfile(pref.current.profile),
      active: () => engine.active,
      result: (ok, traceId) => engine.printResult(ok, traceId, receipt.id),
    })
      .then((ok) => {
        if (engine.active) setFailedPrint(!ok);
      })
      .catch(() => {
        if (engine.active) setFailedPrint(true);
      })
      .finally(() => {
        sending.current = false;
        if (engine.active) setJob(false);
      });
  }

  function verifyPin(code: string) {
    if (checkingPin.current || !engine?.active) return;
    checkingPin.current = true;
    setPinBusy(true);
    setPinError("");
    void (async () => {
      const next = pin ? await checkPin(code, pin, vault.hash) : null;
      const record = next?.record ?? (await createPin(code, vault.salt(), vault.hash));
      await vault.set(PIN_KEY, JSON.stringify(record));
      if (!engine.active) return;
      setPin(record);
      if (next?.signInAgain) {
        await engine.stop();
        await leave(session, "expired");
      } else if (!next || next.unlocked) {
        denying.current = false;
        setLocked(false);
      } else setPinError("cabin.pinWrong");
    })()
      .catch(() => setPinError("cabin.setup"))
      .finally(() => {
        checkingPin.current = false;
        setPinBusy(false);
      });
  }

  const nav = tabs
    .filter((route) => route !== "owner" || lockedRole)
    .map((route) => (
      <CabinButton
        key={route}
        title={t(`cabin.page.${route}`)}
        selected={page === route}
        onPress={() => go(route)}
      />
    ));
  if (closing)
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <CabinText>{t("cabin.working")}</CabinText>
      </View>
    );
  return (
    <View className="flex-1 bg-background">
      <ScreenShell
        t={t}
        printOnline={printOnline}
        state={state}
        onPrinter={showPrinter}
        onSupport={() => go("support")}
      >
        {locked ? (
          <View className="flex-1" />
        ) : (
          <>
            {page === "trip" && plant && engine && can(session.me.membership, "trip.create") && (
              <TripScreen
                key={plant.id}
                t={t}
                plant={plant}
                data={catalog(db, plant, language)}
                hideMoney={hideMoney}
                printOnline={printOnline}
                storageWarning={state.storageWarning}
                photosAllowed={state.photosAllowed}
                numberAvailable={(prefix) =>
                  db.one(
                    "SELECT id FROM local_number_blocks WHERE prefix = ? AND next_no <= end_no LIMIT 1",
                    prefix,
                  ) !== undefined
                }
                capturePhoto={() => takePhoto(session.device.id, () => engine.active)}
                onPages={compact ? openPages : undefined}
                onSlips={() => setSlips(true)}
                onSave={async (draft, photo) => {
                  if (denying.current || !engine.active) throw new TripIssue("cabin.signIn");
                  return engine.create(draft, plant, photo);
                }}
                onReceipt={(receipt) => {
                  setFailedPrint(false);
                  setReceiptId(receipt.id);
                  if (printOnline) makePrint(receipt);
                }}
              />
            )}
            {page === "trip" && (!engine || !plant || !can(session.me.membership, "trip.create")) && (
              <View className="flex-1 gap-2 p-3">
                <CabinText>
                  {t(!engine ? "cabin.working" : plant ? "cabin.tripAccess" : "cabin.noPlant")}
                </CabinText>
                {compact && <CabinButton title={t("nav.more")} onPress={openPages} />}
              </View>
            )}
            {page === "settings" && (
              <PrinterSettings
                t={t}
                prefs={prefs}
                save={savePrinter}
                list={printer.paired}
                plants={plants}
                selectedPlant={plant?.id}
                selectPlant={(id) => {
                  db.setState("cabin.plant", id);
                  setPlantId(id);
                }}
                signOut={
                  lockedRole && engine
                    ? () => {
                        void engine.stop().then(() => leave(session, "logout"));
                      }
                    : undefined
                }
              />
            )}
            {page === "support" && engine && <SupportScreen t={t} engine={engine} plantId={plant?.id} />}
            {page !== "trip" && page !== "settings" && page !== "support" && (
              <View className="flex-1 p-3">
                <CabinCard className="gap-3 p-3">
                  <CabinText strong>{t(`cabin.page.${page}`)}</CabinText>
                  <CabinText>{t("cabin.coming")}</CabinText>
                  {page === "today" && (
                    <CabinButton title={t("cabin.savedSlips")} onPress={() => setSlips(true)} />
                  )}
                </CabinCard>
              </View>
            )}
            {(page !== "trip" || !compact) && <ChipRow>{nav}</ChipRow>}
          </>
        )}
      </ScreenShell>
      {document}
      {locked && (
        <Modal visible onRequestClose={() => undefined}>
          {pinLoading ? (
            <View className="flex-1 items-center justify-center bg-background">
              <CabinText>{t(pinError || "cabin.working")}</CabinText>
            </View>
          ) : (
            <PinScreen
              t={t}
              setup={!pin}
              busy={pinBusy}
              error={pinError ? t(pinError) : undefined}
              submit={verifyPin}
            />
          )}
        </Modal>
      )}
      {pages && !locked && (
        <CabinSheet t={t} title={t("nav.more")} onClose={() => setPages(false)}>
          {nav}
        </CabinSheet>
      )}
      {slips && !locked && !current && (
        <CabinSheet t={t} title={t("cabin.savedSlips")} onClose={() => setSlips(false)}>
          <SavedSlips
            session={session}
            plantId={plant?.id}
            t={t}
            select={(receipt) => {
              setFailedPrint(false);
              setReceiptId(receipt.id);
            }}
          />
        </CabinSheet>
      )}
      {current && !locked && (
        <CabinSheet t={t} title={t("cabin.saved")} onClose={() => setReceiptId(undefined)}>
          <CabinText strong>{current.slip.challanNo ?? t("cabin.numberPending")}</CabinText>
          <CabinText>{receiptLabel}</CabinText>
          <CabinText accessibilityRole="alert">
            {t(
              job
                ? "cabin.printing"
                : failedPrint
                  ? "cabin.printFailed"
                  : current.status === "printed"
                    ? "cabin.printed"
                    : "cabin.notPrinted",
            )}
          </CabinText>
          {Boolean(current.slip.challanNo) && (
            <CabinButton
              tone="primary"
              disabled={job}
              title={t(current.status === "printed" ? "cabin.reprint" : "cabin.retryPrint")}
              onPress={() => makePrint(current)}
            />
          )}
          <CabinButton title={t("common.close")} onPress={() => setReceiptId(undefined)} />
        </CabinSheet>
      )}
    </View>
  );
}

function SavedSlips({
  session,
  plantId,
  t,
  select,
}: {
  session: CabinSession;
  plantId: string | undefined;
  t: T;
  select: (receipt: Receipt) => void;
}) {
  const records = session.db.all<{ id: string }>(
    "SELECT id FROM cabin_receipts WHERE plant_id = ? ORDER BY saved_at DESC LIMIT 20",
    plantId ?? "",
  );
  return records.length === 0 ? (
    <CabinText>{t("cabin.noSlips")}</CabinText>
  ) : (
    records.map(({ id }) => {
      const receipt = receiptOf(session.db, id);
      return (
        receipt && (
          <CabinButton
            key={id}
            title={receipt.slip.challanNo ?? t("cabin.numberPending")}
            hint={`${receipt.slip.vehicleReg} · ${formatISTTime(receipt.slip.deviceAt)}`}
            onPress={() => select(receipt)}
          />
        )
      );
    })
  );
}

function PrinterSettings({
  t,
  prefs,
  save,
  list,
  plants,
  selectedPlant,
  selectPlant,
  signOut,
}: {
  t: T;
  prefs: Pref;
  save: (next: Pref) => void;
  list: () => Promise<PairedPrinter[]>;
  plants: ReturnType<typeof plantsFrom>;
  selectedPlant: string | undefined;
  selectPlant: (id: string) => void;
  signOut?: () => void;
}) {
  const [printers, setPrinters] = useState<PairedPrinter[]>([]);
  const [error, setError] = useState("");
  function find() {
    setError("");
    void (async () => {
      if (!(await askBluetooth())) {
        setError("cabin.bluetoothPermission");
        return;
      }
      const result = await list();
      setPrinters(result);
      if (!result.length) setError("cabin.noPrinters");
    })().catch(() => setError("cabin.printerDisconnected"));
  }
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
      {plants.length > 1 && (
        <>
          <CabinText strong>{t("cabin.choosePlant")}</CabinText>
          {plants.map((plant) => (
            <CabinButton
              key={plant.id}
              title={plant.name}
              selected={selectedPlant === plant.id}
              onPress={() => selectPlant(plant.id)}
            />
          ))}
        </>
      )}
      <CabinText strong>{t("cabin.page.settings")}</CabinText>
      <CabinButton
        title={t("cabin.androidBluetooth")}
        onPress={() => {
          void bluetoothSettings().catch(() => setError("cabin.printerDisconnected"));
        }}
      />
      <CabinButton title={t("cabin.findPrinters")} tone="primary" onPress={find} />
      {!!error && <CabinText accessibilityRole="alert">{t(error)}</CabinText>}
      {printers.map((item) => (
        <CabinButton
          key={item.address}
          title={item.name}
          selected={prefs.address === item.address}
          onPress={() => save({ ...prefs, address: item.address })}
        />
      ))}
      <CabinText strong>{t("cabin.paperWidth")}</CabinText>
      <View className="flex-row gap-2">
        {(["58mm", "80mm"] as const).map((profile) => (
          <CabinButton
            key={profile}
            title={t(`cabin.paper.${profile}`)}
            selected={prefs.profile === profile}
            onPress={() => save({ ...prefs, profile })}
            style={{ flex: 1 }}
          />
        ))}
      </View>
      {signOut && <CabinButton title={t("cabin.signOut")} onPress={signOut} />}
    </ScrollView>
  );
}

function SupportScreen({ t, engine, plantId }: { t: T; engine: Engine; plantId: string | undefined }) {
  const [category, setCategory] = useState<SupportCase["category"]>("print");
  const [note, setNote] = useState("");
  const [submitted, setSubmitted] = useState<string>();
  const caseNo = submitted ? engine.caseNumber(submitted) : undefined;
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3" keyboardShouldPersistTaps="handled">
      <CabinText strong>{t("web.support.title")}</CabinText>
      {submitted ? (
        <>
          <CabinText accessibilityRole="alert">
            {caseNo ? t("web.support.receipt", { number: caseNo }) : t("cabin.reportQueued")}
          </CabinText>
          <CabinButton
            title={t("web.support.another")}
            onPress={() => {
              setSubmitted(undefined);
              setNote("");
            }}
          />
        </>
      ) : (
        <>
          <CabinText>{t("web.support.category")}</CabinText>
          {(["print", "totals", "missing", "stuck", "other"] as const).map((value) => (
            <CabinButton
              key={value}
              title={t(`web.support.category.${value}`)}
              selected={category === value}
              onPress={() => setCategory(value)}
            />
          ))}
          <TextInput
            className="min-h-14 rounded-lg border-[1.5px] border-border bg-card px-2 text-base text-foreground"
            value={note}
            onChangeText={setNote}
            maxLength={200}
            multiline
            accessibilityLabel={t("web.support.noteHint")}
            placeholder={t("web.support.noteHint")}
            placeholderTextColor={palette.secondary}
          />
          <CabinButton
            title={t("web.support.send")}
            tone="primary"
            onPress={() => {
              const id = newId();
              engine.report({
                id,
                category,
                note: note.trim() || undefined,
                happened_at: new Date().toISOString(),
                screen: "cabin",
                plant_id: plantId,
              });
              setSubmitted(id);
            }}
          />
        </>
      )}
    </ScrollView>
  );
}
