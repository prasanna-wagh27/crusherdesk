import { formatIST, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, can, canEditCustomer, formatReg } from "@crusherdesk/shared";
import { readLocalRow } from "@crusherdesk/sync";
import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Linking, StyleSheet, View } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
import { shareCustomerPdf } from "../adapters/platform.android.ts";
import { PickerSheet } from "../components/app.tsx";
import {
  FilterPillBar,
  IconButton,
  KpiSplit,
  LedgerEntry,
  ListSection,
  type MenuItem,
  MenuList,
  MoneyActions,
  modeTag,
  PartyCard,
  PartyRow,
  PhotoTile,
  SettingsGroup,
  Tag,
  type TagData,
  TripListItem,
} from "../components/blocks.tsx";
import {
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  type IconName,
  Loading,
  Money,
  palette,
  type T,
  withFigures,
} from "../components/cabin.tsx";
import { Tabs } from "../components/controls.tsx";
import { RangeField, RangeSheet } from "../components/dates.tsx";
import { Search, Trend, Volume } from "../components/dispatch.tsx";
import {
  Badge,
  Choices,
  FormField,
  IconTile,
  kit,
  Notice,
  type NoticeTone,
  Page,
  Row,
  Section,
  Segmented,
} from "../components/kit.tsx";
import {
  activity,
  dispatches,
  entryValue,
  hasPricing,
  phoneNumber,
  showFinancialCards,
} from "../core/activity.ts";
import { tagTone, tripMoney } from "../core/cabin-ui.ts";
import { byDate, dayLabel, rangeLabel } from "../core/dates.ts";
import type { Engine, EngineState } from "../core/engine.ts";
import {
  cabinEditItems,
  canBinTrip,
  canEndTrip,
  canReadBalances,
  customerPdf,
  customerTab,
  endedTrip,
  endTrip,
  findUnsigned,
  type lookupUnsigned,
  matchesLedgerTab,
  netToday,
  operationMessage,
  ownerDashboard,
  ownerSections,
  plantOperators,
  resetOperator,
  soldQuantities,
  statementRange,
  tripCounts,
  tripList,
  tripStatus,
  tripsInRange,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import type { Plant, Receipt } from "../core/trip.ts";
import { CustomerEditor, RateEditor } from "./masters.tsx";
import { TripBinSheet, TripEditSheet } from "./trip-change.tsx";

const CANCEL_REASONS = ["cancelled_load", "duplicate_entry", "wrong_vehicle", "wrong_party"] as const;

export type EntryProps = Props & { photos: boolean; onSaved: (message: string, boulderId?: string) => void };
interface Props {
  t: T;
  session: CabinSession;
  plant: Plant;
  engine: Engine;
}

export function useOperation(t: T) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: NoticeTone }>({ text: "", tone: "success" });
  const setFeedback = (text: string, tone: NoticeTone = "success") => setMessage({ text, tone });
  function run(action: () => void | Promise<void>) {
    if (running.current) return;
    running.current = true;
    setFeedback("");
    setBusy(true);
    void Promise.resolve()
      .then(action)
      .catch((error: unknown) => setFeedback(t(operationMessage(error)), "danger"))
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }
  const notice = <Notice text={message.text} tone={message.tone} />;
  return { busy, feedback: message.text, notice, setFeedback, run };
}

/** "Add photo" / "Retake" with a tick once a photo is taken. */
export function PhotoButton({
  t,
  photo,
  disabled,
  onPress,
}: {
  t: T;
  photo: string | undefined;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <PhotoTile
      done={!!photo}
      title={photo ? `${t("trip.photoAdded")} · ${t("trip.retake")}` : t("trip.addPhoto")}
      disabled={disabled}
      onPress={onPress}
    />
  );
}

