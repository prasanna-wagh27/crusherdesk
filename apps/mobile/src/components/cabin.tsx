import { Component, type ReactNode, useEffect } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Text as NativeText,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextProps,
  type TextStyle,
  View,
  type ViewProps,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { figureRuns, syncPill } from "../core/cabin-ui.ts";
import type { EngineState } from "../core/engine.ts";
import { DropdownScope, Icon as Glyph } from "./app.tsx";
import { glyphs, type IconName, type IconWeight } from "./icons.tsx";
import { AnimatedPressable, Button, Card, shadow, Text, usePressScale } from "./ui/primitives.tsx";

/**
 * The app's colours, the same values as the theme tokens in global.css: one orange, gray neutrals,
 * and money colours (green paid, red overdue, amber udhar, blue payment mode) used only on tags and
 * amounts. Icon tiles stay grey (`tones`), so only orange stands out.
 */
export const palette = {
  background: "#F5F6F8",
  card: "#FFFFFF",
  muted: "#F3F4F6",
  border: "#E2E5EA",
  /** Control outlines and the off switch track (the `input` token). */
  input: "#D0D5DD",
  text: "#111827",
  secondary: "#374151",
  subtle: "#6B7280",
  faint: "#9CA3AF",
  /** The only brand colour: fills, FAB, focus, active navigation. */
  brand: "#F76A15",
  brandPressed: "#DC580B",
  brandSoft: "#FFF3EB",
  /** The picked choice tile: a whisper of orange under its orange border. */
  brandTint: "#FFFAF6",
  brandBorder: "#FDBA8C",
  /** Orange for text on white (links, ghost buttons, active tab labels). */
  brandInk: "#D45208",
  inverse: "#111827",
  disabled: "#F3F4F6",
  disabledText: "#9CA3AF",
  green: "#15803D",
  greenSoft: "#ECFDF5",
  red: "#DC2626",
  redSoft: "#FEF2F2",
  amber: "#B45309",
  amberSoft: "#FFFBEB",
  blue: "#1D4ED8",
  blueSoft: "#EFF6FF",
  purple: "#374151",
  purpleSoft: "#F3F4F6",
  /** Customer monograms: tints that never read as a money status (no green, amber or red). */
  avatars: [
    { fill: "#FFF3EB", ink: "#D45208" },
    { fill: "#EFF6FF", ink: "#1D4ED8" },
    { fill: "#F5F3FF", ink: "#6D28D9" },
    { fill: "#F0FDFA", ink: "#0F766E" },
    { fill: "#FDF2F8", ink: "#BE185D" },
  ],
};

type NumWeight = "Regular" | "Medium" | "SemiBold" | "Bold";
const DEVANAGARI = /[\u0900-\u097F]/;
const RUPEE = "₹";

/**
 * Inter for numbers (rupee amounts, KPI figures, plates, times): tabular figures and -0.025em
 * tracking. Words stay on Noto Sans Devanagari through `CabinText`.
 */
export function num(size: number, weight: NumWeight = "Bold", lineHeight = Math.ceil(size * 1.3)): TextStyle {
  return {
    fontFamily: `Inter${weight}`,
    fontSize: size,
    lineHeight,
    letterSpacing: -0.025 * size,
    // No tabular-nums: Android measures text without it but draws with it, so an amount sized to its
    // content is cut off ("₹2,0…").
    includeFontPadding: false,
  };
}

/**
 * A figure in Inter: a rupee amount (`₹42,500`, the ₹ at 0.82em semibold so the digits lead) or a
 * plain number (`18`, `71`). `symbol` greys the ₹ on secondary figures (balances, day totals).
 * Text with Devanagari in it falls back to Noto Bold, as before.
 */
export function Money({
  value,
  size,
  color = palette.text,
  weight = "Bold",
  lineHeight,
  symbol,
  strike,
  fit,
  testID,
}: {
  value: string;
  size: number;
  color?: string;
  weight?: NumWeight;
  lineHeight?: number;
  symbol?: string;
  strike?: boolean;
  /** Shrink to fit one line (KPI cards). */
  fit?: boolean;
  testID?: string;
}) {
  const decoration = strike ? styles.strike : undefined;
  if (DEVANAGARI.test(value)) {
    return (
      <CabinText
        testID={testID}
        numberOfLines={1}
        adjustsFontSizeToFit={fit}
        style={[{ fontFamily: "CabinNotoBold", fontSize: size, color }, decoration]}
      >
        {value}
      </CabinText>
    );
  }
  const at = value.indexOf("₹");
  return (
    <NativeText
      testID={testID}
      numberOfLines={1}
      adjustsFontSizeToFit={fit}
      style={[num(size, weight, lineHeight), { color }, decoration]}
    >
      {at < 0 ? (
        value
      ) : (
        <>
          {value.slice(0, at)}
          <NativeText style={{ fontFamily: "InterSemiBold", fontSize: size * 0.82, color: symbol ?? color }}>
            {RUPEE}
          </NativeText>
          {value.slice(at + 1)}
        </>
      )}
    </NativeText>
  );
}

