import { formatISTTime, translator } from "@crusherdesk/i18n";
import { newId } from "@crusherdesk/shared";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, StyleSheet, View, type ViewProps } from "react-native";
import {
  bluetoothSettings,
  discoverPrinters,
  pairPrinter,
  stopDiscovery,
} from "../adapters/platform.android.ts";
import { CabinButton, CabinCard, CabinText, palette, pillColors, type T } from "../components/cabin.tsx";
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
import type { Engine, plantsFrom } from "../core/engine.ts";
import type { CabinSession, SupportCase } from "../core/session.ts";
import { type Receipt, receiptOf } from "../core/trip.ts";

/** Settings, the More menu, printer setup, saved slips, "Not saved" entries and Report a problem. */

export type Pref = { address: string | null; profile: "58mm" | "80mm" };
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
  support,
  changePin,
  signOut,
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
  support: () => void;
  changePin?: () => void;
  signOut?: () => void;
}) {
  return (
    <Page title={t("cabin.page.settings")}>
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
            disabled: languageBusy,
          }))}
          value={language}
          onChange={(id) => setLanguage(id as Language)}
        />
        {languageError && <Notice tone="danger" text={t("web.loadFailed")} />}
      </Section>
      {printer}
      <Section title={t("cabin.settings.help")}>
        <CabinButton title={t("cabin.page.support")} onPress={support} />
        {changePin && <CabinButton title={t("cabin.pinChange")} onPress={changePin} />}
        {signOut && <CabinButton title={t("cabin.signOut")} onPress={signOut} />}
      </Section>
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
          error instanceof Error && error.message === "cabin.bluetoothPermission"
            ? error.message
            : "cabin.printerDisconnected",
        );
      })
      .finally(() => setBusy(false));
  }
  const chosen = printers.find((item) => item.address === prefs.address);
  const tone: NoticeTone =
    message === "cabin.testPrinted" ? "success" : message === "cabin.noPrinterFound" ? "warning" : "danger";
  return (
    <Section
      title={t("cabin.settings.printer")}
      right={
        <Badge
          title={t(online ? "cabin.printerConnected" : "cabin.printerDisconnected")}
          tone={online ? "success" : "danger"}
        />
      }
    >
      {prefs.address ? (
        <Row first title={chosen?.name ?? t("cabin.settings.chosenPrinter")} detail={prefs.address} />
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
            if (!found.length) setMessage("cabin.noPrinterFound");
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
    </Section>
  );
}

export type MoreItem = { id: string; title: string; testID: string; selected: boolean; onPress: () => void };

/** The More sheet: work pages as a two-column grid, Settings on its own row below. */
export function MorePages({ items, settings }: { items: MoreItem[]; settings?: MoreItem }) {
  const tile = (item: MoreItem, style: ViewProps["style"]) => (
    <CabinButton
      key={item.id}
      testID={item.testID}
      title={item.title}
      selected={item.selected}
      lines={2}
      height={72}
      style={style}
      onPress={item.onPress}
    />
  );
  return (
    <View style={styles.more}>
      <View style={styles.grid}>{items.map((item) => tile(item, styles.half))}</View>
      {settings && tile(settings, styles.full)}
    </View>
  );
}

/** Saved slips on this phone, newest first, with their print state. */
export function SavedSlips({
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
  if (records.length === 0) return <Notice text={t("cabin.noSlips")} />;
  return (
    <CabinCard style={styles.list}>
      {records.map(({ id }, index) => {
        const receipt = receiptOf(session.db, id);
        if (!receipt) return null;
        const printed = receipt.status === "printed";
        const detail = [receipt.slip.vehicleReg, receipt.slip.partyName, formatISTTime(receipt.slip.deviceAt)]
          .filter(Boolean)
          .join(" · ");
        return (
          <Pressable
            key={id}
            testID={`cabin-slip-${id}`}
            accessibilityRole="button"
            onPress={() => select(receipt)}
            style={({ pressed }) => [styles.slip, pressed && styles.pressed]}
          >
            <Row
              first={index === 0}
              title={receipt.slip.challanNo ?? t("cabin.numberPending")}
              detail={detail}
              right={
                <Badge
                  title={t(printed ? "cabin.printed" : "cabin.notPrinted")}
                  tone={printed ? "success" : "warning"}
                />
              }
            />
          </Pressable>
        );
      })}
    </CabinCard>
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
          {[receipt.slip.vehicleReg, receipt.slip.partyName].filter(Boolean).join(" · ")}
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
export function SupportScreen({ t, engine, plantId }: { t: T; engine: Engine; plantId: string | undefined }) {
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
      <NotSaved t={t} engine={engine} />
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
  more: { gap: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  half: { flexGrow: 1, flexBasis: "45%" },
  full: { flexBasis: "100%" },
  list: { paddingHorizontal: 14, overflow: "hidden" },
  slip: { marginHorizontal: -14, paddingHorizontal: 14 },
  pressed: { backgroundColor: palette.brandSoft },
  receipt: { gap: 10 },
  receiptCard: { padding: 16, gap: 4, alignItems: "center" },
  challan: { fontSize: 28, lineHeight: 36 },
  alert: { borderColor: pillColors.danger.border, backgroundColor: pillColors.danger.bg },
  entry: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: pillColors.danger.border,
    backgroundColor: palette.card,
  },
  reason: { color: palette.red },
});
