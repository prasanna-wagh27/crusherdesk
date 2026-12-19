import { formatISTTime, formatPaise, formatQuantity, translator } from "@crusherdesk/i18n";
import { formatReg, newId } from "@crusherdesk/shared";
import { type ReactNode, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import {
  bluetoothSettings,
  discoverPrinters,
  pairPrinter,
  scanNeedsLocation,
  stopDiscovery,
} from "../adapters/platform.android.ts";
import { Avatar, modeTag, SettingsGroup, Tag } from "../components/blocks.tsx";
import {
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  Icon,
  type IconName,
  Money,
  num,
  palette,
  Spinner,
  type T,
} from "../components/cabin.tsx";
import { Toggle } from "../components/controls.tsx";
import {
  Badge,
  Choices,
  FormField,
  IconTile,
  kit,
  Notice,
  type NoticeTone,
  Page,
  Row,
  Section,
  Segmented,
} from "../components/kit.tsx";
import { raised } from "../components/ui/primitives.tsx";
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
      <SettingsGroup
        items={[
          {
            id: "printer",
            icon: "printer",
            title: t("cabin.settings.printer"),
            open: expanded,
            onPress: () => setExpanded(!expanded),
          },
        ]}
      />
      {expanded && printer}
      {operators}
      <SettingsGroup
        title={t("cabin.settings.help")}
        items={[
          { id: "support", icon: "help-circle", title: t("cabin.page.support"), onPress: support },
          ...(changePin
            ? [{ id: "pin", icon: "key" as const, title: t("cabin.pinChange"), onPress: changePin }]
            : []),
          ...(signOut
            ? [
                {
                  id: "out",
                  icon: "log-out" as const,
                  title: t("cabin.signOut"),
                  danger: true,
                  onPress: signOut,
                },
              ]
            : []),
        ]}
      />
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
    // No title: it opens under the "प्रिंटर" settings row, which already names it.
    <Section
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

export type MoreItem = {
  id: string;
  title: string;
  /** One line under the title: what the page is for. */
  detail?: string;
  /** Something waiting there (signatures to add): an orange count. */
  count?: number;
  testID: string;
  selected: boolean;
  onPress: () => void;
};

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
/** The pages under अधिक, each its own white card: tinted icon tile, title and one line, a count, a chevron. */
export function MorePages({ items, settings }: { items: MoreItem[]; settings?: MoreItem }) {
  return (
    <View className="gap-2.5">
      {(settings ? [...items, settings] : items).map((item) => (
        <Pressable
          key={item.id}
          testID={item.testID}
          accessibilityRole="button"
          accessibilityState={{ selected: item.selected }}
          onPress={item.onPress}
          style={raised}
          className={`min-h-[72px] flex-row items-center gap-3 rounded-2xl border bg-card p-3 active:bg-muted ${item.selected ? "border-primary-border bg-primary-soft" : "border-border"}`}
        >
          <View className="size-12 items-center justify-center rounded-[14px] border border-primary-border/60 bg-primary-soft">
            <Icon name={menuIcons[item.id] ?? "grid"} size={22} color={palette.brandInk} />
          </View>
          <View className="min-w-0 flex-1">
            <CabinText strong numberOfLines={1} style={{ fontSize: 16, lineHeight: 23 }}>
              {item.title}
            </CabinText>
            {!!item.detail && (
              <CabinText numberOfLines={1} style={{ fontSize: 13, lineHeight: 19, color: palette.subtle }}>
                {item.detail}
              </CabinText>
            )}
          </View>
          {!!item.count && (
            <View className="h-[22px] min-w-[22px] items-center justify-center rounded-md bg-primary px-1.5">
              <CabinText style={{ ...num(12.5, "Bold", 16), color: palette.card }}>
                {String(item.count)}
              </CabinText>
            </View>
          )}
          <View className="size-7 items-center justify-center rounded-full bg-muted">
            <Icon name="chevron-right" color={palette.secondary} size={16} />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

export type SavedPrint = "printing" | "printed" | "failed";

/**
 * Right after a trip is saved: a green tick, the challan number, the trip in one card, and only two
 * buttons, Edit and New trip. With auto-print on, a line says the challan is printing, then printed.
 */
export function TripSaved({
  t,
  receipt,
  print,
  showMoney,
  onEdit,
  onNew,
  onRetry,
  onClose,
}: {
  t: T;
  receipt: Receipt;
  /** Undefined when the phone does not print after a trip. */
  print?: SavedPrint;
  showMoney: boolean;
  onEdit?: () => void;
  onNew: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const slip = receipt.slip;
  const total = slip.totalPaise ?? null;
  const line = [
    ...slip.items.map((i) => `${i.materialName} · ${formatQuantity(i.qtyMilli)} ${t(`units.${i.unit}`)}`),
    slip.vehicleReg ? formatReg(slip.vehicleReg) : t("challan.customerVehicle"),
  ].join(" · ");
  return (
    <CabinSheet
      t={t}
      icon="check"
      success
      title={t("cabin.saved")}
      onClose={onClose}
      footer={
        <View className="flex-row gap-2.5 px-4 pt-1 pb-3">
          {onEdit && (
            <CabinButton
              testID="cabin-saved-edit"
              tone="secondary"
              icon="edit-2"
              title={t("common.edit")}
              onPress={onEdit}
              style={kit.grow}
            />
          )}
          <CabinButton
            testID="cabin-saved-new"
            tone="primary"
            icon="plus"
            title={t("trip.title")}
            onPress={onNew}
            style={kit.grow}
          />
        </View>
      }
    >
      <CabinText
        testID="cabin-saved-number"
        className="-mt-1 text-center"
        style={{ ...num(15, "SemiBold", 20), color: palette.subtle }}
      >
        {slip.challanNo ?? t("cabin.numberPending")}
      </CabinText>
      <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-background p-3">
        <Avatar name={slip.partyName || "—"} size={40} />
        <View className="min-w-0 flex-1">
          <CabinText strong numberOfLines={1} style={{ fontSize: 15.5 }}>
            {slip.partyName || t("challan.customerVehicle")}
          </CabinText>
          <CabinText numberOfLines={2} style={{ fontSize: 13, lineHeight: 19, color: palette.subtle }}>
            {line}
          </CabinText>
        </View>
        {showMoney && (
          <View className="items-end gap-1">
            {total !== null && <Money value={formatPaise(total)} size={16} lineHeight={22} />}
            {!!slip.payMode && <Tag {...modeTag(slip.payMode, t)} />}
          </View>
        )}
      </View>
      {print && (
        <View
          accessibilityLiveRegion="polite"
          className="min-h-11 flex-row items-center justify-center gap-2"
        >
          {print === "printing" ? (
            <Spinner size={18} />
          ) : (
            <Icon
              name={print === "printed" ? "check-circle" : "alert-circle"}
              size={19}
              color={print === "printed" ? palette.green : palette.red}
            />
          )}
          <CabinText
            medium
            style={{
              color:
                print === "printed" ? palette.green : print === "failed" ? palette.red : palette.secondary,
            }}
          >
            {t(
              print === "printing"
                ? "cabin.printing"
                : print === "printed"
                  ? "cabin.printed"
                  : "cabin.notPrinted",
            )}
          </CabinText>
          {print === "failed" && (
            <CabinButton ghost height={40} title={t("cabin.retryPrint")} onPress={onRetry} />
          )}
        </View>
      )}
    </CabinSheet>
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
          left={<IconTile icon="package" tone="grey" size={40} />}
          title={<CabinText strong>{t("cabin.boulderIntake")}</CabinText>}
          right={
            <Toggle
              testID="cabin-intake-toggle"
              label={t("cabin.boulderIntake")}
              disabled={saving}
              value={boulder}
              onChange={(next) => {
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
        left={<IconTile icon="printer" tone="grey" size={40} />}
        title={<CabinText strong>{t("mobile.cabin.autoPrint")}</CabinText>}
        detail={t("mobile.cabin.autoHint")}
        right={
          <Toggle
            testID="cabin-auto-print"
            label={t("mobile.cabin.autoPrint")}
            value={prefs.autoPrint === true}
            onChange={(next) => save({ ...prefs, autoPrint: next })}
          />
        }
      />
    </Section>
  );
}
