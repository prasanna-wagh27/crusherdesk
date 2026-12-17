/**
 * Shared screen blocks (see apps/mobile/CLAUDE.md): white cards on the grey canvas, borderless filled
 * pieces inside them, two-column list rows. Screens compose these instead of styling primitives inline.
 */
import { Children, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewProps } from "react-native";
import { cashTone, quickColumns } from "../core/cabin-ui.ts";
import { Icon } from "./app.tsx";
import { CabinText, type IconName } from "./cabin.tsx";

/** Android draws `elevation`; the hairline keeps the edge crisp where the shadow is faint. */
const raised = StyleSheet.create({ card: { elevation: 1 } }).card;

/** A white card on the canvas: hairline border plus light Android elevation. */
export function Panel({ style, className, ...props }: ViewProps & { className?: string }) {
  return (
    <View
      {...props}
      style={[raised, style]}
      className={`rounded-2xl border border-border bg-card ${className ?? ""}`}
    />
  );
}

/** One figure: small label and icon on top, the big number, an optional note under it. */
export function KpiCard({
  label,
  value,
  icon,
  note,
  tone,
  testID,
}: {
  label: string;
  value: string | number;
  icon?: IconName;
  note?: string;
  tone?: "danger" | "success";
  testID?: string;
}) {
  return (
    <Panel style={{ flexGrow: 1, flexBasis: "45%" }} className="gap-1 px-4 py-3.5">
      <View className="flex-row items-center gap-2">
        <CabinText strong numberOfLines={2} className="min-w-0 flex-1 text-sm text-muted-foreground">
          {label}
        </CabinText>
        {icon && (
          <View className="size-8 items-center justify-center rounded-xl bg-primary-soft">
            <Icon name={icon} size={17} tone="primary" />
          </View>
        )}
      </View>
      <CabinText
        strong
        testID={testID}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ fontSize: 28, lineHeight: 38 }}
        className={
          tone === "danger" ? "text-destructive" : tone === "success" ? "text-success" : "text-foreground"
        }
      >
        {value}
      </CabinText>
      {!!note && (
        <CabinText numberOfLines={2} className="text-xs text-muted-foreground">
          {note}
        </CabinText>
      )}
    </Panel>
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-3">{children}</View>;
}

export type QuickAction = { id: string; title: string; icon: IconName; onPress: () => void; testID?: string };

/** One quick action: orange-tinted icon square with the label under it. */
export function QuickActionTile({ action, basis }: { action: QuickAction; basis: `${number}%` }) {
  return (
    <Pressable
      testID={action.testID}
      accessibilityRole="button"
      accessibilityLabel={action.title}
      onPress={action.onPress}
      style={{ flexBasis: basis, maxWidth: basis }}
      className="min-h-[88px] items-center justify-center gap-2 rounded-2xl px-1 py-2 active:bg-muted"
    >
      <View className="size-12 items-center justify-center rounded-2xl bg-primary-soft">
        <Icon name={action.icon} size={22} tone="primary" />
      </View>
      <CabinText strong numberOfLines={1} adjustsFontSizeToFit className="w-full text-center text-sm">
        {action.title}
      </CabinText>
    </Pressable>
  );
}

/** Quick actions in one white card: up to 4 in a row, otherwise rows of 3 with the last row centred. */
export function QuickActionGrid({ actions }: { actions: QuickAction[] }) {
  if (actions.length === 0) return null;
  const columns = quickColumns(actions.length);
  const basis = `${Math.floor(10000 / columns) / 100}%` as const;
  return (
    <Panel className="flex-row flex-wrap justify-center p-2">
      {actions.map((a) => (
        <QuickActionTile key={a.id} action={a} basis={basis} />
      ))}
    </Panel>
  );
}

/** Refresh icon and its word in one compact pill (56 px with hitSlop). */
export function RefreshPill({
  title,
  busy,
  onPress,
}: {
  title: string;
  busy?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      hitSlop={6}
      style={raised}
      className={`h-11 flex-row items-center gap-1.5 rounded-full border border-border px-3.5 ${
        busy ? "bg-disabled" : "bg-card active:bg-muted"
      }`}
    >
      <Icon name="refresh-cw" size={16} tone={busy ? "disabled-foreground" : "primary"} />
      <CabinText strong className={`text-sm ${busy ? "text-disabled-foreground" : "text-accent-foreground"}`}>
        {title}
      </CabinText>
    </Pressable>
  );
}

export type FilterPill = { id: string; title: string; active: boolean; onPress: () => void };

