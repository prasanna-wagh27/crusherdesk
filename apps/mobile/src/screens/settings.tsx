import { formatISTTime, translator } from "@crusherdesk/i18n";
import { formatReg, newId } from "@crusherdesk/shared";
import { type ReactNode, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Switch, View } from "react-native";
import {
  bluetoothSettings,
  discoverPrinters,
  pairPrinter,
  scanNeedsLocation,
  stopDiscovery,
} from "../adapters/platform.android.ts";
import {
  CabinButton,
  CabinCard,
  CabinText,
  Icon,
  type IconName,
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
} from "../components/kit.tsx";
import { supportWhen } from "../core/background.ts";
import { appVersionLabel } from "../core/cabin-ui.ts";
import type { Engine, plantsFrom } from "../core/engine.ts";
import type { SupportCase } from "../core/session.ts";
import type { Receipt } from "../core/trip.ts";

/** Settings, the More menu, printer setup, the saved-trip note, "Not saved" entries and Report a problem. */

export type Pref = { autoPrint?: boolean; address: string | null; profile: "58mm" | "80mm" };
type Plants = ReturnType<typeof plantsFrom>;
type Language = "mr" | "hi" | "en";

/** Settings page: plant, language, printer, then help and sign out. */
export function SettingsScreen({
  t,
  language,
  languageBusy,
  languageError,
  setLanguage,
  plants,
  selectedPlant,
  selectPlant,
  printer,
  features,
  rates,
  support,
  changePin,
  signOut,
  operators,
}: {
  t: T;
  language: Language;
  languageBusy: boolean;
  languageError: boolean;
  setLanguage: (id: Language) => void;
  plants: Plants;
  selectedPlant: string | undefined;
  selectPlant: (id: string) => void;
  printer: ReactNode;
  features: ReactNode;
  rates?: ReactNode;
  support: () => void;
  changePin?: () => void;
  signOut?: () => void;
  /** Owners: reset an operator's password (was on the owner Home). */
  operators?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Page title={t("nav.settings")}>
      {plants.length > 1 && (
        <Section title={t("cabin.choosePlant")}>
          <Choices
            t={t}
            options={plants.map((plant) => ({ id: plant.id, title: plant.name }))}
            value={selectedPlant}
            onChange={selectPlant}
          />
        </Section>
      )}
      <Section title={t("lang.label")}>
        <Segmented
          options={(["mr", "hi", "en"] as const).map((id) => ({
            id,
            title: translator(id)(`lang.${id}`),
            testID: `cabin-language-${id}`,
            disabled: languageBusy,
          }))}
          value={language}
          onChange={(id) => setLanguage(id as Language)}
        />
        {languageError && <Notice tone="danger" text={t("web.loadFailed")} />}
      </Section>
      {features}
      {rates}
      <CabinButton
        icon="printer"
        title={t("cabin.settings.printer")}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && printer}
      {operators}
      <Section title={t("cabin.settings.help")}>
        <CabinButton title={t("cabin.page.support")} onPress={support} />
        {changePin && <CabinButton title={t("cabin.pinChange")} onPress={changePin} />}
        {signOut && <CabinButton title={t("cabin.signOut")} onPress={signOut} />}
      </Section>
      <CabinText testID="cabin-app-version" style={styles.version}>
        {appVersionLabel(t)}
      </CabinText>
    </Page>
  );
}

