import { formatISTTime, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, formatReg } from "@crusherdesk/shared";
import { trustedNow } from "@crusherdesk/sync";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { Button, Icon } from "../components/app.tsx";
import { CashEntryRow, ListSection, Panel } from "../components/blocks.tsx";
import { Money, type T } from "../components/cabin.tsx";
import { RangeSheet } from "../components/dates.tsx";
import { Search } from "../components/dispatch.tsx";
import { raised } from "../components/ui/primitives.tsx";
import { byDate, dayLabel, rangeLabel } from "../core/dates.ts";
import { type CashKind, cashLog, fuelLog } from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";

type FuelFilter = "all" | "truck" | "machine";
type Item = {
  id: string;
  date: string;
  at: string | null;
  title: string;
  detail: string;
  amount: number | null;
  litres?: number;
  cancelled?: boolean;
};
const litres = (value: number) => `${formatQuantity(value)} L`;

export function Register({
  t,
  session,
  plant,
  mode,
  add,
  saved,
}: {
  t: T;
  session: CabinSession;
  plant: string;
  add: () => void;
  saved: string;
  mode:
    | { type: "cash"; kind: CashKind; kinds: CashKind[]; change: (k: CashKind) => void }
    | { type: "diesel" };
}) {
  const today = businessDateIST(new Date(trustedNow(session.db)));
  const [[from, to], range] = useState<[string, string]>([addDays(today, -6), today]);
  const [dates, setDates] = useState(false);
  const [filter, setFilter] = useState<FuelFilter>("all");
  const [search, setSearch] = useState("");
  const diesel = mode.type === "diesel";
  const money = !session.me.membership.hideMoney;
  const active = diesel ? filter : mode.kind;
  const tabs = diesel ? (["all", "truck", "machine"] as const) : mode.kinds;
  const lang =
    session.me.user.language === "hi" || session.me.user.language === "en" ? session.me.user.language : "mr";
  const rows: Item[] = diesel
    ? fuelLog(session, plant, from, to, filter === "all" ? undefined : filter).map((e) => ({
        ...e,
        title: (e.machine ? e.name : formatReg(e.name)) || "—",
        amount: e.amountPaise,
        litres: e.litresMilli,
        detail: [
          e.odometer !== null ? `${e.odometer} km` : e.hoursTenth !== null ? `${e.hoursTenth / 10} h` : "",
          e.payMethod ? t(`cabin.diesel.pay.${e.payMethod}`) : "",
          e.cancelled ? t("web.boulder.status.cancelled") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : cashLog(session, plant, mode.kind, from, to).map((e) => ({
        ...e,
        title: e.name || "—",
        detail: [e.method ? t(`payment.${e.method}`) : "", e.note].filter(Boolean).join(" · "),
      }));
  const key = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  const query = key(search);
  const visible = query ? rows.filter((r) => key(`${r.title} ${r.detail}`).includes(query)) : rows;
  const live = visible.filter((r) => !r.cancelled);
  const amount = live.reduce((sum, r) => sum + (r.amount ?? 0), 0);
  const volume = live.reduce((sum, r) => sum + (r.litres ?? 0), 0);
  const hasAmount = money && live.some((r) => r.amount !== null);
  const addButton = (
    <Button
      testID={diesel ? "cabin-add-diesel" : "cabin-add-cash"}
      title={t("register.add")}
      icon="plus"
      onPress={add}
      className={diesel ? "w-full min-h-14" : ""}
    />
  );
  return (
    <View className="flex-1 bg-background">
      <View className="border-b border-border bg-card px-4 pt-3">
        <View className="flex-row items-center gap-2">
          <Text accessibilityRole="header" className="flex-1 font-strong text-2xl text-foreground">
            {t(diesel ? "mobile.diesel.logTitle" : "cabin.page.cash")}
          </Text>
          {!diesel && addButton}
        </View>
        <View accessibilityRole="tablist" className="mt-2 flex-row">
          {tabs.map((id) => (
            <Pressable
              key={id}
              testID={`register-${id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: id === active }}
              onPress={() => {
                setSearch("");
                if (mode.type === "cash") mode.change(id as CashKind);
                else setFilter(id as FuelFilter);
              }}
              className={`min-h-14 flex-1 items-center justify-center border-b-[3px] ${active === id ? "border-primary" : "border-transparent"}`}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                className={`w-full text-center font-strong text-base ${active === id ? "text-accent-foreground" : "text-muted-foreground"}`}
              >
                {t(`register.${id}`)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View className="gap-3 p-4">
        {diesel && addButton}
        <Pressable
          accessibilityRole="button"
          onPress={() => setDates(true)}
          style={raised}
          className="min-h-14 flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 active:bg-muted"
        >
          <Icon name="calendar" tone="primary" />
          <Text className="flex-1 font-strong text-base text-foreground">{rangeLabel(from, to, t)}</Text>
          <Icon name="chevron-down" tone="muted-foreground" />
        </Pressable>
        <Search
          label={t(diesel ? "register.findFuel" : "register.findCash")}
          value={search}
          set={setSearch}
        />
        {!!saved && (
          <Text accessibilityLiveRegion="polite" className="font-strong text-sm text-success">
            {saved}
          </Text>
        )}
        <View className="flex-row flex-wrap items-center justify-between gap-1">
          <Text numberOfLines={1} className="shrink font-strong text-base text-muted-foreground">
            {t("register.count", { n: live.length })}
          </Text>
          {diesel && <Text className="font-strong text-xl text-foreground">{litres(volume)}</Text>}
          {money && (!diesel || hasAmount) && <Money value={formatPaise(amount)} size={20} />}
        </View>
      </View>
      <FlatList
        className="flex-1"
        contentContainerClassName="gap-4 px-4 pb-6"
        key={active + from + to + search}
        data={byDate(visible, (r) => r.date)}
        keyExtractor={(g) => g.date}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Panel className="items-center gap-3 p-6">
            <Icon name={query ? "search" : "inbox"} size={30} tone="muted-foreground" />
            <Text className="text-center font-sans text-base text-muted-foreground">
              {t(query ? "common.noResults" : "register.empty")}
            </Text>
          </Panel>
        }
        renderItem={({ item: group }) => {
          const kept = group.rows.filter((r) => !r.cancelled);
          const total = kept.reduce((sum, r) => sum + (r.amount ?? 0), 0);
          return (
            <ListSection
              title={dayLabel(group.date, today, t)}
              {...(money && kept.some((r) => r.amount !== null) ? { right: formatPaise(total) } : {})}
            >
              {group.rows.map((r) => (
                <CashEntryRow
                  key={r.id}
                  kind={diesel ? "diesel" : mode.kind}
                  title={r.title}
                  detail={[
                    r.at && Number.isFinite(Date.parse(r.at)) ? formatISTTime(r.at, lang) : "",
                    r.detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {...(money ? { amount: r.amount === null ? "—" : formatPaise(r.amount) } : {})}
                  {...(diesel ? { litres: litres(r.litres ?? 0) } : {})}
                  {...(r.cancelled ? { struck: true } : {})}
                />
              ))}
            </ListSection>
          );
        }}
      />
      {dates && (
        <RangeSheet
          t={t}
          today={today}
          from={from}
          to={to}
          close={() => setDates(false)}
          pick={(a, b) => {
            range([a, b]);
            setDates(false);
          }}
        />
      )}
    </View>
  );
}
