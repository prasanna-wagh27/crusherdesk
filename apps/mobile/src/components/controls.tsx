/**
 * Form controls and overlays that sit next to the blocks in blocks.tsx and app.tsx: text field, radio,
 * switch, dialog, toast/snackbar, tooltip, tabs, FAB and a searchable list. Same rules as every screen
 * (apps/mobile/CLAUDE.md): 48 px fields, white surfaces with #ECEEF2 hairlines on the #F5F6F8 canvas,
 * a 1.5px orange border plus halo only when focused, near-black for selected chips.
 *
 * Already elsewhere, reuse them: buttons `CabinButton`, dropdown `SelectBox` + `PickerSheet`, chips `Chip`,
 * checkbox `Check` (app.tsx), bottom navigation `TabBar`, sheet `CabinSheet` (cabin.tsx), card `Panel`,
 * filter chips `FilterPillBar`, tags `Tag`, ledger rows `LedgerEntry` / `PartyRow` under a `DateStrip`
 * (blocks.tsx), segmented `Segmented` (kit.tsx).
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type KeyboardTypeOptions,
  Modal,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOutDown,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { stepQty, tableRows } from "../core/cabin-ui.ts";
import { Chip, focusRing, Icon, type IconName } from "./app.tsx";
import { ListSection, PartyRow } from "./blocks.tsx";
import { CabinButton, CabinText, palette } from "./cabin.tsx";
import { AnimatedPressable, EASE_OUT, shadow, smooth, usePressScale } from "./ui/primitives.tsx";

/** Wrong value: red border plus a soft red halo. */
const errorRing = { boxShadow: "0px 0px 0px 3px rgba(220, 38, 38, 0.12)" } as const;

/*
 * Motion (Emil Kowalski's rules): only overlays that come and go animate — dialog, toast, tooltip —
 * with a strong ease-out under 300 ms, from 96% scale (never 0). Things used many times a day (tabs,
 * radios, chips) change instantly; buttons and the FAB only shrink a little while pressed.
 * Reanimated layout animations follow the phone's Reduce motion setting.
 */
const easeOut = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * A quantity people change by tapping, not typing: big − and + buttons around the number and its unit
 * (− 4 ब्रास +), and common amounts as plain choices that set the number and light up when picked.
 * The number can still be typed. Use it for brass, tons, trips; not for money.
 */
export function Stepper({
  label,
  value,
  unit,
  onChange,
  step = 1,
  presets = [],
  testID,
}: {
  label: string;
  value: number;
  unit: string;
  onChange: (value: number) => void;
  step?: number;
  presets?: number[];
  testID?: string;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  // Follow taps on − / + / presets without fighting a half-typed "2." in the box.
  useEffect(() => {
    setText((typed) => (Number(typed) === value ? typed : value ? String(value) : ""));
  }, [value]);
  const box = "size-14 items-center justify-center rounded-xl border-[1px]";
  return (
    <View className="gap-2">
      <CabinText medium style={{ fontSize: 13 }} className="text-muted-foreground">
        {label}
      </CabinText>
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`− ${step} ${unit}`}
          disabled={value <= 0}
          onPress={() => onChange(stepQty(value, -step))}
          style={smooth}
          className={`${box} ${value <= 0 ? "border-border bg-disabled" : "border-input bg-card active:bg-muted"}`}
        >
          <Icon name="minus" size={24} tone={value <= 0 ? "faint" : "foreground"} />
        </Pressable>
        <View
          style={[smooth, shadow.field]}
          className="h-14 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border-[1px] border-input bg-card"
        >
          <TextInput
            testID={testID}
            value={text}
            onChangeText={(typed) => {
              const clean = typed.replace(/[^0-9.]/g, "");
              setText(clean);
              onChange(stepQty(Number(clean) || 0, 0));
            }}
            accessibilityLabel={label}
            placeholder="0"
            placeholderTextColorClassName="accent-faint"
            cursorColorClassName="accent-primary"
            keyboardType="decimal-pad"
            maxLength={6}
            selectTextOnFocus
            style={{
              width: 16 + Math.max(1, text.length) * 14,
              textAlign: "right",
              fontFamily: "CabinNotoSemi",
              fontSize: 24,
            }}
            className="text-foreground"
          />
          <CabinText style={{ fontSize: 15 }} className="text-subtle">
            {unit}
          </CabinText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`+ ${step} ${unit}`}
          onPress={() => onChange(stepQty(value, step))}
          style={smooth}
          className={`${box} border-primary-border bg-primary-soft active:border-primary/60`}
        >
          <Icon name="plus" size={24} tone="primary" />
        </Pressable>
      </View>
      {presets.length > 0 && (
        <View className="flex-row flex-wrap gap-2">
          {presets.map((n) => (
            <Chip key={n} role="radio" title={`${n} ${unit}`} on={value === n} onPress={() => onChange(n)} />
          ))}
        </View>
      )}
    </View>
  );
}