export function TodayScreen({
  t,
  session,
  plant,
  engine,
  onPrint,
  printing,
  printer,
  revision,
  focus,
}: Props & {
  onPrint: (r: Receipt) => void;
  printing: boolean;
  printer: boolean;
  revision: EngineState;
  /** A trip opened from Home: its day's tab, with the trip open. */
  focus?: string;
}) {
  const today = businessDateIST(new Date());
  const [range, setRange] = useState(() => {
    const date = focus ? String(readLocalRow(session.db, "trips", focus)?.businessDate ?? "") : "";
    return !date || date === today ? "today" : date === addDays(today, -1) ? "yesterday" : "week";
  });
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | undefined>(focus);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [filterNames, setFilterNames] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<string>();
  const [limit, setLimit] = useState(40);
  const from = addDays(today, range === "week" ? -6 : range === "yesterday" ? -1 : 0);
  const to = range === "yesterday" ? from : today;
  const showMoney = !session.me.membership.hideMoney;
  const lang =
    session.me.user.language === "en" || session.me.user.language === "hi" ? session.me.user.language : "mr";
  // biome-ignore lint/correctness/useExhaustiveDependencies: sync and print revisions invalidate local rows.
  const all = useMemo(
    () => tripsInRange(session.db, plant.id, from, to),
    [session.db, plant.id, from, to, revision],
  );
  const { entries, options, totals } = tripList(all, query, filters, printer, showMoney, t, filterNames);
  const [menu, setMenu] = useState<string>();
  const [target, setTarget] = useState<{ id: string; kind: "cancel" | "reject" }>();
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<string>();
  const [binning, setBinning] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  const { live, unprinted } = tripCounts(entries);
  function open(id: string, kind: "cancel" | "reject") {
    setMenu(undefined);
    setReason("");
    setTarget({ id, kind });
  }
  return (
    <Page
      title={t("mobile.cabin.history")}
      subtitle={[
        t("common.trips", { n: live }),
        ...(["brass", "ton", "cft"] as const)
          .filter((unit) => totals[unit] > 0)
          .map((unit) => `${formatQuantity(totals[unit])} ${t(`units.${unit}`)}`),
        showMoney &&
          (totals.complete && live
            ? formatPaise(totals.sales)
            : totals.sales > 0
              ? `${formatPaise(totals.sales)} · ${t("mobile.partial")}`
              : undefined),
        printer && unprinted > 0 && `${t("cabin.notPrinted")} ${unprinted}`,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <Segmented
        value={range}
        // Worded like every other period picker ("7 दिवस", no icons): "मागील 7 दिवस" took two lines.
        options={(["today", "yesterday", "week"] as const).map((id) => ({
          id,
          title: id === "week" ? `7 ${t("mobile.range.days")}` : t(`trips.${id}`),
        }))}
        onChange={(id) => {
          setRange(id);
          setExpanded(undefined);
          setLimit(40);
        }}
      />
      <Search t={t} label={t("trips.search")} value={query} set={setQuery} />
      <FilterPillBar
        pills={Object.entries(options).map(([key, items]) => ({
          id: key,
          title: items.get(filters[key] ?? "") ?? t(`trips.${key}`),
          active: !!filters[key],
          icon: FILTER_ICON[key],
          onPress: () => setPicker(key),
        }))}
        clear={{
          id: "clear",
          title: t("trips.clear"),
          active: !!query || Object.values(filters).some(Boolean),
          onPress: () => {
            setQuery("");
            setFilters({});
          },
        }}
      />
      <PickerSheet
        open={!!picker}
        title={picker ? t(`trips.${picker}`) : ""}
        searchPlaceholder={t("common.search")}
        options={[["", t("common.all")] as const, ...(options[picker ?? ""] ?? [])].map(([id, title]) => ({
          id,
          title,
        }))}
        current={picker ? (filters[picker] ?? "") : undefined}
        searchable={(options[picker ?? ""]?.size ?? 0) > 8}
        emptyText={t("trips.empty")}
        onClose={() => setPicker(undefined)}
        onChoose={(id) => {
          if (!picker) return;
          const title = id ? (options[picker]?.get(id) ?? "") : t("common.all");
          setFilterNames({ ...filterNames, [picker]: title });
          setFilters({ ...filters, [picker]: id });
          setExpanded(undefined);
          setLimit(40);
          setPicker(undefined);
        }}
      />
      {entries.length === 0 && (
        <Section>
          <CabinText style={kit.muted}>{t("trips.empty")}</CabinText>
        </Section>
      )}
      {byDate(entries.slice(0, limit), (e) => String(e.row.businessDate ?? "")).map((group) => (
        <View key={group.date || "unknown"} className="-mx-4">
          <ListSection
            flush
            accent
            {...(group.date
              ? { title: dayLabel(group.date, today, t), right: dayTotal(group.rows, showMoney, t) }
              : {})}
          >
            {group.rows.map(({ id, row, receipt, mismatch }) => {
              const ref = row.challanNo ?? receipt?.slip.challanNo;
              const status = tripStatus(row.status, printer);
              const when = String(row.deviceAt ?? receipt?.slip.deviceAt ?? "");
              const time = Number.isFinite(Date.parse(when))
                ? formatIST(when, lang, { hour: "numeric", minute: "2-digit" })
                : "";
              const amount = entryValue(row, receipt);
              const mode = amount === null ? null : (row.payMode ?? receipt?.slip.payMode);
              const openRow = expanded === id;
              const items = (receipt?.slip.items ?? []).map((item) =>
                [item.materialName, `${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}`].join(
                  " · ",
                ),
              );
              const paidNow = Number(row.paidNowPaise ?? receipt?.slip.paidNowPaise ?? 0);
              const ended = endedTrip(row.status);
              const money = tripMoney(amount, showMoney, ended);
              // A slip printed before a quantity change uploads would show the old figures, so it waits, and says why.
              const editWaiting =
                printer &&
                openRow &&
                !ended &&
                session.db.one(
                  "SELECT op_id FROM outbox WHERE entity = 'trips' AND entity_id = ? AND json_type(payload, '$.cabin_edit') IS NOT NULL",
                  id,
                ) !== undefined;
              const canPrint = printer && Boolean(receipt?.slip.challanNo && !ended && !editWaiting);
              const tags: TagData[] = [];
              if (showMoney && typeof mode === "string" && !ended) tags.push(modeTag(mode, t));
              if (money.kind === "noRate")
                tags.push({ title: t("trips.noRate"), tone: "muted", icon: "tag" });
              if (ended || openRow || (printer && !mode))
                tags.push({ title: t(status.key), tone: tagTone(status.tone) });
              const due =
                showMoney && mode === "partial" && money.kind === "amount" && paidNow < money.paise
                  ? `${t("challan.balanceDue")} ${formatPaise(money.paise - paidNow)}`
                  : undefined;
              return (
                <TripListItem
                  key={id}
                  title={String(
                    row.partyName ??
                      receipt?.slip.partyName ??
                      (formatReg(String(row.vehicleReg ?? "")) || "—"),
                  )}
                  time={time}
                  material={items.join(" · ")}
                  vehicle={
                    formatReg(String(row.vehicleReg ?? receipt?.slip.vehicleReg ?? "")) ||
                    t("challan.customerVehicle")
                  }
                  {...(due ? { balance: due } : {})}
                  amount={
                    money.kind === "amount"
                      ? formatPaise(money.paise)
                      : money.kind === "noRate"
                        ? null
                        : undefined
                  }
                  {...(showMoney && mode === "credit" ? { tone: "warning" as const } : {})}
                  attention={(showMoney && mode === "credit") || money.kind === "noRate"}
                  tags={tags}
                  ended={ended}
                  expanded={openRow}
                  onPress={() => setExpanded(openRow ? undefined : id)}
                >
                  {openRow && !!ref && (
                    <CabinText style={{ fontSize: 12.5, color: palette.subtle }}>
                      {withFigures(String(ref), 12.5)}
                    </CabinText>
                  )}
                  {openRow &&
                    showMoney &&
                    receipt?.slip.items.map((item, i) => (
                      <Row
                        first
                        key={JSON.stringify([
                          item.materialName,
                          item.unit,
                          item.qtyMilli,
                          Array.isArray(receipt.payload.items) ? receipt.payload.items[i]?.id : undefined,
                        ])}
                        title={item.materialName}
                        detail={`${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}`}
                        right={
                          item.ratePaise ? (
                            <CabinText strong>
                              {[formatPaise(item.ratePaise), t(`units.${item.unit}`)].join(" / ")}
                            </CabinText>
                          ) : (
                            <Tag title={t("trips.noRate")} tone="muted" />
                          )
                        }
                      />
                    ))}
                  {mismatch && <Notice flat tone="warning" text={t("cabin.ocrMismatch")} />}
                  {printer && editWaiting && receipt && (
                    <Notice flat tone="secondary" text={t("cabin.printAfterEdit")} />
                  )}
                  {openRow && (canPrint || canEndTrip(session, row) || canBinTrip(session, row)) && (
                    <View style={kit.pair}>
                      {canPrint && receipt && (
                        <CabinButton
                          tone="secondary"
                          icon="printer"
                          disabled={printing}
                          title={t(receipt.status === "entered" ? "cabin.print" : "cabin.reprint")}
                          onPress={() => onPrint(receipt)}
                          style={kit.grow}
                        />
                      )}
                      {(canEndTrip(session, row) || canBinTrip(session, row)) && (
                        <CabinButton
                          title={`⋯ ${t("nav.more")}`}
                          label={`${t("nav.more")} ${typeof ref === "string" ? ref : ""}`}
                          onPress={() => setMenu(id)}
                          style={canPrint ? styles.more : kit.grow}
                        />
                      )}
                    </View>
                  )}
                </TripListItem>
              );
            })}
          </ListSection>
        </View>
      ))}
      {entries.length > limit && <CabinButton title={t("nav.more")} onPress={() => setLimit(limit + 40)} />}
      {menu && (
        <TripMenu
          t={t}
          session={session}
          id={menu}
          rejectedLoads={!!plant.rejectedLoadTracking}
          onClose={() => setMenu(undefined)}
          onEdit={() => {
            setEditing(menu);
            setMenu(undefined);
          }}
          onEnd={(kind) => open(menu, kind)}
          onBin={() => {
            setBinning(menu);
            setMenu(undefined);
          }}
        />
      )}
      {editing && (
        <TripEditSheet
          t={t}
          session={session}
          id={editing}
          plantId={plant.id}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            engine.update();
            void engine.tick();
          }}
        />
      )}
      {binning && (
        <TripBinSheet
          t={t}
          session={session}
          id={binning}
          onClose={() => setBinning(undefined)}
          onBinned={() => {
            setBinning(undefined);
            setExpanded(undefined);
            engine.update();
            void engine.tick();
          }}
        />
      )}
      {target && (
        <CabinSheet
          t={t}
          title={t(target.kind === "cancel" ? "cabin.cancelTrip" : "cabin.returnLoad")}
          onClose={() => {
            if (!busy) setTarget(undefined);
          }}
        >
          {target.kind === "cancel" && (
            // Tap a common reason to fill the box; it stays editable.
            <Choices
              t={t}
              options={CANCEL_REASONS.map((id) => ({ id, title: t(`tripChange.reason.${id}`) }))}
              value={CANCEL_REASONS.find((id) => t(`tripChange.reason.${id}`) === reason)}
              onChange={(id) => setReason(t(`tripChange.reason.${id}`))}
            />
          )}
          <FormField label={t("cabin.reason")} value={reason} set={setReason} />
          {notice}
          <CabinButton
            tone="danger"
            // Says what it does ("ट्रिप रद्द करा"), not a bare "पक्के करा".
            title={t(target.kind === "cancel" ? "cabin.cancelTrip" : "cabin.returnLoad")}
            disabled={busy || !reason.trim()}
            onPress={() =>
              run(async () => {
                await endTrip(session, target.id, target.kind, reason);
                setTarget(undefined);
                engine.update();
                void engine.tick();
              })
            }
          />
        </CabinSheet>
      )}
    </Page>
  );
}

