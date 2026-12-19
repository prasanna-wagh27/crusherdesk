import { type ReactNode, useState } from "react";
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
import { CabinButton, CabinSheet, CabinText, Icon, num, palette, type T, withFigures } from "./cabin.tsx";

/**
 * Period tabs: आज / 7 दिवस / 30 दिवस as a big figure over a small unit, the dates under each, and
 * इतर (other dates) opening the calendar. The picked tab is orange on soft orange.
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
    { ...tab("today"), big: t("mobile.today"), small: "" },
    { ...tab("week"), big: "7", small: t("mobile.range.days") },
    { ...tab("last30"), big: "30", small: t("mobile.range.days") },
  ];
  const custom = !tabs.some((p) => p.from === from && p.to === to);
  const cell = (key: string, on: boolean, press: () => void, top: ReactNode, sub: string, first: boolean) => (
    <Pressable
      key={key}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      disabled={disabled}
      onPress={press}
      className={`min-h-[68px] flex-1 items-center justify-center gap-0.5 px-1 py-2 ${first ? "" : "border-l border-border"} ${on ? "bg-primary-soft" : "active:bg-muted"}`}
    >
      {top}
      <CabinText
        numberOfLines={1}
        style={{ fontSize: 11.5, lineHeight: 16, color: on ? palette.brandInk : palette.subtle }}
      >
        {withFigures(sub, 11.5)}
      </CabinText>
    </Pressable>
  );
  return (
    <View
      className="flex-row overflow-hidden rounded-2xl border border-border bg-card"
      style={disabled && { opacity: 0.55 }}
    >
      {tabs.map((p, i) => {
        const on = p.from === from && p.to === to;
        const ink = on ? palette.brand : palette.text;
        return cell(
          p.id,
          on,
          () => pick(p.from, p.to),
          <View className="flex-row items-baseline gap-1">
            {/^\d+$/.test(p.big) ? (
              <CabinText style={[num(22, "Bold", 28), { color: ink }]}>{p.big}</CabinText>
            ) : (
              <CabinText strong style={{ fontSize: 17, lineHeight: 28, color: ink }}>
                {p.big}
              </CabinText>
            )}
            {!!p.small && (
              <CabinText style={{ fontSize: 12.5, color: on ? palette.brandInk : palette.subtle }}>
                {p.small}
              </CabinText>
            )}
          </View>,
          p.from === p.to ? shortDate(p.from, t) : rangeLabel(p.from, p.to, t),
          i === 0,
        );
      })}
      {cell(
        "other",
        custom,
        onPress,
        <View className="h-7 flex-row items-center gap-1">
          <Icon name="calendar" size={18} color={custom ? palette.brand : palette.text} />
          <CabinText strong style={{ fontSize: 15, color: custom ? palette.brand : palette.text }}>
            {t("mobile.range.other")}
          </CabinText>
        </View>,
        custom ? rangeLabel(from, to, t) : t("cabin.customDates"),
        false,
      )}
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
              className={`h-10 justify-center rounded-lg border px-3.5 ${on ? "border-inverse bg-inverse" : "border-input bg-card"}`}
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
              className={`min-w-0 flex-1 rounded-xl px-3 py-2 ${active ? "bg-card" : "border border-input bg-card"}`}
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