/** Printer card: status, scan and pick, paper width, test print. */
export function PrinterSetup({
  t,
  prefs,
  online,
  save,
  test,
}: {
  t: T;
  prefs: Pref;
  online: boolean;
  save: (next: Pref) => void;
  test: () => Promise<boolean>;
}) {
  const [printers, setPrinters] = useState<Awaited<ReturnType<typeof discoverPrinters>>>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      void stopDiscovery().catch(() => undefined);
    },
    [],
  );
  function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    void action()
      .catch((error: unknown) => {
        setMessage(
          error instanceof Error &&
            ["cabin.bluetoothPermission", "cabin.bluetoothBlocked", "cabin.bluetoothOff"].includes(
              error.message,
            )
            ? error.message
            : "cabin.printerDisconnected",
        );
      })
      .finally(() => setBusy(false));
  }
  const chosen = printers.find((item) => item.address === prefs.address);
  const tone: NoticeTone =
    message === "cabin.testPrinted"
      ? "success"
      : message === "cabin.noPrinterFound" || message === "cabin.noPrinterFoundLocation"
        ? "warning"
        : "danger";
  return (
    <Section
      title={t("cabin.settings.printer")}
      right={
        prefs.address && (
          <Badge
            title={t(online ? "cabin.printerConnected" : "cabin.printerDisconnected")}
            tone={online ? "success" : "danger"}
          />
        )
      }
    >
      {prefs.address ? (
        <>
          <Row first title={chosen?.name ?? t("cabin.settings.chosenPrinter")} detail={prefs.address} />
          <CabinButton
            disabled={busy}
            title={t("cabin.noPrint")}
            onPress={() => {
              setMessage("");
              save({ ...prefs, address: null, autoPrint: false });
            }}
          />
        </>
      ) : (
        <Notice tone="secondary" text={t("cabin.settings.noPrinter")} />
      )}
      <CabinButton
        title={t(busy ? "cabin.working" : "cabin.scanPrinters")}
        tone="primary"
        disabled={busy}
        onPress={() =>
          run(async () => {
            const found = await discoverPrinters();
            setPrinters(found);
            if (!found.length)
              setMessage(scanNeedsLocation() ? "cabin.noPrinterFoundLocation" : "cabin.noPrinterFound");
          })
        }
      />
      <Choices
        t={t}
        options={printers.map((item) => ({
          id: item.address,
          title: item.name,
          hint: item.address,
          disabled: busy,
        }))}
        value={prefs.address ?? undefined}
        onChange={(address) => {
          const item = printers.find((p) => p.address === address);
          if (!item) return;
          run(async () => {
            if (!item.bonded) await pairPrinter(item.address);
            save({ ...prefs, address: item.address });
            setPrinters((old) =>
              old.map((printer) =>
                printer.address === item.address ? { ...printer, bonded: true } : printer,
              ),
            );
          });
        }}
      />
      <CabinText strong style={styles.label}>
        {t("cabin.paperWidth")}
      </CabinText>
      <Segmented
        options={(["58mm", "80mm"] as const).map((profile) => ({
          id: profile,
          title: t(`cabin.paper.${profile}`),
          disabled: busy,
        }))}
        value={prefs.profile}
        onChange={(profile) => save({ ...prefs, profile: profile as Pref["profile"] })}
      />
      <View style={kit.pair}>
        <CabinButton
          title={t("cabin.testPrint")}
          lines={2}
          style={kit.grow}
          disabled={busy || !prefs.address}
          onPress={() =>
            run(async () => {
              setMessage((await test()) ? "cabin.testPrinted" : "cabin.printerDisconnected");
            })
          }
        />
        <CabinButton
          title={t("cabin.androidBluetooth")}
          lines={2}
          style={kit.grow}
          disabled={busy}
          onPress={() => run(bluetoothSettings)}
        />
      </View>
      {!!message && <Notice tone={tone} text={t(message)} />}
      {message === "cabin.bluetoothBlocked" && (
        <CabinButton
          title={t("cabin.openSettings")}
          onPress={() => void Linking.openSettings().catch(() => undefined)}
        />
      )}
    </Section>
  );
}

export type MoreItem = { id: string; title: string; testID: string; selected: boolean; onPress: () => void };

const menuIcons: Record<string, IconName> = {
  sign: "edit-3",
  cash: "credit-card",
  diesel: "droplet",
  royalty: "layers",
  materials: "package",
  vehicles: "truck",
  settings: "settings",
  support: "help-circle",
};
export function MorePages({ items, settings }: { items: MoreItem[]; settings?: MoreItem }) {
  return (
    <View>
      {(settings ? [...items, settings] : items).map((item) => (
        <Pressable
          key={item.id}
          testID={item.testID}
          accessibilityRole="button"
          accessibilityState={{ selected: item.selected }}
          onPress={item.onPress}
          android_ripple={{ color: palette.brandSoft }}
          style={[styles.menuRow, item.selected && { backgroundColor: palette.brandSoft }]}
        >
          <View style={styles.menuIcon}>
            <Icon name={menuIcons[item.id] ?? "grid"} size={20} color={palette.brand} />
          </View>
          <CabinText strong style={kit.grow}>
            {item.title}
          </CabinText>
          <Icon name="chevron-right" color={palette.secondary} size={19} />
        </Pressable>
      ))}
    </View>
  );
}

