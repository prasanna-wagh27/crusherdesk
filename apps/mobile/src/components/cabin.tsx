import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextProps,
  View,
  type ViewProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { syncPill } from "../core/cabin-ui.ts";
import type { EngineState } from "../core/engine.ts";
import { Button, Card, Text } from "./ui/primitives.tsx";

export const palette = {
  background: "#F7F7F7",
  card: "#FFFFFF",
  border: "#E4E4E4",
  text: "#161616",
  secondary: "#5E5E5E",
  brand: "#EF5F00",
  brandSoft: "#FFF4E8",
  green: "#218358",
  red: "#CE2C31",
  amber: "#8A5A00",
};
export type T = (key: string, vars?: Record<string, string | number>) => string;
type Tone = "primary" | "secondary" | "success" | "danger" | "warning";

export function CabinText({ strong, style, ...props }: TextProps & { strong?: boolean }) {
  return <Text {...props} style={[styles.text, strong && styles.bold, style]} />;
}
export function CabinButton({
  title,
  hint,
  onPress,
  disabled,
  tone = "secondary",
  selected,
  style,
  label,
  height = 56,
  lines = 1,
  testID,
  ghost,
}: {
  title: string;
  hint?: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: Tone;
  selected?: boolean;
  style?: ViewProps["style"];
  label?: string;
  height?: number;
  lines?: number;
  testID?: string;
  /** Text-only secondary action (Resend, Change number, Login with password). */
  ghost?: boolean;
}) {
  // Primary/coloured buttons keep their colour when disabled (faded), so they never look like a key.
  const colored = Boolean(tone !== "secondary" || (selected && !disabled));
  return (
    <Button
      testID={testID}
      variant={selected ? "primary" : tone}
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      onPress={onPress}
      disabled={disabled}
      style={[{ minHeight: height }, ghost && styles.ghost, style]}
    >
      <CabinText
        strong
        numberOfLines={lines}
        className={
          colored ? "text-center text-white" : ghost && !disabled ? "text-center text-primary" : "text-center"
        }
      >
        {title}
      </CabinText>
      {!!hint && (
        <CabinText numberOfLines={1} className={colored ? "text-white" : "text-secondary"}>
          {hint}
        </CabinText>
      )}
    </Button>
  );
}

export function CabinCard(props: ViewProps) {
  return <Card {...props} />;
}

export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.chipRow}
      contentContainerStyle={styles.chips}
    >
      {children}
    </ScrollView>
  );
}