/** Text box on a grey fill with its label above, an optional icon, and a hint or error line under it. */
export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  icon,
  hint,
  error,
  disabled,
  keyboard,
  max = 200,
  testID,
  bare,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  icon?: IconName;
  hint?: string;
  /** Shown in red under the box; the box gets a red border. */
  error?: string;
  disabled?: boolean;
  keyboard?: KeyboardTypeOptions;
  max?: number;
  testID?: string;
  /** No visible label (a search box whose placeholder says it all); screen readers still get `label`. */
  bare?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View className="gap-1.5">
      {!bare && (
        <CabinText medium style={{ fontSize: 13 }} className="text-muted-foreground">
          {label}
        </CabinText>
      )}
      <View
        // 1px at rest, 1.5px when focused or wrong: the padding gives back the half pixel so text stays put.
        style={[smooth, disabled ? undefined : error ? errorRing : focused ? focusRing : shadow.field]}
        className={`min-h-12 flex-row items-center gap-2.5 rounded-xl ${
          disabled
            ? "border border-border bg-disabled px-[16.5px]"
            : error
              ? "border-[1.5px] border-destructive bg-destructive-soft px-4"
              : focused
                ? "border-[1.5px] border-primary bg-card px-4"
                : "border-[1px] border-input bg-card px-[16.5px]"
        }`}
      >
        {icon && <Icon name={icon} tone={error ? "destructive" : focused ? "primary" : "faint"} />}
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          editable={!disabled}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholder={placeholder}
          placeholderTextColorClassName="accent-faint"
          cursorColorClassName="accent-primary"
          keyboardType={keyboard}
          maxLength={max}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={`min-h-10 flex-1 font-sans text-[15px] ${disabled ? "text-disabled-foreground" : "text-foreground"}`}
        />
        {!!value && !disabled && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => onChangeText("")}
            hitSlop={10}
            className="-mr-1 size-6 items-center justify-center rounded-md active:bg-muted"
          >
            <Icon name="x" size={14} tone="faint" />
          </Pressable>
        )}
      </View>
      {!!(error || hint) && (
        <CabinText
          medium={!!error}
          accessibilityLiveRegion={error ? "polite" : "none"}
          style={{ fontSize: 12 }}
          className={error ? "text-destructive" : "text-muted-foreground"}
        >
          {error ?? hint}
        </CabinText>
      )}
    </View>
  );
}

export type RadioOption = { id: string; title: string; hint?: string; disabled?: boolean };

/** One choice from a short list, one full-width row each (payment mode, paper size). */
export function RadioGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: RadioOption[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="gap-1">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => onChange(o.id)}
            className="min-h-11 flex-row items-center gap-3 rounded-xl px-1 py-1 active:bg-muted"
          >
            <View
              className={`size-5 items-center justify-center rounded-full border-[1.5px] ${
                o.disabled ? "border-disabled" : on ? "border-primary" : "border-input"
              }`}
            >
              {on && <View className="size-2.5 rounded-full bg-primary" />}
            </View>
            <View className="flex-1">
              <CabinText
                medium={on}
                style={{ fontSize: 15 }}
                className={`${o.disabled ? "text-disabled-foreground" : "text-foreground"}`}
              >
                {o.title}
              </CabinText>
              {!!o.hint && (
                <CabinText style={{ fontSize: 13 }} className="text-subtle">
                  {o.hint}
                </CabinText>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A 52 × 32 on/off switch: full orange track when on, a white knob that slides across. */
export function Toggle({
  value,
  onChange,
  disabled,
  label,
  hint,
  testID,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label: string;
  hint?: string;
  testID?: string;
}) {
  const knob = useAnimatedStyle(() => ({
    transform: [
      { translateX: withTiming(value ? 20 : 0, { duration: 160, easing: Easing.out(Easing.quad) }) },
    ],
  }));
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      hitSlop={8}
      className={`h-8 w-[52px] justify-center rounded-full px-[3px] ${
        value ? "bg-primary" : "bg-faint/45"
      } ${disabled ? "opacity-50" : ""}`}
    >
      <Animated.View style={[shadow.segment, knob]} className="size-[26px] rounded-full bg-card" />
    </Pressable>
  );
}

/** An on/off setting: label (and hint) on the left, the switch on the right. Tapping the label toggles it too. */
export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessible={false}
      disabled={disabled}
      onPress={() => onChange(!value)}
      className="min-h-11 flex-row items-center gap-3"
    >
      <View className="flex-1">
        <CabinText
          style={{ fontSize: 15 }}
          className={disabled ? "text-disabled-foreground" : "text-foreground"}
        >
          {label}
        </CabinText>
        {!!hint && (
          <CabinText style={{ fontSize: 13 }} className="text-subtle">
            {hint}
          </CabinText>
        )}
      </View>
      <Toggle
        testID={testID}
        label={label}
        hint={hint}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </Pressable>
  );
}