/** One saved trip: its number, print state and Print / Close. */
export function SavedReceipt({
  t,
  receipt,
  job,
  failed,
  checkPaper,
  print,
  close,
}: {
  t: T;
  receipt: Receipt;
  job: boolean;
  failed: boolean;
  checkPaper: boolean;
  print: () => void;
  close: () => void;
}) {
  const state = job
    ? { key: "cabin.printing", tone: "secondary" as const }
    : failed
      ? { key: checkPaper ? "cabin.printCheckPaper" : "cabin.printFailed", tone: "danger" as const }
      : receipt.status === "printed"
        ? { key: "cabin.printed", tone: "success" as const }
        : { key: "cabin.notPrinted", tone: "warning" as const };
  return (
    <View style={styles.receipt}>
      <CabinCard style={styles.receiptCard}>
        <CabinText strong testID="cabin-receipt-number" style={styles.challan}>
          {receipt.slip.challanNo ?? t("cabin.numberPending")}
        </CabinText>
        <CabinText style={kit.muted}>
          {[
            receipt.slip.vehicleReg ? formatReg(receipt.slip.vehicleReg) : t("challan.customerVehicle"),
            receipt.slip.partyName,
          ]
            .filter(Boolean)
            .join(" · ")}
        </CabinText>
      </CabinCard>
      <Notice tone={state.tone} text={t(state.key)} />
      {Boolean(receipt.slip.challanNo) && (
        <CabinButton
          tone="primary"
          disabled={job}
          title={t(receipt.status === "printed" ? "cabin.reprint" : "cabin.retryPrint")}
          onPress={print}
        />
      )}
      <CabinButton testID="cabin-receipt-close" title={t("common.close")} onPress={close} />
    </View>
  );
}

/** Entries the server turned down: kept on the phone, each one retried or removed by the operator. */
export function NotSaved({ t, engine }: { t: T; engine: Engine }) {
  const [removing, setRemoving] = useState<string>();
  const entries = engine.rejectedEntries();
  if (entries.length === 0) return null;
  const label = (key: string, fallback: string) => {
    const text = t(key);
    return text === key ? fallback.replaceAll("_", " ") : text;
  };
  return (
    <View testID="cabin-not-saved">
      <Section
        title={t("cabin.notSavedTitle")}
        hint={t("cabin.notSavedHelp")}
        right={<Badge title={String(entries.length)} tone="danger" />}
        style={styles.alert}
      >
        {entries.map((e) => (
          <View key={e.opId} style={styles.entry}>
            <CabinText strong>
              {[label(`web.attn.entity.${e.entity}`, e.entity), e.deviceAt ? formatISTTime(e.deviceAt) : ""]
                .filter(Boolean)
                .join(" · ")}
            </CabinText>
            <CabinText style={styles.reason}>{label(`web.error.${e.code}`, e.code)}</CabinText>
            <View style={kit.pair}>
              <CabinButton
                testID={`cabin-retry-${e.opId}`}
                tone="primary"
                lines={2}
                style={kit.grow}
                title={t("cabin.retrySend")}
                onPress={() => engine.retryRejected(e.opId)}
              />
              <CabinButton
                testID={`cabin-discard-${e.opId}`}
                tone={removing === e.opId ? "danger" : "secondary"}
                lines={2}
                style={kit.grow}
                title={t(removing === e.opId ? "cabin.discardConfirm" : "cabin.discard")}
                onPress={() => {
                  if (removing !== e.opId) return setRemoving(e.opId);
                  setRemoving(undefined);
                  engine.discardRejected(e.opId);
                }}
              />
            </View>
          </View>
        ))}
      </Section>
    </View>
  );
}

