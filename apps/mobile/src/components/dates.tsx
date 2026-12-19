import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  datePresets,
  dayLabel,
  monthGrid,
  monthTitle,
  pickDay,
  rangeLabel,
  shiftMonth,
  shortDate,
  weekday,
} from "../core/dates.ts";
import { CabinButton, CabinSheet, CabinText, Icon, palette, type T, withFigures } from "./cabin.tsx";
import { Segmented } from "./kit.tsx";

/**
 * Period tabs: आज / 7 दिवस / 30 दिवस / इतर as one segmented control (one line each, nothing cut), and the
 * picked dates on one line under it; tapping that line or इतर opens the calendar.
 */
export function RangeField({
  t,
  today,
  from,
  to,
  onPress,
  pick,
  disabled,
}: {
  t: T;
  today: string;
  from: string;
  to: string;
  /** Opens the calendar for other dates. */
  onPress: () => void;
  pick: (from: string, to: string) => void;
  disabled?: boolean;
}) {
  const presets = datePresets(today);
  const tab = (id: string) => presets.find((p) => p.id === id) ?? { id, from: today, to: today };
  const tabs = [
    { ...tab("today"), title: t("mobile.today") },
    { ...tab("week"), title: `7 ${t("mobile.range.days")}` },
    { ...tab("last30"), title: `30 ${t("mobile.range.days")}` },
  ];
  const picked = tabs.find((p) => p.from === from && p.to === to)?.id ?? "other";
  return (
    <View className="gap-2" style={disabled && { opacity: 0.55 }}>
      <Segmented
        options={[
          ...tabs.map((p) => ({ id: p.id, title: p.title, disabled })),
          // No icon: it sat a few px low beside the words, and the date line below has the calendar.
          { id: "other", title: t("mobile.range.other"), disabled },
        ]}
        value={picked}
        onChange={(id) => {
          const p = tabs.find((x) => x.id === id);
          if (p) pick(p.from, p.to);
          else onPress();
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("cabin.customDates")}
        disabled={disabled}
        onPress={onPress}
        hitSlop={6}
        className="flex-row items-center gap-2 self-start rounded-lg px-1 py-1 active:bg-muted"
      >
        <Icon name="calendar" size={16} color={palette.subtle} />
        <CabinText medium style={{ fontSize: 13.5, color: palette.secondary }}>
          {withFigures(from === to ? dayLabel(from, today, t) : rangeLabel(from, to, t), 13.5)}
        </CabinText>
        <Icon name="chevron-down" size={14} color={palette.faint} />
      </Pressable>
    </View>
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
  const span = range.from && range.to ? daysBetween(range.from, range.to) + 1 : 0;
  const ends: [string, string | undefined][] = [
    ["mobile.range.from", range.from],
    ["mobile.range.to", range.to],
  ];
  return (
    <CabinSheet
      t={t}
      title={t("mobile.date")}
      onClose={close}
      footer={
        <View className="flex-row gap-2.5 border-t border-border px-4 pt-3 pb-2">
          <CabinButton tone="secondary" title={t("common.cancel")} onPress={close} style={{ flex: 1 }} />
          <CabinButton
            tone="primary"
            title={span ? `${t("mobile.apply")} · ${t("common.days", { n: span })}` : t("mobile.apply")}
            disabled={!range.from || !range.to}
            onPress={() => range.from && range.to && pick(range.from, range.to)}
            style={{ flex: 1.6 }}
          />
        </View>
      }
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
        {presets.map((p) => {
          const on = preset?.id === p.id;
          return (
            <Pressable
              key={p.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setRange({ from: p.from, to: p.to })}
              hitSlop={{ top: 4, bottom: 4 }}
              className={`h-10 justify-center rounded-lg border-[1px] px-3.5 ${on ? "border-inverse bg-inverse" : "border-input bg-card"}`}
            >
              <CabinText
                medium
                numberOfLines={1}
                style={{ fontSize: 14, color: on ? palette.card : palette.secondary }}
              >
                {t(p.label)}
              </CabinText>
            </Pressable>
          );
        })}
      </ScrollView>
      <View className="flex-row gap-2.5">
        {ends.map(([label, day], i) => {
          const active = i === 0 ? !range.from || !!range.to : !!range.from && !range.to;
          return (
            <View
              key={label}
              style={active ? { borderColor: palette.brand, borderWidth: 1.5 } : undefined}
              className={`min-w-0 flex-1 rounded-xl px-3 py-2 ${active ? "bg-card" : "border-[1px] border-input bg-card"}`}
            >
              <CabinText style={{ fontSize: 12, lineHeight: 17, color: palette.subtle }}>
                {t(label)}
              </CabinText>
              <CabinText
                medium
                numberOfLines={1}
                style={{ fontSize: 15, color: day ? palette.text : palette.faint }}
              >
                {day ? weekdayDate(day, t) : "—"}
              </CabinText>
            </View>
          );
        })}
      </View>
      <View className="gap-0.5 rounded-2xl border border-border bg-card p-2">
        <View className="flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            onPress={() => setView(shiftMonth(year, month, -1))}
            className="size-11 items-center justify-center rounded-full active:bg-muted"
          >
            <Icon name="chevron-left" color={palette.secondary} size={22} />
          </Pressable>
          <CabinText strong style={{ fontSize: 16.5 }} className="flex-1 text-center">
            {monthTitle(year, month, t)}
          </CabinText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("mobile.trip.next")}
            accessibilityState={{ disabled: !canNext }}
            disabled={!canNext}
            onPress={() => setView(nextMonth)}
            className={`size-11 items-center justify-center rounded-full active:bg-muted ${canNext ? "" : "opacity-30"}`}
          >
            <Icon name="chevron-right" color={palette.secondary} size={22} />
          </Pressable>
        </View>
        <View style={styles.week}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <CabinText key={d} style={styles.dayName}>
              {days[d]}
            </CabinText>
          ))}
        </View>
        {monthGrid(year, month).map((week) => (
          <View key={week.find(Boolean)} style={styles.week}>
            {week.map((day, i) => {
              // biome-ignore lint/suspicious/noArrayIndexKey: empty cells have only their position.
              if (!day) return <View key={`gap-${i}`} style={styles.cell} />;
              const first = day === range.from;
              const last = day === range.to;
              const both = !!range.from && !!range.to && range.from !== range.to;
              const inside = both && !!range.from && !!range.to && day > range.from && day < range.to;
              const future = day > today;
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={dayLabel(day, today, t)}
                  accessibilityState={{ selected: first || last || inside, disabled: future }}
                  disabled={future}
                  onPress={() => setRange((old) => pickDay(old, day))}
                  style={styles.cell}
                >
                  {/* The soft band joins the two ends: full under the days between, half under each end. */}
                  {(inside || (both && (first || last))) && (
                    <View
                      style={[
                        styles.band,
                        first && !last ? { left: "50%" } : undefined,
                        last && !first ? { right: "50%" } : undefined,
                      ]}
                    />
                  )}
                  <View
                    // A plain cell is flattened away on Android; un-flattened later it lost its round corners.
                    collapsable={false}
                    style={[
                      styles.dot,
                      (first || last) && { backgroundColor: palette.brand },
                      day === today && !(first || last) && styles.today,
                    ]}
                  >
                    <CabinText
                      strong={first || last || day === today}
                      style={[
                        styles.dayText,
                        future && { color: palette.faint },
                        inside && { color: palette.brandInk },
                        (first || last) && { color: palette.card },
                      ]}
                    >
                      {Number(day.slice(8))}
                    </CabinText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </CabinSheet>
  );
}

/** Whole days from one business date to another. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** "रवि, 13 डिसें". */
const weekdayDate = (day: string, t: T) =>
  `${t("mobile.weekdaysShort").split(",")[weekday(day)]}, ${shortDate(day, t)}`;

const styles = StyleSheet.create({
  week: { flexDirection: "row" },
  dayName: { flex: 1, textAlign: "center", fontSize: 12.5, lineHeight: 30, color: palette.subtle },
  cell: { flex: 1, height: 44, alignItems: "center", justifyContent: "center" },
  band: { position: "absolute", top: 4, bottom: 4, left: 0, right: 0, backgroundColor: palette.brandSoft },
  dot: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  dayText: { fontSize: 15.5 },
  today: { borderWidth: 1.5, borderColor: palette.brand },
});