type DialogAction = { title: string; onPress: () => void; testID?: string };
/** The card grows from 96% as the modal fades in: 200 ms, centred (modals keep a centre origin). */
const dialogIn = {
  ...shadow.overlay,
  animationName: {
    from: { opacity: 0, transform: [{ scale: 0.96 }] },
    to: { opacity: 1, transform: [{ scale: 1 }] },
  },
  animationDuration: 200,
  animationTimingFunction: EASE_OUT,
} as const;

/** A centred question that needs an answer (delete, leave without saving). Back closes it as cancel. */
export function Dialog({
  open,
  title,
  message,
  icon,
  eyebrow,
  summary,
  helper,
  danger,
  confirm,
  cancel,
  children,
}: {
  open: boolean;
  title: string;
  message?: string;
  icon?: IconName;
  /** Small coloured line over the title: what kind of question this is. */
  eyebrow?: string;
  /** Key facts in a grey box (customer, amount) so the person sees exactly what they confirm. */
  summary?: { label: string; value: string }[];
  /** One quiet line under the buttons (what happens next, how to undo). */
  helper?: string;
  /** Red confirm button, for actions that remove something. */
  danger?: boolean;
  confirm: DialogAction;
  cancel: DialogAction;
  children?: ReactNode;
}) {
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={cancel.onPress}
    >
      <View className="flex-1 items-center justify-center bg-foreground/50 p-6">
        <Animated.View
          accessibilityViewIsModal
          className="w-full max-w-[360px] gap-4 rounded-2xl bg-card p-5"
          style={[dialogIn, smooth]}
        >
          {icon && (
            <View
              className={`size-11 items-center justify-center rounded-full ${danger ? "bg-destructive-soft" : "bg-primary-soft"}`}
            >
              <Icon name={icon} size={20} tone={danger ? "destructive" : "primary"} />
            </View>
          )}
          <View className="gap-1">
            {!!eyebrow && (
              <CabinText
                medium
                style={{ fontSize: 12, letterSpacing: 0.6, color: danger ? palette.red : palette.brandInk }}
                className="uppercase"
              >
                {eyebrow}
              </CabinText>
            )}
            <CabinText strong accessibilityRole="header" style={{ fontSize: 18 }} className="text-foreground">
              {title}
            </CabinText>
            {!!message && (
              <CabinText style={{ fontSize: 14 }} className="text-subtle">
                {message}
              </CabinText>
            )}
          </View>
          {!!summary?.length && (
            <View className="gap-1.5 rounded-xl border border-border bg-background p-3">
              {summary.map((row) => (
                <View key={row.label} className="flex-row items-center justify-between gap-3">
                  <CabinText style={{ fontSize: 13 }} className="text-subtle">
                    {row.label}
                  </CabinText>
                  <CabinText
                    medium
                    numberOfLines={1}
                    style={{ fontSize: 14 }}
                    className="shrink text-foreground"
                  >
                    {row.value}
                  </CabinText>
                </View>
              ))}
            </View>
          )}
          {children}
          <View className="gap-2">
            <CabinButton
              title={confirm.title}
              testID={confirm.testID}
              tone={danger ? "danger" : "primary"}
              onPress={confirm.onPress}
            />
            <CabinButton title={cancel.title} testID={cancel.testID} onPress={cancel.onPress} />
            {!!helper && (
              <CabinText style={{ fontSize: 12 }} className="text-center text-subtle">
                {helper}
              </CabinText>
            )}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

type ToastTone = "success" | "danger" | "info";
type ToastInput = {
  text: string;
  tone?: ToastTone;
  /** Snackbar: one action on the right (Undo, Retry). */
  action?: { title: string; onPress: () => void };
  /** Default 3 s, 6 s with an action so there is time to tap it. */
  ms?: number;
};
const toastIcon: Record<ToastTone, IconName> = {
  success: "check-circle",
  danger: "alert-circle",
  info: "info",
};
const ToastContext = createContext<(toast: ToastInput) => void>(() => {});

/** `const toast = useToast(); toast({ text: "सेव्ह झाले", tone: "success" })`. Needs a ToastHost above. */
export const useToast = () => useContext(ToastContext);

/**
 * Shows one toast at a time at the bottom of its children; a new one replaces the old. `bottom` lifts
 * it above a tab bar or sticky footer.
 */
export function ToastHost({ bottom = 88, children }: { bottom?: number; children: ReactNode }) {
  const [toast, setToast] = useState<(ToastInput & { id: number }) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((next: ToastInput) => {
    clearTimeout(timer.current);
    setToast({ ...next, id: Date.now() });
    timer.current = setTimeout(() => setToast(null), next.ms ?? (next.action ? 6000 : 3000));
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <View pointerEvents="box-none" className="absolute inset-x-0 items-center px-4" style={{ bottom }}>
          {/* Rises 300 ms from below and sinks 200 ms back: the same direction both ways. */}
          <Animated.View
            key={toast.id}
            entering={FadeInDown.duration(300).easing(easeOut)}
            exiting={FadeOutDown.duration(200)}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="min-h-12 w-full max-w-[420px] flex-row items-center gap-2.5 rounded-xl bg-inverse py-1.5 pr-1.5 pl-3.5"
            style={shadow.overlay}
          >
            <Icon name={toastIcon[toast.tone ?? "info"]} tone="primary-foreground" />
            <CabinText style={{ fontSize: 14 }} className="flex-1 text-primary-foreground">
              {toast.text}
            </CabinText>
            {toast.action && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  toast.action?.onPress();
                  setToast(null);
                }}
                className="min-h-10 justify-center rounded-lg px-3 active:bg-muted-foreground/40"
              >
                <CabinText strong style={{ fontSize: 14 }} className="text-primary">
                  {toast.action.title}
                </CabinText>
              </Pressable>
            )}
          </Animated.View>
        </View>
      )}
    </ToastContext.Provider>
  );
}

