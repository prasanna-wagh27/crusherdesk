import { formatIST, operatorLanguage, translator } from "@crusherdesk/i18n";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { printerProfile } from "@crusherdesk/print";
import { addDays, businessDateIST, can, canEditMaterial, canEditVehicle } from "@crusherdesk/shared";
import { readLocalRow, trustedNow } from "@crusherdesk/sync";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, BackHandler, Modal, View } from "react-native";
import { useSlipCapture } from "../adapters/capture.tsx";
import {
  bluetoothEvents,
  bluetoothOn,
  imageFiles,
  pendingPhoto,
  printerPort,
  takePhoto,
  watchConnectivity,
} from "../adapters/platform.android.ts";
import {
  CabinButton,
  CabinSheet,
  CabinText,
  CloseButton,
  Loading,
  PageGuard,
  palette,
  ScreenShell,
  type T,
  TabBar,
} from "../components/cabin.tsx";
import { Choices, Notice } from "../components/kit.tsx";
import { activity, dispatches } from "../core/activity.ts";
import { backTarget, forRole, royaltyPage, shouldAutoPrint, signOutPrompt } from "../core/cabin-ui.ts";
import { catalog, rates } from "../core/catalog.ts";
import { cabinEngine, type Engine, type EngineState, plantsFrom } from "../core/engine.ts";
import {
  cabinEditItems,
  canEndTrip,
  dashboardViewer,
  type FuelDraft,
  todayTrips,
} from "../core/operations.ts";
import {
  checkPin,
  createPin,
  forgottenPin,
  mustLock,
  PIN_READ_MS,
  type Pin,
  pinNeedsSave,
  slowPin,
  triesLeft,
  withinTime,
} from "../core/pin.ts";
import { printBoulderSlip, printerController, printReceipt } from "../core/printer.ts";
import { type CabinSession, PIN_KEY, readPin, writePin } from "../core/session.ts";
import { draftKey, type Receipt, receiptOf, TripIssue } from "../core/trip.ts";
import { PinScreen } from "./access.tsx";
import { BoulderScreen, CashScreen, DieselScreen } from "./entries.tsx";
import { HomeScreen } from "./home.tsx";
import { CustomerEditor, MaterialList, RateEditor, VehicleList } from "./masters.tsx";
import {
  CustomerShare,
  OperatorPasswords,
  OwnerScreen,
  type QuickAction,
  SignScreen,
  TodayScreen,
} from "./operations.tsx";
import {
  FeatureSettings,
  type MoreItem,
  MorePages,
  type Pref,
  PrinterSetup,
  SavedReceipt,
  SettingsScreen,
  SupportScreen,
  TripSaved,
} from "./settings.tsx";
import { TripEditSheet } from "./trip-change.tsx";
import { TripScreen } from "./trip-screen.tsx";

type Page =
  | "home"
  | "trip"
  | "today"
  | "sign"
  | "cash"
  | "diesel"
  | "royalty"
  | "materials"
  | "vehicles"
  | "settings"
  | "support"
  | "customers";
type Exit = "expired" | "revoked" | "scope" | "logout";
const PIN_SAVE_MS = 20_000;
/** PINs saved before the faster hash take one slow check on a budget phone; it is re-saved fast after. */
const PIN_SLOW_MS = 120_000;
const initialState: EngineState = {
  online: false,
  pending: 0,
  rejected: 0,
  initializing: true,
  storageWarning: false,
  photosAllowed: false,
};
/** Pages in the More sheet. Home, Trips, New trip and Customers are the bottom tabs. */
const tabs: Page[] = ["sign", "cash", "diesel", "royalty", "materials", "vehicles", "settings"];