const PLUS = "+";
const LOGO = "C";
const CRUSHER = "Crusher";
const DESK = "Desk";
const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
export function BigNumericPad({
  onKey,
  decimal,
  t,
}: {
  onKey: (key: string) => void;
  decimal: boolean;
  t: T;
}) {
  return (
    <View style={styles.keypad}>
      {[0, 3, 6, 9].map((first) => (
        <View key={first} style={styles.keyRow}>
          {keys.slice(first, first + 3).map((key) =>
            key === "." && !decimal ? (
              <View key={key} className="h-14 flex-1" />
            ) : (
              <Button
                key={key}
                testID={`cabin-key-${key}`}
                className="h-14 flex-1 px-0 active:bg-border"
                accessibilityLabel={
                  key === "⌫" ? t("cabin.backspace") : key === "." ? t("cabin.decimal") : key
                }
                onPress={() => onKey(key)}
              >
                <CabinText strong style={styles.digit}>
                  {key}
                </CabinText>
              </Button>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

const pillColors = {
  success: { bg: "#EDFAF3", border: "#B4E5CB", fg: palette.green },
  danger: { bg: "#FFF0F0", border: "#FFCDCE", fg: palette.red },
  warning: { bg: "#FFF9E6", border: "#F5D98B", fg: palette.amber },
  primary: { bg: palette.brandSoft, border: "#FED7AA", fg: palette.brand },
  secondary: { bg: palette.card, border: palette.border, fg: palette.secondary },
};
/** Small status pill (printer, sync): a dot and a word, never a big block. hitSlop keeps 56 px. */
/** CrusherDesk wordmark as on the web demo: orange tile, "Crusher" dark, "Desk" orange. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <View style={styles.brand}>
      <View style={[styles.logo, { width: size * 1.4, height: size * 1.4 }]}>
        <CabinText strong style={[styles.logoText, { fontSize: size * 0.8, lineHeight: size * 1.1 }]}>
          {LOGO}
        </CabinText>
      </View>
      <CabinText strong style={{ fontSize: size, lineHeight: size * 1.35 }}>
        {CRUSHER}
        <CabinText strong style={{ fontSize: size, color: palette.brand }}>
          {DESK}
        </CabinText>
      </CabinText>
    </View>
  );
}

export function StatusPill({
  title,
  tone,
  onPress,
  testID,
}: {
  title: string;
  tone: Tone;
  onPress: () => void;
  testID: string;
}) {
  const c = pillColors[tone];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={8}
      style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}
    >
      <View style={[styles.dot, { backgroundColor: c.fg }]} />
      <CabinText strong numberOfLines={1} style={{ color: c.fg, fontSize: 14 }}>
        {title}
      </CabinText>
    </Pressable>
  );
}

export type Tab = { id: string; title: string; testID: string; onPress: () => void; selected?: boolean };
/** Bottom tabs like the web demo: the middle tab is the orange New trip button. */
export function TabBar({ tabs, main }: { tabs: Tab[]; main: Tab }) {
  const half = Math.ceil(tabs.length / 2);
  const item = (tab: Tab) => (
    <Pressable
      key={tab.id}
      testID={tab.testID}
      accessibilityRole="tab"
      accessibilityState={{ selected: tab.selected }}
      onPress={tab.onPress}
      style={styles.tab}
    >
      {tab.selected && <View style={styles.tabMark} />}
      <CabinText
        strong={tab.selected}
        numberOfLines={1}
        style={{ fontSize: 14, color: tab.selected ? palette.brand : palette.secondary }}
      >
        {tab.title}
      </CabinText>
    </Pressable>
  );
  return (
    <View style={styles.tabBar}>
      {tabs.slice(0, half).map(item)}
      <Pressable
        testID={main.testID}
        accessibilityRole="button"
        accessibilityState={{ selected: main.selected }}
        onPress={main.onPress}
        style={styles.tab}
      >
        <View style={styles.plus}>
          <CabinText strong style={styles.plusText}>
            {PLUS}
          </CabinText>
        </View>
        <CabinText strong numberOfLines={1} style={{ fontSize: 13, color: palette.brand }}>
          {main.title}
        </CabinText>
      </Pressable>
      {tabs.slice(half).map(item)}
    </View>
  );
}

export function ScreenShell({
  t,
  printOnline,
  state,
  onPrinter,
  onSupport,
  place,
  tabs,
  children,
}: {
  t: T;
  printOnline: boolean;
  state: EngineState;
  onPrinter: () => void;
  onSupport: () => void;
  /** Active company and plant; `onSwitch` only when the login has 2+ plants. */
  place?: { company: string; plant: string; onSwitch?: () => void };
  tabs?: ReactNode;
  children: ReactNode;
}) {
  const sync = syncPill(state);
  return (
    <SafeAreaView style={styles.shell} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <Pressable
          testID={place?.onSwitch ? "cabin-plant-switch" : "cabin-place"}
          accessibilityLabel={place?.onSwitch ? t("cabin.choosePlant") : undefined}
          disabled={!place?.onSwitch}
          onPress={place?.onSwitch}
          style={styles.place}
        >
          <View style={styles.logo}>
            <CabinText strong style={styles.logoText}>
              {LOGO}
            </CabinText>
          </View>
          <View style={styles.flex}>
            <CabinText strong numberOfLines={1} style={styles.plantName}>
              {place ? `${place.plant}${place.onSwitch ? " ▾" : ""}` : "CrusherDesk"}
            </CabinText>
            {!!place?.company && (
              <CabinText numberOfLines={1} style={styles.company}>
                {place.company}
              </CabinText>
            )}
          </View>
        </Pressable>
        <StatusPill
          testID="cabin-printer-status"
          title={t(printOnline ? "cabin.printerConnected" : "cabin.printerDisconnected")}
          tone={printOnline ? "success" : "danger"}
          onPress={onPrinter}
        />
        <StatusPill
          testID="cabin-sync-status"
          title={t(sync.key, { count: sync.key === "cabin.notSaved" ? state.rejected : state.pending })}
          tone={sync.tone}
          onPress={onSupport}
        />
      </View>
      {/* SDK 54 is edge-to-edge: the window no longer shrinks for the keyboard, so long forms move up here. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        {children}
      </KeyboardAvoidingView>
      {tabs}
    </SafeAreaView>
  );
}

export function CabinSheet({
  title,
  t,
  onClose,
  children,
}: {
  title: string;
  t: T;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.overlay}>
        <KeyboardAvoidingView behavior="padding" style={styles.lift}>
          <View style={styles.sheet} accessibilityViewIsModal>
            <View style={styles.sheetHead}>
              <CabinText strong accessibilityRole="header" style={styles.heading}>
                {title}
              </CabinText>
              <CabinButton title="×" label={t("common.close")} onPress={onClose} style={styles.close} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              {children}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: palette.background },
  flex: { flex: 1 },
  text: { fontFamily: "CabinNoto", fontSize: 16, fontVariant: ["tabular-nums"], includeFontPadding: false },
  bold: { fontFamily: "CabinNotoBold" },
  chipRow: { flexGrow: 0, flexShrink: 0, minHeight: 56 },
  chips: { alignItems: "center", gap: 5, paddingHorizontal: 2 },
  keypad: { flexShrink: 0, gap: 3 },
  keyRow: { flexDirection: "row", gap: 4 },
  digit: { fontSize: 24, lineHeight: 32 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
    flexShrink: 1,
  },
  ghost: { borderWidth: 0, backgroundColor: "transparent" },
  brand: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 60,
    paddingHorizontal: 10,
    backgroundColor: palette.card,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  place: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56 },
  logo: {
    width: 30,
    height: 30,
    borderRadius: 7,
    backgroundColor: palette.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: { color: "#FFFFFF", fontSize: 18, lineHeight: 22 },
  plantName: { fontSize: 16 },
  company: { fontSize: 12, color: palette.secondary },
  tabBar: {
    flexDirection: "row",
    height: 68,
    backgroundColor: palette.card,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  tabMark: {
    position: "absolute",
    top: 0,
    left: "25%",
    right: "25%",
    height: 3,
    borderRadius: 2,
    backgroundColor: palette.brand,
  },
  plus: {
    width: 48,
    height: 34,
    borderRadius: 10,
    backgroundColor: palette.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  plusText: { color: "#FFFFFF", fontSize: 26, lineHeight: 30 },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#00000088" },
  lift: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    maxHeight: "92%",
    backgroundColor: palette.card,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: palette.border,
  },
  sheetHead: {
    minHeight: 64,
    paddingHorizontal: 13,
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  heading: { flex: 1, fontSize: 20 },
  close: { width: 56 },
  sheetBody: { padding: 12, gap: 8 },
});
