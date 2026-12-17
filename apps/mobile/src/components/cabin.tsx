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
import { DropdownScope, Icon as Glyph } from "./app.tsx";
import { Button, Card, Text } from "./ui/primitives.tsx";

/**
 * The app's colours, the same values as the theme tokens in global.css: one orange, greys, green for
 * done and red for wrong. The old blue, purple and amber now read as grey, so nothing adds a colour.
 */
export const palette = {
  background: "#F4F5F7",
  card: "#FFFFFF",
  muted: "#ECEEF2",
  border: "#E5E7EB",
  text: "#111827",
  secondary: "#4B5563",
  brand: "#EA580C",
  brandSoft: "#FFF7ED",
  brandText: "#C2410C",
  /** Behind white text on filled buttons (5:1); `brand` stays for icons and selected borders. */
  brandStrong: "#C2410C",
  disabled: "#E5E7EB",
  disabledText: "#6B7280",
  green: "#218358",
  greenSoft: "#EEF6F1",
  red: "#CE2C31",
  redSoft: "#FDEEEE",
  amber: "#4B5563",
  amberSoft: "#ECEEF2",
  blue: "#4B5563",
  blueSoft: "#ECEEF2",
  purple: "#4B5563",
  purpleSoft: "#ECEEF2",
};

/** Colour pairs (strong, soft) for icon tiles, date bands and coloured cards. */
export const tones = {
  brand: [palette.brand, palette.brandSoft],
  // Icon tiles never colour by kind: only the orange brand tile stands out, the rest are grey.
  green: [palette.secondary, palette.amberSoft],
  red: [palette.secondary, palette.amberSoft],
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
  // Disabled buttons drop to the grey disabled surface: faded orange is unreadable in sunlight.
  const colored = !disabled && !loading && Boolean(tone !== "secondary" || selected);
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
            <Icon
              name={icon}
              size={20}
              color={
                colored ? "#FFFFFF" : disabled ? palette.disabledText : ghost ? palette.brand : palette.text
              }
            />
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
              : disabled || loading
                ? "text-center text-disabled-foreground"
                : ghost
                  ? "text-center text-primary"
                  : "text-center"
          }
        >
          {title}
        </CabinText>
      </View>
      {!!hint && (
        <CabinText numberOfLines={1} className={colored ? "text-white" : "text-muted-foreground"}>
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
  success: { bg: palette.greenSoft, border: "#CFE6D8", fg: palette.green },
  danger: { bg: palette.redSoft, border: "#F5CFD0", fg: palette.red },
  warning: { bg: palette.brandSoft, border: "#FED7AA", fg: palette.brandText },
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
  const bad = tone === "danger";
  const good = tone === "success";
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={8}
      className="h-10 shrink flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 active:bg-muted"
    >
      <View
        className={`size-2 rounded-full ${bad ? "bg-destructive" : good ? "bg-success" : "bg-muted-foreground"}`}
      />
      <Text numberOfLines={1} className="font-strong text-sm text-foreground">
        {title}
      </Text>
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
/**
 * Bottom tabs: white bar with a top hairline. The active tab gets an orange mark, icon and bold label;
 * the middle New trip is a filled orange pill that sits inside the bar (no overflow that Android clips).
 */
export function TabBar({ tabs, main }: { tabs: Tab[]; main: Tab }) {
  const half = Math.ceil(tabs.length / 2);
  const item = (tab: Tab) => (
    <Pressable
      key={tab.id}
      testID={tab.testID}
      accessibilityRole="tab"
      accessibilityState={{ selected: tab.selected }}
      onPress={tab.onPress}
      className="flex-1 items-center justify-center gap-1 active:bg-muted"
    >
      <View className={`absolute top-0 h-[3px] w-8 rounded-b-full ${tab.selected ? "bg-primary" : ""}`} />
      <Glyph name={tab.icon} size={23} tone={tab.selected ? "primary" : "muted-foreground"} />
      <Text
        numberOfLines={1}
        className={`text-xs leading-5 ${tab.selected ? "font-strong text-accent-foreground" : "font-sans text-muted-foreground"}`}
      >
        {tab.title}
      </Text>
    </Pressable>
  );
  return (
    <View className="h-[72px] flex-row border-t border-border bg-card px-1">
      {tabs.slice(0, half).map(item)}
      <Pressable
        testID={main.testID}
        accessibilityRole="button"
        accessibilityLabel={main.title}
        accessibilityState={{ selected: main.selected }}
        onPress={main.onPress}
        className="flex-[1.2] items-center justify-center gap-1"
      >
        <View
          style={styles.fab}
          className="h-9 w-14 items-center justify-center rounded-full bg-primary-strong"
        >
          <Glyph name="plus" size={24} tone="primary-foreground" />
        </View>
        <Text numberOfLines={1} className="font-strong text-xs leading-5 text-accent-foreground">
          {main.title}
        </Text>
      </Pressable>
      {tabs.slice(half).map(item)}
    </View>
  );
}

// Android modals have their own window. Use the same provider for both windows.
function useWindowPadding() {
  const { top, bottom, left, right } = useSafeAreaInsets();
  return { paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right };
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
  const padding = useWindowPadding();
  return (
    <View className="flex-1 bg-card" style={padding}>
      <View className="min-h-[60px] flex-row items-center gap-1.5 border-b border-border bg-card px-3.5">
        <Pressable
          testID={place?.onSwitch ? "cabin-plant-switch" : "cabin-place"}
          accessibilityLabel={place?.onSwitch ? t("cabin.choosePlant") : undefined}
          disabled={!place?.onSwitch}
          onPress={place?.onSwitch}
          className="min-h-14 flex-1 flex-row items-center gap-2"
        >
          <Image source={LOGO_IMAGE} style={styles.logo} />
          <View className="flex-1">
            <View className="flex-row items-center gap-1">
              <Text numberOfLines={1} className="shrink font-strong text-base text-foreground">
                {place ? place.plant : "CrusherDesk"}
              </Text>
              {!!place?.onSwitch && <Glyph name="chevron-down" size={18} tone="muted-foreground" />}
            </View>
            {!!place?.company && (
              <Text numberOfLines={1} className="font-sans text-xs text-muted-foreground">
                {place.company}
              </Text>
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
      <KeyboardAvoidingView className="flex-1" behavior="padding">
        <DropdownScope>{children}</DropdownScope>
      </KeyboardAvoidingView>
      {tabs}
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
      <View className="flex-1 items-center justify-center gap-3.5 bg-card p-6" accessibilityRole="alert">
        <Glyph name="alert-triangle" size={36} tone="muted-foreground" />
        <Text className="text-center font-strong text-base text-foreground">{t("cabin.pageError")}</Text>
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
      className="size-14 items-center justify-center rounded-xl active:bg-muted"
    >
      <Glyph name="x" size={28} />
    </Pressable>
  );
}

/** Full-area spinner with an optional line under it, for anything that loads in the background. */
export function Loading({ text }: { text?: string }) {
  return (
    <View
      className="flex-1 items-center justify-center gap-3.5 bg-card p-6"
      accessibilityRole="progressbar"
      accessibilityLabel={text}
    >
      <ActivityIndicator size="large" colorClassName="accent-primary" />
      {!!text && <Text className="text-center font-sans text-base text-muted-foreground">{text}</Text>}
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
  const padding = useWindowPadding();
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end bg-black/40" style={padding}>
        <KeyboardAvoidingView behavior="padding" className="flex-1 justify-end">
          <View
            className={`max-h-[92%] rounded-t-3xl bg-card pb-2 ${search ? "h-[88%]" : ""}`}
            accessibilityViewIsModal
          >
            <View className="items-center pt-2">
              <View className="h-1 w-10 rounded-full bg-border" />
            </View>
            <View className="min-h-14 flex-row items-center justify-between gap-2 pr-1.5 pl-4">
              <Text accessibilityRole="header" className="flex-1 font-strong text-lg text-foreground">
                {title}
              </Text>
              <CloseButton label={t("common.close")} onPress={onClose} />
            </View>
            {search}
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2.5 px-4 pb-4">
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
  text: { fontFamily: "CabinNoto", fontSize: 16, fontVariant: ["tabular-nums"], includeFontPadding: false },
  bold: { fontFamily: "CabinNotoBold" },
  chipRow: { flexGrow: 0, flexShrink: 0, minHeight: 56 },
  chips: { alignItems: "center", gap: 5, paddingHorizontal: 2 },
  keypad: { flexShrink: 0, gap: 3 },
  keyRow: { flexDirection: "row", gap: 4 },
  digit: { fontSize: 24, lineHeight: 32 },
  ghost: { borderWidth: 0, backgroundColor: "transparent" },
  brand: { flexDirection: "row", alignItems: "center", gap: 8 },
  logo: {
    width: 30,
    height: 30,
    borderRadius: 7,
    backgroundColor: palette.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    maxWidth: "100%",
    flexShrink: 0,
  },
  shrink: { flexShrink: 1, minWidth: "35%" },
  fab: { elevation: 2 },
});