/** Report a problem, with any "Not saved" entries on top. */
export function SupportScreen({
  t,
  engine,
  plantId,
  manager,
}: {
  t: T;
  engine: Engine;
  plantId: string | undefined;
  /** Owners and partners; only they see entries the server turned down. */
  manager: boolean;
}) {
  const [category, setCategory] = useState<SupportCase["category"]>("print");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState<"now" | "morning" | "yesterday">("now");
  const [submitted, setSubmitted] = useState(engine.lastCase());
  const caseNo = submitted ? engine.caseNumber(submitted) : undefined;
  return (
    <Page
      title={t("web.support.title")}
      footer={
        !submitted && (
          <CabinButton
            title={t("web.support.send")}
            tone="primary"
            onPress={() => {
              const id = newId();
              engine.report({
                id,
                category,
                note: note.trim() || undefined,
                happened_at: supportWhen(when),
                screen: "cabin",
                plant_id: plantId,
              });
              setSubmitted(id);
            }}
          />
        )
      }
    >
      {manager && <NotSaved t={t} engine={engine} />}
      {submitted ? (
        <Section>
          <Notice
            tone={caseNo ? "success" : "secondary"}
            text={caseNo ? t("cabin.caseReceipt", { number: caseNo }) : t("cabin.sendPending")}
          />
          <CabinButton
            title={t("web.support.another")}
            onPress={() => {
              setSubmitted(undefined);
              engine.clearLastCase();
              setNote("");
            }}
          />
        </Section>
      ) : (
        <>
          <Section title={t("web.support.category")}>
            <Choices
              t={t}
              options={(["print", "totals", "missing", "stuck", "other"] as const).map((value) => ({
                id: value,
                title: t(`cabin.support.${value}`),
              }))}
              value={category}
              onChange={(id) => setCategory(id as SupportCase["category"])}
            />
          </Section>
          <Section title={t("cabin.support.when")}>
            <Segmented
              options={(["now", "morning", "yesterday"] as const).map((value) => ({
                id: value,
                title: t(`web.support.when.${value}`),
              }))}
              value={when}
              onChange={(id) => setWhen(id as typeof when)}
            />
          </Section>
          <Section>
            <FormField
              label={t("cabin.support.note")}
              placeholder={t("web.support.noteHint")}
              value={note}
              set={setNote}
            />
          </Section>
        </>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, color: palette.secondary },
  version: { fontSize: 13, color: palette.secondary, textAlign: "center", paddingVertical: 8 },
  menuRow: {
    minHeight: 66,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    gap: 14,
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.border,
  },
  menuIcon: {
    borderRadius: 12,
    width: 40,
    height: 40,
    backgroundColor: palette.brandSoft,
    justifyContent: "center",
    alignItems: "center",
  },
  receipt: { gap: 10 },
  receiptCard: { padding: 16, gap: 4, alignItems: "center" },
  challan: { fontSize: 28, lineHeight: 38 },
  alert: { borderColor: palette.border, backgroundColor: palette.card },
  entry: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  reason: { color: palette.red },
});

export function FeatureSettings({
  t,
  plantName,
  boulder,
  changeBoulder,
  prefs,
  save,
}: {
  t: T;
  plantName?: string;
  boulder: boolean;
  changeBoulder?: (next: boolean) => Promise<void>;
  prefs: Pref;
  save: (next: Pref) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Section title={plantName}>
      {changeBoulder && (
        <Row
          first
          title={<CabinText strong>{t("cabin.boulderIntake")}</CabinText>}
          right={
            <Switch
              testID="cabin-intake-toggle"
              accessibilityLabel={t("cabin.boulderIntake")}
              thumbColor={palette.card}
              trackColor={{ true: palette.brand }}
              disabled={saving}
              value={boulder}
              onValueChange={(next) => {
                setFailed(false);
                setSaving(true);
                void changeBoulder(next)
                  .catch(() => setFailed(true))
                  .finally(() => setSaving(false));
              }}
            />
          }
        />
      )}
      {failed && <Notice tone="danger" text={t("web.error.network")} />}
      <Row
        first={!changeBoulder}
        title={<CabinText strong>{t("mobile.cabin.autoPrint")}</CabinText>}
        detail={t("mobile.cabin.autoHint")}
        right={
          <Switch
            testID="cabin-auto-print"
            accessibilityLabel={t("mobile.cabin.autoPrint")}
            thumbColor={palette.card}
            trackColor={{ true: palette.brand }}
            value={prefs.autoPrint === true}
            onValueChange={(next) => save({ ...prefs, autoPrint: next })}
          />
        }
      />
    </Section>
  );
}
