import { formatIST, operatorLanguage, translator } from "@crusherdesk/i18n";
import { printerProfile } from "@crusherdesk/print";
import { can } from "@crusherdesk/shared";
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Modal, View } from "react-native";
import { useSlipCapture } from "../adapters/capture.tsx";
import {
  bluetoothEvents,
  imageFiles,
  printerPort,
  takePhoto,
  watchConnectivity,
} from "../adapters/platform.android.ts";
import { CabinButton, CabinSheet, CabinText, ScreenShell, TabBar } from "../components/cabin.tsx";
import { Choices, Notice } from "../components/kit.tsx";
import { backTarget, signOutPrompt } from "../core/cabin-ui.ts";
import { catalog } from "../core/catalog.ts";
import { cabinEngine, type Engine, type EngineState, plantsFrom } from "../core/engine.ts";
import { type FuelDraft, todayTrips } from "../core/operations.ts";
import { checkPin, createPin, mustLock, type Pin } from "../core/pin.ts";
import { printBoulderSlip, printerController, printReceipt } from "../core/printer.ts";
import { type CabinSession, PIN_KEY, readPin, writePin } from "../core/session.ts";
import { type Receipt, receiptOf, TripIssue } from "../core/trip.ts";
import { PinScreen } from "./access.tsx";
import { HomeScreen } from "./home.tsx";
import {
  BoulderScreen,
  CashScreen,
  CustomerShare,
  DieselScreen,
  OwnerScreen,
  type QuickAction,
  SignScreen,
  TodayScreen,
} from "./operations.tsx";
import {
  type MoreItem,
  MorePages,
  type Pref,
  PrinterSetup,
  SavedReceipt,
  SavedSlips,
  SettingsScreen,
  SupportScreen,
} from "./settings.tsx";
import { TripScreen } from "./trip-screen.tsx";

type Page =
  | "home"
  | "trip"
  | "today"
  | "sign"
  | "cash"
  | "diesel"
  | "royalty"
  | "owner"
  | "settings"
  | "support"
  | "customers";
