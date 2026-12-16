import { formatIST, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { activity } from "../core/activity.ts";
import { CabinText, Icon, palette, type T } from "./cabin.tsx";
import { kit, Row, Section } from "./kit.tsx";

type Summary = ReturnType<typeof activity>;
export function Search({ label, value, set }: { label: string; value: string; set: (s: string) => void }) {
  return (
    <View style={s.search}>
      <Icon name="search" color={palette.secondary} size={19} />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={palette.secondary}
        value={value}
        onChangeText={set}
        style={s.input}
        maxLength={120}
        returnKeyType="search"
      />
      {!!value && (
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => set("")} hitSlop={14}>
          <Icon name="x" size={18} />
        </Pressable>
      )}
    </View>
  );
}
export function Filter({
  title,
  onPress,
  selected = false,
}: {
  title: string;
  onPress: () => void;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={s.target}
    >
      <View style={[s.filter, selected && s.selected]}>
        <CabinText style={[s.filterText, selected && { color: palette.brand }]} numberOfLines={1}>
          {title}
        </CabinText>
        <Icon name="chevron-down" size={15} color={selected ? palette.brand : palette.secondary} />
      </View>
    </Pressable>
  );
}
export function Volume({ t, summary, customer = false }: { t: T; summary: Summary; customer?: boolean }) {
  return (
    <Section
      title={t("mobile.volume")}
      hint={[
        t("common.trips", { n: summary.trips.size }),
        !customer && t("mobile.customers", { n: summary.customers.size }),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {summary.materials.length === 0 && <CabinText style={kit.muted}>{t("mobile.noActivity")}</CabinText>}
      {summary.materials.map((m, i) => (
        <Row
          first={i === 0}
          key={JSON.stringify([m.name, m.unit])}
          title={m.name}
          detail={customer ? undefined : t("mobile.customers", { n: m.parties.size })}
          right={<CabinText strong>{[formatQuantity(m.qty), t(`units.${m.unit}`)].join(" ")}</CabinText>}
        />
      ))}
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
      right={
        <CabinText strong style={s.total}>
          {sales ? formatPaise(n) : String(n)}
        </CabinText>
      }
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
              {!sales && <CabinText style={s.tick}>{d.count || "·"}</CabinText>}
              <View
                style={[
                  s.bar,
                  {
                    height: Math.max(3, Math.round((value / max) * 76)),
                    backgroundColor: !value ? palette.border : i === 6 ? palette.brand : "#FFBC88",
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
    borderWidth: 1,
    borderColor: "#D8D8D8",
    backgroundColor: "white",
    borderRadius: 13,
    paddingHorizontal: 14,
  },
  input: { flex: 1, minWidth: 0, fontFamily: "CabinNoto", fontSize: 15, color: palette.text, minHeight: 56 },
  target: { minHeight: 56, justifyContent: "center", maxWidth: "100%" },
  filter: {
    borderWidth: 1,
    borderColor: "#DDDDDD",
    borderRadius: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 42,
    paddingHorizontal: 12,
    backgroundColor: palette.card,
  },
  filterText: { fontSize: 14, flexShrink: 1, fontFamily: "CabinNotoBold" },
  selected: { backgroundColor: palette.brandSoft, borderColor: palette.brand },
  total: { fontSize: 20 },
  columns: { flexDirection: "row", alignItems: "flex-end", gap: 5 },
  column: { flex: 1, alignItems: "center", gap: 4 },
  bar: { width: "75%", borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  tick: { fontSize: 12, color: palette.secondary },
});
