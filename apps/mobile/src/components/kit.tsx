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
import {
  CabinButton,
  CabinCard,
  CabinText,
  Icon,
  type IconName,
  palette,
  pillColors,
  type T,
  type ToneName,
  tones,
} from "./cabin.tsx";

/** A coloured rounded square with an icon: marks sections, list rows and choices at a glance. */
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
  const [strong, soft] = tones[tone];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: solid ? strong : soft,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={icon} size={Math.round(size * 0.5)} color={solid ? "#FFFFFF" : strong} />
    </View>
  );
}

/** Shared layout for the cabin work pages, matching Home and the trip entry. */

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
    <View style={[styles.flex, styles.page]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.titleRow}>
          <View style={styles.flex}>
            <CabinText strong accessibilityRole="header" style={styles.title}>
              {title}
            </CabinText>
            {!!subtitle && <CabinText style={styles.subtitle}>{subtitle}</CabinText>}
          </View>
          {right}
        </View>
        {children}
      </ScrollView>
      {footer && <View style={styles.footer}>{footer}</View>}
    </View>
  );
}

/** A white card with a heading, like a trip step without the number. */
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
  /** Coloured icon tile before the heading. */
  icon?: IconName;
  tone?: ToneName;
}) {
  return (
    <CabinCard style={[styles.section, style]}>
      {(!!title || !!right) && (
        <View style={styles.sectionHead}>
          {icon && <IconTile icon={icon} tone={tone} size={34} />}
          <View style={styles.flex}>
            {!!title && (
              <CabinText strong style={styles.sectionTitle}>
                {title}
              </CabinText>
            )}
            {!!hint && <CabinText style={styles.hint}>{hint}</CabinText>}
          </View>
          {right}
        </View>
      )}
      {children}
    </CabinCard>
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
    <View style={styles.segmented} accessibilityRole="tablist">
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
            style={[styles.segment, on && styles.segmentOn, o.disabled && styles.faded]}
          >
            {o.icon && <Icon name={o.icon} size={20} color={on ? palette.brand : palette.secondary} />}
            <CabinText
              strong={on}
              numberOfLines={2}
              style={[styles.segmentText, { color: on ? palette.brand : palette.secondary }]}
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
 * Wrapping grid of choices (parties, vehicles, methods) instead of a sideways scroll. Long lists show
 * the first `limit` (the picked one always included) and a "See all" button.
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
  return (
    <View style={styles.grid}>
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
          style={columns === 1 ? styles.full : columns === 2 ? styles.half : styles.third}
        />
      ))}
      {cut && (
        <CabinButton
          ghost
          title={`${t("cabin.seeAll")} (${options.length})`}
          onPress={() => setAll(true)}
          style={styles.full}
        />
      )}
    </View>
  );
}

export function ActionGrid({
  actions,
}: {
  actions: { id: string; title: string; icon: IconName; onPress: () => void; testID?: string }[];
}) {
  if (actions.length === 0) return null;
  return (
    <View style={styles.tiles}>
      {actions.map((a) => (
        <Pressable
          key={a.id}
          testID={a.testID}
          accessibilityRole="button"
          accessibilityLabel={a.title}
          onPress={a.onPress}
          android_ripple={{ color: palette.border }}
          style={[styles.tile, actions.length > 4 && { flexBasis: "30%" }]}
        >
          <Icon name={a.icon} size={22} color={palette.brand} />
          <CabinText strong style={styles.tileText}>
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
    <View style={[styles.field, style]}>
      <CabinText strong style={styles.label}>
        {label}
      </CabinText>
      <TextInput
        testID={testID}
        style={[styles.input, big && styles.inputBig]}
        value={value}
        onChangeText={set}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={palette.secondary}
        maxLength={max}
        keyboardType={keyboard}
        autoCapitalize={caps ? "characters" : "sentences"}
      />
    </View>
  );
}

export type NoticeTone = "success" | "danger" | "warning" | "secondary";

/** Saved / failed / warning message in a coloured box, announced to screen readers. */
export function Notice({ text, tone = "secondary" }: { text: string; tone?: NoticeTone }) {
  if (!text) return null;
  const c = pillColors[tone];
  return (
    <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: c.bg, borderColor: c.border }]}>
      <CabinText strong style={{ color: c.fg }}>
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
  /** Orange tile in the corner, as on the web dashboard. */
  icon?: IconName;
}) {
  return (
    <CabinCard style={styles.stat}>
      <View style={styles.statHead}>
        <CabinText strong numberOfLines={2} style={[styles.statLabel, styles.flex]}>
          {label}
        </CabinText>
        {icon && (
          <View style={styles.statIcon}>
            <Icon name={icon} size={20} color={palette.brand} />
          </View>
        )}
      </View>
      <CabinText
        strong
        testID={testID}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.statValue, tone && { color: pillColors[tone].fg }]}
      >
        {value}
      </CabinText>
      {!!sub && <CabinText style={styles.statLabel}>{sub}</CabinText>}
    </CabinCard>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <View style={styles.stats}>{children}</View>;
}

