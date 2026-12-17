import Feather from "@expo/vector-icons/Feather";
import { Component, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextProps,
  type TextStyle,
  View,
  type ViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { syncPill } from "../core/cabin-ui.ts";
import type { EngineState } from "../core/engine.ts";
import { Button, Card, Text } from "./ui/primitives.tsx";

export const palette = {
  background: "#F5F5F5",
  card: "#FFFFFF",
  border: "#E5E5E5",
  text: "#161616",
  secondary: "#626262",
  brand: "#F76B15",
  brandSoft: "#FFF4E8",
  green: "#218358",
  greenSoft: "#E6F4EC",
  red: "#CE2C31",
  redSoft: "#FDECEC",
  amber: "#8A5A00",
  amberSoft: "#FFF3D6",
  blue: "#1F5FAD",
  blueSoft: "#E8F0FB",
  purple: "#6B3FA0",
  purpleSoft: "#F1EAFA",
};

/** Colour pairs (strong, soft) for icon tiles, date bands and coloured cards. */
export const tones = {
  brand: [palette.brand, palette.brandSoft],
  green: [palette.green, palette.greenSoft],
  red: [palette.red, palette.redSoft],
  amber: [palette.amber, palette.amberSoft],
  blue: [palette.blue, palette.blueSoft],
  purple: [palette.purple, palette.purpleSoft],
} as const;
export type ToneName = keyof typeof tones;
export type T = (key: string, vars?: Record<string, string | number>) => string;
type Tone = "primary" | "secondary" | "success" | "danger" | "warning";

export type IconName = ComponentProps<typeof Feather>["name"];
export function Icon({
  name,
  size = 22,
  color = palette.text,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <Feather name={name} size={size} color={color} />;
}

/**
 * Devanagari marks (matras, reph) rise well above the font's ascent, so a tight line height cuts their
 * tops off. Every cabin text gets at least 1.35x its size, 1.5x when no line height is set.
 */
export function CabinText({ strong, style, ...props }: TextProps & { strong?: boolean }) {
  const flat: TextStyle = StyleSheet.flatten([styles.text, strong && styles.bold, style]);
  const size = flat.fontSize ?? 16;
  const lineHeight = Math.max(flat.lineHeight ?? Math.ceil(size * 1.5), Math.ceil(size * 1.35));
  return <Text {...props} style={[flat, { lineHeight }]} />;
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
  lines = 2,
  testID,
  ghost,
  loading,
  icon,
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
  /** Shows a spinner next to the title while the action runs; the button stays disabled. */
  loading?: boolean;
  icon?: IconName;
}) {
  // Primary/coloured buttons keep their colour when disabled (faded), so they never look like a key.
  const colored = Boolean(tone !== "secondary" || (selected && !disabled));
  return (
    <Button
      testID={testID}
      variant={selected ? "primary" : tone}
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, selected, busy: loading }}
      onPress={onPress}
      disabled={disabled || loading}
      style={[{ minHeight: height }, ghost && styles.ghost, style]}
    >
      <View style={styles.buttonLine}>
        {loading ? (
          <ActivityIndicator color={colored ? "#FFFFFF" : palette.brand} />
        ) : (
          icon && (
            <Icon name={icon} size={20} color={colored ? "#FFFFFF" : ghost ? palette.brand : palette.text} />
          )
        )}
        <CabinText
          strong
          numberOfLines={lines}
          textBreakStrategy="simple"
          style={[styles.shrink, { fontSize: 15, paddingHorizontal: 3 }]}
          className={
            colored
              ? "text-center text-white"
              : ghost && !disabled
                ? "text-center text-primary"
                : "text-center"
          }
        >
          {title}
        </CabinText>
      </View>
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

const LOGO_IMAGE = require("../../assets/icon.png") as number;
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
                {key === "⌫" ? (
                  <Feather name="delete" size={26} color={palette.text} />
                ) : (
                  <CabinText strong style={styles.digit}>
                    {key}
                  </CabinText>
                )}
              </Button>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

export const pillColors = {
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
      <Image source={LOGO_IMAGE} style={[styles.logo, { width: size * 1.5, height: size * 1.5 }]} />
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

export type Tab = {
  id: string;
  title: string;
  testID: string;
  onPress: () => void;
  selected?: boolean;
  icon: IconName;
};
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
      <Icon name={tab.icon} size={24} color={tab.selected ? palette.brand : palette.secondary} />
      <CabinText
        strong={tab.selected}
        numberOfLines={1}
        style={{ fontSize: 13, color: tab.selected ? palette.brand : palette.secondary }}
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
          <Icon name="plus" size={28} color="#FFFFFF" />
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
  printOnline: boolean | null;
  state: EngineState;
  onPrinter: () => void;
  onSupport: () => void;
  /** Active company and plant; `onSwitch` only when the login has 2+ plants. */
  place?: { company: string; plant: string; onSwitch?: () => void };
  tabs?: ReactNode;
  children: ReactNode;
}) {
  const sync = syncPill(state);
  const insets = useSafeAreaInsets();
  // Insets come from the app-wide provider, not a native SafeAreaView: opening a sheet (a separate
  // Android window) must never re-measure this screen and squeeze the tab bar up under the header.
  return (
    <View
      style={[styles.shell, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}
    >
      <View style={styles.header}>
        <Pressable
          testID={place?.onSwitch ? "cabin-plant-switch" : "cabin-place"}
          accessibilityLabel={place?.onSwitch ? t("cabin.choosePlant") : undefined}
          disabled={!place?.onSwitch}
          onPress={place?.onSwitch}
          style={styles.place}
        >
          <Image source={LOGO_IMAGE} style={styles.logo} />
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
        {printOnline !== null && (
          <StatusPill
            testID="cabin-printer-status"
            title={t(printOnline ? "cabin.printerConnected" : "cabin.printerDisconnected")}
            tone={printOnline ? "success" : "danger"}
            onPress={onPrinter}
          />
        )}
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
      <View style={[styles.tabDock, { paddingBottom: insets.bottom }]}>{tabs}</View>
    </View>
  );
}

/**
 * Keeps a page that fails to draw from closing the whole app: it shows a short message and a Home
 * button instead. Moving to another page (`resetKey`) draws normally again.
 */
export class PageGuard extends Component<
  { t: T; resetKey: string; home: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: { resetKey: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const { t, home } = this.props;
    return (
      <View style={styles.loading} accessibilityRole="alert">
        <Icon name="alert-triangle" size={36} color={palette.amber} />
        <CabinText strong style={styles.loadingText}>
          {t("cabin.pageError")}
        </CabinText>
        <CabinButton tone="primary" icon="home" title={t("cabin.tab.home")} onPress={home} />
      </View>
    );
  }
}

/** A big × (56 px target, 28 px glyph) for closing a sheet or the trip entry. */
export function CloseButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="cabin-close"
      onPress={onPress}
      hitSlop={4}
      android_ripple={{ color: palette.background }}
      style={styles.close}
    >
      <Icon name="x" size={30} color={palette.text} />
    </Pressable>
  );
}