const FILTER_ICON: Record<string, IconName> = {
  customer: "user",
  material: "package",
  payment: "wallet",
  status: "check-circle",
};

/** The trip's ⋯ menu: Edit, Cancel, Return load (live trips) and Move to Bin (red, last). */
function TripMenu({
  t,
  session,
  id,
  rejectedLoads,
  onClose,
  onEdit,
  onEnd,
  onBin,
}: {
  t: T;
  session: Props["session"];
  id: string;
  rejectedLoads: boolean;
  onClose: () => void;
  onEdit: () => void;
  onEnd: (kind: "cancel" | "reject") => void;
  onBin: () => void;
}) {
  const row = readLocalRow(session.db, "trips", id);
  const live = !!row && canEndTrip(session, row);
  const lang =
    session.me.user.language === "en" || session.me.user.language === "hi" ? session.me.user.language : "mr";
  const items: MenuItem[] = [];
  if (live && cabinEditItems(session.db, id).length > 0)
    items.push({ id: "edit", title: t("web.work.edit"), icon: "edit-2", onPress: onEdit });
  if (live)
    items.push({
      id: "cancel",
      title: t("cabin.cancelTrip"),
      icon: "x-circle",
      onPress: () => onEnd("cancel"),
    });
  if (live && rejectedLoads)
    items.push({
      id: "reject",
      title: t("cabin.returnLoad"),
      icon: "rotate-ccw",
      onPress: () => onEnd("reject"),
    });
  if (row && canBinTrip(session, row))
    items.push({
      id: "bin",
      title: t("tripChange.binConfirm"),
      icon: "trash-2",
      danger: true,
      onPress: onBin,
    });
  const when = String(row?.deviceAt ?? "");
  return (
    <CabinSheet t={t} title={t("nav.more")} onClose={onClose}>
      <MenuList
        header={{
          name: String(row?.partyName ?? (formatReg(String(row?.vehicleReg ?? "")) || "—")),
          detail: [
            row?.challanNo ? String(row.challanNo) : "",
            Number.isFinite(Date.parse(when))
              ? formatIST(when, lang, { hour: "numeric", minute: "2-digit" })
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
        }}
        items={items}
      />
    </CabinSheet>
  );
}

export function SignScreen({ t, session, engine, photos }: Omit<Props, "plant"> & { photos: boolean }) {
  const [number, setNumber] = useState("");
  const [trip, setTrip] = useState<Awaited<ReturnType<typeof lookupUnsigned>>>();
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const [job, setJob] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  const canSign = session.me.membership.plantIds.some((id) => can(session.me.membership, "trip.sign", id));
  const state = job ? engine.mediaState(job) : undefined;
  const vehicle = trip
    ? [
        trip.vehicle_reg ? formatReg(trip.vehicle_reg) : t("challan.customerVehicle"),
        trip.party_name,
        trip.business_date,
      ].join(" · ")
    : "";
  return (
    <Page title={t("cabin.page.sign")}>
      {!canSign ? (
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      ) : (
        <>
          <Section>
            <FormField
              testID="cabin-challan-lookup"
              label={t("cabin.lookupNumber")}
              value={number}
              set={(text) => {
                setNumber(text);
                setTrip(undefined);
                setPhoto(undefined);
                setJob(undefined);
              }}
              max={20}
              caps
              big
            />
            <CabinButton
              title={t("cabin.findSlip")}
              disabled={busy || !number.trim()}
              onPress={() =>
                run(async () => {
                  setTrip(await findUnsigned(session, number));
                  setPhoto(undefined);
                  setJob(undefined);
                })
              }
            />
          </Section>
          {trip && (
            <Section title={trip.challan_no ?? undefined} hint={vehicle}>
              {trip.items.map((item) => (
                <Row
                  key={JSON.stringify(item)}
                  title={String(item.material_name)}
                  right={
                    <CabinText strong>
                      {[formatQuantity(item.qty_milli), t(`units.${item.unit}`)].join(" ")}
                    </CabinText>
                  }
                />
              ))}
              {!job && (
                <>
                  <PhotoButton
                    t={t}
                    photo={photo}
                    disabled={!photos || busy}
                    onPress={() => setCamera(true)}
                  />
                  <CabinButton
                    tone="primary"
                    height={60}
                    testID="cabin-sign-challan"
                    title={t("cabin.page.sign")}
                    disabled={busy}
                    onPress={() =>
                      run(async () => {
                        setJob(await engine.sign(trip, photo));
                      })
                    }
                  />
                </>
              )}
              {job && (
                <Notice
                  tone={state === "done" ? "success" : state === "failed" ? "danger" : "warning"}
                  text={t(
                    state === "done"
                      ? "cabin.slipSigned"
                      : state === "failed"
                        ? "cabin.operationFailed"
                        : "cabin.sendPending",
                  )}
                />
              )}
            </Section>
          )}
        </>
      )}
      {notice}
      {camera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setCamera(false)}
          result={setPhoto}
        />
      )}
    </Page>
  );
}