/**
 * Children for a `CabinText`: the text with its plates and times drawn in Inter (medium, same size),
 * the words left on Noto. Reads and copies as the same string.
 */
export function withFigures(text: string, size: number): ReactNode {
  const runs = figureRuns(text);
  if (!runs.some((run) => run.figure)) return text;
  return runs.map((run, i) =>
    run.figure ? (
      <NativeText
        // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional and never reorder
        key={i}
        style={{
          fontFamily: "InterMedium",
          fontSize: size,
          letterSpacing: -0.0125 * size,
          fontVariant: [run.text.includes(":") ? "tabular-nums" : "proportional-nums"],
        }}
      >
        {run.text}
      </NativeText>
    ) : (
      run.text
    ),
  );
}

/** Colour pairs (strong, soft) for icon tiles, date bands and coloured cards. */
export const tones = {
  brand: [palette.brand, palette.brandSoft],
  // Icon tiles never colour by kind: only the orange brand tile stands out, the rest are grey.
  green: [palette.secondary, palette.muted],
  red: [palette.secondary, palette.muted],
  amber: [palette.secondary, palette.muted],
  blue: [palette.secondary, palette.muted],
  purple: [palette.secondary, palette.muted],
  grey: [palette.secondary, palette.muted],
} as const;
export type ToneName = keyof typeof tones;
export type T = (key: string, vars?: Record<string, string | number>) => string;
type Tone = "primary" | "secondary" | "soft" | "success" | "danger" | "warning";

export type { IconName };
export function Icon({
  name,
  size = 22,
  color = palette.text,
  weight = "regular",
}: {
  name: IconName;
  size?: number;
  color?: string;
  weight?: IconWeight;
}) {
  const Svg = glyphs[name];
  return <Svg size={size} color={color} weight={weight} />;
}

/**
 * Devanagari marks (matras, reph) rise well above the font's ascent, so a tight line height cuts their
 * tops off. Every cabin text gets at least 1.35x its size, 1.5x when no line height is set.
 */
