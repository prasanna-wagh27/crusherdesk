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
} from "./cabin.tsx";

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
    <View style={styles.flex}>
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
}: {
  title?: string;
  hint?: string;
  right?: ReactNode;
  children?: ReactNode;
  style?: ViewProps["style"];
}) {
  return (
    <CabinCard style={[styles.section, style]}>
      {(!!title || !!right) && (
        <View style={styles.sectionHead}>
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

export type Option = { id: string; title: string; hint?: string; testID?: string; disabled?: boolean };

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
  const strip = (
    <View style={styles.tiles}>
      {actions.map((a) => (
        <Pressable
          key={a.id}
          testID={a.testID}
          accessibilityRole="button"
          accessibilityLabel={a.title}
          onPress={a.onPress}
          android_ripple={{ color: palette.border }}
          style={styles.tile}
        >
          <Icon name={a.icon} size={22} color="#B74406" />
          <CabinText strong style={styles.tileText}>
            {a.title}
          </CabinText>
        </Pressable>
      ))}
    </View>
  );
  return (
    <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
      {strip}
    </ScrollView>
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
}: {
  title: ReactNode;
  detail?: string;
  right?: ReactNode;
  tone?: "warning";
  first?: boolean;
}) {
  return (
    <View style={[styles.row, !first && styles.rowLine, tone === "warning" && styles.rowWarning]}>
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

export const kit = StyleSheet.create({
  /** Two items side by side in a row. */
  pair: { flexDirection: "row", gap: 8 },
  grow: { flex: 1 },
  muted: { color: palette.secondary },
  center: { textAlign: "center" },
});

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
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
    backgroundColor: palette.background,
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
  },
  segmentOn: { backgroundColor: palette.card, borderWidth: 1, borderColor: palette.border, elevation: 2 },
  segmentText: { fontSize: 14, textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tiles: {
    flexDirection: "row",
    flexGrow: 1,
    backgroundColor: palette.brandSoft,
    borderRadius: 14,
    overflow: "hidden",
  },
  tile: {
    flex: 1,
    minWidth: 78,
    minHeight: 78,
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
  rowLine: { borderTopWidth: 1, borderTopColor: palette.border },
  rowWarning: { backgroundColor: "#FFF9E6", marginHorizontal: -14, paddingHorizontal: 14 },
});