/**
 * An ⓘ button that explains a field. Tapping shows the text in a dark bubble next to it (above when
 * there is room); tapping anywhere closes it. Drawn in a modal so no card clips it.
 */
export function Tooltip({ text, label }: { text: string; label: string }) {
  const ref = useRef<View>(null);
  const [at, setAt] = useState<{ x: number; y: number; h: number } | null>(null);
  const { width, height } = useWindowDimensions();
  const w = Math.min(260, width - 24);
  return (
    <>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={text}
        hitSlop={12}
        onPress={() => ref.current?.measureInWindow((x, y, cw, h) => setAt({ x: x + cw / 2, y, h }))}
        className="size-8 items-center justify-center rounded-lg active:bg-muted"
      >
        <Icon name="info" size={18} tone="muted-foreground" />
      </Pressable>
      <Modal visible={!!at} transparent statusBarTranslucent onRequestClose={() => setAt(null)}>
        <Pressable accessibilityLabel={label} className="flex-1" onPress={() => setAt(null)}>
          {at && (
            <Animated.View
              entering={FadeIn.duration(150).easing(easeOut)}
              className="absolute rounded-xl bg-foreground px-3 py-2"
              style={{
                width: w,
                left: Math.max(12, Math.min(at.x - w / 2, width - 12 - w)),
                ...(at.y > 120 ? { bottom: height - at.y + 8 } : { top: at.y + at.h + 8 }),
              }}
            >
              <CabinText style={{ fontSize: 13 }} className="text-primary-foreground">
                {text}
              </CabinText>
            </Animated.View>
          )}
        </Pressable>
      </Modal>
    </>
  );
}

export type TabItem = { id: string; title: string; count?: number; testID?: string };

/**
 * Top tabs with an orange underline, scrolling sideways when they don't fit (Trips / Payments /
 * Bills / Ledger). Two to four short equal choices read better as `Segmented`.
 */