export function Workspace({
  session,
  leave,
}: {
  session: CabinSession;
  leave: (session: CabinSession, reason: Exit, scope?: CabinSession["me"]) => Promise<void>;
}) {
  const { db, vault } = session;
  const lockedRole = session.me.membership.role === "owner" || session.me.membership.role === "partner";
  const language =
    session.me.user.language === "hi" || session.me.user.language === "en"
      ? session.me.user.language
      : operatorLanguage;
  const t = forRole(translator(language), session.me.membership.role);
  const [engine, setEngine] = useState<Engine>();
  const [closing, setClosing] = useState(false);
  const [state, setState] = useState(initialState);
  const [printOnline, setPrintOnline] = useState(false);
  const [page, setPage] = useState<Page>("home");
  const [cashEntry, setCashEntry] = useState<"expense" | "in" | "out" | "handover">();
  const [dieselFill, setDieselFill] = useState<Pick<FuelDraft, "amount" | "payMethod">>();
  // A trip or customer opened from Home's lists; cleared by the next go().
  const [focus, setFocus] = useState<string>();
  // The cash or diesel add form is open: it takes the whole screen, like New trip.
  const [formOpen, setFormOpen] = useState(false);
  const [plantId, setPlantId] = useState(db.state("cabin.plant"));
  const [pin, setPin] = useState<Pin | null>(null);
  const [pinLoading, setPinLoading] = useState(lockedRole);
  const [locked, setLocked] = useState(lockedRole);
  const [pinBusy, setPinBusy] = useState(false);
  const checkingPin = useRef(false);
  const denying = useRef(lockedRole);
  const [pinError, setPinError] = useState("");
  const [pinTries, setPinTries] = useState<number>();
  const [pinSlow, setPinSlow] = useState(false);
  const [pinAttempt, setPinAttempt] = useState(0);
  /** Change PIN from Settings: "verify" asks for the current PIN, "new" sets the next one. */
  const [changePin, setChangePin] = useState<"verify" | "new">();
  const [forgotPin, setForgotPin] = useState(false);
  const [languageError, setLanguageError] = useState(false);

  const [prefs, setPrefs] = useState<Pref>(() => {
    const raw = db.state("cabin.printer");
    const plant = session.me.plants.find((p) => p.id === plantId) ?? session.me.plants[0];
    return raw
      ? (JSON.parse(raw) as Pref)
      : { address: null, profile: plant?.settings?.paper === "80mm" ? "80mm" : "58mm" };
  });
  const pref = useRef(prefs);
  const [printer] = useState(() =>
    printerController(printerPort, () => pref.current.address, setPrintOnline),
  );
  const [pages, setPages] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pickPlant, setPickPlant] = useState(false);
  const [receiptId, setReceiptId] = useState<string>();
  /** The trip just saved (its sheet is open), whether it went to the printer, and an edit in progress. */
  const [saved, setSaved] = useState<{ id: string; print: boolean }>();
  const [editTrip, setEditTrip] = useState<string>();
  const [confirmation, setConfirmation] = useState<{
    message: string;
    number?: string;
    boulderId?: string;
  }>();
  /** Bumped by the page guard's Home button so a page that failed to draw gets a fresh try. */
  const [guardTry, setGuardTry] = useState(0);
  const [job, setJob] = useState(false);
  const [failedPrint, setFailedPrint] = useState(false);
  const [checkPaper, setCheckPaper] = useState(false);
  const sending = useRef(false);
  const { capture, document } = useSlipCapture();

  useEffect(() => {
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
      onExit: (reason, scope) => leave(session, reason, scope),
    });
    setEngine(live);
    live.update();
    const stopNetwork = watchConnectivity(live.network);
    const bluetooth = bluetoothEvents(() => setPrintOnline(false));
    const app = AppState.addEventListener("change", (status) => {
      if (status !== "active") {
        backgroundAt ??= Date.now();
        return;
      }
      if (lockedRole && mustLock(backgroundAt, Date.now())) {
        denying.current = true;
        setLocked(true);
        // A real lock ends any Change PIN in progress, so Cancel can't skip it.
        setChangePin(undefined);
        setReceiptId(undefined);
        setConfirmation(undefined);
        setPages(false);
      }
      backgroundAt = null;
      void live.tick();
      void printer.reconnect();
    });
    void printer.reconnect();
    return () => {
      app.remove();
      bluetooth();
      stopNetwork();
      void live.stop();
    };
  }, [leave, lockedRole, printer, session]);

  // The saved PIN. A read that fails or hangs shows Try again and Sign in again instead of a dead screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pinAttempt re-runs the read when Try again is pressed.
  useEffect(() => {
    if (!lockedRole) return;
    let relevant = true;
    setPinLoading(true);
    setPinError("");
    void withinTime(readPin(vault), PIN_READ_MS)
      .then((saved) => {
        if (!relevant) return;
        setPin(saved);
        setPinLoading(false);
      })
      .catch(() => {
        if (relevant) setPinError("cabin.pinUnreadable");
      });
    return () => {
      relevant = false;
    };
  }, [lockedRole, vault, pinAttempt]);

  // Android back: any page but Home returns to Home instead of closing the app. Sheets and the PIN
  // screen are Modals and handle back themselves (onRequestClose).
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    const target = backTarget(page);
    if (!target || locked || closing) return false;
    go(target);
    return true;
  };
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => back.current());
    return () => listener.remove();
  }, []);

  // The Diesel Log reads its prefill once when it opens; a later plant switch must not bring it back.
  useEffect(() => {
    if (dieselFill) setDieselFill(undefined);
  }, [dieselFill]);

  const plants = plantsFrom(session.me);
  const plant = plants.find((item) => item.id === plantId) ?? plants[0];
  // Catalog and today's trips read the phone's database. They are read again only when the data really
  // changes (a pull moves the cursor, a save or upload moves the counts) and only on the page that shows
  // them, not on every 15 s sync tick: on budget phones that re-read stuttered typing.
  const dataKey = `${db.state("cursor") ?? ""}:${state.pending}:${state.rejected}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataKey is the change signal; plant is rebuilt each render.
  const tripData = useMemo(
    () => (plant && page === "trip" ? catalog(db, plant, language) : undefined),
    [db, plant?.id, language, page === "trip", dataKey],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataKey signals trip changes; receipts change on print too.
  const homeEntries = useMemo(
    () => (plant && page === "home" ? todayTrips(db, plant.id) : []),
    [db, plant?.id, page === "home", dataKey, receiptId, job],
  );
  const hideMoney = session.me.membership.hideMoney;
  const date = businessDateIST(new Date());
  // biome-ignore lint/correctness/useExhaustiveDependencies: state signals incoming rate and trip changes.
  const local = useMemo(
    () => ({
      prices: plant && !hideMoney && page === "trip" ? rates(db, plant.id) : [],
      week:
        plant && page === "home" && !dashboardViewer(session.me.membership)
          ? activity(dispatches(db, [plant.id], addDays(date, -6), date), date)
          : undefined,
    }),
    [db, plant?.id, page, hideMoney, date, session.me.membership, state],
  );
  const slipNo =
    confirmation?.boulderId && !locked && plant?.boulderSlipPrint && prefs.address
      ? readLocalRow(db, "boulder_entries", confirmation.boulderId)?.entryNo
      : null;
  // Owners and partners who see money get the dashboard as their home; everyone else the cabin home.
  const ownerHome = dashboardViewer(session.me.membership);

  // Spec ux-print #3: entries the server turned down reach the owner's Needs Attention; staff see nothing
  // new, and they can't clear them here, so those entries neither show nor hold up their sign-out.
  const manager = session.me.membership.role === "owner" || session.me.membership.role === "partner";
  const shown = manager ? state : { ...state, rejected: 0 };
  const signOutWarning = signOutPrompt(shown.pending + shown.rejected);
  const openPages = () => setPages(true);

  function finishEntry(message: string, boulderId?: string, number?: string) {
    if (!engine?.active || denying.current) return;
    go("home");
    setConfirmation({ message, boulderId, number });
  }

  function go(route: Page) {
    setConfirmation(undefined);
    setPages(false);
    setCashEntry(undefined);
    setDieselFill(undefined);
    setFocus(undefined);
    setPage(route);
  }

  function quick(action: QuickAction) {
    if (action === "expense" || action === "in" || action === "out" || action === "handover") {
      go("cash");
      setCashEntry(action);
    } else if (action === "diesel") {
      // The Home डिझेल card's + starts an entry, like जमा and खर्च.
      go("diesel");
      setDieselFill({});
    } else go(action);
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
    // A red pill is often just Bluetooth off: ask Android to turn it on before reconnecting.
    else void bluetoothOn().then(() => printer.reconnect());
  }

  function makePrint(receipt: Receipt) {
    const receiptPlant = plants.find((item) => item.id === receipt.plantId);
    if (!receiptPlant || !engine?.active || denying.current || sending.current || !receipt.slip.challanNo)
      return;
    sending.current = true;
    setJob(true);
    setFailedPrint(false);
    setCheckPaper(false);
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
      partial: () => {
        if (engine.active) setCheckPaper(true);
      },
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

  function makeBoulderPrint(id: string) {
    if (!plant || !engine?.active || denying.current || sending.current) return;
    sending.current = true;
    setJob(true);
    setFailedPrint(false);
    setCheckPaper(false);
    void printBoulderSlip({
      db,
      id,
      plant,
      hideMoney,
      printer,
      capture,
      profile: printerProfile(pref.current.profile),
      active: () => engine.active,
      partial: () => {
        if (engine.active) setCheckPaper(true);
      },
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

  function signInAgain(forget: boolean) {
    setForgotPin(false);
    void (async () => {
      // Forgot PIN marks the record so the next sign-in drops it and asks for a new PIN.
      if (forget && pin) await withinTime(vault.set(PIN_KEY, JSON.stringify(forgottenPin(pin))), PIN_SAVE_MS);
    })()
      .catch(() => undefined)
      .then(() => (engine ? engine.stop() : undefined))
      .then(() => leave(session, "expired"));
  }

  function verifyPin(code: string) {
    if (checkingPin.current) return;
    if (!engine?.active) {
      // The pad already cleared the digits, so say so instead of dropping them silently.
      setPinError("cabin.pinTryAgain");
      return;
    }
    checkingPin.current = true;
    const creating = !pin || changePin === "new";
    const slow = !creating && slowPin(pin);
    setPinSlow(slow);
    setPinBusy(true);
    setPinError("");
    setPinTries(undefined);
    void withinTime(
      writePin(vault, async () => {
        const next = creating || !pin ? null : await checkPin(code, pin, vault.hash);
        const record = next?.record ?? (await createPin(code, vault.salt(), vault.hash));
        if (!engine.active) return;
        if (!next || pinNeedsSave(pin, record)) {
          await vault.set(PIN_KEY, JSON.stringify(record));
          if (!engine.active) return;
        }
        setPin(record);
        if (next?.signInAgain) {
          await engine.stop();
          await leave(session, "expired");
        } else if (next && !next.unlocked) {
          setPinError("cabin.pinWrong");
          setPinTries(triesLeft(record));
        } else if (changePin === "verify") {
          setChangePin("new");
        } else {
          setChangePin(undefined);
          denying.current = false;
          setLocked(false);
        }
      }),
      slow ? PIN_SLOW_MS : PIN_SAVE_MS,
    )
      .catch((error: unknown) =>
        setPinError(
          error instanceof Error && error.message === "cabin.pinSlow"
            ? "cabin.pinSlow"
            : "cabin.pinSaveFailed",
        ),
      )
      .finally(() => {
        checkingPin.current = false;
        setPinBusy(false);
        setPinSlow(false);
      });
  }

  function startChangePin() {
    if (!pin || !engine?.active) return;
    setPinError("");
    setPinTries(undefined);
    setChangePin("verify");
    denying.current = true;
    setLocked(true);
  }

  function cancelChangePin() {
    if (pinBusy) return;
    setChangePin(undefined);
    setPinError("");
    setPinTries(undefined);
    denying.current = false;
    setLocked(false);
  }

  const more: MoreItem[] = tabs
    .filter((route) => route !== "diesel" || (!!plant && can(session.me.membership, "fuel.create", plant.id)))
    .filter((route) => route !== "royalty" || (!!plant && royaltyPage(plant)))
    .filter((route) => route !== "materials" || (!!plant && canEditMaterial(session.me.membership, plant.id)))
    .filter((route) => route !== "vehicles" || canEditVehicle(session.me.membership))
    .map((route) => ({
      id: route,
      testID: `cabin-nav-${route}`,
      title: t(
        route === "royalty" && plant?.boulderIntake && plant.royaltyMode === "off"
          ? "cabin.boulderIntake"
          : route === "settings"
            ? "nav.settings"
            : route === "materials" || route === "vehicles"
              ? `web.entity.${route}`
              : `cabin.page.${route}`,
      ),
      detail: t(`cabin.more.hint.${route}`),
      selected: page === route,
      onPress: () => go(route),
    }));
  if (closing) return <Loading text={t("cabin.working")} />;
  return (
    <View className="flex-1 bg-background">
      <ScreenShell
        t={t}
        printOnline={prefs.address ? printOnline : null}
        state={shown}
        onPrinter={showPrinter}
        onSupport={() => go("support")}
        tabs={
          !locked &&
          page !== "trip" &&
          !formOpen && (
            <TabBar
              main={{
                id: "trip",
                testID: "cabin-nav-trip",
                title: t("trip.title"),
                icon: "plus",
                selected: false,
                onPress: () => go("trip"),
              }}
              tabs={[
                {
                  id: "home",
                  testID: "cabin-nav-home",
                  title: t("cabin.tab.home"),
                  icon: "home",
                  selected: page === "home",
                  onPress: () => go("home"),
                },
                {
                  id: "today",
                  testID: "cabin-nav-today",
                  title: t("cabin.tab.trips"),
                  icon: "truck",
                  selected: page === "today",
                  onPress: () => go("today"),
                },
                {
                  id: "customers",
                  testID: "cabin-nav-customers",
                  title: t("nav.customers"),
                  icon: "users",
                  selected: page === "customers",
                  onPress: () => go("customers"),
                },
                {
                  id: "more",
                  testID: "cabin-more",
                  title: t("nav.more"),
                  icon: "grid",
                  selected: pages || !["home", "today", "customers"].includes(page),
                  onPress: openPages,
                },
              ]}
            />
          )
        }
        place={
          plant && {
            company: session.me.company?.name ?? "",
            plant: plant.name,
            onSwitch: plants.length > 1 && !locked ? () => setPickPlant(true) : undefined,
          }
        }
      >
        <PageGuard
          t={t}
          resetKey={`${page}:${guardTry}`}
          home={() => {
            setGuardTry((n) => n + 1);
            go("home");
          }}
        >
          {!locked && page === "home" && confirmation && (
            <View
              testID="cabin-home-confirmation"
              style={{
                backgroundColor: palette.brandSoft,
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 14,
                gap: 8,
              }}
            >
              <View style={{ flex: 1, paddingVertical: 8 }} accessibilityLiveRegion="polite">
                <CabinText strong>{confirmation.message}</CabinText>
                {!!confirmation.number && (
                  <CabinText testID="cabin-saved-number">{confirmation.number}</CabinText>
                )}
              </View>
              {!!slipNo && confirmation.boulderId && (
                <CabinButton
                  ghost
                  icon="printer"
                  disabled={job}
                  title={t("cabin.print")}
                  onPress={() => {
                    if (confirmation.boulderId) makeBoulderPrint(confirmation.boulderId);
                  }}
                />
              )}
              <CloseButton label={t("common.close")} onPress={() => setConfirmation(undefined)} />
            </View>
          )}
          {state.stockWarning && !locked && (page === "home" || page === "trip" || page === "today") && (
            <CabinButton
              tone="warning"
              icon="alert-triangle"
              lines={2}
              height={52}
              title={t("web.trips.flag.oversell_warning")}
              hint={t("common.close")}
              onPress={() => engine?.dismissStockWarning()}
              style={{ margin: 10, marginBottom: 0 }}
            />
          )}
          {!locked && page === "home" && plant && ownerHome && engine && (
            <OwnerScreen
              key={plant.id}
              t={t}
              session={session}
              plant={plant}
              engine={engine}
              recent={homeEntries}
              revision={state}
              open={quick}
              openTrip={(id) => {
                go("today");
                setFocus(id);
              }}
              openCustomer={(id) => {
                go("customers");
                setFocus(id);
              }}
              unlocked={() => engine.active && !denying.current}
            />
          )}
          {!locked && page === "home" && plant && !ownerHome && (
            <HomeScreen
              t={t}
              subtitle={`${formatIST(new Date(), language, { weekday: "short", day: "numeric", month: "short" })} · ${plant.name}`}
              entries={homeEntries}
              week={local.week}
              language={language}
              printer={!!prefs.address}
              printing={job}
              onToday={() => go("today")}
              onPrint={(receipt) => {
                setReceiptId(receipt.id);
                makePrint(receipt);
              }}
            />
          )}
          {locked ? (
            <View className="flex-1" />
          ) : (
            <>
              {page === "trip" && plant && engine && can(session.me.membership, "trip.create", plant.id) && (
                <TripScreen
                  key={plant.id}
                  t={t}
                  plant={plant}
                  data={tripData!}
                  prices={local.prices}
                  hideMoney={hideMoney}
                  canDiscount={can(session.me.membership, "trip.price", plant.id)}
                  canOverrideCredit={can(session.me.membership, "credit.override", plant.id)}
                  canGate={can(session.me.membership, "payment.in.gate", plant.id)}
                  now={() => new Date(trustedNow(db))}
                  customerEditor={(name, close, created) => (
                    <CustomerEditor
                      session={session}
                      engine={engine}
                      t={t}
                      initialName={name}
                      close={close}
                      created={created}
                    />
                  )}
                  storageWarning={state.storageWarning}
                  clockUnknown={state.clockUnknown}
                  photosAllowed={state.photosAllowed}
                  numberAvailable={(prefix) =>
                    db.one(
                      "SELECT id FROM local_number_blocks WHERE prefix = ? AND next_no <= end_no LIMIT 1",
                      prefix,
                    ) !== undefined
                  }
                  capturePhoto={(target) =>
                    takePhoto(session.device.id, () => engine.active, {
                      ...target,
                      plantId: plant.id,
                      userId: session.me.user.id,
                      deviceId: session.device.id,
                    })
                  }
                  recoverPhoto={(draftId) =>
                    pendingPhoto(session.device.id, () => engine.active, {
                      draftId,
                      plantId: plant.id,
                      userId: session.me.user.id,
                      deviceId: session.device.id,
                    })
                  }
                  onClose={() => go("home")}
                  businessDate={businessDateIST(new Date())}
                  savedDraft={db.state(draftKey(plant.id))}
                  keepDraft={(packed) => db.setState(draftKey(plant.id), packed ?? "")}
                  onSave={async (draft, photo, gatePhoto) => {
                    if (denying.current || !engine.active) throw new TripIssue("cabin.saveBlocked");
                    return engine.create(draft, plant, photo, gatePhoto);
                  }}
                  onReceipt={(receipt) => {
                    // Saving always finishes the trip. Printing is a separate device opt-in.
                    setFailedPrint(false);
                    if (!engine?.active || denying.current) return;
                    go("home");
                    const print = shouldAutoPrint(pref.current, printOnline, !!receipt.slip.challanNo);
                    setSaved({ id: receipt.id, print });
                    if (print) makePrint(receipt);
                  }}
                />
              )}
              {page === "trip" &&
                (!engine || !plant || !can(session.me.membership, "trip.create", plant.id)) && (
                  <View className="flex-1 gap-2 p-3">
                    <CabinText>
                      {t(!engine ? "cabin.working" : plant ? "cabin.tripAccess" : "cabin.noPlant")}
                    </CabinText>
                  </View>
                )}
              {page === "settings" && (
                <SettingsScreen
                  t={t}
                  language={language}
                  languageBusy={!engine?.active}
                  languageError={languageError}
                  setLanguage={(id) => {
                    try {
                      engine?.chooseLanguage(id);
                      setLanguageError(false);
                    } catch {
                      setLanguageError(true);
                    }
                  }}
                  plants={plants}
                  selectedPlant={plant?.id}
                  selectPlant={(id) => {
                    db.setState("cabin.plant", id);
                    setPlantId(id);
                  }}
                  support={() => go("support")}
                  changePin={lockedRole && pin ? startChangePin : undefined}
                  signOut={engine ? () => setSigningOut(true) : undefined}
                  operators={
                    engine &&
                    session.me.membership.role === "owner" && (
                      <OperatorPasswords
                        t={t}
                        session={session}
                        unlocked={() => engine.active && !denying.current}
                      />
                    )
                  }
                  rates={
                    plant &&
                    engine && (
                      <RateEditor
                        key={`rates-${plant.id}`}
                        t={t}
                        engine={engine}
                        session={session}
                        plant={plant}
                      />
                    )
                  }
                  features={
                    <FeatureSettings
                      key={plant?.id}
                      t={t}
                      plantName={plant?.name}
                      prefs={prefs}
                      save={(next) => {
                        db.setState("cabin.printer", JSON.stringify(next));
                        pref.current = next;
                        setPrefs(next);
                      }}
                      boulder={plant?.boulderIntake === true}
                      changeBoulder={
                        plant &&
                        engine &&
                        session.me.membership.role === "owner" &&
                        can(session.me.membership, "settings")
                          ? async (next) => {
                              if (!engine.active || denying.current) throw Error("inactive");
                              await session.api.putPlantSettings(plant.id, { boulder_intake: next });
                              if (!engine.active) return;
                              await engine.tick();
                              if (
                                engine.active &&
                                session.me.plants.find((p) => p.id === plant.id)?.settings?.boulderIntake !==
                                  next
                              )
                                await engine.tick();
                              if (
                                engine.active &&
                                session.me.plants.find((p) => p.id === plant.id)?.settings?.boulderIntake !==
                                  next
                              )
                                throw Error("refresh");
                            }
                          : undefined
                      }
                    />
                  }
                  printer={
                    <PrinterSetup
                      t={t}
                      prefs={prefs}
                      online={printOnline}
                      save={savePrinter}
                      test={async () => {
                        if (!engine?.active || denying.current) return false;
                        const profile = printerProfile(pref.current.profile);
                        return printer.send(
                          [
                            {
                              width: profile.width,
                              language,
                              fonts: ["Noto Sans Devanagari", "Noto Sans"],
                              rows: [
                                { type: "text", text: t("cabin.testPrint"), bold: true, align: "center" },
                              ],
                            },
                          ],
                          capture,
                          profile,
                          () => engine.active && !denying.current,
                        );
                      }}
                    />
                  }
                />
              )}
              {page === "support" && engine && (
                <SupportScreen t={t} engine={engine} plantId={plant?.id} manager={manager} />
              )}
              {page === "sign" && engine && (
                <SignScreen t={t} session={session} engine={engine} photos={state.photosAllowed} />
              )}
              {page === "today" && engine && plant && (
                <TodayScreen
                  key={`${plant.id}:${focus ?? ""}`}
                  {...(focus ? { focus } : {})}
                  printer={!!prefs.address}
                  revision={state}
                  t={t}
                  session={session}
                  plant={plant}
                  engine={engine}
                  printing={job}
                  onPrint={(receipt) => {
                    setReceiptId(receipt.id);
                    makePrint(receipt);
                  }}
                />
              )}
              {page === "cash" && engine && plant && (
                <CashScreen
                  onSaved={finishEntry}
                  key={plant.id}
                  t={t}
                  session={session}
                  plant={plant}
                  engine={engine}
                  photos={state.photosAllowed}
                  entry={cashEntry}
                  fullScreen={setFormOpen}
                  openDiesel={(prefill) => {
                    go("diesel");
                    setDieselFill(prefill);
                  }}
                />
              )}
              {page === "diesel" && engine && plant && (
                <DieselScreen
                  onSaved={finishEntry}
                  key={plant.id}
                  t={t}
                  session={session}
                  plant={plant}
                  engine={engine}
                  photos={state.photosAllowed}
                  prefill={dieselFill}
                  fullScreen={setFormOpen}
                />
              )}
              {page === "royalty" && engine && plant && (
                <BoulderScreen
                  onSaved={finishEntry}
                  key={plant.id}
                  t={t}
                  session={session}
                  plant={plant}
                  engine={engine}
                  photos={state.photosAllowed}
                />
              )}
              {page === "materials" && engine && plant && (
                <MaterialList key={plant.id} t={t} engine={engine} session={session} plant={plant} />
              )}
              {page === "vehicles" && engine && <VehicleList t={t} engine={engine} session={session} />}
              {page === "customers" && engine && (
                <CustomerShare
                  key={focus ?? ""}
                  {...(focus ? { focus } : {})}
                  plant={plant}
                  engine={engine}
                  revision={state}
                  t={t}
                  session={session}
                  statements={!hideMoney && can(session.me.membership, "exports")}
                  active={() => engine.active && !denying.current}
                />
              )}
              {["today", "cash", "diesel", "royalty"].includes(page) && !plant && (
                <View className="flex-1 p-3">
                  <CabinText>{t("cabin.noPlant")}</CabinText>
                </View>
              )}
            </>
          )}
          {saved && !locked && !editTrip && (
            <SavedSheet
              t={t}
              db={db}
              session={session}
              id={saved.id}
              print={saved.print ? (job ? "printing" : failedPrint ? "failed" : "idle") : undefined}
              showMoney={!hideMoney}
              onEdit={() => setEditTrip(saved.id)}
              onNew={() => {
                setSaved(undefined);
                go("trip");
              }}
              onRetry={makePrint}
              onClose={() => setSaved(undefined)}
            />
          )}
          {editTrip && !locked && plant && engine && (
            <TripEditSheet
              t={t}
              session={session}
              id={editTrip}
              plantId={plant.id}
              onClose={() => setEditTrip(undefined)}
              onSaved={() => {
                setEditTrip(undefined);
                setSaved(undefined);
                engine.update();
                void engine.tick();
              }}
            />
          )}
          {receiptId && !locked && (
            <ReceiptSheet
              t={t}
              db={db}
              id={receiptId}
              job={job}
              failed={failedPrint}
              checkPaper={checkPaper}
              print={makePrint}
              close={() => setReceiptId(undefined)}
            />
          )}
        </PageGuard>
      </ScreenShell>
      {document}
      {locked && (
        <Modal visible onRequestClose={changePin ? cancelChangePin : () => undefined}>
          {pinLoading && !pinError ? (
            <Loading text={t("cabin.working")} />
          ) : pinLoading ? (
            <View className="flex-1 items-center justify-center gap-3 bg-background p-4">
              <CabinText>{t(pinError)}</CabinText>
              <CabinButton
                tone="primary"
                title={t("web.retry")}
                onPress={() => setPinAttempt((n) => n + 1)}
              />
              <CabinButton title={t("cabin.pinSignIn")} onPress={() => signInAgain(false)} />
            </View>
          ) : (
            <PinScreen
              t={t}
              setup={!pin || changePin === "new"}
              title={changePin === "verify" ? "cabin.pinCurrent" : undefined}
              busy={pinBusy}
              slow={pinSlow}
              error={
                pinError
                  ? [t(pinError), pinTries === undefined ? "" : t("cabin.pinTriesLeft", { n: pinTries })]
                      .filter(Boolean)
                      .join(" ")
                  : undefined
              }
              forgot={pin && !changePin ? () => setForgotPin(true) : undefined}
              cancel={changePin ? cancelChangePin : undefined}
              submit={verifyPin}
            />
          )}
          {forgotPin && (
            <CabinSheet t={t} title={t("cabin.pinForgot")} onClose={() => setForgotPin(false)}>
              <Notice tone="secondary" text={t("cabin.pinForgotHelp")} />
              <CabinButton tone="primary" title={t("cabin.pinSignIn")} onPress={() => signInAgain(true)} />
              <CabinButton title={t("common.cancel")} onPress={() => setForgotPin(false)} />
            </CabinSheet>
          )}
        </Modal>
      )}
      {pickPlant && !locked && (
        <CabinSheet t={t} title={t("cabin.choosePlant")} onClose={() => setPickPlant(false)}>
          <Choices
            t={t}
            limit={20}
            options={plants.map((item) => ({
              id: item.id,
              title: item.name,
              testID: `cabin-plant-${item.code}`,
            }))}
            value={plant?.id}
            onChange={(id) => {
              db.setState("cabin.plant", id);
              setPlantId(id);
              setPickPlant(false);
            }}
          />
        </CabinSheet>
      )}
      {signingOut && !locked && engine && (
        <CabinSheet
          t={t}
          title={t("cabin.signOut")}
          icon="log-out"
          danger
          onClose={() => setSigningOut(false)}
        >
          <Notice
            tone={signOutWarning.blocked ? "warning" : "secondary"}
            text={t(signOutWarning.key, signOutWarning.vars)}
          />
          {!signOutWarning.blocked && (
            <CabinButton
              tone="danger"
              testID="cabin-sign-out-confirm"
              title={t("cabin.signOut")}
              onPress={() => {
                setSigningOut(false);
                void engine.stop().then(() => leave(session, "logout"));
              }}
            />
          )}
          <CabinButton
            title={t(signOutWarning.blocked ? "common.close" : "common.cancel")}
            onPress={() => setSigningOut(false)}
          />
        </CabinSheet>
      )}
      {pages && !locked && (
        <CabinSheet t={t} title={t("nav.more")} onClose={() => setPages(false)}>
          <MorePages
            items={more.filter((item) => item.id !== "settings")}
            settings={more.find((item) => item.id === "settings")}
          />
        </CabinSheet>
      )}
    </View>
  );
}

/** The sheet right after a trip is saved; Edit only while the trip can still be changed from this phone. */
function SavedSheet({
  db,
  session,
  id,
  print,
  onEdit,
  onRetry,
  ...props
}: Omit<Parameters<typeof TripSaved>[0], "receipt" | "print" | "onRetry" | "onEdit"> & {
  db: LocalDatabase;
  session: CabinSession;
  id: string;
  /** The print job right after saving; "idle" with the slip still unprinted means it never went (retry). */
  print?: "printing" | "failed" | "idle";
  onEdit: () => void;
  onRetry: (receipt: Receipt) => void;
}) {
  const receipt = receiptOf(db, id);
  if (!receipt) return null;
  const row = readLocalRow(db, "trips", id);
  const editable = !!row && canEndTrip(session, row) && cabinEditItems(db, id).length > 0;
  return (
    <TripSaved
      {...props}
      receipt={receipt}
      {...(print
        ? { print: print === "idle" ? (receipt.status === "printed" ? "printed" : "failed") : print }
        : {})}
      {...(editable ? { onEdit } : {})}
      onRetry={() => onRetry(receipt)}
    />
  );
}

/** The after-save receipt. It reads the phone's database itself, so a failed read stays inside PageGuard. */
function ReceiptSheet({
  t,
  db,
  id,
  print,
  close,
  ...state
}: {
  t: T;
  db: LocalDatabase;
  id: string;
  job: boolean;
  failed: boolean;
  checkPaper: boolean;
  print: (receipt: Receipt) => void;
  close: () => void;
}) {
  const receipt = receiptOf(db, id);
  if (!receipt) return null;
  return (
    <CabinSheet t={t} title={t("cabin.saved")} onClose={close}>
      <SavedReceipt t={t} receipt={receipt} {...state} print={() => print(receipt)} close={close} />
    </CabinSheet>
  );
}
