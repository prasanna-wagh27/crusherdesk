/**
 * Shared screen blocks (see apps/mobile/CLAUDE.md): white cards on the grey canvas, borderless filled
 * pieces inside them, two-column list rows. Screens compose these instead of styling primitives inline.
 */
import { Children, type ReactNode } from "react";
import { Pressable, ScrollView, View, type ViewProps } from "react-native";
import { avatarIndex, cashTone, monogram, quickColumns } from "../core/cabin-ui.ts";
import { Icon, useDropdownPress } from "./app.tsx";
import { CabinText, type IconName, Icon as InkIcon, Money, num, palette, withFigures } from "./cabin.tsx";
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

export type KpiItem = {
  label: string;
  value: string | number;
  icon: IconName;
  note?: string;
  /** Money figures: coloured like the balance they are (udhar amber, overdue red). */
  tone?: MoneyTone;
  testID?: string;
};

/** Today's two figures (trips, brass) in one white card split by a hairline: icon and label, then a big number. */
export function KpiSplit({ items }: { items: KpiItem[] }) {
  return (
    <Panel className="flex-row">
      {items.map((item, i) => (
        <View
          key={item.label}
          className={`min-w-0 flex-1 gap-2.5 px-4 py-4 ${i > 0 ? "border-l border-border" : ""}`}
        >
          <View className="flex-row items-center gap-2">
            <View className="size-8 items-center justify-center rounded-[9px] bg-primary-soft">
              <Icon name={item.icon} size={17} tone="primary" />
            </View>
            <CabinText
              medium
              numberOfLines={2}
              style={{ fontSize: 13.5 }}
              className="min-w-0 flex-1 text-subtle"
            >
              {item.label}
            </CabinText>
          </View>
          {item.tone ? (
            <Money
              testID={item.testID}
              fit
              value={String(item.value)}
              size={28}
              lineHeight={34}
              color={moneyInk[item.tone]}
            />
          ) : (
            <Money testID={item.testID} fit value={String(item.value)} size={38} lineHeight={42} />
          )}
          {!!item.note && (
            <CabinText numberOfLines={2} style={{ fontSize: 12 }} className="-mt-1 text-subtle">
              {withFigures(item.note, 12)}
            </CabinText>
          )}
        </View>
      ))}
    </Panel>
  );
}

export type MoneyAction = { title: string; sub?: string; onPress: () => void; testID?: string };

const moneyTile = {
  in: { box: "bg-success-soft", ink: palette.green, icon: "arrow-down-left" },
  expense: { box: "bg-destructive-soft", ink: palette.red, icon: "arrow-up-right" },
  diesel: { box: "bg-primary-soft", ink: palette.brand, icon: "droplet" },
} as const;

/**
 * Home's money actions in one white card split into three, like `KpiSplit` above it: जमा (green), खर्च
 * (red), डिझेल (orange). Each is a tinted icon tile with a small + (it starts an entry), the name and
 * today's figure.
 */