export function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View className="border-b border-border bg-card">
      <ScrollView
        horizontal
        accessibilityRole="tablist"
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="px-2"
      >
        {tabs.map((tab) => {
          const on = tab.id === value;
          return (
            <Pressable
              key={tab.id}
              testID={tab.testID}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(tab.id)}
              className="min-h-11 flex-row items-center gap-1.5 px-3 active:bg-muted"
            >
              <CabinText
                medium={on}
                numberOfLines={1}
                style={{ fontSize: 14 }}
                className={on ? "text-foreground" : "text-subtle"}
              >
                {tab.title}
              </CabinText>
              {tab.count !== undefined && (
                <View className={`rounded-md px-1.5 ${on ? "bg-primary-soft" : "bg-muted"}`}>
                  <CabinText
                    style={{ fontSize: 12, lineHeight: 18 }}
                    className={on ? "text-accent-foreground" : "text-subtle"}
                  >
                    {tab.count}
                  </CabinText>
                </View>
              )}
              {on && <View className="absolute inset-x-3 bottom-0 h-[2.5px] rounded-full bg-primary" />}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * The page's one main action, floating bottom-right over a list. With `label` it is the wide
 * (extended) form; without, a 56 px square that still announces `label`.
 */
export function Fab({
  icon,
  label,
  extended,
  onPress,
  bottom = 16,
  testID,
}: {
  icon: IconName;
  label: string;
  extended?: boolean;
  onPress: () => void;
  bottom?: number;
  testID?: string;
}) {
  const { down, pressStyle, pressIn, pressOut } = usePressScale();
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onPressIn={pressIn}
      onPressOut={pressOut}
      className={`absolute right-4 h-12 flex-row items-center justify-center gap-1.5 rounded-2xl ${down ? "bg-primary-pressed" : "bg-primary"} ${
        extended ? "px-4" : "w-12"
      }`}
      style={[{ bottom, borderCurve: "continuous" }, shadow.fab, pressStyle]}
    >
      <Icon name={icon} size={20} tone="primary-foreground" />
      {extended && (
        <CabinText strong style={{ fontSize: 14 }} className="text-primary-foreground">
          {label}
        </CabinText>
      )}
    </AnimatedPressable>
  );
}

export type TableRow = {
  key: string;
  title: string;
  detail: string;
  /** Monogram for the avatar: `monogram(title)`. */
  avatar: string;
  amount?: string;
  /** Balance colour: green settled, amber udhar, red overdue. */
  tone?: "success" | "warning" | "danger";
  onPress?: () => void;
  onMenu?: () => void;
};
export type TableSort<R> = { id: string; title: string; by: (row: R) => string | number; desc?: boolean };

/**
 * A searchable, sortable list of people (customers, suppliers). On a phone a "table" is the ledger
 * list from apps/mobile/CLAUDE.md, not column headers: full-width `PartyRow`s (avatar, name and meta,
 * balance, ⋮). The search box filters, the sort chips order, and long results grow by `page` rows.
 * Place it edge to edge: the search and chips carry their own 16 px side padding.
 */
export function DataTable<R>({
  rows,
  text,
  row,
  sorts,
  searchLabel,
  empty,
  countText,
  moreText,
  page = 30,
}: {
  rows: readonly R[];
  /** Everything a search should match for one record (name, vehicle, challan). */
  text: (row: R) => string;
  row: (row: R) => TableRow;
  sorts: TableSort<R>[];
  searchLabel: string;
  empty: string;
  countText: (shown: number, total: number) => string;
  moreText: string;
  page?: number;
}) {
  const [query, setQuery] = useState("");
  const [sortId, setSortId] = useState(sorts[0]?.id);
  const [limit, setLimit] = useState(page);
  const hits = tableRows(
    rows,
    query,
    text,
    sorts.find((s) => s.id === sortId),
  );
  const shown = hits.slice(0, limit);
  return (
    <View className="gap-3">
      <View className="gap-3 px-4">
        <TextField
          label={searchLabel}
          value={query}
          onChangeText={(q) => {
            setQuery(q);
            setLimit(page);
          }}
          icon="search"
          placeholder={searchLabel}
          bare
        />
        {/* A wrapping row, not a horizontal ScrollView: two or three sort chips never need to scroll,
            and a scroller here clipped the chips vertically in the web preview. */}
        {sorts.length > 1 && (
          <View className="flex-row flex-wrap gap-2">
            {sorts.map((s) => (
              <Chip
                key={s.id}
                role="radio"
                title={s.title}
                on={s.id === sortId}
                onPress={() => setSortId(s.id)}
              />
            ))}
          </View>
        )}
      </View>
      {shown.length ? (
        <ListSection flush title={countText(shown.length, hits.length)}>
          {shown.map((r) => {
            const { key, title, avatar: _avatar, ...item } = row(r);
            return <PartyRow key={key} name={title} {...item} />;
          })}
        </ListSection>
      ) : (
        <View className="items-center gap-2 px-4 py-8">
          <Icon name="search" size={28} tone="muted-foreground" />
          <CabinText style={{ fontSize: 14 }} className="text-center text-muted-foreground">
            {empty}
          </CabinText>
        </View>
      )}
      {hits.length > shown.length && (
        <View className="px-4">
          <CabinButton ghost title={moreText} onPress={() => setLimit(limit + page)} />
        </View>
      )}
    </View>
  );
}
