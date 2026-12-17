import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  datePresets,
  dayLabel,
  monthGrid,
  monthTitle,
  pickDay,
  rangeLabel,
  shiftMonth,
  weekday,
} from "../core/dates.ts";
import { CabinButton, CabinSheet, CabinText, Icon, palette, type T } from "./cabin.tsx";
import { Choices, IconTile } from "./kit.tsx";

/** The date-range dropdown: preset name (or "Pick dates") over the dates, with a calendar icon. */
export function RangeField({
  t,
  today,
  from,
  to,
  onPress,
  disabled,
}: {
  t: T;
  today: string;
  from: string;
  to: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const preset = datePresets(today).find((p) => p.from === from && p.to === to);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: palette.brandSoft }}
      style={[styles.field, disabled && { opacity: 0.55 }]}
    >
      <IconTile icon="calendar" tone="blue" solid size={42} />
      <View style={{ flex: 1 }}>
        <CabinText strong style={{ color: palette.blue }}>
          {preset ? t(preset.label) : t("cabin.customDates")}
        </CabinText>
        <CabinText strong style={{ fontSize: 17 }}>
          {rangeLabel(from, to, t)}
        </CabinText>
      </View>
      <Icon name="chevron-down" color={palette.blue} size={20} />
    </Pressable>
  );
}

/**
 * Pick a date range: quick ranges on top, a month calendar below (tap the first day, then the last).
 * Days after today cannot be picked.
 */
export function RangeSheet({
  t,
  today,
  from,
  to,
  pick,
  close,
}: {
  t: T;
  today: string;
  from: string;
  to: string;
  pick: (from: string, to: string) => void;
  close: () => void;
}) {
  const presets = datePresets(today);
  const [range, setRange] = useState<{ from?: string; to?: string }>({ from, to });
  const start = (range.to ?? range.from ?? today).split("-").map(Number) as [number, number];
  const [view, setView] = useState<[number, number]>([start[0], start[1]]);
  const [year, month] = view;
  const nextMonth = shiftMonth(year, month, 1);
  const canNext = `${nextMonth[0]}-${String(nextMonth[1]).padStart(2, "0")}` <= today.slice(0, 7);
  const days = t("mobile.weekdaysShort").split(",");
  const preset = presets.find((p) => p.from === range.from && p.to === range.to);
  return (
    <CabinSheet
      t={t}
      title={t("mobile.date")}
      onClose={close}
      footer={
        <View style={styles.footer}>
          <CabinText strong style={styles.readout}>
            {range.from && range.to
              ? rangeLabel(range.from, range.to, t)
              : range.from
                ? `${dayLabel(range.from, today, t)} – ${t("mobile.pickEnd")}`
                : t("mobile.pickStart")}
          </CabinText>
          <CabinButton
            tone="primary"
            icon="check"
            height={58}
            title={t("mobile.useDates")}
            disabled={!range.from || !range.to}
            onPress={() => range.from && range.to && pick(range.from, range.to)}
          />
        </View>
      }
    >
      <Choices
        t={t}
        limit={6}
        options={presets.map((p) => ({ id: p.id, title: t(p.label), icon: "clock" }))}
        value={preset?.id}
        onChange={(id) => {
          const p = presets.find((x) => x.id === id);
          if (p) pick(p.from, p.to);
        }}
      />
      <View style={styles.calendar}>
        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            onPress={() => setView(shiftMonth(year, month, -1))}
            style={styles.arrow}
          >
            <Icon name="chevron-left" color={palette.brand} size={26} />
          </Pressable>
          <CabinText strong style={styles.month}>
            {monthTitle(year, month, t)}
          </CabinText>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canNext }}
            disabled={!canNext}
            onPress={() => setView(nextMonth)}
            style={[styles.arrow, !canNext && { opacity: 0.3 }]}
          >
            <Icon name="chevron-right" color={palette.brand} size={26} />
          </Pressable>
        </View>
        <View style={styles.week}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <CabinText key={d} style={[styles.dayName, d === 0 && { color: palette.red }]}>
              {days[d]}
            </CabinText>
          ))}
        </View>
        {monthGrid(year, month).map((week) => (
          <View key={week.find(Boolean)} style={styles.week}>
            {week.map((day, i) => {
              // biome-ignore lint/suspicious/noArrayIndexKey: empty cells have only their position.
              if (!day) return <View key={`gap-${i}`} style={styles.cell} />;
              const end = day === range.from || day === range.to;
              const inside = !!range.from && !!range.to && day > range.from && day < range.to;
              const future = day > today;
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={dayLabel(day, today, t)}
                  accessibilityState={{ selected: end || inside, disabled: future }}
                  disabled={future}
                  onPress={() => setRange((old) => pickDay(old, day))}
                  style={[
                    styles.cell,
                    inside && styles.inside,
                    end && styles.end,
                    future && { opacity: 0.3 },
                  ]}
                >
                  <CabinText
                    strong={end || day === today}
                    style={[
                      styles.dayText,
                      weekday(day) === 0 && { color: palette.red },
                      inside && { color: palette.brand },
                      end && { color: "#FFFFFF" },
                      day === today && !end && styles.today,
                    ]}
                  >
                    {Number(day.slice(8))}
                  </CabinText>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </CabinSheet>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: palette.blue,
    backgroundColor: palette.blueSoft,
  },
  footer: { padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: palette.border },
  readout: { textAlign: "center", fontSize: 17 },
  calendar: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 8,
    gap: 2,
    backgroundColor: palette.card,
  },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  arrow: { width: 52, height: 52, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  month: { fontSize: 18, flex: 1, textAlign: "center" },
  week: { flexDirection: "row" },
  dayName: { flex: 1, textAlign: "center", fontSize: 13, color: palette.secondary },
  cell: { flex: 1, height: 46, alignItems: "center", justifyContent: "center", borderRadius: 10 },
  inside: { backgroundColor: palette.brandSoft, borderRadius: 0 },
  end: { backgroundColor: palette.brand },
  dayText: { fontSize: 16 },
  today: { color: palette.brand, textDecorationLine: "underline" },
});
