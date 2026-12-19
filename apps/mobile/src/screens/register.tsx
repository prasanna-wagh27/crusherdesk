import { formatISTTime, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, formatReg } from "@crusherdesk/shared";
import { trustedNow } from "@crusherdesk/sync";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { Icon } from "../components/app.tsx";
import { CashEntryRow, ListSection, Panel } from "../components/blocks.tsx";
import {
  CabinButton,
  CabinSheet,
  CabinText,
  type IconName,
  Money,
  palette,
  type T,
} from "../components/cabin.tsx";
import { RangeField, RangeSheet } from "../components/dates.tsx";
import { Search } from "../components/dispatch.tsx";
import { FormField, Notice, Segmented } from "../components/kit.tsx";
import { byDate, dayLabel } from "../core/dates.ts";
import type { Engine } from "../core/engine.ts";
import {
  type CashKind,
  canCancelFuel,
  cancelFuel,
  canRemoveCash,
  cashLog,
  fuelLog,
  removeCash,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import { useOperation } from "./operations.tsx";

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
const TAB_ICON: Record<string, IconName> = {
  in: "arrow-down-left",
  out: "arrow-up-right",
  expense: "file-minus",
  handover: "repeat",
  all: "droplet",
  truck: "truck",
  machine: "tool",
};

export function Register({
  t,
  session,
  plant,
  mode,
  add,
  saved,
  engine,
}: {
  t: T;
  session: CabinSession;
  engine: Engine;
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
  const [opened, setOpened] = useState<Item>();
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
  return (
    <View className="flex-1 bg-background">
      <View className="gap-3 border-b border-border bg-card px-4 pt-3 pb-3.5">
        <View className="flex-row items-center gap-2">
          <CabinText
            strong
            accessibilityRole="header"
            numberOfLines={1}
            style={{ fontSize: 24, lineHeight: 34 }}
            className="shrink grow"
          >
            {t(diesel ? "mobile.diesel.logTitle" : "cabin.page.cash")}
          </CabinText>
          <CabinButton
            testID={diesel ? "cabin-add-diesel" : "cabin-add-cash"}
            tone="primary"
            icon="plus"
            height={44}
            lines={1}
            title={t("register.add")}
            onPress={add}
          />
        </View>
        <Segmented
          options={tabs.map((id) => ({
            id,
            title: t(`register.${id}`),
            // Icons only while they fit: with four tabs "दैनिक खर्च" went to two lines.
            ...(tabs.length <= 3 ? { icon: TAB_ICON[id] ?? "file-minus" } : {}),
            testID: `register-${id}`,
          }))}
          value={active}
          onChange={(id) => {
            setSearch("");
            if (mode.type === "cash") mode.change(id as CashKind);
            else setFilter(id as FuelFilter);
          }}
        />
      </View>
      <FlatList
        className="flex-1"
        contentContainerClassName="gap-4 pb-6"
        key={active + from + to}
        data={byDate(visible, (r) => r.date)}
        keyExtractor={(g) => g.date}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View className="gap-3 px-4 pt-4">
            <RangeField
              t={t}
              today={today}
              from={from}
              to={to}
              onPress={() => setDates(true)}
              pick={(a, b) => range([a, b])}
            />
            <Search
              t={t}
              label={t(diesel ? "register.findFuel" : "register.findCash")}
              value={search}
              set={setSearch}
            />
            {!!saved && <Notice tone="success" text={saved} />}
            <Panel className="flex-row items-center gap-3 px-4 py-3.5">
              <CabinText strong style={{ fontSize: 15.5 }} className="min-w-0 flex-1">
                {t("register.count", { n: live.length })}
              </CabinText>
              <View className="items-end">
                {diesel && <Money value={litres(volume)} size={22} lineHeight={28} />}
                {money && (!diesel || hasAmount) && (
                  <Money
                    value={formatPaise(amount)}
                    size={diesel ? 14 : 22}
                    lineHeight={diesel ? 20 : 28}
                    {...(diesel ? { weight: "SemiBold" as const, color: palette.subtle } : {})}
                  />
                )}
              </View>
            </Panel>
          </View>
        }
        ListEmptyComponent={
          <View className="px-4">
            <Panel className="items-center gap-3 p-6">
              <Icon name={query ? "search" : "inbox"} size={30} tone="muted-foreground" />
              <CabinText className="text-center text-muted-foreground">
                {t(query ? "common.noResults" : "register.empty")}
              </CabinText>
            </Panel>
          </View>
        }
        renderItem={({ item: group }) => {
          const kept = group.rows.filter((r) => !r.cancelled);
          const total = kept.reduce((sum, r) => sum + (r.amount ?? 0), 0);
          return (
            <ListSection
              flush
              accent
              title={dayLabel(group.date, today, t)}
              {...(money && kept.some((r) => r.amount !== null)
                ? { right: formatPaise(total) }
                : diesel
                  ? { right: litres(kept.reduce((sum, r) => sum + (r.litres ?? 0), 0)) }
                  : {})}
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
                  amount={money && r.amount !== null ? formatPaise(r.amount) : undefined}
                  litres={diesel ? litres(r.litres ?? 0) : undefined}
                  {...(r.cancelled ? { struck: true } : {})}
                  onPress={() => setOpened(r)}
                />
              ))}
            </ListSection>
          );
        }}
      />
      {opened && (
        <EntrySheet
          t={t}
          session={session}
          engine={engine}
          item={opened}
          kind={mode.type === "cash" ? mode.kind : undefined}
          money={money}
          when={[
            dayLabel(opened.date, today, t),
            opened.at && Number.isFinite(Date.parse(opened.at)) ? formatISTTime(opened.at, lang) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          close={() => setOpened(undefined)}
        />
      )}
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

/** One entry opened from the list: what was saved, and its cancel (diesel) or Bin (cash) action. */
function EntrySheet({
  t,
  session,
  engine,
  item,
  kind,
  money,
  when,
  close,
}: {
  t: T;
  session: CabinSession;
  engine: Engine;
  item: Item;
  /** Cash tab; undefined for diesel. */
  kind: CashKind | undefined;
  money: boolean;
  when: string;
  close: () => void;
}) {
  const [reason, setReason] = useState("");
  const { busy, notice, run } = useOperation(t);
  const diesel = kind === undefined;
  const allowed = diesel ? canCancelFuel(session, item.id) : canRemoveCash(session, kind, item.id);
  function done() {
    engine.update();
    void engine.tick();
    close();
  }
  return (
    <CabinSheet t={t} title={item.title} onClose={() => !busy && close()}>
      <View className="gap-1">
        {diesel && <Money value={litres(item.litres ?? 0)} size={26} lineHeight={34} />}
        {money && item.amount !== null && (
          <Money
            value={formatPaise(item.amount)}
            size={diesel ? 16 : 26}
            lineHeight={diesel ? 22 : 34}
            {...(diesel ? { color: palette.subtle } : {})}
            {...(item.cancelled ? { strike: true } : {})}
          />
        )}
        <CabinText style={{ fontSize: 14, lineHeight: 20, color: palette.subtle }}>{when}</CabinText>
        {!!item.detail && <CabinText style={{ fontSize: 15, lineHeight: 22 }}>{item.detail}</CabinText>}
      </View>
      {allowed && diesel && (
        <>
          <CabinText style={{ fontSize: 14, lineHeight: 20, color: palette.subtle }}>
            {t("web.diesel.cancelNote")}
          </CabinText>
          <FormField label={t("web.boulder.cancelReason")} value={reason} set={setReason} />
        </>
      )}
      {allowed && !diesel && (
        <CabinText style={{ fontSize: 14, lineHeight: 20, color: palette.subtle }}>
          {t("mobile.cash.removeBody")}
        </CabinText>
      )}
      {notice}
      {allowed && (
        <CabinButton
          tone="danger"
          title={t(diesel ? "web.diesel.cancel" : "tripChange.binConfirm")}
          disabled={busy || (diesel && !reason.trim())}
          onPress={() =>
            run(() => {
              if (diesel) cancelFuel(session, item.id, reason);
              else removeCash(session, kind, item.id);
              done();
            })
          }
        />
      )}
    </CabinSheet>
  );
}