export function CabinText({
  strong,
  medium,
  style,
  ...props
}: TextProps & { strong?: boolean; medium?: boolean }) {
  const flat: TextStyle = StyleSheet.flatten([
    styles.text,
    medium && styles.mid,
    strong && styles.bold,
    style,
  ]);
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
  height = 50,
  lines,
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
  /** Shows a white spinner while the action runs; the button keeps its colour and ignores taps. */
  loading?: boolean;
  icon?: IconName;
}) {
  // Disabled drops to the zinc disabled surface; a loading button stays coloured.
  const variant = ghost ? "ghost" : selected ? "inverse" : tone;
  // Same rule as `Button`: busy wins over disabled, so a loading button keeps its colours.
  const off = disabled && !loading;
  const filled = !off && variant !== "secondary" && variant !== "soft" && variant !== "ghost";
  const ink = off
    ? palette.disabledText
    : filled
      ? "#FFFFFF"
      : ghost || variant === "soft"
        ? palette.brandInk
        : palette.text;
  return (
    <Button
      testID={testID}
      variant={variant}
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, selected, busy: loading }}
      onPress={onPress}
      disabled={disabled}
      busy={loading}
      style={[{ minHeight: height }, icon && styles.iconPad, style]}
    >
      <View style={[styles.buttonLine, icon && styles.iconGap]}>
        {loading ? <Spinner size={18} white={filled} /> : icon && <Icon name={icon} size={20} color={ink} />}
        <CabinText
          strong={filled}
          medium={!filled}
          // An icon button's label sizes its own box, and Android draws such a label a little wider than
          // it measures it: allowed two lines, it put the last word on a hidden second line ("+ दिलेली
          // रक्कम" drawn as "+ दिलेली"). One line, unless more are asked for.
          numberOfLines={lines ?? (icon ? 1 : 2)}
          // With an icon the label sits right after it; a centred, min-width label left a gap between them.
          style={[icon ? styles.label : styles.shrink, { fontSize: 15.5, paddingHorizontal: 2, color: ink }]}
          className={icon ? undefined : "text-center"}
        >
          {title}
        </CabinText>
      </View>
      {!!hint && (
        <CabinText numberOfLines={1} style={{ fontSize: 12, color: filled ? "#FFFFFF" : palette.subtle }}>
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
              <View key={key} className="h-16 flex-1" />
            ) : (
              // As approved (mockup 05): 64 px white keys with a light outline and a soft orange press;
              // backspace sits on the plain background.
              <Pressable
                key={key}
                testID={`cabin-key-${key}`}
                accessibilityRole="button"
                style={key === "⌫" ? undefined : shadow.field}
                className={`h-16 flex-1 items-center justify-center rounded-2xl ${
                  key === "⌫"
                    ? "active:bg-muted"
                    : "border-[1px] border-border bg-card active:border-primary-border active:bg-primary-soft"
                }`}
                accessibilityLabel={
                  key === "⌫" ? t("cabin.backspace") : key === "." ? t("cabin.decimal") : key
                }
                onPress={() => onKey(key)}
              >
                {key === "⌫" ? (
                  <Icon name="delete" size={28} />
                ) : (
                  <CabinText style={styles.digit}>{key}</CabinText>
                )}
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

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
      className="h-8 shrink flex-row items-center gap-1.5 rounded-lg border-[1px] border-border bg-card px-2.5 active:bg-muted"
    >
      <View
        className={`size-1.5 rounded-full ${bad ? "bg-destructive" : good ? "bg-success" : "bg-muted-foreground"}`}
      />
      <Text numberOfLines={1} className="font-sans text-xs leading-5 text-foreground">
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
 * Bottom tabs: a white 68 px bar casting a soft shadow upwards (no top line). 30 px regular Phosphor
 * icons; the active tab's icon and label are orange with a 3 px orange bar along the bottom edge;
 * inactive ones are grey. New trip, the action used all day, is a 48 px orange squircle lifted above the bar, its
 * label on the same line as the others.
 * The safe area under the bar is padded by `ScreenShell`, which is white too.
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
      className="flex-1 items-center justify-center gap-1"
    >
      {/* Regular Phosphor icons: the selected one and its label orange with a bar under them. */}
      <View className="h-10 w-16 items-center justify-center">
        <Glyph name={tab.icon} size={30} tone={tab.selected ? "primary" : "subtle"} />
      </View>
      <Text
        numberOfLines={1}
        className={`text-[12px] leading-[18px] ${tab.selected ? "font-mid text-accent-foreground" : "font-sans text-subtle"}`}
      >
        {tab.title}
      </Text>
      {tab.selected && <View className="absolute bottom-0 h-[3px] w-16 rounded-t-sm bg-primary" />}
    </Pressable>
  );
  return (
    <View style={shadow.bar} className="h-[68px] flex-row bg-card px-1">
      {tabs.slice(0, half).map(item)}
      <MainTab tab={main} />
      {tabs.slice(half).map(item)}
    </View>
  );
}

function MainTab({ tab }: { tab: Tab }) {
  const { down, pressStyle, pressIn, pressOut } = usePressScale();
  return (
    <Pressable
      testID={tab.testID}
      accessibilityRole="button"
      accessibilityLabel={tab.title}
      accessibilityState={{ selected: tab.selected }}
      onPress={tab.onPress}
      onPressIn={pressIn}
      onPressOut={pressOut}
      className="flex-1 items-center gap-2.5"
    >
      <AnimatedPressable
        accessible={false}
        pointerEvents="none"
        style={[shadow.fab, pressStyle, { borderCurve: "continuous" }]}
        className={`-mt-2.5 size-12 items-center justify-center rounded-2xl ${down ? "bg-primary-pressed" : "bg-primary"}`}
      >
        <Glyph name="plus" size={24} tone="primary-foreground" />
      </AnimatedPressable>
      <Text numberOfLines={1} className="font-sans text-[12px] leading-[18px] text-subtle">
        {tab.title}
      </Text>
    </Pressable>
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
      <View className="min-h-14 flex-row items-center gap-1.5 border-b border-border bg-card px-3.5">
        <Pressable
          testID={place?.onSwitch ? "cabin-plant-switch" : "cabin-place"}
          accessibilityLabel={place?.onSwitch ? t("cabin.choosePlant") : undefined}
          disabled={!place?.onSwitch}
          onPress={place?.onSwitch}
          className="min-h-12 flex-1 flex-row items-center gap-2"
        >
          <Image source={LOGO_IMAGE} style={styles.logo} />
          <View className="flex-1">
            <View className="flex-row items-center gap-1">
              <Text numberOfLines={1} className="shrink grow font-mid text-[15px] leading-6 text-foreground">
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
  { t: T; resetKey: string; home: () => void; retry?: boolean; children: ReactNode },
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
    const { t, home, retry } = this.props;
    return (
      <View className="flex-1 items-center justify-center gap-3.5 bg-card p-6" accessibilityRole="alert">
        <Glyph name="alert-triangle" size={36} tone="muted-foreground" />
        <Text className="text-center font-strong text-base text-foreground">{t("cabin.pageError")}</Text>
        <CabinButton
          tone="primary"
          icon={retry ? "refresh-cw" : "home"}
          title={t(retry ? "web.retry" : "cabin.tab.home")}
          onPress={home}
        />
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
      className="size-11 items-center justify-center rounded-xl active:bg-muted"
    >
      <Glyph name="x" size={22} />
    </Pressable>
  );
}

/** Full-area spinner with an optional line under it, for anything that loads in the background. */
/** The app's loader: an orange arc turning on a grey ring (white on a solid button). */
export function Spinner({ size = 44, white }: { size?: number; white?: boolean }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(1, { duration: 800, easing: Easing.linear }), -1);
  }, [turn]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));
  const width = Math.max(2, Math.round(size / 11));
  return (
    <Animated.View
      accessibilityRole="progressbar"
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: width,
          borderColor: white ? "rgba(255,255,255,0.35)" : palette.border,
          borderTopColor: white ? palette.card : palette.brand,
        },
        spin,
      ]}
    />
  );
}