type Exit = "expired" | "revoked" | "scope" | "logout";
const initialState: EngineState = {
  online: false,
  pending: 0,
  rejected: 0,
  initializing: true,
  storageWarning: false,
  photosAllowed: false,
};
const tabs: Page[] = ["trip", "today", "sign", "cash", "diesel", "royalty", "owner", "settings"];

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
  const t = translator(language);
  const [engine, setEngine] = useState<Engine>();
  const [closing, setClosing] = useState(false);
  const [state, setState] = useState(initialState);
  const [printOnline, setPrintOnline] = useState(false);
  const [page, setPage] = useState<Page>("home");
  const [cashEntry, setCashEntry] = useState<"expense" | "in" | "handover">();
  const [dieselFill, setDieselFill] = useState<Pick<FuelDraft, "amount" | "payMethod">>();
  const [plantId, setPlantId] = useState(db.state("cabin.plant"));
  const [pin, setPin] = useState<Pin | null>(null);
  const [pinLoading, setPinLoading] = useState(lockedRole);
  const [locked, setLocked] = useState(lockedRole);
  const [pinBusy, setPinBusy] = useState(false);
  const checkingPin = useRef(false);
  const denying = useRef(lockedRole);
  const [pinError, setPinError] = useState("");
  const [languageError, setLanguageError] = useState(false);
  const [languageBusy, setLanguageBusy] = useState(false);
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
  const [slips, setSlips] = useState(false);
  const [receiptId, setReceiptId] = useState<string>();
  const [job, setJob] = useState(false);
  const [failedPrint, setFailedPrint] = useState(false);
  const [checkPaper, setCheckPaper] = useState(false);
  const sending = useRef(false);
  const { capture, document } = useSlipCapture();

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
      stopNetwork();
      void live.stop();
    };
  }, [leave, lockedRole, printer, session, vault]);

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
  const current = receiptId && !locked ? receiptOf(db, receiptId) : undefined;
  const hideMoney = session.me.membership.hideMoney;
  const signOutWarning = signOutPrompt(state.pending + state.rejected);
  const openPages = () => setPages(true);

  function go(route: Page) {
    setPages(false);
    setCashEntry(undefined);
    setDieselFill(undefined);
    setPage(route);
  }

  function quick(action: QuickAction) {
    if (action === "expense" || action === "in" || action === "handover") {
      go("cash");
      setCashEntry(action);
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
    else void printer.reconnect();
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

  function verifyPin(code: string) {
    if (checkingPin.current || !engine?.active) return;
    checkingPin.current = true;
    setPinBusy(true);
    setPinError("");
    void writePin(vault, async () => {
      const next = pin ? await checkPin(code, pin, vault.hash) : null;
      const record = next?.record ?? (await createPin(code, vault.salt(), vault.hash));
      if (!engine.active) return;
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
    })
      .catch(() => setPinError("cabin.setup"))
      .finally(() => {
        checkingPin.current = false;
        setPinBusy(false);
      });
  }

  const more: MoreItem[] = tabs
    .filter((route) => route !== "owner" || (session.me.membership.role === "owner" && !hideMoney))
    .filter((route) => route !== "diesel" || (!!plant && can(session.me.membership, "fuel.create", plant.id)))
    .map((route) => ({
      id: route,
      testID: `cabin-nav-${route}`,
      title: t(`cabin.page.${route}`),
      selected: page === route,
      onPress: () => go(route),
    }));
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
        tabs={
          !locked &&
          page !== "trip" && (
            <TabBar
              main={{
                id: "trip",
                testID: "cabin-nav-trip",
                title: t("trip.title"),
                selected: false,
                onPress: () => go("trip"),
              }}
              tabs={[
                {
                  id: "home",
                  testID: "cabin-nav-home",
                  title: t("cabin.tab.home"),
                  selected: page === "home",
                  onPress: () => go("home"),
                },
                {
                  id: "today",
                  testID: "cabin-nav-today",
                  title: t("cabin.tab.trips"),
                  selected: page === "today",
                  onPress: () => go("today"),
                },
                {
                  id: "slips",
                  testID: "cabin-slips",
                  title: t("cabin.tab.slips"),
                  selected: slips,
                  onPress: () => setSlips(true),
                },
                {
                  id: "more",
                  testID: "cabin-more",
                  title: t("nav.more"),
                  selected: pages,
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
        {state.stockWarning && !locked && (
          <CabinButton
            title={t("web.trips.flag.oversell_warning")}
            onPress={() => engine?.dismissStockWarning()}
          />
        )}
        {!locked && page === "home" && plant && (
          <HomeScreen
            t={t}
            subtitle={`${formatIST(new Date(), language, { weekday: "short", day: "numeric", month: "short" })} · ${plant.name}`}
            entries={todayTrips(db, plant.id)}
            canTrip={Boolean(engine) && can(session.me.membership, "trip.create", plant.id)}
            printing={job}
            onNewTrip={() => go("trip")}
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
                data={catalog(db, plant, language)}
                hideMoney={hideMoney}
                canDiscount={can(session.me.membership, "trip.price", plant.id)}
                printOnline={printOnline}
                storageWarning={state.storageWarning}
                clockUnknown={state.clockUnknown}
                photosAllowed={state.photosAllowed}
                numberAvailable={(prefix) =>
                  db.one(
                    "SELECT id FROM local_number_blocks WHERE prefix = ? AND next_no <= end_no LIMIT 1",
                    prefix,
                  ) !== undefined
                }
                capturePhoto={() => takePhoto(session.device.id, () => engine.active)}
                onClose={() => go("home")}
                onSave={async (draft, photo, gatePhoto) => {
                  if (denying.current || !engine.active) throw new TripIssue("cabin.signIn");
                  return engine.create(draft, plant, photo, gatePhoto);
                }}
                onReceipt={(receipt) => {
                  setFailedPrint(false);
                  setReceiptId(receipt.id);
                  if (printOnline) makePrint(receipt);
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
                languageBusy={languageBusy}
                languageError={languageError}
                setLanguage={(id) => {
                  setLanguageBusy(true);
                  setLanguageError(false);
                  void session.api
                    .setLanguage(id)
                    .then(({ language }) => {
                      session.me = { ...session.me, user: { ...session.me.user, language } };
                      db.setState("cabin.identity", JSON.stringify(session.me));
                    })
                    .catch(() => setLanguageError(true))
                    .finally(() => setLanguageBusy(false));
                }}
                plants={plants}
                selectedPlant={plant?.id}
                selectPlant={(id) => {
                  db.setState("cabin.plant", id);
                  setPlantId(id);
                }}
                support={() => go("support")}
                signOut={engine ? () => setSigningOut(true) : undefined}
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
                            rows: [{ type: "text", text: t("cabin.testPrint"), bold: true, align: "center" }],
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
            {page === "support" && engine && <SupportScreen t={t} engine={engine} plantId={plant?.id} />}
            {page === "sign" && engine && (
              <SignScreen t={t} session={session} engine={engine} photos={state.photosAllowed} />
            )}
            {page === "today" && engine && plant && (
              <TodayScreen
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
                key={plant.id}
                t={t}
                session={session}
                plant={plant}
                engine={engine}
                photos={state.photosAllowed}
                entry={cashEntry}
                openDiesel={(prefill) => {
                  go("diesel");
                  setDieselFill(prefill);
                }}
              />
            )}
            {page === "diesel" && engine && plant && (
              <DieselScreen
                key={plant.id}
                t={t}
                session={session}
                plant={plant}
                engine={engine}
                photos={state.photosAllowed}
                prefill={dieselFill}
              />
            )}
            {page === "royalty" && engine && plant && (
              <BoulderScreen
                key={plant.id}
                t={t}
                session={session}
                plant={plant}
                engine={engine}
                photos={state.photosAllowed}
                printSlip={makeBoulderPrint}
              />
            )}
            {page === "owner" && engine && plant && session.me.membership.role === "owner" && (
              <OwnerScreen
                key={plant.id}
                t={t}
                session={session}
                plant={plant}
                engine={engine}
                open={quick}
                unlocked={() => engine.active && !denying.current}
              />
            )}
            {page === "customers" && engine && !hideMoney && can(session.me.membership, "exports") && (
              <CustomerShare t={t} session={session} active={() => engine.active && !denying.current} />
            )}
            {["today", "cash", "diesel", "royalty", "owner"].includes(page) && !plant && (
              <View className="flex-1 p-3">
                <CabinText>{t("cabin.noPlant")}</CabinText>
              </View>
            )}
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
        <CabinSheet t={t} title={t("cabin.signOut")} onClose={() => setSigningOut(false)}>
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
          <SavedReceipt
            t={t}
            receipt={current}
            job={job}
            failed={failedPrint}
            checkPaper={checkPaper}
            print={() => makePrint(current)}
            close={() => setReceiptId(undefined)}
          />
        </CabinSheet>
      )}
    </View>
  );
}