/** The right side of a day's orange strip: the day's sale (when money is shown) and its trip count. */
function dayTotal(
  rows: { row: Record<string, unknown>; receipt: Receipt | null }[],
  showMoney: boolean,
  t: T,
): string {
  const live = rows.filter((e) => !endedTrip(e.row.status));
  const paise = live.reduce((sum, e) => sum + (entryValue(e.row, e.receipt) ?? 0), 0);
  const count = t("common.trips", { n: live.length });
  return showMoney && paise > 0 ? `${formatPaise(paise)} · ${count}` : count;
}

/** The customer card's two facts: the last trip in the range and the range's trips with their quantity. */
function partyFacts(
  summary: ReturnType<typeof activity>,
  id: string,
  from: string,
  to: string,
  today: string,
  t: T,
): { label: string; value: string }[] {
  const ids = summary.customers.get(id);
  if (!ids?.size) return [];
  const last = [...ids]
    .map((trip) => summary.trips.get(trip)?.rows[0]?.date ?? "")
    .sort()
    .at(-1);
  const qty = Array.from(
    summary.customerQty.get(id) ?? [],
    ([unit, n]) => `${formatQuantity(n)} ${t(`units.${unit}`)}`,
  );
  return [
    ...(last ? [{ label: t("Last trip"), value: dayLabel(last, today, t) }] : []),
    { label: rangeLabel(from, to, t), value: [t("common.trips", { n: ids.size }), ...qty].join(" · ") },
  ];
}

export type QuickAction =
  | "today"
  | "trip"
  | "royalty"
  | "diesel"
  | "expense"
  | "in"
  | "out"
  | "handover"
  | "customers";

