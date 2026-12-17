/**
 * Layout pieces for the cabin work pages. Every piece is styled with the theme's classes (one orange,
 * greys, red for errors, green for done), so the screens that use them need no styles of their own.
 */
import { formatReg } from "@crusherdesk/shared";
import { type ReactNode, useState } from "react";
import {
  type KeyboardTypeOptions,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ViewProps,
} from "react-native";
import { Icon as ThemeIcon } from "./app.tsx";
import { CabinButton, CabinText, type IconName, palette, type T, type ToneName } from "./cabin.tsx";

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
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="flex-1 bg-background">
      <ScrollView contentContainerClassName="gap-4 px-4 pt-5 pb-8" keyboardShouldPersistTaps="handled">
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            <CabinText strong accessibilityRole="header" style={{ fontSize: 24, lineHeight: 34 }}>
              {title}
            </CabinText>
            {!!subtitle && <CabinText className="text-muted-foreground">{subtitle}</CabinText>}
          </View>
          {right}
        </View>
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
    <View style={style} className="gap-2 rounded-2xl border border-border bg-card px-4 py-3">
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
    </View>
  );
}

export type Option = {
  id: string;
  title: string;
  hint?: string;
  testID?: string;
  disabled?: boolean;
  icon?: IconName;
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
    <View accessibilityRole="tablist" className="flex-row gap-1 rounded-xl bg-track p-1">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            testID={o.testID}
            accessibilityRole="tab"
            accessibilityState={{ selected: on, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => onChange(o.id)}
            className={`min-h-12 flex-1 items-center justify-center gap-0.5 rounded-lg px-1 ${
              on ? "bg-card shadow-sm" : ""
            }`}
          >
            {o.icon && <ThemeIcon name={o.icon} tone={on ? "primary" : "muted-foreground"} />}
            <CabinText
              strong={on}
              numberOfLines={2}
              className={`text-center text-sm ${
                o.disabled ? "text-disabled-foreground" : on ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {o.title}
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
export function ActionGrid({
  actions,
}: {
  actions: { id: string; title: string; icon: IconName; onPress: () => void; testID?: string }[];
}) {
  if (actions.length === 0) return null;
  return (
    <View className="flex-row flex-wrap overflow-hidden rounded-2xl border border-border bg-card">
      {actions.map((a) => (
        <Pressable
          key={a.id}
          testID={a.testID}
          accessibilityRole="button"
          accessibilityLabel={a.title}
          onPress={a.onPress}
          style={actions.length > 4 ? { flexBasis: "30%" } : undefined}
          className="min-h-20 min-w-0 flex-1 items-center justify-center gap-1.5 px-1 py-2 active:bg-muted"
        >
          <ThemeIcon name={a.icon} size={22} tone="primary" />
          <CabinText strong numberOfLines={1} adjustsFontSizeToFit className="w-full text-center text-sm">
            {a.title}
          </CabinText>
        </Pressable>
      ))}
    </View>
  );
}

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
  return (
    <View style={style} className="gap-1.5">
      <CabinText strong className="text-sm text-muted-foreground">
        {label}
      </CabinText>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={set}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColorClassName="accent-muted-foreground"
        cursorColorClassName="accent-primary"
        maxLength={max}
        keyboardType={keyboard}
        autoCapitalize={caps ? "characters" : "sentences"}
        className={`rounded-xl border border-input bg-card px-3 text-foreground focus:border-primary ${
          big ? "min-h-16 font-strong text-2xl" : "min-h-14 font-sans text-base"
        }`}
      />
    </View>
  );
}

export type NoticeTone = "success" | "danger" | "warning" | "secondary";
const noticeClass: Record<NoticeTone, { box: string; text: string }> = {
  success: { box: "border-success/30 bg-success/10", text: "text-success" },
  danger: { box: "border-destructive/30 bg-destructive/10", text: "text-destructive" },
  warning: { box: "border-primary/30 bg-primary-soft", text: "text-accent-foreground" },
  secondary: { box: "border-border bg-muted", text: "text-foreground" },
};

/** Saved / failed / warning message in a tinted box, announced to screen readers. */
export function Notice({ text, tone = "secondary" }: { text: string; tone?: NoticeTone }) {
  if (!text) return null;
  const c = noticeClass[tone];
  return (
    <View accessibilityRole="alert" className={`rounded-xl border px-3 py-2.5 ${c.box}`}>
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
    <View
      style={{ flexGrow: 1, flexBasis: "45%" }}
      className="gap-0.5 rounded-2xl border border-border bg-card px-4 py-3"
    >
      <View className="flex-row items-center gap-1">
        <CabinText strong numberOfLines={2} className="min-w-0 flex-1 text-sm text-muted-foreground">
          {label}
        </CabinText>
        {icon && <ThemeIcon name={icon} tone="muted-foreground" />}
      </View>
      <CabinText
        strong
        testID={testID}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ fontSize: 24, lineHeight: 34 }}
        className={
          tone === "danger" ? "text-destructive" : tone === "success" ? "text-success" : "text-foreground"
        }
      >
        {value}
      </CabinText>
      {!!sub && <CabinText className="text-sm text-muted-foreground">{sub}</CabinText>}
    </View>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2.5">{children}</View>;
}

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
    <View className={`self-start rounded-full px-2.5 py-0.5 ${bg}`}>
      <CabinText strong numberOfLines={1} className={`text-xs ${fg}`}>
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
}: {
  title: ReactNode;
  detail?: string;
  right?: ReactNode;
  tone?: "warning";
  first?: boolean;
  /** Icon tile before the text. */
  left?: ReactNode;
}) {
  return (
    <View
      className={`min-h-[60px] flex-row items-center gap-3 py-2 ${first ? "" : "border-t border-border"} ${
        tone === "warning" ? "-mx-4 bg-primary-soft px-4" : ""
      }`}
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
    </View>
  );
}

/** A vehicle number as plain bold text: MH-06-AT-8766. */
export function Plate({ reg }: { reg: string }) {
  return (
    <CabinText strong numberOfLines={1}>
      {formatReg(reg)}
    </CabinText>
  );
}

/** A date heading over the rows of that day, with the day's total on the right. */
export function DateBand({ title, right }: { title: string; right?: string }) {
  return (
    <View accessibilityRole="header" className="mt-2 flex-row items-center gap-2 px-1">
      <ThemeIcon name="calendar" size={16} tone="primary" />
      <CabinText strong className="flex-1 text-base text-foreground">
        {title}
      </CabinText>
      {!!right && (
        <CabinText strong numberOfLines={1} className="shrink text-sm text-muted-foreground">
          {right}
        </CabinText>
      )}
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
    <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-4">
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
    </View>
  );
}

export const kit = StyleSheet.create({
  /** Two items side by side in a row. */
  pair: { flexDirection: "row", gap: 8 },
  grow: { flex: 1 },
  muted: { color: palette.secondary },
  center: { textAlign: "center" },
});
