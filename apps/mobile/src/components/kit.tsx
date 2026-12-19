/**
 * Layout pieces for the cabin work pages. Every piece is styled with the theme's classes (one orange,
 * greys, red for errors, green for done), so the screens that use them need no styles of their own.
 */
import { formatReg } from "@crusherdesk/shared";
import { type ReactNode, useState } from "react";
import {
  type KeyboardTypeOptions,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewProps,
} from "react-native";
import { focusRing, Icon as ThemeIcon } from "./app.tsx";
import { KpiCard, KpiGrid, Panel, QuickActionGrid } from "./blocks.tsx";
import {
  CabinButton,
  CabinText,
  type IconName,
  Money,
  num,
  palette,
  type T,
  type ToneName,
} from "./cabin.tsx";
import { shadow, smooth } from "./ui/primitives.tsx";

/** Tone → classes. Only the brand tone is orange; green and red mean done and wrong; the rest are grey. */
const toneClass = (tone: ToneName) =>
  tone === "brand"
    ? { soft: "bg-primary-soft", solid: "bg-primary", icon: "primary" as const }
    : tone === "green"
      ? { soft: "bg-muted", solid: "bg-success", icon: "success" as const }
      : tone === "red"
        ? { soft: "bg-muted", solid: "bg-destructive", icon: "destructive" as const }
        : { soft: "bg-muted", solid: "bg-foreground", icon: "muted-foreground" as const };

/** A rounded square with an icon that marks a section, list row or choice. */
export function IconTile({
  icon,
  tone = "brand",
  size = 40,
  solid,
}: {
  icon: IconName;
  tone?: ToneName;
  size?: number;
  /** Filled with the strong colour and a white icon (a picked choice). */
  solid?: boolean;
}) {
  const c = toneClass(tone);
  return (
    <View
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
      className={`items-center justify-center ${solid ? c.solid : c.soft}`}
    >
      <ThemeIcon name={icon} size={Math.round(size * 0.5)} tone={solid ? "primary-foreground" : c.icon} />
    </View>
  );
}

/** A page: big title, optional summary line, scrolling body and an optional action bar pinned at the bottom. */
export function Page({
  title,
  subtitle,
  right,
  back,
  close,
  onRefresh,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /** A back arrow left of the title (← ग्राहक तपशील), the Android way back. */
  back?: { label: string; onPress: () => void; disabled?: boolean };
  /** A form on its own screen, like New trip: a white bar with × and the title, no tab bar. */
  close?: { label: string; onPress: () => void };
  /** Pull down to refresh (next to a refresh button, not instead of it). */
  onRefresh?: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="flex-1 bg-background">
      {close && (
        <View className="h-14 flex-row items-center gap-1 border-b border-border bg-card px-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={close.label}
            onPress={close.onPress}
            className="size-12 items-center justify-center rounded-xl active:bg-muted"
          >
            <ThemeIcon name="x" size={24} />
          </Pressable>
          <CabinText strong accessibilityRole="header" numberOfLines={1} className="flex-1 text-lg">
            {title}
          </CabinText>
        </View>
      )}
      <ScrollView
        contentContainerClassName={`gap-4 px-4 pb-8 ${close ? "pt-4" : "pt-5"}`}
        keyboardShouldPersistTaps="handled"
        {...(onRefresh
          ? {
              refreshControl: (
                <RefreshControl refreshing={false} onRefresh={onRefresh} colors={[palette.brand]} />
              ),
            }
          : {})}
      >
        {!close && (
          <View className="flex-row items-center gap-2">
            {back && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={back.label}
                disabled={back.disabled}
                onPress={back.onPress}
                hitSlop={4}
                className="-ml-2 size-11 items-center justify-center rounded-xl active:bg-muted"
              >
                <ThemeIcon name="arrow-left" size={26} />
              </Pressable>
            )}
            <View className="min-w-0 flex-1">
              <CabinText strong accessibilityRole="header" style={{ fontSize: 24, lineHeight: 34 }}>
                {title}
              </CabinText>
              {!!subtitle && <CabinText className="text-muted-foreground">{subtitle}</CabinText>}
            </View>
            {right}
          </View>
        )}
        {children}
      </ScrollView>
      {footer && <View className="gap-2 border-t border-border bg-card px-4 pt-3 pb-4">{footer}</View>}
    </View>
  );
}

