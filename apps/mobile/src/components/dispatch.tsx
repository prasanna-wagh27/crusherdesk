import { formatIST, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { activity } from "../core/activity.ts";
import { CabinText, Icon, Money, palette, type T } from "./cabin.tsx";
import { kit, Section } from "./kit.tsx";

type Summary = ReturnType<typeof activity>;
export function Search({
  t,
  label,
  value,
  set,
}: {
  t: T;
  label: string;
  value: string;
  set: (s: string) => void;
}) {
  return (
    <View style={s.search}>
      <Icon name="search" color={palette.secondary} size={21} />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        // Subtle grey, so the hint does not read as typed text.
        placeholderTextColor={palette.subtle}
        value={value}
        onChangeText={set}
        style={s.input}
        maxLength={120}
        returnKeyType="search"
      />
      {!!value && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.search.clear")}
          onPress={() => set("")}
          hitSlop={4}
          style={s.clear}
        >
          <Icon name="x" size={20} />
        </Pressable>
      )}
    </View>
  );
}
export function Volume({ t, summary, customer = false }: { t: T; summary: Summary; customer?: boolean }) {
  const materials = [...summary.materials].sort((a, b) => b.qty - a.qty);
  const units = new Set(materials.map((m) => m.unit));
  const [only] = units;
  // One total in the header when several materials share a unit (brass and tonnes never add up); with a
  // single material its own row already says it.
  const total =
    units.size === 1 && only && materials.length > 1 ? materials.reduce((n, m) => n + m.qty, 0) : null;
  const most = (unit: string) => Math.max(1, ...materials.filter((m) => m.unit === unit).map((m) => m.qty));
  return (
    <Section
      title={t("mobile.volume")}
      hint={[
        t("common.trips", { n: summary.trips.size }),
        !customer && t("mobile.customers", { n: summary.customers.size }),
      ]
        .filter(Boolean)
        .join(" · ")}
      right={
        total !== null && only ? (
          <View style={s.amount}>
            <Money value={formatQuantity(total)} size={20} />
            <CabinText style={s.unit}>{t(`units.${only}`)}</CabinText>
          </View>
        ) : undefined
      }
    >
      {materials.length === 0 && <CabinText style={kit.muted}>{t("mobile.noActivity")}</CabinText>}
      {materials.map((m, i) => {
        const unit = t(`units.${m.unit}`);
        const meta = [
          t("common.trips", { n: m.trips.size }),
          !customer && t("mobile.customers", { n: m.parties.size }),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <View
            key={JSON.stringify([m.name, m.unit])}
            accessible
            accessibilityLabel={`${m.name} · ${formatQuantity(m.qty)} ${unit} · ${meta}`}
            style={[s.material, i > 0 && s.divider]}
          >
            <View style={s.line}>
              <CabinText strong numberOfLines={1} style={s.name}>
                {m.name}
              </CabinText>
              <View style={s.amount}>
                <Money value={formatQuantity(m.qty)} size={16} />
                <CabinText style={s.unit}>{unit}</CabinText>
              </View>
            </View>
            <CabinText style={s.meta}>{meta}</CabinText>
            {materials.length > 1 && (
              <View style={s.track}>
                <View style={[s.fill, { width: `${Math.round((m.qty / most(m.unit)) * 100)}%` }]} />
              </View>
            )}
          </View>
        );
      })}
    </Section>
  );
}
export function Trend({
  t,
  summary,
  priced,
  language,
}: {
  t: T;
  summary: Summary;
  priced: boolean;
  language: "mr" | "en" | "hi";
}) {
  const sales =
    priced &&
    summary.days.some((d) => d.sales > 0) &&
    [...summary.trips.values()].every((g) => g.value !== null);
  const values = summary.days.map((d) => (sales ? d.sales : d.count));
  const max = Math.max(...values, 1);
  const n = values.reduce((a, b) => a + b, 0);
  return (
    <Section
      title={t(sales ? "mobile.sales" : "mobile.week")}
      hint={t("mobile.local")}
      right={<Money value={sales ? formatPaise(n) : String(n)} size={20} />}
    >
      <View style={s.columns}>
        {summary.days.map((d, i) => {
          const value = values[i] ?? 0;
          const label = formatIST(`${d.date}T12:00:00+05:30`, language, { weekday: "short" });
          return (
            <View
              accessible
              accessibilityLabel={`${label} · ${sales ? formatPaise(value) : value}`}
              key={d.date}
              style={s.column}
            >
              {!sales && (
                <CabinText
                  strong={i === 6}
                  style={[
                    s.tick,
                    !d.count && { color: palette.faint },
                    i === 6 && { color: palette.brandInk, fontFamily: "InterBold" },
                  ]}
                >
                  {d.count}
                </CabinText>
              )}
              <View
                style={[
                  s.bar,
                  {
                    height: Math.max(3, Math.round((value / max) * 76)),
                    backgroundColor: !value ? palette.border : i === 6 ? palette.brand : palette.secondary,
                    opacity: value && i !== 6 ? 0.35 : 1,
                  },
                ]}
              />
              <CabinText
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[s.tick, i === 6 && { color: palette.brand }]}
              >
                {label}
              </CabinText>
            </View>
          );
        })}
      </View>
    </Section>
  );
}
const s = StyleSheet.create({
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: palette.card,
    borderRadius: 16,
    paddingLeft: 16,
    paddingRight: 6,
  },
  input: { flex: 1, minWidth: 0, fontFamily: "CabinNoto", fontSize: 15, color: palette.text, minHeight: 52 },
  clear: { width: 40, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  columns: { flexDirection: "row", alignItems: "flex-end", gap: 5 },
  column: { flex: 1, alignItems: "center", gap: 4 },
  bar: { width: "75%", borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  tick: { fontFamily: "InterMedium", fontSize: 12, lineHeight: 16, color: palette.secondary },
  material: { paddingVertical: 10, gap: 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
  line: { flexDirection: "row", alignItems: "center", gap: 12 },
  name: { flex: 1, minWidth: 0, fontSize: 15.5 },
  amount: { flexDirection: "row", alignItems: "baseline", gap: 4, flexShrink: 0 },
  unit: { fontSize: 13, color: palette.secondary },
  meta: { fontSize: 12.5, color: palette.secondary },
  track: { height: 4, borderRadius: 2, backgroundColor: palette.border, overflow: "hidden", marginTop: 6 },
  fill: { height: 4, borderRadius: 2, backgroundColor: palette.brand },
});