export function OwnerScreen({
  t,
  session,
  plant,
  unlocked,
  recent,
  revision,
  open,
  openTrip,
  openCustomer,
}: Props & {
  recent: ReturnType<typeof tripsInRange>;
  revision: EngineState;
  unlocked: () => boolean;
  open: (action: QuickAction) => void;
  openTrip: (id: string) => void;
  openCustomer: (id: string) => void;
}) {
  const [selectedPlant, setPlant] = useState(plant.id);
  const actor = session.me.membership;
  const date = businessDateIST(new Date());
  // biome-ignore lint/correctness/useExhaustiveDependencies: sync revisions invalidate the on-device snapshot.
  const stats = useMemo(() => {
    const ids = selectedPlant === "all" ? actor.plantIds : [selectedPlant];
    const rows = dispatches(session.db, ids, addDays(date, -6), date);
    return {
      week: activity(rows, date),
      today: activity(
        rows.filter((r) => r.date === date),
        date,
      ),
      priced: hasPricing(session.db, ids, date),
    };
  }, [session.db, actor.plantIds, selectedPlant, date, revision]);
  type Data = Awaited<ReturnType<typeof ownerDashboard>>;
  const [data, setData] = useState<Data>();
  const { busy, notice, run } = useOperation(t);
  const loader = useRef((_plant: string) => {});
  loader.current = (id) =>
    run(async () => {
      const next = await ownerDashboard(session, id, unlocked);
      setData(next);
    });
  // Load again whenever another plant (or all plants) is chosen.
  useEffect(() => {
    loader.current(selectedPlant);
  }, [selectedPlant]);
  const sections = data ? ownerSections(data) : undefined;
  const d = data?.dashboard;
  const sold = soldQuantities(d ?? { qty_brass_milli: 0 });
  const showFinance = showFinancialCards(actor.hideMoney, stats.priced, stats.today, d?.sales_paise);
  const lowRoyalty = !!d?.alerts.some((alert) => alert.type === "low_royalty");
  const lowStock = !!d?.alerts.some((alert) => alert.type === "low_stock");
  const plants = [{ id: "all", name: t("plant.all") }, ...session.me.plants];
  // जमा, खर्च and डिझेल with today's figures; अदा and सुपूर्द live on the cash page, boulder intake under अधिक.
  const shortcuts = (
    <MoneyActions
      {...(!actor.hideMoney && can(actor, "payment.in.create", plant.id)
        ? {
            cashIn: {
              title: t("register.in"),
              testID: "cabin-quick-in",
              onPress: () => open("in"),
              ...(d
                ? { sub: `${t("common.today")} ${formatPaise(d.cash_paise + d.upi_paise + d.other_paise)}` }
                : {}),
            },
          }
        : {})}
      {...(can(actor, "expense.create", plant.id)
        ? {
            expense: {
              title: t("cabin.cash.expense"),
              testID: "cabin-quick-expense",
              onPress: () => open("expense"),
              ...(d && !actor.hideMoney
                ? { sub: `${t("common.today")} ${formatPaise(d.expenses_paise)}` }
                : {}),
            },
          }
        : {})}
      {...(can(actor, "fuel.create", plant.id)
        ? {
            diesel: {
              title: t("cabin.page.diesel"),
              testID: "cabin-quick-diesel",
              onPress: () => open("diesel"),
              ...(d && typeof d.diesel_litres_milli === "number"
                ? { sub: `${t("common.today")} ${formatQuantity(d.diesel_litres_milli)} L` }
                : {}),
            },
          }
        : {})}
    />
  );
  const lang =
    session.me.user.language === "hi" || session.me.user.language === "en" ? session.me.user.language : "mr";
  const placeName = plants.find((p) => p.id === selectedPlant)?.name ?? plant.name;
  const today = formatIST(new Date(), lang, { weekday: "short", day: "numeric", month: "short" });
  const minus = (paise: number) => `− ${formatPaise(paise)}`;
  const money = d
    ? ([
        ["cabin.owner.cashIn", d.cash_paise],
        ["cabin.owner.upiIn", d.upi_paise],
        ["cabin.owner.cheques", d.other_paise],
      ] as const)
    : [];
  return (
    <Page
      title={t("nav.dashboard")}
      subtitle={`${today} · ${placeName}`}
      right={
        <IconButton
          icon="refresh-cw"
          label={t("cabin.refresh")}
          disabled={busy}
          onPress={() => loader.current(selectedPlant)}
        />
      }
    >
      {plants.length > 2 && (
        <Choices
          t={t}
          options={plants.map((p) => ({ id: p.id, title: p.name, disabled: busy && p.id !== selectedPlant }))}
          value={selectedPlant}
          onChange={(id) => {
            if (id === selectedPlant) return;
            setData(undefined);
            setPlant(id);
          }}
        />
      )}
      {!data && busy && <Loading text={t("cabin.working")} />}
      {notice}
      {d && data && (
        <>
          {data.stale && (
            <Notice
              tone="warning"
              text={t("cabin.owner.stale", {
                time: formatIST(new Date(data.stale), lang, { hour: "numeric", minute: "2-digit" }),
              })}
            />
          )}
          {!data.stale && data.missing && <Notice tone="secondary" text={t("cabin.owner.partial")} />}
          {lowRoyalty && <Notice tone="warning" text={t("cabin.lowRoyalty")} />}
          {lowStock && <Notice tone="warning" text={t("cabin.lowStock")} />}
          <KpiSplit
            items={[
              { icon: "truck", label: t("dashboard.tripsToday"), value: d.trips },
              {
                icon: "layers",
                label: t("dashboard.brassSold"),
                value: formatQuantity(sold.brass),
                ...(sold.others.length
                  ? {
                      note: sold.others
                        .map((o) => `${formatQuantity(o.milli)} ${t(`units.${o.unit}`)}`)
                        .join(" · "),
                    }
                  : {}),
              },
            ]}
          />
          {shortcuts}
          <Trend summary={stats.week} t={t} priced={showFinance} language={lang} />
          <Volume summary={stats.today} t={t} />
          {showFinance && (
            <CabinCard style={styles.money}>
              <View style={styles.moneyHead}>
                <CabinText strong style={styles.moneyTitle}>
                  {t("cabin.owner.money")}
                </CabinText>
              </View>
              {money.map(([label, value]) => (
                <View key={label} style={styles.moneyRow}>
                  <CabinText style={kit.grow}>{t(label)}</CabinText>
                  <Money value={formatPaise(value)} size={16} />
                </View>
              ))}
              <View style={styles.moneyRow}>
                <CabinText style={kit.grow}>{t("cabin.cash.expense")}</CabinText>
                <Money value={minus(d.expenses_paise)} size={16} color={palette.red} />
              </View>
              <View style={styles.moneyTotal}>
                <CabinText strong style={kit.grow}>
                  {t("cabin.owner.netToday")}
                </CabinText>
                <Money value={formatPaise(netToday(d))} size={17} />
              </View>
              {/* Cash in hand comes from the cash book (all days, all cash moves), so it stands apart from today's sum. */}
              {data.cash && (
                <View style={styles.moneyRow}>
                  <View style={kit.grow}>
                    <CabinText>{t("dashboard.cashInHand")}</CabinText>
                    <CabinText style={kit.muted}>{t("cabin.owner.cashBookNote")}</CabinText>
                  </View>
                  <Money value={formatPaise(data.cash.cash_in_hand_paise)} size={16} />
                </View>
              )}
            </CabinCard>
          )}
          {data.items.length > 0 && (
            <Section
              title={t("cabin.needsAttention")}
              right={<Badge title={String(data.items.length)} tone="primary" />}
            >
              {data.items.map((item, i) => {
                const reason = ["capacity_edited", "rate_override", "credit_override"].includes(item.code)
                  ? item.code
                  : item.category;
                const key = `cabin.attention.${reason}`;
                const translated = t(key);
                // A trip of this plant from the last 7 days opens in the trips list; others only show.
                const trip =
                  item.entity === "trips" && item.entity_id
                    ? readLocalRow(session.db, "trips", item.entity_id)
                    : undefined;
                const opens =
                  !!trip &&
                  !trip.deletedAt &&
                  trip.plantId === plant.id &&
                  String(trip.businessDate) >= addDays(date, -6);
                return (
                  <Row
                    key={JSON.stringify([item.entity, item.entity_id, item.code, item.at])}
                    first={i === 0}
                    {...(opens && item.entity_id ? { onPress: () => openTrip(item.entity_id!) } : {})}
                    title={translated === key ? t("cabin.needsAttention") : translated}
                    detail={[
                      item.ref ||
                        (item.entity_id && stats.week.trips.get(item.entity_id)?.rows[0]?.ref) ||
                        (item.entity_id ? `#${item.entity_id.slice(-8)}` : null),
                      item.at &&
                        formatIST(item.at, lang, {
                          day: "numeric",
                          month: "short",
                          hour: "numeric",
                          minute: "2-digit",
                        }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                );
              })}
            </Section>
          )}
          {showFinance && sections?.overdue && (
            <Section title={t("dashboard.overdueTitle")} hint={t("dashboard.overdueSub")}>
              {d.top_overdue.map((row, i) => (
                <Row
                  key={row.party_id}
                  first={i === 0}
                  title={row.party_name}
                  onPress={() => openCustomer(row.party_id)}
                  right={
                    // As on the customer list: the amount in red and the days as a danger tag.
                    <View style={styles.owedBox}>
                      <Money value={formatPaise(row.balance_paise)} size={16} color={palette.red} />
                      <Tag tone="danger" title={t("dashboard.overdueDays", { n: row.overdue_days })} />
                    </View>
                  }
                />
              ))}
            </Section>
          )}
        </>
      )}
      {!d && !busy && (
        <>
          {shortcuts}
          <Trend t={t} summary={stats.week} priced={showFinance} language={lang} />
          <Volume t={t} summary={stats.today} />
        </>
      )}
      {selectedPlant === plant.id && recent.length > 0 && (
        <View className="gap-1">
          <ListSection title={t("dashboard.liveTrips")}>
            {recent.slice(0, 5).map(({ id, row, receipt }) => {
              const ended = endedTrip(row.status);
              const money = tripMoney(entryValue(row, receipt), showFinance, ended);
              const mode = row.payMode ?? receipt?.slip.payMode;
              const when = String(row.deviceAt ?? receipt?.slip.deviceAt ?? "");
              const tags: TagData[] = ended
                ? [{ title: t(tripStatus(row.status, false).key), tone: "muted" }]
                : money.kind === "noRate"
                  ? [{ title: t("trips.noRate"), tone: "muted", icon: "tag" }]
                  : showFinance && typeof mode === "string"
                    ? [modeTag(mode, t)]
                    : [];
              return (
                <TripListItem
                  key={id}
                  title={String(row.partyName ?? receipt?.slip.partyName ?? "—")}
                  time={
                    Number.isFinite(Date.parse(when))
                      ? formatIST(when, lang, { hour: "numeric", minute: "2-digit" })
                      : undefined
                  }
                  material={(receipt?.slip.items ?? [])
                    .map((i) => `${i.materialName} · ${formatQuantity(i.qtyMilli)} ${t(`units.${i.unit}`)}`)
                    .join(" · ")}
                  vehicle={row.vehicleReg ? formatReg(String(row.vehicleReg)) : t("challan.customerVehicle")}
                  amount={
                    money.kind === "amount"
                      ? formatPaise(money.paise)
                      : money.kind === "noRate"
                        ? null
                        : undefined
                  }
                  {...(showFinance && mode === "credit" ? { tone: "warning" as const } : {})}
                  attention={(showFinance && mode === "credit") || money.kind === "noRate"}
                  tags={tags}
                  ended={ended}
                />
              );
            })}
          </ListSection>
          <CabinButton ghost title={t("cabin.seeAll")} onPress={() => open("today")} />
        </View>
      )}
    </Page>
  );
}

/**
 * Settings row for owners: lists the plant operators (online) and resets a forgotten password.
 * Moved off the owner Home, where one button per operator crowded the page.
 */
export function OperatorPasswords({
  t,
  session,
  unlocked,
}: {
  t: T;
  session: CabinSession;
  unlocked: () => boolean;
}) {
  type Operator = Awaited<ReturnType<typeof plantOperators>>[number];
  const [operators, setOperators] = useState<Operator[]>();
  const [shown, setShown] = useState(false);
  const [target, setTarget] = useState<Operator>();
  const [password, setPassword] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  return (
    <>
      <SettingsGroup
        items={[
          {
            id: "operators",
            icon: "key",
            title: t("web.admin.resetPassword"),
            open: shown,
            disabled: busy && !shown,
            onPress: () => {
              setShown(!shown);
              if (!shown) run(async () => setOperators(await plantOperators(session, unlocked)));
            },
          },
        ]}
      />
      {shown && (
        <>
          {!target && notice}
          {operators?.length === 0 && <Notice tone="secondary" text={t("common.none")} />}
          {/* The operators as grouped rows (was a lone outlined button per name). Same flow: tap one to reset. */}
          {!!operators?.length && (
            <SettingsGroup
              items={operators.map((o) => ({
                id: o.id,
                icon: "user" as const,
                title: o.name,
                onPress: () => {
                  setTarget(o);
                  setPassword(undefined);
                },
              }))}
            />
          )}
        </>
      )}
      {target && (
        <CabinSheet
          t={t}
          title={t("web.admin.resetPassword")}
          onClose={() => {
            if (!busy) {
              setTarget(undefined);
              setPassword(undefined);
            }
          }}
        >
          <CabinText strong style={styles.detail}>
            {target.name}
          </CabinText>
          {!password && (
            <CabinText className="text-sm text-subtle">{t("mobile.operator.resetHint")}</CabinText>
          )}
          {notice}
          {password ? (
            <View style={styles.readout}>
              <CabinText strong selectable style={styles.amount}>
                {password}
              </CabinText>
            </View>
          ) : (
            <CabinButton
              tone="primary"
              title={t("mobile.operator.reset")}
              disabled={busy}
              onPress={() =>
                run(async () => {
                  setPassword(await resetOperator(session, target, unlocked));
                })
              }
            />
          )}
        </CabinSheet>
      )}
    </>
  );
}

/** The Customers tab: every role can find a customer; statement and trip-list PDFs need `statements`. */
export function CustomerShare({
  t,
  session,
  statements,
  engine,
  plant,
  revision,
  active,
  focus,
}: {
  t: T;
  session: CabinSession;
  /** A customer opened from Home. */
  focus?: string;
  /** Money viewers with export access: date range and the two PDF buttons. */
  statements: boolean;
  engine: Engine;
  plant?: Plant;
  revision: EngineState;
  active: () => boolean;
}) {
  const [search, setSearch] = useState("");
  const [party, setParty] = useState<string | undefined>(focus);
  const [group, setGroup] = useState("common.all");
  const [limit, setLimit] = useState(40);
  const [selectedTab, setTab] = useState<string>();
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [dates, setDates] = useState(false);
  const [editing, setEditing] = useState(false);
  const [contactError, setContactError] = useState(false);
  const [refresh, reload] = useState(0);
  const { busy, notice, setFeedback, run } = useOperation(t);
  const member = session.me.membership;
  const money = canReadBalances(member);
  const rangeError = statementRange(from, to);
  const editCustomer = canEditCustomer(member);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh after local sync.
  const summary = useMemo(
    () =>
      activity(
        rangeError
          ? []
          : dispatches(
              session.db,
              member.plantIds,
              party ? from : addDays(today, -6),
              party ? to : today,
              party,
            ),
        today,
      ),
    [session.db, member.plantIds, party, rangeError, from, to, today, revision],
  );
  const priced =
    money &&
    (hasPricing(session.db, member.plantIds, today, party) ||
      [...summary.trips.values()].some((g) => g.value !== null));
  const api = session.api;
  const [dues, setDues] = useState<Awaited<ReturnType<typeof api.duesAgeing>>>();
  const [ledger, setLedger] = useState<Awaited<ReturnType<typeof api.partyLedger>>>();
  const [failure, setFailure] = useState("");
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    if (!party) return;
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busy) setParty(undefined);
      return true;
    });
    return () => handler.remove();
  }, [party, busy]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry and refresh explicitly reload the report.
  useEffect(() => {
    let live = true;
    setFailure("");
    setLedger(undefined);
    if (!money || !activeRef.current() || (party && rangeError)) return;
    const onError = (error: unknown) => {
      if (live && activeRef.current()) setFailure(operationMessage(error));
    };
    if (party) {
      void api.partyLedger(party, { from, to }).then((result) => {
        if (live && activeRef.current()) setLedger(result);
      }, onError);
    } else {
      setDues(undefined);
      void api.duesAgeing({ as_of: today }).then((result) => {
        if (live && activeRef.current()) setDues(result);
      }, onError);
    }
    return () => {
      live = false;
    };
  }, [api, money, party, from, to, today, rangeError, refresh]);
  const customers = session.db.all<{
    id: string;
    version: number;
    name: string;
    phone: string | null;
    address: string | null;
    creditDays: number | null;
    creditLimit: number | null;
  }>(
    "SELECT id,version,name,phone,address,credit_days AS creditDays,credit_limit_paise AS creditLimit FROM parties WHERE deleted_at IS NULL AND active=1 AND type='customer' ORDER BY name",
  );
  const balances = new Map((money ? dues?.rows : undefined)?.map((r) => [r.party_id, r]));
  const current = customers.find((c) => c.id === party);
  const balance = (id: string) => balances.get(id)?.balance_paise ?? 0;
  const overdue = (id: string) => balances.get(id)?.overdue_days ?? 0;
  const due = customers.filter((c) => balance(c.id) > 0);
  const late = due.filter((c) => overdue(c.id) > 0);
  const available = money && !!dues;
  const showBalances = available && (priced || due.length > 0);
  const visible = customers
    .filter(
      (c) =>
        (!showBalances ||
          group === "common.all" ||
          (group === "Overdue" ? overdue(c.id) > 0 : balance(c.id) > 0)) &&
        [c.name, c.phone, c.address].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => balance(b.id) - balance(a.id));
  const retry = failure ? (
    <>
      <Notice tone="warning" text={t(failure)} />
      <CabinButton title={t("web.retry")} onPress={() => reload(refresh + 1)} />
    </>
  ) : null;
  const editor = editing && (editCustomer || !current) && (
    <CustomerEditor
      t={t}
      session={session}
      engine={engine}
      customer={current}
      close={() => setEditing(false)}
    />
  );
  if (!current)
    return (
      <Page
        key="customers"
        title={t("nav.customers")}
        onRefresh={() => reload(refresh + 1)}
        right={
          <View style={styles.headerActions}>
            <IconButton
              icon="refresh-cw"
              label={t("cabin.refresh")}
              onPress={() => {
                setParty(undefined);
                reload(refresh + 1);
              }}
            />
            <CabinButton
              tone="soft"
              icon="user-plus"
              height={44}
              lines={1}
              title={t("Add customer")}
              onPress={() => setEditing(true)}
            />
          </View>
        }
      >
        {editor}
        {showBalances && (
          <KpiSplit
            items={[
              {
                icon: "users",
                label: t("To collect"),
                value: formatPaise(due.reduce((n, c) => n + balance(c.id), 0)),
                tone: "warning",
                note: t("dashboard.customersOwe", { n: due.length }),
              },
              {
                icon: "clock",
                label: t("Overdue"),
                value: formatPaise(late.reduce((n, c) => n + balance(c.id), 0)),
                ...(late.length ? { tone: "danger" as const } : {}),
                note: t("mobile.customersLate", { n: late.length }),
              },
            ]}
          />
        )}
        {retry}
        {money && !dues && !failure && <Loading text={t("cabin.working")} />}
        {!showBalances && (
          <KpiSplit
            items={[
              { icon: "users", label: t("nav.customers"), value: customers.length },
              { icon: "truck", label: t("trips.week"), value: summary.trips.size },
            ]}
          />
        )}
        <Search t={t} label={t("trip.searchCustomer")} value={search} set={setSearch} />
        {showBalances && (
          <Segmented
            options={["common.all", "Owe money", "Overdue"].map((id, i) => ({
              id,
              title: t(id),
              count: [customers, due, late][i]!.length,
            }))}
            value={group}
            onChange={setGroup}
          />
        )}
        {!visible.length && <Notice text={t("common.noResults")} />}
        <View className="-mx-4">
          <ListSection flush>
            {visible.slice(0, limit).map((c) => {
              const owed = available ? balance(c.id) : 0;
              const late = overdue(c.id);
              return (
                <PartyRow
                  key={c.id}
                  name={c.name}
                  detail={[
                    c.address || c.phone,
                    t("common.trips", { n: summary.customers.get(c.id)?.size ?? 0 }),
                    ...Array.from(
                      summary.customerQty.get(c.id) ?? [],
                      ([unit, qty]) => `${formatQuantity(qty)} ${t(`units.${unit}`)}`,
                    ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {...(owed
                    ? {
                        // The amount alone in Inter; "ॲडव्हान्स" goes in a tag (Inter has no Devanagari).
                        amount: formatPaise(Math.abs(owed)),
                        tone: owed < 0 ? "success" : late > 0 ? "danger" : "warning",
                      }
                    : {})}
                  {...(owed < 0
                    ? { tag: { title: t("{amount} advance", { amount: "" }).trim(), tone: "success" } }
                    : owed > 0 && late > 0
                      ? { tag: { title: t("dashboard.overdueDays", { n: late }), tone: "danger" } }
                      : available && owed === 0
                        ? // Nothing owed either way: a settled tag rather than an empty right side.
                          { tag: { title: t("Settled"), tone: "success" } }
                        : {})}
                  onPress={() => {
                    setParty(c.id);
                    setContactError(false);
                    setTab(undefined);
                    setFeedback("");
                    setFailure("");
                    setLedger(undefined);
                  }}
                />
              );
            })}
          </ListSection>
        </View>
        {visible.length > limit && <CabinButton title={t("nav.more")} onPress={() => setLimit(limit + 40)} />}
      </Page>
    );
  const report = money && ledger?.party.id === current.id && !rangeError ? ledger : undefined;

  const trips = report?.rows.filter((r) => r.source_type === "trip") ?? [];
  const currentBalance =
    report?.to === today ? report.closing_paise : available ? balance(current.id) : undefined;
  const phone = phoneNumber(current.phone ?? "");
  const contact = (url: string) => {
    setContactError(false);
    void Linking.openURL(url).catch(() => setContactError(true));
  };
  const pricedRows = trips.filter((r) => r.debit_paise > 0 || summary.trips.get(r.source_id)?.value === 0);
  const hasLedgerMoney = Boolean(
    pricedRows.length ||
      report?.opening_paise ||
      report?.closing_paise ||
      report?.rows.some((r) => r.credit_paise || r.debit_paise),
  );
  const tab = customerTab(hasLedgerMoney, trips.length, pricedRows.length, selectedTab);
  const rows = report?.rows.filter((r) => matchesLedgerTab(tab, r)).reverse() ?? [];
  const balanceText = (amount: number) => customerBalance(t, amount);
  /** `बाकी ₹62,000` or `ॲडव्हान्स ₹5,000`: the word first, so the amount alone goes to Inter. */
  const balanceLine = (paise: number) =>
    paise < 0
      ? `${t("{amount} advance", { amount: "" }).trim()} ${formatPaise(-paise)}`
      : `${t("challan.balanceDue")} ${formatPaise(paise)}`;
  return (
    <Page
      key={current.id}
      title={t("mobile.cabin.details")}
      back={{ label: t("common.back"), disabled: busy, onPress: () => setParty(undefined) }}
    >
      {editor}
      <PartyCard
        name={current.name}
        detail={[current.phone, current.address].filter(Boolean).join(" · ")}
        facts={partyFacts(summary, current.id, from, to, today, t)}
        edit={
          editCustomer && phone ? { label: t("common.edit"), onPress: () => setEditing(true) } : undefined
        }
        balance={
          currentBalance !== undefined &&
          (currentBalance !== 0 || hasLedgerMoney || (priced && !!current.creditLimit))
            ? {
                // A negative balance is money the customer paid ahead: "ॲडव्हान्स", in green.
                label:
                  currentBalance < 0 ? t("{amount} advance", { amount: "" }).trim() : t("challan.balanceDue"),
                amount: formatPaise(Math.abs(currentBalance)),
                tone: currentBalance <= 0 ? "success" : overdue(current.id) > 0 ? "danger" : "warning",
                ...(currentBalance > 0 && overdue(current.id) > 0
                  ? { badge: t("dashboard.overdueDays", { n: overdue(current.id) }) }
                  : {}),
                hint: [
                  current.creditDays != null ? t("{n}-day credit", { n: current.creditDays }) : "",
                  priced && current.creditLimit
                    ? `${t("Credit limit")} ${formatPaise(current.creditLimit)}`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · "),
              }
            : undefined
        }
      >
        {phone ? (
          <>
            <CabinButton
              tone="primary"
              icon="phone"
              title={t("mobile.call")}
              lines={1}
              height={48}
              style={kit.grow}
              onPress={() => contact(`tel:${phone}`)}
            />
            <CabinButton
              tone="soft"
              icon="whatsapp"
              title="WhatsApp"
              lines={1}
              height={48}
              style={kit.grow}
              onPress={() => contact(`https://wa.me/${phone.slice(1)}`)}
            />
          </>
        ) : (
          editCustomer && (
            <CabinButton
              tone="soft"
              icon="phone"
              title={t("mobile.addPhone")}
              style={kit.grow}
              onPress={() => setEditing(true)}
            />
          )
        )}
      </PartyCard>
      {contactError && <Notice tone="warning" text={t("cabin.operationFailed")} />}
      {plant && <RateEditor session={session} engine={engine} plant={plant} t={t} customer={current} />}
      <RangeField
        t={t}
        today={today}
        from={from}
        to={to}
        disabled={busy}
        onPress={() => setDates(true)}
        pick={(f, e) => {
          setFrom(f);
          setTo(e);
        }}
      />
      {dates && (
        <RangeSheet
          t={t}
          today={today}
          from={from}
          to={to}
          close={() => setDates(false)}
          pick={(f, e) => {
            setFrom(f);
            setTo(e);
            setDates(false);
          }}
        />
      )}
      {rangeError && <Notice tone="danger" text={t(rangeError)} />}

      {!rangeError && <Volume customer t={t} summary={summary} />}
      {!money &&
        !rangeError &&
        byDate([...summary.trips.entries()], ([, g]) => g.rows[0]?.date ?? "").map((group) => (
          <View key={group.date} className="-mx-4">
            <ListSection
              flush
              title={group.date ? dayLabel(group.date, today, t) : "—"}
              right={t("common.trips", { n: group.rows.length })}
            >
              {group.rows.map(([id, g]) => (
                <LedgerEntry
                  key={id}
                  icon={{ name: "truck", tone: "brand" }}
                  title={g.rows[0]?.vehicle || "—"}
                  detail={g.rows
                    .map((l) => `${l.material} · ${formatQuantity(l.qty)} ${t(`units.${l.unit}`)}`)
                    .join(" · ")}
                  time={g.rows[0]?.ref}
                />
              ))}
            </ListSection>
          </View>
        ))}
      {money && (
        <>
          {retry}
          {!failure && !rangeError && !report && <Loading text={t("cabin.working")} />}
          {report && (
            <>
              <Section>
                <Row
                  first
                  left={<IconTile icon="truck" tone="brand" size={40} />}
                  title={t("common.trips", { n: trips.length })}
                  // The range is on the period picker above; only say when the total is partial.
                  {...(pricedRows.length && pricedRows.length < trips.length
                    ? { detail: t("mobile.partial") }
                    : {})}
                  right={
                    pricedRows.length ? (
                      <Money
                        value={formatPaise(pricedRows.reduce((n, r) => n + r.debit_paise, 0))}
                        size={18}
                      />
                    ) : undefined
                  }
                />
              </Section>
              {/* Underlined tabs, edge to edge: a second grey track read as another period picker. */}
              {hasLedgerMoney ? (
                <View className="-mx-4">
                  <Tabs
                    tabs={["Statement", "nav.trips", "web.entity.payments", "cabin.credits"].map((id) => ({
                      id,
                      title: t(id),
                    }))}
                    value={tab}
                    onChange={setTab}
                  />
                </View>
              ) : null}
              {tab === "Statement" && hasLedgerMoney && (
                <BalanceLine label={t("Closing balance")} text={balanceText(report.closing_paise)} />
              )}
              {!rows.length && <Notice text={t("web.ledger.noEntries")} />}
              {byDate(rows, (r) => r.business_date).map((group) => {
                const dayTrips = group.rows.filter((r) => r.source_type === "trip");
                return (
                  <View key={group.date} className="-mx-4">
                    <ListSection
                      flush
                      title={dayLabel(group.date, today, t)}
                      {...(dayTrips.length ? { right: t("common.trips", { n: dayTrips.length }) } : {})}
                    >
                      {group.rows.map((r) => {
                        const trip = summary.trips.get(r.source_id);
                        const isTrip = r.source_type === "trip";
                        const paid = r.credit_paise > 0;
                        const plate = isTrip ? trip?.rows[0]?.vehicle : undefined;
                        const noMoney = isTrip && !r.debit_paise && !r.credit_paise && trip?.value !== 0;
                        return (
                          <LedgerEntry
                            key={r.source_type + r.source_id}
                            icon={
                              isTrip
                                ? { name: "truck", tone: "brand" }
                                : paid
                                  ? { name: "arrow-down-left", tone: "green" }
                                  : { name: "file-text", tone: "blue" }
                            }
                            title={plate || r.challan_no || t(`web.ledger.source.${r.source_type}`)}
                            detail={[
                              ...(trip?.rows.map(
                                (l) => `${l.material} · ${formatQuantity(l.qty)} ${t(`units.${l.unit}`)}`,
                              ) ?? []),
                              !isTrip && r.method ? t(`payment.${r.method}`) : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            time={plate ? (r.challan_no ?? undefined) : undefined}
                            // No +/−: "− ₹15,000" in green for money received read backwards. Green and
                            // the incoming-arrow tile mark a payment; a trip stays black.
                            amount={noMoney ? undefined : formatPaise(r.credit_paise || r.debit_paise)}
                            tone={paid ? "success" : undefined}
                            balance={
                              tab === "Statement" && hasLedgerMoney ? balanceLine(r.balance_paise) : undefined
                            }
                          />
                        );
                      })}
                    </ListSection>
                  </View>
                );
              })}
              {tab === "Statement" && hasLedgerMoney && (
                <BalanceLine label={t("Opening balance")} text={balanceText(report.opening_paise)} />
              )}
            </>
          )}
        </>
      )}
      {statements && (
        <>
          {notice}
          {(["trips", "statement"] as const)
            .filter((kind) => kind === "trips" || hasLedgerMoney)
            .map((kind) => (
              <CabinButton
                key={kind}
                icon="share-2"
                lines={2}
                title={t(kind === "statement" ? "web.ledger.statement" : "web.ledger.tripListPdf")}
                disabled={busy || !!rangeError}
                onPress={() =>
                  run(async () => {
                    const bytes = await customerPdf(
                      session,
                      current.id,
                      from,
                      to,
                      kind,
                      active,
                      (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
                    );
                    if (!active()) return;
                    await shareCustomerPdf(session.device.id, kind, bytes);
                    if (active()) setFeedback(t("cabin.pdfShared"));
                  })
                }
              />
            ))}
        </>
      )}
    </Page>
  );
}

/** The statement's closing or opening balance: a grey label and the amount, on one white line. */
function BalanceLine({ label, text }: { label: string; text: string }) {
  return (
    <Section>
      <Row
        first
        left={<IconTile icon="flag" tone="grey" size={40} />}
        title={label}
        right={
          <CabinText strong style={{ fontSize: 16 }}>
            {withFigures(text, 16)}
          </CabinText>
        }
      />
    </Section>
  );
}

function customerBalance(t: T, paise: number) {
  return paise < 0 ? t("{amount} advance", { amount: formatPaise(-paise) }) : formatPaise(paise);
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: -6 },
  detail: { fontSize: 16 },
  more: { minWidth: 110 },
  readout: {
    minHeight: 72,
    borderRadius: 12,
    backgroundColor: palette.background,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  amount: { fontSize: 34, lineHeight: 42 },
  net: { fontSize: 22, lineHeight: 30 },
  owedBox: { alignItems: "flex-end", gap: 4 },
  money: { overflow: "hidden" },
  moneyHead: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  moneyTitle: { fontSize: 17 },
  moneyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.border,
  },
  moneyTotal: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 16,
    backgroundColor: palette.brandSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.border,
  },
  group: { gap: 8 },
});