/** A white card with a heading. */
export function Section({
  title,
  hint,
  right,
  children,
  style,
  icon,
  tone,
}: {
  title?: string;
  hint?: string;
  right?: ReactNode;
  children?: ReactNode;
  style?: ViewProps["style"];
  icon?: IconName;
  tone?: ToneName;
}) {
  return (
    <Panel style={style} className="gap-2 px-4 py-3">
      {(!!title || !!right) && (
        <View className="flex-row items-center gap-3">
          {icon && <IconTile icon={icon} tone={tone} size={34} />}
          <View className="min-w-0 flex-1">
            {!!title && (
              <CabinText strong style={{ fontSize: 17 }}>
                {title}
              </CabinText>
            )}
            {!!hint && <CabinText className="text-sm text-muted-foreground">{hint}</CabinText>}
          </View>
          {right}
        </View>
      )}
      {children}
    </Panel>
  );
}

export type Option = {
  id: string;
  title: string;
  hint?: string;
  testID?: string;
  disabled?: boolean;
  icon?: IconName;
  /** A count after the title: orange filled on the picked segment, grey on the others. */
  count?: number;
};

/** Two to four modes side by side (Truck / Machine, Per tonne / Per trip / Bulk). */
export function Segmented({
  options,
  value,
  onChange,
}: {
  options: Option[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      style={smooth}
      className="flex-row gap-0.5 rounded-[14px] bg-foreground/5 p-1"
    >
      {options.map((o) => {
        const on = o.id === value;
        // Spaces part the inline icon and count from the words.
        const label = `${o.icon ? "  " : ""}${o.title}${o.count !== undefined ? "  " : ""}`;
        return (
          <Pressable
            key={o.id}
            testID={o.testID}
            accessibilityRole="tab"
            accessibilityState={{ selected: on, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => onChange(o.id)}
            // 42 px pill inside the 4 px track: the slop brings the touch area to 48 px.
            hitSlop={{ top: 3, bottom: 3 }}
            style={on ? shadow.segment : undefined}
            className={`min-h-[42px] flex-1 items-center justify-center rounded-[10px] px-1.5 py-1 ${
              on ? "bg-card" : ""
            }`}
          >
            {/*
              One full-width centred text with the icon and count inline: its width comes from the pill,
              not from measuring itself. A label sized by its own measurement next to an icon lost words
              on Android ("मशीन" drawn as "मशी", "मागील 7 दिवस" as "मागील") after a re-render.
            */}
            <CabinText
              strong={on}
              numberOfLines={2}
              style={{ fontSize: 14, lineHeight: 20 }}
              className={`w-full text-center ${
                o.disabled
                  ? "text-disabled-foreground"
                  : on
                    ? o.count !== undefined
                      ? "text-accent-foreground"
                      : "text-foreground"
                    : "text-muted-foreground"
              }`}
            >
              {o.icon && (
                <View style={{ width: 17, height: 17, transform: [{ translateY: 3.5 }] }}>
                  <ThemeIcon name={o.icon} size={17} tone={on ? "foreground" : "muted-foreground"} />
                </View>
              )}
              {label}
              {o.count !== undefined && (
                <View
                  style={{ transform: [{ translateY: 4 }] }}
                  className={`h-5 min-w-5 items-center justify-center rounded-md px-1 ${on ? "bg-primary" : "bg-foreground/10"}`}
                >
                  <CabinText style={{ ...num(12, "Bold", 15), color: on ? palette.card : palette.secondary }}>
                    {String(o.count)}
                  </CabinText>
                </View>
              )}
            </CabinText>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Wrapping grid of choices (parties, vehicles, methods). Long lists show the first `limit` (the picked
 * one always included) and a "See all" button.
 */
export function Choices({
  t,
  options,
  value,
  onChange,
  columns = 2,
  limit = 8,
}: {
  t: T;
  options: Option[];
  value: string | undefined;
  onChange: (id: string) => void;
  columns?: 1 | 2 | 3;
  limit?: number;
}) {
  const [all, setAll] = useState(false);
  const cut = !all && options.length > limit;
  const shown = cut
    ? [...options.slice(0, limit), ...options.slice(limit).filter((o) => o.id === value)]
    : options;
  if (options.length === 0) return null;
  const basis = columns === 1 ? "100%" : columns === 2 ? "45%" : "30%";
  return (
    <View className="flex-row flex-wrap gap-2">
      {shown.map((o) => (
        <CabinButton
          key={o.id}
          testID={o.testID}
          title={o.title}
          hint={o.hint}
          icon={o.icon}
          lines={2}
          selected={o.id === value}
          disabled={o.disabled}
          onPress={() => onChange(o.id)}
          style={{ flexGrow: 1, flexBasis: basis }}
        />
      ))}
      {cut && (
        <CabinButton
          ghost
          title={`${t("cabin.seeAll")} (${options.length})`}
          onPress={() => setAll(true)}
          style={{ flexBasis: "100%" }}
        />
      )}
    </View>
  );
}

/** Quick actions as tiles in one white card. */
export const ActionGrid = QuickActionGrid;

/** Text box with its label shown above it, not only as a placeholder that vanishes on typing. */
export function FormField({
  label,
  value,
  set,
  max = 200,
  caps = false,
  keyboard,
  testID,
  placeholder,
  big,
  style,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  max?: number;
  caps?: boolean;
  keyboard?: KeyboardTypeOptions;
  testID?: string;
  placeholder?: string;
  big?: boolean;
  style?: ViewProps["style"];
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={style} className="gap-1.5">
      <CabinText medium style={{ fontSize: 13 }} className="text-muted-foreground">
        {label}
      </CabinText>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={set}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColorClassName="accent-faint"
        cursorColorClassName="accent-primary"
        maxLength={max}
        keyboardType={keyboard}
        autoCapitalize={caps ? "characters" : "sentences"}
        // Same box as TextField: a 1dp grey line at rest, 1.5px orange with a halo while typing.
        // Big boxes hold figures (litres, km, amounts): Inter, as every number in the app.
        style={[focused ? focusRing : shadow.field, big && bigFigure]}
        className={`rounded-xl bg-card text-foreground ${
          focused ? "border-[1.5px] border-primary px-4" : "border-[1px] border-input px-[16.5px]"
        } ${big ? "min-h-14" : "min-h-12 font-sans text-[15px]"}`}
      />
    </View>
  );
}

export type NoticeTone = "success" | "danger" | "warning" | "secondary";
const bigFigure = num(22, "SemiBold", 28);

const noticeClass: Record<NoticeTone, { box: string; text: string }> = {
  success: { box: "border-success/30 bg-success/10", text: "text-success" },
  danger: { box: "border-destructive/30 bg-destructive/10", text: "text-destructive" },
  warning: { box: "border-primary/30 bg-primary-soft", text: "text-accent-foreground" },
  secondary: { box: "border-border bg-muted", text: "text-foreground" },
};

/**
 * Saved / failed / warning message in a tinted box, announced to screen readers. `flat` drops the
 * border (tint only) for a notice inside a bordered card: no nested borders.
 */
export function Notice({
  text,
  tone = "secondary",
  flat,
}: {
  text: string;
  tone?: NoticeTone;
  flat?: boolean;
}) {
  if (!text) return null;
  const c = noticeClass[tone];
  return (
    <View accessibilityRole="alert" className={`rounded-xl px-3 py-2.5 ${flat ? "" : "border"} ${c.box}`}>
      <CabinText strong className={c.text}>
        {text}
      </CabinText>
    </View>
  );
}

/** A figure with its label (today's trips, cash in hand). */
export function Stat({
  label,
  value,
  sub,
  tone,
  testID,
  icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "danger" | "warning" | "success";
  testID?: string;
  icon?: IconName;
}) {
  return (
    <KpiCard
      label={label}
      value={value}
      {...(sub ? { note: sub } : {})}
      {...(icon ? { icon } : {})}
      {...(testID ? { testID } : {})}
      {...(tone === "danger" || tone === "success" ? { tone } : {})}
    />
  );
}

export const StatGrid = KpiGrid;

const badgeClass = {
  success: "bg-success/10 text-success",
  danger: "bg-destructive/10 text-destructive",
  warning: "bg-primary-soft text-accent-foreground",
  primary: "bg-primary-soft text-accent-foreground",
  secondary: "bg-muted text-muted-foreground",
} as const;

/** Small read-only status label (Printed, Not printed, Cancelled). */
export function Badge({ title, tone }: { title: string; tone: keyof typeof badgeClass }) {
  const [bg, fg] = badgeClass[tone].split(" ");
  return (
    <View className={`self-start rounded-md px-2 py-0.5 ${bg}`}>
      <CabinText medium numberOfLines={1} className={`text-xs ${fg}`}>
        {title}
      </CabinText>
    </View>
  );
}

/** One line in a list card: title and detail on the left, anything on the right. */
export function Row({
  title,
  detail,
  right,
  tone,
  first,
  left,
  onPress,
}: {
  title: ReactNode;
  detail?: string;
  right?: ReactNode;
  tone?: "warning";
  first?: boolean;
  /** Icon tile before the text. */
  left?: ReactNode;
  /** Makes the row open something; a chevron shows it. */
  onPress?: () => void;
}) {
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? "button" : undefined}
      className={`min-h-[60px] flex-row items-center gap-3 py-2 ${first ? "" : "border-t border-border"} ${
        tone === "warning" ? "-mx-4 bg-primary-soft px-4" : ""
      } ${onPress ? "active:opacity-60" : ""}`}
    >
      {left}
      <View className="min-w-0 flex-1">
        {typeof title === "string" ? (
          <CabinText strong numberOfLines={1}>
            {title}
          </CabinText>
        ) : (
          title
        )}
        {!!detail && (
          <CabinText numberOfLines={2} className="text-sm text-muted-foreground">
            {detail}
          </CabinText>
        )}
      </View>
      {right}
      {onPress && <ThemeIcon name="chevron-right" size={18} tone="faint" />}
    </Pressable>
  );
}

/** A vehicle number in Inter semibold: MH-06-AT-8766. */
export function Plate({ reg }: { reg: string }) {
  return (
    <Text
      numberOfLines={1}
      style={[num(16, "SemiBold"), { color: palette.text, fontVariant: ["proportional-nums"] }]}
    >
      {formatReg(reg)}
    </Text>
  );
}

/** A date heading over the rows of that day, with the day's total on the right. */
export function DateBand({ title, right }: { title: string; right?: string }) {
  return (
    <View accessibilityRole="header" className="mt-2 flex-row items-center gap-2 px-1">
      <ThemeIcon name="calendar" size={16} tone="primary" />
      <CabinText medium className="flex-1 text-base text-foreground">
        {title}
      </CabinText>
      {!!right &&
        (right.includes("₹") ? (
          <Money
            value={right}
            size={14}
            weight="SemiBold"
            color={palette.secondary}
            symbol={palette.subtle}
          />
        ) : (
          <CabinText numberOfLines={1} className="shrink text-sm text-muted-foreground">
            {right}
          </CabinText>
        ))}
    </View>
  );
}

/** A summary card: what Save will record, read back in one place. */
export function SummaryCard({
  icon,
  title,
  lines,
  value,
  tone = "brand",
}: {
  icon: IconName;
  title: string;
  lines: string[];
  value?: string;
  tone?: ToneName;
}) {
  return (
    <Panel className="flex-row items-center gap-3 p-4">
      <IconTile icon={icon} tone={tone} size={42} />
      <View className="min-w-0 flex-1">
        <CabinText strong className="text-sm text-muted-foreground">
          {title}
        </CabinText>
        {lines.filter(Boolean).map((line) => (
          <CabinText key={line} strong numberOfLines={2}>
            {line}
          </CabinText>
        ))}
      </View>
      {!!value && (
        <CabinText strong style={{ fontSize: 20, lineHeight: 28 }}>
          {value}
        </CabinText>
      )}
    </Panel>
  );
}

export const kit = StyleSheet.create({
  /** Two items side by side in a row. */
  pair: { flexDirection: "row", gap: 8 },
  grow: { flex: 1 },
  muted: { color: palette.secondary },
  center: { textAlign: "center" },
});