export function MoneyActions({
  cashIn,
  expense,
  diesel,
}: {
  cashIn?: MoneyAction;
  expense?: MoneyAction;
  diesel?: MoneyAction;
}) {
  const items = (
    [
      ["in", cashIn],
      ["expense", expense],
      ["diesel", diesel],
    ] as const
  ).filter((x): x is ["in" | "expense" | "diesel", MoneyAction] => !!x[1]);
  if (!items.length) return null;
  return (
    <Panel className="flex-row overflow-hidden">
      {items.map(([kind, a], i) => (
        <Pressable
          key={kind}
          testID={a.testID}
          accessibilityRole="button"
          accessibilityLabel={a.sub ? `${a.title}, ${a.sub}` : a.title}
          onPress={a.onPress}
          className={`min-w-0 flex-1 items-center gap-2 px-2 pt-4 pb-3.5 active:bg-muted ${
            i > 0 ? "border-l border-border" : ""
          }`}
        >
          <View
            collapsable={false}
            className={`size-12 items-center justify-center rounded-[14px] ${moneyTile[kind].box}`}
          >
            <InkIcon name={moneyTile[kind].icon} size={24} color={moneyTile[kind].ink} />
            <View
              style={raised}
              className="absolute -right-1.5 -bottom-1.5 size-5 items-center justify-center rounded-full bg-card"
            >
              <InkIcon name="plus" size={12} color={moneyTile[kind].ink} weight="bold" />
            </View>
          </View>
          <View className="w-full items-center">
            <CabinText strong numberOfLines={1} style={{ fontSize: 15 }} className="text-foreground">
              {a.title}
            </CabinText>
            {!!a.sub && (
              <CabinText numberOfLines={1} style={{ fontSize: 12.5 }} className="text-subtle">
                {withFigures(a.sub, 12.5)}
              </CabinText>
            )}
          </View>
        </Pressable>
      ))}
    </Panel>
  );
}

export type MenuItem = {
  id: string;
  title: string;
  icon: IconName;
  onPress: () => void;
  danger?: boolean;
  count?: number;
};

/**
 * A menu in one white card: an optional header row saying what it is about (the trip: monogram, name,
 * challan · time), then 48 px rows with a 24 px icon and 15 px text, dividers from the text, red last.
 */
export function MenuList({
  header,
  items,
}: {
  header?: { name: string; detail?: string };
  items: MenuItem[];
}) {
  const rows = [...items.filter((i) => !i.danger), ...items.filter((i) => i.danger)];
  return (
    <Panel className="overflow-hidden py-1.5">
      {header && (
        <View className="mx-1.5 mb-1 flex-row items-center gap-3 rounded-xl bg-muted px-3 py-2.5">
          <Avatar name={header.name} size={36} />
          <View className="min-w-0 flex-1">
            <CabinText strong numberOfLines={1} style={{ fontSize: 15 }}>
              {header.name}
            </CabinText>
            {!!header.detail && (
              <CabinText numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
                {withFigures(header.detail, 12.5)}
              </CabinText>
            )}
          </View>
        </View>
      )}
      {rows.map((item, i) => {
        const ink = item.danger ? palette.red : palette.text;
        return (
          <View key={item.id}>
            {i > 0 && <View className="ml-[52px] h-px bg-border" />}
            <Pressable
              accessibilityRole="menuitem"
              onPress={item.onPress}
              className="mx-1.5 min-h-12 flex-row items-center gap-3 rounded-xl px-2.5 active:bg-muted"
            >
              <View className="size-6 items-center justify-center">
                <InkIcon name={item.icon} size={21} color={item.danger ? palette.red : palette.secondary} />
              </View>
              <CabinText numberOfLines={1} className="min-w-0 flex-1" style={{ fontSize: 15, color: ink }}>
                {item.title}
              </CabinText>
              {!!item.count && (
                <View className="h-[22px] min-w-[22px] items-center justify-center rounded-md bg-primary px-1.5">
                  <CabinText style={{ ...num(12.5, "Bold", 16), color: palette.card }}>
                    {String(item.count)}
                  </CabinText>
                </View>
              )}
            </Pressable>
          </View>
        );
      })}
    </Panel>
  );
}

export type SettingsItem = {
  id: string;
  title: string;
  detail?: string | undefined;
  icon: IconName;
  onPress: () => void;
  /** Red, for leaving (बाहेर पडा). */
  danger?: boolean;
  /** Opens in place: a chevron down, up while open, instead of the right chevron. */
  open?: boolean | undefined;
  disabled?: boolean;
  testID?: string;
};

/**
 * Settings and links as grouped rows, like Android's own settings: a white card, a 40 px grey icon tile,
 * the title (15.5 px) with an optional grey line under it, and a chevron. Hairlines start at the text.
 */
