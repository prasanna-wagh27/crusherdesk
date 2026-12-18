import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  datePresets,
  dayLabel,
  monthGrid,
  monthTitle,
  pickDay,
  rangeLabel,
  shiftMonth,
  shortDate,
} from "../core/dates.ts";
import { CabinButton, CabinSheet, CabinText, Icon, num, palette, type T, withFigures } from "./cabin.tsx";
import { Choices } from "./kit.tsx";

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
  footer: { padding: 12, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
  readout: { textAlign: "center", fontSize: 17 },
  calendar: {
    borderWidth: StyleSheet.hairlineWidth,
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
