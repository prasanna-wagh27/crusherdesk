import { formatISTTime, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, formatReg } from "@crusherdesk/shared";
import { trustedNow } from "@crusherdesk/sync";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { Button, Icon } from "../components/app.tsx";
import type { T } from "../components/cabin.tsx";
import { RangeSheet } from "../components/dates.tsx";
import { Search } from "../components/dispatch.tsx";
import { dayLabel, rangeLabel } from "../core/dates.ts";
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
  const subject = diesel
    ? "asset"
    : mode.kind === "expense"
      ? "category"
      : mode.kind === "handover"
        ? "recipient"
        : "party";
  return (
    <View className="flex-1 bg-background">
      <View className="bg-card px-4 pt-3">
        <View className="flex-row items-center gap-2">
          <Text accessibilityRole="header" className="flex-1 font-strong text-2xl text-foreground">
            {t(diesel ? "mobile.diesel.logTitle" : "cabin.page.cash")}
          </Text>
          <Button
            testID={diesel ? "cabin-add-diesel" : "cabin-add-cash"}
            title={t("register.add")}
            icon="plus"
            onPress={add}
          />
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
        <Pressable
          accessibilityRole="button"
          onPress={() => setDates(true)}
          className="min-h-14 flex-row items-center gap-3 rounded-xl border border-border bg-card px-4"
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
          {money && (!diesel || hasAmount) && (
            <Text className="font-strong text-xl text-foreground">{formatPaise(amount)}</Text>
          )}
        </View>
      </View>
      <View className="mx-4 mb-3 flex-1 overflow-hidden rounded-2xl border border-border bg-card">
        <View className="min-h-11 flex-row items-center border-b border-border bg-muted px-3">
          <Text className="flex-1 font-strong text-sm text-muted-foreground">{t(`register.${subject}`)}</Text>
          {diesel && (
            <Text className="w-16 text-right font-strong text-sm text-muted-foreground">
              {t("cabin.diesel.litres")}
            </Text>
          )}
          {money && (
            <Text className="w-24 text-right font-strong text-sm text-muted-foreground">
              {t("common.amount")}
            </Text>
          )}
        </View>
        <FlatList
          key={active + from + to + search}
          data={visible}
          keyExtractor={(e) => e.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View className="items-center gap-3 p-6">
              <Icon name={query ? "search" : "inbox"} size={30} tone="muted-foreground" />
              <Text className="text-center font-sans text-base text-muted-foreground">
                {t(query ? "common.noResults" : "register.empty")}
              </Text>
            </View>
          }
          renderItem={({ item: r, index }) => (
            <View>
              {r.date !== visible[index - 1]?.date && (
                <Text className="bg-primary-soft px-3 py-1.5 font-strong text-sm text-accent-foreground">
                  {dayLabel(r.date, today, t)}
                </Text>
              )}
              <View className="min-h-16 flex-row items-center border-b border-border px-3 py-2">
                <View className="flex-1">
                  <Text className="w-full font-strong text-base text-foreground">{r.title}</Text>
                  <Text className="font-sans text-sm text-muted-foreground">
                    {[r.at && Number.isFinite(Date.parse(r.at)) ? formatISTTime(r.at, lang) : "", r.detail]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
                {diesel && (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    className={`w-16 text-right font-strong text-base text-foreground ${r.cancelled ? "line-through" : ""}`}
                  >
                    {formatQuantity(r.litres ?? 0)}
                  </Text>
                )}
                {money && (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    className={`w-24 text-right font-strong text-base text-foreground ${r.cancelled ? "line-through" : ""}`}
                  >
                    {r.amount === null ? "—" : formatPaise(r.amount)}
                  </Text>
                )}
              </View>
            </View>
          )}
        />
      </View>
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