/** Filters as one scrolling row of pills; a pill with a choice turns orange-tinted. */
export function FilterPillBar({ pills, clear }: { pills: FilterPill[]; clear?: FilterPill }) {
  const all = clear?.active ? [...pills, clear] : pills;
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      className="-mx-4 grow-0"
      contentContainerClassName="gap-2 px-4"
    >
      {all.map((p) => {
        const isClear = p === clear;
        return (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityState={{ selected: !isClear && p.active }}
            onPress={p.onPress}
            hitSlop={{ top: 6, bottom: 6 }}
            className={`h-11 flex-row items-center gap-1 rounded-full px-4 ${
              isClear
                ? "active:bg-muted"
                : p.active
                  ? "border-[1.5px] border-primary bg-primary-soft"
                  : "border border-border bg-card active:bg-muted"
            }`}
          >
            {isClear && <Icon name="x" size={16} tone="primary" />}
            <CabinText
              strong
              numberOfLines={1}
              className={`text-sm ${isClear || p.active ? "text-accent-foreground" : "text-foreground"}`}
            >
              {p.title}
            </CabinText>
            {!isClear && (
              <Icon name="chevron-down" size={16} tone={p.active ? "primary" : "muted-foreground"} />
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A date heading (आज, मंगळ 15 डिसें) and that day's rows in one white card with hairlines between. */
export function ListSection({
  title,
  right,
  children,
}: {
  title?: string;
  right?: string;
  children: ReactNode;
}) {
  const rows = Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  return (
    <View className="gap-2">
      {!!title && (
        <View accessibilityRole="header" className="flex-row items-center gap-2 px-1">
          <CabinText strong className="flex-1 text-base text-foreground">
            {title}
          </CabinText>
          {!!right && (
            <CabinText strong numberOfLines={1} className="shrink text-sm text-muted-foreground">
              {right}
            </CabinText>
          )}
        </View>
      )}
      <Panel className="overflow-hidden">
        {rows.map((row, i) => (
          <View key={(row as { key?: string }).key ?? i} className={i ? "border-t border-border" : ""}>
            {row}
          </View>
        ))}
      </Panel>
    </View>
  );
}

const tagClass = {
  success: "bg-success/10 text-success",
  warning: "bg-primary-soft text-accent-foreground",
  danger: "bg-destructive/10 text-destructive",
  muted: "bg-muted text-muted-foreground",
} as const;
export type TagTone = keyof typeof tagClass;

/** Compact status pill (रोख, उधार, दर नाही, रद्द). */
export function Tag({ title, tone }: { title: string; tone: TagTone }) {
  const [bg, fg] = tagClass[tone].split(" ");
  return (
    <View className={`rounded-full px-2.5 py-0.5 ${bg}`}>
      <CabinText strong numberOfLines={1} className={`text-xs ${fg}`}>
        {title}
      </CabinText>
    </View>
  );
}

/**
 * A trip: customer on top, vehicle · material · qty and time · challan under it; the amount and its
 * payment pill on the right. `amount` null with money shown means the trip has no rate yet.
 */
export function TripListItem({
  title,
  detail,
  meta,
  amount,
  tags,
  ended,
  expanded,
  onPress,
  children,
}: {
  title: string;
  detail: string;
  meta?: string;
  /** Formatted amount; null = no rate yet; undefined = money hidden. */
  amount?: string | null;
  tags: { title: string; tone: TagTone }[];
  ended?: boolean;
  expanded?: boolean;
  onPress?: () => void;
  children?: ReactNode;
}) {
  return (
    <View className={`gap-2 px-4 py-3 ${expanded ? "bg-primary-soft/40" : ""}`}>
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityState={onPress ? { expanded } : undefined}
        disabled={!onPress}
        onPress={onPress}
        className="min-h-14 flex-row items-center gap-3"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <CabinText
            strong
            numberOfLines={expanded ? undefined : 1}
            className={`text-base ${ended ? "text-muted-foreground line-through" : "text-foreground"}`}
          >
            {title}
          </CabinText>
          <CabinText numberOfLines={expanded ? undefined : 2} className="text-sm text-foreground">
            {detail}
          </CabinText>
          {!!meta && (
            <CabinText numberOfLines={1} className="text-sm text-muted-foreground">
              {meta}
            </CabinText>
          )}
        </View>
        <View className="max-w-[45%] items-end gap-1">
          {!!amount && (
            <CabinText
              strong
              numberOfLines={1}
              className={`text-base ${ended ? "text-muted-foreground line-through" : "text-foreground"}`}
            >
              {amount}
            </CabinText>
          )}
          {tags.map((tag) => (
            <Tag key={tag.title} title={tag.title} tone={tag.tone} />
          ))}
        </View>
      </Pressable>
      {children}
    </View>
  );
}

/** A cash-book line: tinted icon for its kind, name and time, the amount on the right. */
export function CashEntryRow({
  kind,
  title,
  detail,
  amount,
  litres,
  struck,
}: {
  kind: string;
  title: string;
  detail: string;
  amount?: string;
  litres?: string;
  struck?: boolean;
}) {
  const tone = cashTone(kind);
  const box = { in: "bg-success/10", out: "bg-primary-soft", neutral: "bg-muted" }[tone.tint];
  const strike = struck ? "text-muted-foreground line-through" : "text-foreground";
  return (
    <View className="min-h-16 flex-row items-center gap-3 px-4 py-3">
      <View className={`size-10 items-center justify-center rounded-xl ${box}`}>
        <Icon name={tone.icon} size={19} tone={tone.color} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <CabinText strong numberOfLines={1} className={`text-base ${strike}`}>
          {title}
        </CabinText>
        {!!detail && (
          <CabinText numberOfLines={2} className="text-sm text-muted-foreground">
            {detail}
          </CabinText>
        )}
      </View>
      <View className="items-end">
        {!!amount && (
          <CabinText strong numberOfLines={1} className={`text-base ${strike}`}>
            {amount}
          </CabinText>
        )}
        {!!litres && (
          <CabinText
            strong={!amount}
            numberOfLines={1}
            className={amount ? "text-sm text-muted-foreground" : `text-base ${strike}`}
          >
            {litres}
          </CabinText>
        )}
      </View>
    </View>
  );
}

/**
 * A numbered form step in a white card. `current` gets an orange number and border; `done` folds to
 * one quiet line (tick, label, value, change) so finished steps stop taking room.
 */
export function FormStepCard({
  n,
  title,
  state,
  value,
  hint,
  change,
  onPress,
  testID,
  children,
}: {
  n: number;
  title: string;
  state: "current" | "todo" | "done";
  value?: string;
  hint?: string;
  change?: string;
  onPress?: () => void;
  testID?: string;
  children?: ReactNode;
}) {
  if (state === "done")
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={[title, value].filter(Boolean).join(": ")}
        onPress={onPress}
        style={raised}
        className="min-h-16 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 active:bg-muted"
      >
        <View className="size-7 items-center justify-center rounded-full bg-success/10">
          <Icon name="check" size={16} tone="success" />
        </View>
        <View className="min-w-0 flex-1">
          <CabinText className="text-xs text-muted-foreground">{title}</CabinText>
          <CabinText strong numberOfLines={1} className="text-base text-foreground">
            {value}
          </CabinText>
          {!!hint && (
            <CabinText numberOfLines={1} className="text-sm text-muted-foreground">
              {hint}
            </CabinText>
          )}
        </View>
        {!!change && (
          <CabinText strong className="text-sm text-accent-foreground">
            {change}
          </CabinText>
        )}
      </Pressable>
    );
  const current = state === "current";
  return (
    <View
      style={raised}
      className={`gap-3 rounded-2xl bg-card p-4 ${current ? "border-[1.5px] border-primary" : "border border-border"}`}
    >
      <View className="flex-row items-center gap-3">
        <View
          className={`size-8 items-center justify-center rounded-full ${current ? "bg-primary-strong" : "bg-muted"}`}
        >
          <CabinText
            strong
            className={`text-sm ${current ? "text-primary-foreground" : "text-muted-foreground"}`}
          >
            {n}
          </CabinText>
        </View>
        <CabinText strong className={`text-base ${current ? "text-foreground" : "text-muted-foreground"}`}>
          {title}
        </CabinText>
      </View>
      {children}
    </View>
  );
}

/** The fixed bottom bar of a form: status lines, what is still missing, and the main button. */
export function StickyFormFooter({
  missing,
  children,
}: {
  /** "अजून भरायचे: गाडी, ग्राहक" — shown above the button while it is disabled. */
  missing?: string;
  children: ReactNode;
}) {
  // ScreenShell already pads the window by the safe-area insets, so this adds only its own spacing.
  return (
    <View className="gap-2.5 border-t border-border bg-card px-4 pt-3 pb-4">
      {!!missing && (
        <View className="flex-row items-center justify-center gap-1.5">
          <Icon name="info" size={16} tone="muted-foreground" />
          <CabinText className="shrink text-center text-sm text-muted-foreground">{missing}</CabinText>
        </View>
      )}
      {children}
    </View>
  );
}