/** Small read-only status label (Printed, Not printed, Cancelled). */
export function Badge({ title, tone }: { title: string; tone: keyof typeof pillColors }) {
  const c = pillColors[tone];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderColor: c.border }]}>
      <CabinText strong numberOfLines={1} style={{ color: c.fg, fontSize: 13 }}>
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
  /** Icon tile or plate before the text. */
  left?: ReactNode;
}) {
  return (
    <View style={[styles.row, !first && styles.rowLine, tone === "warning" && styles.rowWarning]}>
      {left}
      <View style={styles.flex}>
        {typeof title === "string" ? (
          <CabinText strong numberOfLines={1}>
            {title}
          </CabinText>
        ) : (
          title
        )}
        {!!detail && (
          <CabinText numberOfLines={2} style={styles.hint}>
            {detail}
          </CabinText>
        )}
      </View>
      {right}
    </View>
  );
}

/** A truck number styled like an Indian commercial plate (yellow, black border). */
export function Plate({ reg }: { reg: string }) {
  return (
    <View style={styles.plate}>
      <CabinText strong numberOfLines={1} style={styles.plateText}>
        {reg}
      </CabinText>
    </View>
  );
}

/** A coloured date heading over the rows of that day, with the day's total on the right. */
export function DateBand({ title, right }: { title: string; right?: string }) {
  return (
    <View style={styles.band} accessibilityRole="header">
      <Icon name="calendar" size={18} color={palette.brand} />
      <CabinText strong style={styles.bandTitle}>
        {title}
      </CabinText>
      {!!right && (
        <CabinText strong numberOfLines={1} style={styles.bandRight}>
          {right}
        </CabinText>
      )}
    </View>
  );
}

/** A coloured summary card: what Save will record, read back in one place. */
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
  const [strong, soft] = tones[tone];
  return (
    <View style={[styles.summary, { backgroundColor: soft, borderColor: strong }]}>
      <IconTile icon={icon} tone={tone} solid size={42} />
      <View style={styles.flex}>
        <CabinText strong style={{ color: strong, fontSize: 14 }}>
          {title}
        </CabinText>
        {lines.filter(Boolean).map((line) => (
          <CabinText key={line} strong numberOfLines={2}>
            {line}
          </CabinText>
        ))}
      </View>
      {!!value && (
        <CabinText strong style={[styles.summaryValue, { color: strong }]}>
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

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  page: { backgroundColor: palette.background },
  faded: { opacity: 0.4 },
  body: { paddingHorizontal: 16, paddingTop: 18, gap: 12, paddingBottom: 24 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 26, lineHeight: 36, letterSpacing: -0.45 },
  subtitle: { fontSize: 15, color: palette.secondary },
  footer: {
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: palette.card,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  section: { paddingHorizontal: 16, paddingVertical: 14, gap: 6 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { fontSize: 17 },
  hint: { fontSize: 14, color: palette.secondary },
  segmented: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: 14,
    backgroundColor: "#EBEBEB",
    borderWidth: 1,
    borderColor: palette.border,
  },
  segment: {
    flex: 1,
    minHeight: 56,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    gap: 2,
  },
  segmentOn: { backgroundColor: palette.card, borderWidth: 1.5, borderColor: palette.brand, elevation: 2 },
  segmentText: { fontSize: 14, textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tiles: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.card,
    borderRadius: 14,
    overflow: "hidden",
  },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 76,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
    paddingVertical: 8,
    gap: 6,
  },
  tileText: { fontSize: 13, textAlign: "center" },
  half: { flexGrow: 1, flexBasis: "45%" },
  third: { flexGrow: 1, flexBasis: "30%" },
  full: { flexBasis: "100%" },
  field: { gap: 4 },
  label: { fontSize: 14, color: palette.secondary },
  input: {
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: palette.border,
    borderRadius: 10,
    color: palette.text,
    backgroundColor: palette.card,
    fontFamily: "CabinNoto",
    fontSize: 17,
    paddingHorizontal: 12,
  },
  inputBig: { minHeight: 64, fontSize: 26, fontFamily: "CabinNotoBold" },
  notice: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  stat: { flexGrow: 1, flexBasis: "45%", paddingHorizontal: 14, paddingVertical: 12, gap: 2 },
  statLabel: { fontSize: 14, color: palette.secondary },
  statHead: { flexDirection: "row", alignItems: "center", gap: 5 },
  statIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: palette.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  statValue: { fontSize: 25, lineHeight: 34, letterSpacing: -0.35 },
  badge: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, paddingVertical: 8 },
  band: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: palette.brandSoft,
    borderLeftWidth: 4,
    borderLeftColor: palette.brand,
  },
  plate: {
    alignSelf: "flex-start",
    borderWidth: 2,
    borderColor: "#1A1A1A",
    backgroundColor: "#FFD84D",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 1,
  },
  plateText: { fontSize: 15, color: "#1A1A1A", letterSpacing: 0.5 },
  bandTitle: { flex: 1, color: palette.brand, fontSize: 16 },
  bandRight: { color: palette.text, fontSize: 14, flexShrink: 1 },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  summaryValue: { fontSize: 20 },
  rowLine: { borderTopWidth: 1, borderTopColor: palette.border },
  rowWarning: { backgroundColor: "#FFF9E6", marginHorizontal: -14, paddingHorizontal: 14 },
});