export function SettingsGroup({ title, items }: { title?: string; items: SettingsItem[] }) {
  if (!items.length) return null;
  return (
    <View className="gap-1.5">
      {!!title && (
        <CabinText medium style={{ fontSize: 13 }} className="px-1 text-muted-foreground">
          {title}
        </CabinText>
      )}
      <Panel className="overflow-hidden">
        {items.map((item, i) => {
          const ink = item.danger ? palette.red : palette.text;
          return (
            <View key={item.id}>
              {i > 0 && <View className="ml-[68px] h-px bg-border" />}
              <Pressable
                testID={item.testID}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: !!item.disabled,
                  ...(item.open !== undefined ? { expanded: item.open } : {}),
                }}
                disabled={item.disabled}
                onPress={item.onPress}
                className="min-h-[64px] flex-row items-center gap-3 px-4 py-3 active:bg-muted"
                style={item.disabled && { opacity: 0.55 }}
              >
                <View
                  className={`size-10 items-center justify-center rounded-xl ${item.danger ? "bg-destructive-soft" : "bg-muted"}`}
                >
                  <InkIcon name={item.icon} size={20} color={item.danger ? palette.red : palette.secondary} />
                </View>
                <View className="min-w-0 flex-1">
                  <CabinText medium style={{ fontSize: 15.5, lineHeight: 22, color: ink }}>
                    {item.title}
                  </CabinText>
                  {!!item.detail && (
                    <CabinText style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
                      {withFigures(item.detail, 12.5)}
                    </CabinText>
                  )}
                </View>
                {!item.danger && (
                  <InkIcon
                    name={
                      item.open === undefined ? "chevron-right" : item.open ? "chevron-up" : "chevron-down"
                    }
                    size={18}
                    color={palette.faint}
                  />
                )}
              </Pressable>
            </View>
          );
        })}
      </Panel>
    </View>
  );
}

export type ChoiceTile = { id: string; title: string; icon: IconName; testID?: string };

/**
 * Picking one of a few (payment method): tiles two to a row, icon top-left and label bottom-left. The
 * picked tile has a 1.5 px orange border on a faint orange fill, orange icon and label, and a check.
 */