export function Loading({ text }: { text?: string }) {
  return (
    <View
      className="flex-1 items-center justify-center gap-3.5 bg-card p-6"
      accessibilityRole="progressbar"
      accessibilityLabel={text}
    >
      <Spinner />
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
  icon,
  danger,
  success,
  children,
}: {
  title: string;
  t: T;
  onClose: () => void;
  search?: ReactNode;
  footer?: ReactNode;
  /**
   * A question (sign out, delete): a round × floats above the sheet, and a big centred icon and title
   * open it instead of the header row.
   */
  icon?: IconName;
  /** Red icon circle, for questions that remove something. */
  danger?: boolean;
  /** Green icon circle in a soft halo: something went through (trip saved). */
  success?: boolean;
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
          {icon && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.close")}
              onPress={onClose}
              className="mb-4 size-12 items-center justify-center self-center rounded-full bg-card active:bg-muted"
            >
              <Icon name="x" size={24} />
            </Pressable>
          )}
          <View
            className={`max-h-[92%] rounded-t-3xl bg-card pb-2 ${search ? "h-[88%]" : ""}`}
            accessibilityViewIsModal
          >
            {icon ? (
              <View className="items-center gap-3 px-6 pt-7 pb-2">
                <View className={`rounded-full p-2 ${success ? "bg-success-soft/60" : ""}`}>
                  <View
                    className={`size-16 items-center justify-center rounded-full ${success ? "bg-success" : danger ? "bg-destructive-soft" : "bg-primary-soft"}`}
                  >
                    <Icon
                      name={icon}
                      size={30}
                      weight={success ? "bold" : "regular"}
                      color={success ? palette.card : danger ? palette.red : palette.brand}
                    />
                  </View>
                </View>
                <Text
                  accessibilityRole="header"
                  className="text-center font-strong text-[19px] leading-7 text-foreground"
                >
                  {title}
                </Text>
              </View>
            ) : (
              <>
                <View className="items-center pt-2">
                  <View className="h-1 w-10 rounded-full bg-input" />
                </View>
                <View className="min-h-14 flex-row items-center justify-between gap-2 pr-1.5 pl-4">
                  <Text
                    accessibilityRole="header"
                    className="flex-1 font-strong text-[17px] leading-7 text-foreground"
                  >
                    {title}
                  </Text>
                  <CloseButton label={t("common.close")} onPress={onClose} />
                </View>
              </>
            )}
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
  bold: { fontFamily: "CabinNotoSemi" },
  mid: { fontFamily: "CabinNotoMedium" },
  strike: { textDecorationLine: "line-through" },
  chipRow: { flexGrow: 0, flexShrink: 0, minHeight: 56 },
  chips: { alignItems: "center", gap: 5, paddingHorizontal: 2 },
  keypad: { flexShrink: 0, gap: 10 },
  keyRow: { flexDirection: "row", gap: 10 },
  digit: { ...num(26, "Medium", 34), color: palette.text },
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
  // Fill the row: a label measured to its exact width can wrap on Android and lose its second word.
  shrink: { flexGrow: 1, flexShrink: 1, minWidth: "35%" },
  label: { flexShrink: 1 },
  // Icon buttons: 12 left, 20 icon, 6 gap (4 plus the label's 2 px inset), 16 right.
  iconPad: { paddingLeft: 12, paddingRight: 16 },
  iconGap: { gap: 4 },
});