/** Full-area spinner with an optional line under it, for anything that loads in the background. */
export function Loading({ text }: { text?: string }) {
  return (
    <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={text}>
      <ActivityIndicator size="large" color={palette.brand} />
      {!!text && <CabinText style={styles.loadingText}>{text}</CabinText>}
    </View>
  );
}

export function CabinSheet({
  search,
  footer,
  title,
  t,
  onClose,
  children,
}: {
  title: string;
  t: T;
  onClose: () => void;
  search?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    // Edge-to-edge on purpose: the dim covers the whole screen and the sheet keeps clear of the
    // status and navigation bars through the same insets as the screen behind it.
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: insets.top + 8,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.lift}>
          <View
            style={[
              styles.sheet,
              !!search && { height: "88%", borderTopLeftRadius: 24, borderTopRightRadius: 24 },
            ]}
            accessibilityViewIsModal
          >
            <View style={styles.sheetHead}>
              <CabinText strong accessibilityRole="header" style={styles.heading}>
                {title}
              </CabinText>
              <CloseButton label={t("common.close")} onPress={onClose} />
            </View>
            {search}
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              {children}
            </ScrollView>
            {footer}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: palette.card },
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
    paddingHorizontal: 14,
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
  plantName: { fontSize: 16 },
  company: { fontSize: 12, color: palette.secondary },
  tabBar: {
    flexDirection: "row",
    height: 72,
    backgroundColor: palette.card,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  tabDock: { flexShrink: 0, backgroundColor: palette.card },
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
  close: {
    width: 56,
    height: 56,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    padding: 24,
    backgroundColor: palette.card,
  },
  loadingText: { color: palette.secondary, textAlign: "center" },
  buttonLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    maxWidth: "100%",
    flexShrink: 0,
  },
  shrink: { flexShrink: 1, minWidth: "35%" },
  sheetBody: { padding: 12, gap: 8 },
});