export function ChoiceTiles({
  options,
  value,
  onChange,
}: {
  options: ChoiceTile[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            testID={o.testID}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.title}
            onPress={() => onChange(o.id)}
            style={[
              { flexBasis: "45%", flexGrow: 1 },
              on
                ? { borderWidth: 1.5, borderColor: palette.brand, backgroundColor: palette.brandTint }
                : raised,
            ]}
            className={`min-h-[84px] justify-between gap-2 rounded-2xl p-3 active:opacity-80 ${on ? "" : "border border-border bg-card"}`}
          >
            <View className="flex-row items-start justify-between">
              <InkIcon name={o.icon} size={24} color={on ? palette.brand : palette.secondary} />
              {on && (
                <View className="size-[22px] items-center justify-center rounded-full bg-primary">
                  <InkIcon name="check" size={13} color={palette.card} weight="bold" />
                </View>
              )}
            </View>
            <CabinText
              strong={on}
              medium={!on}
              numberOfLines={1}
              style={{ fontSize: 15, color: on ? palette.brandInk : palette.text }}
            >
              {o.title}
            </CabinText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "Add a photo of the receipt" as a dashed full-width tile; once taken it says so and offers a retake. */
export function PhotoTile({
  title,
  done,
  disabled,
  onPress,
}: {
  title: string;
  done?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ borderStyle: done ? "solid" : "dashed", borderWidth: 1.5 }}
      className={`min-h-14 flex-row items-center justify-center gap-2 rounded-2xl px-4 active:bg-muted ${
        done
          ? "border-success/40 bg-success-soft"
          : disabled
            ? "border-input bg-disabled"
            : "border-faint bg-card"
      }`}
    >
      <InkIcon
        name={done ? "check-circle" : "camera"}
        size={21}
        color={done ? palette.green : disabled ? palette.disabledText : palette.secondary}
      />
      <CabinText
        medium
        numberOfLines={1}
        style={{ fontSize: 15, color: done ? palette.green : disabled ? palette.disabledText : palette.text }}
      >
        {title}
      </CabinText>
    </Pressable>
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
      className={`h-11 flex-row items-center gap-1.5 rounded-xl border-[1px] border-input px-3.5 ${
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

export type FilterPill = { id: string; title: string; active: boolean; onPress: () => void; icon?: IconName };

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
        const ink = isClear ? palette.brandInk : p.active ? palette.card : palette.secondary;
        return (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityState={{ selected: !isClear && p.active }}
            onPress={isClear ? p.onPress : dropdown(p.onPress)}
            hitSlop={{ top: 4, bottom: 4 }}
            className={`h-10 flex-row items-center gap-1.5 rounded-lg px-3 ${
              isClear
                ? "active:bg-primary-soft"
                : p.active
                  ? "border-[1px] border-inverse bg-inverse"
                  : "border-[1px] border-input bg-card active:bg-muted"
            }`}
          >
            {isClear ? (
              <InkIcon name="x" size={15} color={ink} />
            ) : (
              p.icon && <InkIcon name={p.icon} size={16} color={p.active ? palette.card : palette.subtle} />
            )}
            <CabinText
              medium={isClear || p.active}
              numberOfLines={1}
              style={{ fontSize: 13.5, color: ink, maxWidth: 160 }}
            >
              {p.title}
            </CabinText>
            {!isClear && (
              <InkIcon name="chevron-down" size={14} color={p.active ? palette.card : palette.faint} />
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
  accent,
  children,
}: {
  title?: string;
  right?: string;
  /** Orange date strip (trip feeds). */
  accent?: boolean;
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
        {!!title && <DateStrip title={title} accent={accent} {...(right ? { right } : {})} />}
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
export function DateStrip({ title, right, accent }: { title: string; right?: string; accent?: boolean }) {
  // `accent`: the trip feed's solid orange strip with white text, so each day starts clearly.
  const ink = accent ? palette.card : palette.subtle;
  return (
    <View
      accessibilityRole="header"
      className={`flex-row items-center gap-2 px-4 ${accent ? "min-h-11 bg-primary py-2" : "bg-background py-2"}`}
    >
      <CabinText
        medium={!accent}
        strong={accent}
        numberOfLines={1}
        style={{ fontSize: accent ? 14 : 13, color: ink }}
        className="flex-1"
      >
        {title}
      </CabinText>
      {!!right &&
        (right.includes("₹") ? (
          <Money
            value={right}
            size={accent ? 14 : 13}
            weight="SemiBold"
            color={accent ? palette.card : palette.secondary}
            symbol={accent ? palette.card : palette.subtle}
          />
        ) : (
          <CabinText strong={accent} numberOfLines={1} style={{ fontSize: accent ? 14 : 13, color: ink }}>
            {right}
          </CabinText>
        ))}
    </View>
  );
}

// Each status tone has its own icon, so a tag reads even where colour is hard to see in sunlight.
const tagClass = {
  success: { box: "border-success/30 bg-success-soft", icon: "check-circle", ink: palette.green },
  warning: { box: "border-warning/30 bg-warning-soft", icon: "clock", ink: palette.amber },
  danger: { box: "border-destructive/30 bg-destructive-soft", icon: "alert-circle", ink: palette.red },
  muted: { box: "border-input bg-muted", icon: undefined, ink: palette.secondary },
  neutral: { box: "border-input bg-muted", icon: undefined, ink: palette.secondary },
  info: { box: "border-info/25 bg-info-soft", icon: undefined, ink: palette.blue },
} as const satisfies Record<string, { box: string; icon: IconName | undefined; ink: string }>;
export type TagTone = keyof typeof tagClass;
export type TagData = { title: string; tone: TagTone; icon?: IconName };

/**
 * Compact tag: soft tint, a thin border of the same colour and an icon (✓ settled, clock udhar, ! overdue,
 * tag for no rate), then the word. `icon` overrides the tone's own.
 */
export function Tag({ title, tone, icon }: TagData) {
  const c = tagClass[tone];
  const glyph = icon ?? c.icon;
  return (
    <View
      className={`h-6 flex-row items-center gap-1 rounded-md border pr-2 ${glyph ? "pl-1.5" : "pl-2"} ${c.box}`}
    >
      {!!glyph && <InkIcon name={glyph} size={14} color={c.ink} />}
      <CabinText medium numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: c.ink }}>
        {title}
      </CabinText>
    </View>
  );
}

/** The payment-mode tag on a trip: udhar amber with a clock, part-paid blue, paid green with a tick. */
export function modeTag(mode: string, t: (key: string) => string): TagData {
  if (mode === "credit") return { title: t("payment.credit"), tone: "warning" };
  if (mode === "partial") return { title: t("payment.partial"), tone: "info", icon: "circle-half" };
  return { title: t(`payment.${mode}`), tone: "success" };
}

/** A customer's round monogram in one of a few tints picked from the name, so the same customer keeps a colour. */
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const tint = palette.avatars[avatarIndex(name, palette.avatars.length)] ?? palette.avatars[0];
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint?.fill }}
      className="items-center justify-center"
    >
      <CabinText medium style={{ fontSize: size * 0.34, color: tint?.ink }}>
        {monogram(name)}
      </CabinText>
    </View>
  );
}

/**
 * A trip in a feed, read like an email list: monogram, customer and the time (in a grey chip); material
 * and quantity with the amount coloured by status; the vehicle number in black and the status tags.
 * `attention` (udhar, no rate) makes the name bolder and adds an orange dot, like an unread mail.
 */
export function TripListItem({
  title,
  time,
  material,
  vehicle,
  balance,
  amount,
  tone,
  tags,
  attention,
  ended,
  expanded,
  onPress,
  children,
}: {
  title: string;
  time?: string;
  /** `२० mm खडी · 6 ब्रास` (several items joined). */
  material: string;
  /** Formatted number plate, or the "customer's vehicle" words. */
  vehicle: string;
  /** What is still due on this trip: `बाकी ₹5,000`. */
  balance?: string;
  /** Formatted amount; null = no rate yet; undefined = money hidden. */
  amount?: string | null;
  tone?: MoneyTone;
  tags: TagData[];
  attention?: boolean;
  ended?: boolean;
  expanded?: boolean;
  onPress?: () => void;
  children?: ReactNode;
}) {
  const ink = ended ? palette.subtle : palette.text;
  return (
    <View className={expanded ? "bg-primary-soft/40" : undefined}>
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityState={onPress ? { expanded } : undefined}
        disabled={!onPress}
        onPress={onPress}
        className="flex-row gap-3 px-4 py-3 active:bg-muted"
      >
        {attention && !ended && (
          <View className="absolute top-[30px] left-[6px] size-1.5 rounded-full bg-primary" />
        )}
        <Avatar name={title} />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <CabinText
              strong
              numberOfLines={expanded ? undefined : 1}
              className={`min-w-0 flex-1 ${ended ? "line-through" : ""}`}
              style={{
                fontSize: 15.5,
                lineHeight: 22,
                color: ink,
                ...(attention && !ended ? { fontFamily: "CabinNotoBold" } : {}),
              }}
            >
              {title}
            </CabinText>
            {!!time && (
              <View className="h-[22px] flex-row items-center gap-1 rounded-md bg-muted px-1.5">
                <InkIcon name="clock" size={13} color={palette.subtle} />
                <CabinText style={{ ...num(12.5, "SemiBold", 18), color: palette.text }}>{time}</CabinText>
              </View>
            )}
          </View>
          <View className="flex-row items-center gap-2">
            <CabinText
              numberOfLines={expanded ? undefined : 1}
              className="min-w-0 flex-1"
              style={{ fontSize: 14, lineHeight: 21, color: palette.secondary }}
            >
              {withFigures(material, 14)}
            </CabinText>
            {amount !== undefined &&
              (amount === null ? (
                <CabinText style={{ ...num(16, "Medium", 22), color: palette.faint }}>{NO_RATE}</CabinText>
              ) : (
                <Money
                  value={amount}
                  size={16}
                  lineHeight={22}
                  strike={ended}
                  color={ended ? palette.subtle : tone ? moneyInk[tone] : palette.text}
                />
              ))}
          </View>
          <View className="mt-0.5 flex-row items-center gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              <InkIcon name="truck" size={16} color={palette.subtle} />
              <CabinText
                numberOfLines={1}
                medium
                // A plate in Inter; the "customer's vehicle" words stay in Noto (Inter has no Devanagari).
                style={
                  DEVANAGARI.test(vehicle)
                    ? { fontSize: 14, lineHeight: 20, color: ink }
                    : { ...num(14, "SemiBold", 20), color: ink, letterSpacing: 0.3 }
                }
              >
                {vehicle}
              </CabinText>
              {!!balance && (
                <CabinText
                  numberOfLines={1}
                  className="shrink"
                  style={{ fontSize: 12.5, color: palette.red }}
                >
                  {withFigures(`· ${balance}`, 12.5)}
                </CabinText>
              )}
            </View>
            {tags.map((tag) => (
              <Tag key={tag.title} {...tag} />
            ))}
          </View>
        </View>
      </Pressable>
      {/* Callers pass `{open && …}` children; drop false/null so a collapsed row gets no empty strip. */}
      {Children.toArray(children).length > 0 && (
        <View className="gap-2 px-4 pb-3.5 pl-[72px]">{children}</View>
      )}
    </View>
  );
}

const DEVANAGARI = /[\u0900-\u097F]/;
/** Where a trip with no rate would show its amount. */
const NO_RATE = "—";
type MoneyTone = "success" | "warning" | "danger";
const moneyInk = { success: palette.green, warning: palette.amber, danger: palette.red } as const;

const ledgerTile = {
  brand: { fill: palette.brandSoft, ink: palette.brand },
  green: { fill: palette.greenSoft, ink: palette.green },
  blue: { fill: palette.blueSoft, ink: palette.blue },
  grey: { fill: palette.muted, ink: palette.secondary },
} as const;

/**
 * One trip or payment in a date-grouped ledger: a full-width white row read in one glance, with one
 * bold thing (the amount). A 44 px tinted icon says what it is (truck: trip, arrow: money in). Line 1:
 * who or the vehicle (a plate in Inter) and the amount, coloured by status. Line 2: what (material and
 * quantity, grey) and one status tag. Line 3: the challan or time, and the balance after it. Put entries
 * in a flush `ListSection` under a `DateStrip`, edge to edge; it draws the dividers.
 */
export function LedgerEntry({
  title,
  detail,
  tag,
  amount,
  tone,
  balance,
  time,
  icon,
  ended,
  onPress,
  testID,
}: {
  /** Who: the customer, or the vehicle number. */
  title: string;
  /** What: material • quantity. */
  detail: string;
  /** The one status that matters: रोख, UPI, उधार, थकीत. */
  tag?: { title: string; tone: TagTone } | undefined;
  /** Formatted amount; undefined when money is hidden. */
  amount?: string | undefined;
  tone?: MoneyTone | undefined;
  /** What is still due: `बाकी ₹18,500`. */
  balance?: string | undefined;
  /** The time or the challan number. */
  time?: string | undefined;
  icon?: { name: IconName; tone: keyof typeof ledgerTile };
  /** Cancelled: struck through and grey. */
  ended?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const tile = icon && ledgerTile[icon.tone];
  const titleInk = ended ? palette.subtle : palette.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="flex-row gap-3 bg-card px-4 py-3 active:bg-muted"
    >
      {icon && tile && (
        <View
          style={{ backgroundColor: tile.fill }}
          className="mt-0.5 size-11 items-center justify-center rounded-xl"
        >
          <InkIcon name={icon.name} size={21} color={tile.ink} />
        </View>
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-3">
          <CabinText
            strong
            numberOfLines={1}
            className={`min-w-0 flex-1 ${ended ? "line-through" : ""}`}
            style={
              DEVANAGARI.test(title)
                ? { fontSize: 15.5, lineHeight: 22, color: titleInk }
                : { ...num(15, "SemiBold", 22), color: titleInk, letterSpacing: 0.3 }
            }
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
        {(!!detail || tag) && (
          <View className="flex-row items-center gap-3">
            <CabinText
              numberOfLines={1}
              className="min-w-0 flex-1"
              style={{ fontSize: 13, lineHeight: 19, color: palette.secondary }}
            >
              {withFigures(detail, 13)}
            </CabinText>
            {tag && <Tag title={tag.title} tone={tag.tone} />}
          </View>
        )}
        {(!!time || !!balance) && (
          <View className="flex-row items-center gap-3">
            <CabinText
              numberOfLines={1}
              className="min-w-0 flex-1"
              style={{ fontSize: 12.5, lineHeight: 18, color: palette.faint }}
            >
              {withFigures(time ?? "", 12.5)}
            </CabinText>
            {!!balance && <Balance text={balance} />}
          </View>
        )}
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
  amount,
  tone,
  tag,
  onPress,
  onMenu,
  menuLabel,
  testID,
}: {
  name: string;
  detail: string;
  amount?: string;
  tone?: MoneyTone;
  /** Under the amount: the one status that matters (`2 दिवस थकले`). */
  tag?: TagData;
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
      className={`min-h-[72px] flex-row items-center gap-3 bg-card py-3 pl-4 active:bg-muted ${onMenu ? "pr-1" : "pr-4"}`}
    >
      <Avatar name={name} />
      <View className="min-w-0 flex-1 gap-0.5">
        <CabinText strong numberOfLines={1} style={{ fontSize: 15.5, lineHeight: 22, color: palette.text }}>
          {name}
        </CabinText>
        {!!detail && (
          <CabinText numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
            {withFigures(detail, 12.5)}
          </CabinText>
        )}
      </View>
      {(!!amount || !!tag) && (
        <View className="shrink-0 items-end gap-1">
          {!!amount && (
            <Money value={amount} size={16} lineHeight={22} color={tone ? moneyInk[tone] : palette.text} />
          )}
          {tag && <Tag {...tag} />}
        </View>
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

/** A 44 px outlined square button with one icon (edit, refresh), for a header or a card's corner. */
export function IconButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      className="size-11 items-center justify-center rounded-xl border-[1px] border-input bg-card active:bg-muted"
    >
      <Icon name={icon} size={20} tone={disabled ? "faint" : "foreground"} />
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
  amount?: string | undefined;
  litres?: string | undefined;
  struck?: boolean;
}) {
  const tone = cashTone(kind);
  const box = { in: "bg-success-soft", out: "bg-primary-soft", neutral: "bg-muted" }[tone.tint];
  const ink = struck ? palette.subtle : palette.text;
  // Diesel: the litres are the figure; the amount paid, if any, is the grey line under it.
  const main = litres ?? amount;
  const sub = litres ? amount : undefined;
  return (
    <View className="min-h-[68px] flex-row items-center gap-3 px-4 py-3">
      <View className={`size-11 items-center justify-center rounded-xl ${box}`}>
        <Icon name={tone.icon} size={21} tone={tone.color} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <CabinText
          strong
          numberOfLines={1}
          className={struck ? "line-through" : undefined}
          style={
            DEVANAGARI.test(title)
              ? { fontSize: 15.5, lineHeight: 22, color: ink }
              : { ...num(15, "SemiBold", 22), color: ink, letterSpacing: 0.3 }
          }
        >
          {title}
        </CabinText>
        {!!detail && (
          <CabinText numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
            {withFigures(detail, 12.5)}
          </CabinText>
        )}
      </View>
      <View className="shrink-0 items-end gap-0.5">
        {!!main && (
          <Money
            value={main}
            size={16}
            lineHeight={22}
            strike={struck}
            color={struck ? palette.subtle : tone.tint === "in" && !litres ? palette.green : palette.text}
          />
        )}
        {!!sub && <Money value={sub} size={12.5} lineHeight={18} weight="SemiBold" color={palette.subtle} />}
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

/**
 * A customer at the top of their page: square monogram, name and phone, an edit button; two fact boxes
 * (last trip, trips in the range); the balance under a hairline (red overdue, amber due, green advance)
 * with its badge; and the contact buttons, equal width.
 */
export function PartyCard({
  name,
  detail,
  edit,
  facts,
  balance,
  children,
}: {
  name: string;
  detail: string;
  edit?: { label: string; onPress: () => void };
  facts?: { label: string; value: string }[];
  balance?: { label: string; amount: string; hint?: string; badge?: string; tone: MoneyTone };
  /** The contact buttons, side by side. */
  children?: ReactNode;
}) {
  const tint = palette.avatars[avatarIndex(name, palette.avatars.length)] ?? palette.avatars[0];
  return (
    <Panel className="gap-3.5 p-4">
      <View className="flex-row items-center gap-3">
        <View
          style={{ backgroundColor: tint?.fill }}
          className="size-12 items-center justify-center rounded-[14px] border border-border"
        >
          <CabinText medium style={{ fontSize: 17, color: tint?.ink }}>
            {monogram(name)}
          </CabinText>
        </View>
        <View className="min-w-0 flex-1">
          <CabinText strong numberOfLines={1} style={{ fontSize: 17, lineHeight: 24, color: palette.text }}>
            {name}
          </CabinText>
          {!!detail && (
            <CabinText numberOfLines={1} style={{ fontSize: 13, lineHeight: 19, color: palette.subtle }}>
              {withFigures(detail, 13)}
            </CabinText>
          )}
        </View>
        {edit && <IconButton icon="edit-2" label={edit.label} onPress={edit.onPress} />}
      </View>
      {!!facts?.length && (
        <View className="flex-row gap-2.5">
          {facts.map((f) => (
            <View key={f.label} className="min-w-0 flex-1 gap-0.5 rounded-xl bg-muted px-3 py-2.5">
              <CabinText numberOfLines={1} style={{ fontSize: 12, lineHeight: 17, color: palette.subtle }}>
                {f.label}
              </CabinText>
              <CabinText
                medium
                numberOfLines={1}
                style={{ fontSize: 14, lineHeight: 20, color: palette.text }}
              >
                {withFigures(f.value, 14)}
              </CabinText>
            </View>
          ))}
        </View>
      )}
      {balance && (
        <View className="flex-row items-center gap-3 border-t border-border pt-3">
          <View className="min-w-0 flex-1">
            <CabinText medium style={{ fontSize: 13, color: palette.subtle }}>
              {balance.label}
            </CabinText>
            <Money value={balance.amount} size={24} lineHeight={30} color={moneyInk[balance.tone]} />
            {!!balance.hint && (
              <CabinText numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 18, color: palette.subtle }}>
                {withFigures(balance.hint, 12.5)}
              </CabinText>
            )}
          </View>
          {!!balance.badge && (
            <Tag
              title={balance.badge}
              tone={balance.tone === "danger" ? "danger" : balance.tone === "warning" ? "warning" : "success"}
            />
          )}
        </View>
      )}
      {!!children && <View className="flex-row gap-2.5">{children}</View>}
    </Panel>
  );
}
