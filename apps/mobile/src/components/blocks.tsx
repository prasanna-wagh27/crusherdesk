/**
 * Shared screen blocks (see apps/mobile/CLAUDE.md): white cards on the grey canvas, borderless filled
 * pieces inside them, two-column list rows. Screens compose these instead of styling primitives inline.
 */
import { Children, type ReactNode } from "react";
import { Pressable, ScrollView, View, type ViewProps } from "react-native";
import { cashTone, monogram, quickColumns } from "../core/cabin-ui.ts";
import { Icon, useDropdownPress } from "./app.tsx";
import { CabinText, type IconName, Money, palette, withFigures } from "./cabin.tsx";
import { raised, smooth } from "./ui/primitives.tsx";

/** A white card on the canvas: a crisp #ECEEF2 hairline and a soft layered shadow. */
export function Panel({ style, className, ...props }: ViewProps & { className?: string }) {
  return (
    <View
      {...props}
      style={[raised, smooth, style]}
      className={`rounded-2xl border border-border bg-card ${className ?? ""}`}
    />
  );
}

/**
 * One figure: label and a tinted icon badge on top, the big number, and a caption under it so the card
 * says something (कालपेक्षा +3, 3 ग्राहक).
 */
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
  const danger = tone === "danger";
  return (
    <Panel style={{ flexGrow: 1, flexBasis: "45%" }} className="gap-2 p-4">
      <View className="flex-row items-start gap-2">
        <CabinText
          medium
          numberOfLines={2}
          style={{ fontSize: 13 }}
          className="min-w-0 flex-1 pt-1.5 text-muted-foreground"
        >
          {label}
        </CabinText>
        {icon && (
          <View
            style={smooth}
            className={`size-9 items-center justify-center rounded-xl ${danger ? "bg-destructive-soft" : "bg-primary-soft"}`}
          >
            <Icon name={icon} size={18} tone={danger ? "destructive" : "primary"} />
          </View>
        )}
      </View>
      <Money
        testID={testID}
        fit
        value={String(value)}
        size={26}
        lineHeight={29}
        color={danger ? palette.red : tone === "success" ? palette.green : palette.text}
      />
      {!!note && (
        <CabinText numberOfLines={2} style={{ fontSize: 12 }} className="text-subtle">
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
      <CabinText medium numberOfLines={1} adjustsFontSizeToFit className="w-full text-center text-sm">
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
      className={`h-11 flex-row items-center gap-1.5 rounded-xl border border-border px-3.5 ${
        busy ? "bg-disabled" : "bg-card active:bg-muted"
      }`}
    >
      <Icon name="refresh-cw" size={16} tone={busy ? "disabled-foreground" : "primary"} />
      <CabinText medium className={`text-sm ${busy ? "text-disabled-foreground" : "text-accent-foreground"}`}>
        {title}
      </CabinText>
    </Pressable>
  );
}

export type FilterPill = { id: string; title: string; active: boolean; onPress: () => void };

/** Filters as one scrolling row of compact rectangular chips; one with a choice turns near-black. */
export function FilterPillBar({ pills, clear }: { pills: FilterPill[]; clear?: FilterPill }) {
  const dropdown = useDropdownPress();
  const all = clear?.active ? [...pills, clear] : pills;
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      // grow-0 shrink-0: on web a horizontal ScrollView shrinks by default and clipped the chips.
      className="-mx-4 shrink-0 grow-0"
      contentContainerClassName="gap-1.5 px-4 py-1.5"
    >
      {all.map((p) => {
        const isClear = p === clear;
        return (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityState={{ selected: !isClear && p.active }}
            onPress={isClear ? p.onPress : dropdown(p.onPress)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={isClear ? undefined : raised}
            className={`h-9 flex-row items-center gap-1 rounded-lg border px-3 ${
              isClear
                ? "border-transparent active:bg-primary-soft"
                : p.active
                  ? "border-inverse bg-inverse"
                  : "border-border bg-card active:bg-muted"
            }`}
          >
            {isClear && <Icon name="x" size={14} tone="accent-foreground" />}
            <CabinText
              medium={isClear || p.active}
              numberOfLines={1}
              style={{
                fontSize: 13,
                color: isClear ? palette.brandInk : p.active ? "#FFFFFF" : palette.inverse,
              }}
            >
              {p.title}
            </CabinText>
            {!isClear && (
              <Icon
                name="chevron-down"
                size={16}
                tone={p.active ? "primary-foreground" : "muted-foreground"}
              />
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
  flush,
  children,
}: {
  title?: string;
  right?: string;
  /**
   * Ledger list: full-width white rows under a date-strip heading, dividers starting where the text
   * does (after a 44 px avatar). Place it edge to edge, not inside padding.
   */
  flush?: boolean;
  children: ReactNode;
}) {
  const rows = Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  const list = rows.map((row, i) => (
    <View key={(row as { key?: string }).key ?? i}>
      {i > 0 && <View className={`h-px bg-border ${flush ? "ml-[72px]" : "mx-4"}`} />}
      {row}
    </View>
  ));
  if (flush) {
    return (
      <View>
        {!!title && <DateStrip title={title} {...(right ? { right } : {})} />}
        <View className="border-y border-border bg-card">{list}</View>
      </View>
    );
  }
  return (
    <View className="gap-1.5">
      {!!title && (
        <View accessibilityRole="header" className="flex-row items-center gap-2 px-1">
          <CabinText medium style={{ fontSize: 13 }} className="flex-1 text-muted-foreground">
            {title}
          </CabinText>
          {!!right && (
            <CabinText medium numberOfLines={1} style={{ fontSize: 13 }} className="shrink text-subtle">
              {right}
            </CabinText>
          )}
        </View>
      )}
      <Panel className="overflow-hidden">{list}</Panel>
    </View>
  );
}

/** Heading strip over a ledger group on the canvas: `आज • 18 डिसेंबर`, with an optional day total. */
export function DateStrip({ title, right }: { title: string; right?: string }) {
  return (
    <View accessibilityRole="header" className="flex-row items-center gap-2 bg-background px-4 py-2">
      <CabinText medium numberOfLines={1} style={{ fontSize: 13 }} className="flex-1 text-subtle">
        {title}
      </CabinText>
      {!!right &&
        (right.includes("₹") ? (
          <Money
            value={right}
            size={13}
            weight="SemiBold"
            color={palette.secondary}
            symbol={palette.subtle}
          />
        ) : (
          <CabinText numberOfLines={1} style={{ fontSize: 13 }} className="text-subtle">
            {right}
          </CabinText>
        ))}
    </View>
  );
}

// Status tones carry a dot; `neutral` (material) and `info` (payment mode) are plain labels.
const tagClass = {
  success: { box: "border-success/25 bg-success-soft", dot: "bg-success", ink: palette.green },
  warning: { box: "border-warning/25 bg-warning-soft", dot: "bg-warning", ink: palette.amber },
  danger: { box: "border-destructive/25 bg-destructive-soft", dot: "bg-destructive", ink: palette.red },
  muted: { box: "border-border bg-muted", dot: "bg-faint", ink: palette.secondary },
  neutral: { box: "border-border bg-muted", dot: "", ink: palette.secondary },
  info: { box: "border-info/20 bg-info-soft", dot: "", ink: palette.blue },
} as const;
export type TagTone = keyof typeof tagClass;

/**
 * Compact tag on a soft tint with a thin tinted border: status (रोख, उधार, थकीत, दर नाही) with a 6 px
 * dot, or a plain material (`neutral`) or payment-mode (`info`) label.
 */
export function Tag({ title, tone }: { title: string; tone: TagTone }) {
  const c = tagClass[tone];
  return (
    <View className={`flex-row items-center gap-1 rounded-md border px-1.5 ${c.box}`}>
      {!!c.dot && <View className={`size-1.5 rounded-full ${c.dot}`} />}
      <CabinText medium numberOfLines={1} style={{ fontSize: 12, color: c.ink }}>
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
    <View className={`gap-2 ${expanded ? "bg-primary-soft/40" : ""}`}>
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityState={onPress ? { expanded } : undefined}
        disabled={!onPress}
        onPress={onPress}
        className="flex-row items-center gap-3 px-4 py-3 active:bg-muted"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <CabinText
            strong
            numberOfLines={expanded ? undefined : 1}
            className={ended ? "line-through" : undefined}
            style={{ fontSize: 15.5, lineHeight: 22, color: ended ? palette.subtle : palette.text }}
          >
            {title}
          </CabinText>
          <CabinText
            numberOfLines={expanded ? undefined : 2}
            style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}
          >
            {withFigures(detail, 12.5)}
          </CabinText>
          {!!meta && (
            <CabinText numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: palette.faint }}>
              {withFigures(meta, 12.5)}
            </CabinText>
          )}
        </View>
        <View className="max-w-[45%] items-end gap-1">
          {!!amount && (
            <Money
              value={amount}
              size={16}
              lineHeight={22}
              strike={ended}
              color={ended ? palette.subtle : palette.text}
            />
          )}
          {tags.map((tag) => (
            <Tag key={tag.title} title={tag.title} tone={tag.tone} />
          ))}
        </View>
      </Pressable>
      {/* Callers pass `{open && …}` children; drop false/null so a collapsed row gets no empty strip. */}
      {Children.toArray(children).length > 0 && <View className="px-4 pb-3.5">{children}</View>}
    </View>
  );
}

type MoneyTone = "success" | "warning" | "danger";
const moneyInk = { success: palette.green, warning: palette.amber, danger: palette.red } as const;

/**
 * One trip or payment in a date-grouped ledger: a full-width white row read in one glance, with one
 * bold thing (the amount). Line 1: who (medium) and the amount, coloured by status. Line 2: what
 * (material • vehicle, grey) and one status tag. Line 3: time, and the balance when something is due.
 * Put entries under a `DateStrip`, edge to edge.
 */
export function LedgerEntry({
  title,
  detail,
  tag,
  amount,
  tone,
  balance,
  time,
  ended,
  onPress,
  testID,
}: {
  /** Who: the customer. */
  title: string;
  /** What: material • vehicle. */
  detail: string;
  /** The one status that matters: रोख, UPI, उधार, थकीत. */
  tag?: { title: string; tone: TagTone };
  /** Formatted amount; undefined when money is hidden. */
  amount?: string;
  tone?: MoneyTone;
  /** What is still due: `बाकी ₹18,500`. */
  balance?: string;
  time: string;
  /** Cancelled: struck through and grey. */
  ended?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="gap-1 border-b border-border bg-card px-4 py-3 active:bg-muted"
    >
      <View className="flex-row items-center gap-3">
        <CabinText
          strong
          numberOfLines={1}
          className={`min-w-0 flex-1 ${ended ? "line-through" : ""}`}
          style={{ fontSize: 15.5, lineHeight: 22, color: ended ? palette.subtle : palette.text }}
        >
          {title}
        </CabinText>
        {!!amount && (
          <Money
            value={amount}
            size={16}
            lineHeight={22}
            strike={ended}
            color={ended ? palette.subtle : tone ? moneyInk[tone] : palette.text}
          />
        )}
      </View>
      <View className="flex-row items-center gap-3">
        <CabinText
          numberOfLines={1}
          className="min-w-0 flex-1"
          style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}
        >
          {withFigures(detail, 12.5)}
        </CabinText>
        {tag && <Tag title={tag.title} tone={tag.tone} />}
      </View>
      <View className="flex-row items-center gap-3">
        <CabinText
          numberOfLines={1}
          className="flex-1"
          style={{ fontSize: 12.5, lineHeight: 18, color: palette.faint }}
        >
          {withFigures(time, 12.5)}
        </CabinText>
        {!!balance && <Balance text={balance} />}
      </View>
    </Pressable>
  );
}

/** What is still due (`बाकी ₹13,000`): the word in Noto, the amount in Inter with a grey ₹. */
function Balance({ text }: { text: string }) {
  const at = text.indexOf("₹");
  if (at < 0) {
    return (
      <CabinText numberOfLines={1} style={{ fontSize: 12, lineHeight: 18, color: palette.secondary }}>
        {text}
      </CabinText>
    );
  }
  return (
    <View className="flex-row items-baseline gap-1">
      {at > 0 && (
        <CabinText numberOfLines={1} style={{ fontSize: 12, lineHeight: 18, color: palette.subtle }}>
          {text.slice(0, at).trim()}
        </CabinText>
      )}
      <Money
        value={text.slice(at)}
        size={12.5}
        lineHeight={18}
        weight="SemiBold"
        color={palette.secondary}
        symbol={palette.subtle}
      />
    </View>
  );
}

/**
 * A customer (or supplier) in a ledger list: 44 px orange-tinted monogram, name and meta, the balance
 * on the right (green settled, red overdue, amber udhar), and a ⋮ menu. Rows sit in a flush
 * `ListSection`, whose dividers start at the name.
 */
export function PartyRow({
  name,
  detail,
  initials,
  amount,
  tone,
  onPress,
  onMenu,
  menuLabel,
  testID,
}: {
  name: string;
  detail: string;
  /** `monogram(name)`. */
  initials: string;
  amount?: string;
  tone?: MoneyTone;
  onPress?: () => void;
  onMenu?: () => void;
  menuLabel?: string;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className={`min-h-[72px] flex-row items-center gap-3 bg-card py-3.5 pl-4 active:bg-muted ${onMenu ? "pr-1" : "pr-4"}`}
    >
      <View className="size-11 items-center justify-center rounded-full bg-primary-soft">
        <CabinText medium style={{ fontSize: 16, color: palette.brand }}>
          {initials}
        </CabinText>
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <CabinText strong numberOfLines={1} style={{ fontSize: 15.5, lineHeight: 22, color: palette.text }}>
          {name}
        </CabinText>
        <CabinText numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
          {detail}
        </CabinText>
      </View>
      {!!amount && (
        <Money value={amount} size={16} lineHeight={22} color={tone ? moneyInk[tone] : palette.text} />
      )}
      {onMenu && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={menuLabel ?? name}
          onPress={onMenu}
          hitSlop={4}
          className="size-10 items-center justify-center rounded-lg active:bg-muted"
        >
          <Icon name="more-vertical" size={18} tone="faint" />
        </Pressable>
      )}
    </Pressable>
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
        <CabinText strong numberOfLines={1} style={{ fontSize: 15.5, lineHeight: 22 }} className={strike}>
          {title}
        </CabinText>
        {!!detail && (
          <CabinText numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 18 }} className="text-subtle">
            {withFigures(detail, 12.5)}
          </CabinText>
        )}
      </View>
      <View className="items-end">
        {!!amount && (
          <Money
            value={amount}
            size={16}
            lineHeight={22}
            strike={struck}
            color={struck ? palette.secondary : palette.text}
          />
        )}
        {!!litres && (
          <CabinText
            medium={!amount}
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
  const dropdown = useDropdownPress();
  if (state === "done")
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={[title, value].filter(Boolean).join(": ")}
        onPress={onPress && dropdown(onPress)}
        style={raised}
        className="min-h-16 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 active:bg-muted"
      >
        <View className="size-7 items-center justify-center rounded-lg bg-success/10">
          <Icon name="check" size={16} tone="success" />
        </View>
        <View className="min-w-0 flex-1">
          <CabinText className="text-xs text-muted-foreground">{title}</CabinText>
          <CabinText medium numberOfLines={1} className="text-base text-foreground">
            {value}
          </CabinText>
          {!!hint && (
            <CabinText numberOfLines={1} className="text-sm text-muted-foreground">
              {hint}
            </CabinText>
          )}
        </View>
        {!!change && (
          <CabinText medium className="text-sm text-accent-foreground">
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
          className={`size-8 items-center justify-center rounded-lg ${current ? "bg-primary" : "bg-muted"}`}
        >
          <CabinText
            medium
            className={`text-sm ${current ? "text-primary-foreground" : "text-muted-foreground"}`}
          >
            {n}
          </CabinText>
        </View>
        <CabinText
          strong={current}
          medium={!current}
          className={`text-base ${current ? "text-foreground" : "text-muted-foreground"}`}
        >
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

const balanceFill = {
  success: "bg-success-soft",
  warning: "bg-warning-soft",
  danger: "bg-destructive-soft",
} as const;

/**
 * A customer at the top of their page: monogram, name and contact, an edit button, the balance on a
 * tinted band (red overdue, amber due, green settled) and the contact buttons under it.
 */
export function PartyCard({
  name,
  detail,
  edit,
  balance,
  children,
}: {
  name: string;
  detail: string;
  edit?: { label: string; onPress: () => void };
  balance?: { label: string; amount: string; hint?: string; tone: MoneyTone };
  /** The contact buttons, side by side. */
  children?: ReactNode;
}) {
  return (
    // A crisp dark-grey hairline, so the card reads as one piece in sunlight.
    <Panel className="gap-3.5 p-4" style={{ borderColor: palette.faint }}>
      <View className="flex-row items-center gap-3">
        <View className="size-12 items-center justify-center rounded-full bg-primary-soft">
          <CabinText medium style={{ fontSize: 17, color: palette.brand }}>
            {monogram(name)}
          </CabinText>
        </View>
        <View className="min-w-0 flex-1">
          <CabinText strong numberOfLines={1} style={{ fontSize: 19, lineHeight: 27, color: palette.text }}>
            {name}
          </CabinText>
          {!!detail && (
            <CabinText numberOfLines={1} style={{ fontSize: 13, lineHeight: 19, color: palette.subtle }}>
              {withFigures(detail, 13)}
            </CabinText>
          )}
        </View>
        {edit && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={edit.label}
            onPress={edit.onPress}
            hitSlop={4}
            className="size-11 items-center justify-center rounded-xl border border-faint bg-card active:bg-muted"
          >
            <Icon name="edit-2" size={20} />
          </Pressable>
        )}
      </View>
      {balance && (
        <View className={`flex-row items-center gap-3 rounded-xl px-4 py-3 ${balanceFill[balance.tone]}`}>
          <View className="min-w-0 flex-1">
            <CabinText medium style={{ fontSize: 14, color: moneyInk[balance.tone] }}>
              {balance.label}
            </CabinText>
            {!!balance.hint && (
              <CabinText
                numberOfLines={2}
                style={{ fontSize: 12.5, lineHeight: 18, color: palette.secondary }}
              >
                {withFigures(balance.hint, 12.5)}
              </CabinText>
            )}
          </View>
          <Money value={balance.amount} size={28} lineHeight={36} color={moneyInk[balance.tone]} />
        </View>
      )}
      {!!children && <View className="flex-row gap-2.5">{children}</View>}
    </Panel>
  );
}
