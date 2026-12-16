import { formatIST, formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { addDays, businessDateIST, can, newId, PAY_METHODS, type PayMethod } from "@crusherdesk/shared";
import { trustedNow } from "@crusherdesk/sync";
import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Linking, Pressable, StyleSheet, View } from "react-native";
import { CabinCamera } from "../adapters/camera.android.tsx";
import { shareCustomerPdf } from "../adapters/platform.android.ts";
import {
  BigNumericPad,
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  Icon,
  Loading,
  palette,
  type T,
} from "../components/cabin.tsx";
import { Filter, Search, Trend, Volume } from "../components/dispatch.tsx";
import {
  ActionGrid,
  Badge,
  Choices,
  FormField,
  kit,
  Notice,
  type NoticeTone,
  Page,
  Row,
  Section,
  Segmented,
  Stat,
  StatGrid,
} from "../components/kit.tsx";
import { SelectField, SelectionSheet } from "../components/selection.tsx";
import {
  activity,
  dispatches,
  entryValue,
  hasPricing,
  phoneNumber,
  showFinancialCards,
} from "../core/activity.ts";
import type { Engine, EngineState } from "../core/engine.ts";
import {
  type BoulderDraft,
  boulderBatch,
  boulderTare,
  cabinEditItems,
  canEndTrip,
  canReadBalances,
  customerPdf,
  customerTab,
  dieselPrefill,
  editCabinTrip,
  endedTrip,
  endTrip,
  expenseCategories,
  type FuelDraft,
  findUnsigned,
  fuelMachinery,
  fuelVehicles,
  isDieselCategory,
  type lookupUnsigned,
  matchesLedgerTab,
  netToday,
  numberKeyboard,
  operationMessage,
  operationParties,
  ownerDashboard,
  ownerSections,
  paymentParties,
  photoRequired,
  plantOperators,
  proofPhoto,
  recentIntake,
  resetOperator,
  saveBoulder,
  saveCash,
  saveFuel,
  savePass,
  soldQuantities,
  statementPresets,
  statementRange,
  todayFuel,
  tripCounts,
  tripList,
  tripStatus,
  tripsInRange,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import { appendDigit, type Plant, type Receipt } from "../core/trip.ts";
import { CustomerEditor, RateEditor } from "./masters.tsx";

type EntryProps = Props & { photos: boolean; onSaved: (message: string, boulderId?: string) => void };
interface Props {
  t: T;
  session: CabinSession;
  plant: Plant;
  engine: Engine;
}

function useOperation(t: T) {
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
function PhotoButton({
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
    <CabinButton
      icon={photo ? "check-circle" : "camera"}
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
}: Props & { onPrint: (r: Receipt) => void; printing: boolean; printer: boolean; revision: EngineState }) {
  const [range, setRange] = useState("today");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string>();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [filterNames, setFilterNames] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<string>();
  const [limit, setLimit] = useState(40);
  const today = businessDateIST(new Date());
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
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const editItems = editing ? cabinEditItems(session.db, editing) : [];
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
        options={["today", "yesterday", "week"].map((id) => ({ id, title: t(`trips.${id}`) }))}
        onChange={(id) => {
          setRange(id);
          setExpanded(undefined);
          setLimit(40);
        }}
      />
      <Search label={t("trips.search")} value={query} set={setQuery} />
      <View style={styles.filters}>
        {Object.entries(options).map(([key, items]) => (
          <Filter
            key={key}
            selected={!!filters[key]}
            title={items.get(filters[key] ?? "") ?? t(`trips.${key}`)}
            onPress={() => setPicker(key)}
          />
        ))}
      </View>
      {picker && (
        <CabinSheet t={t} title={t(`trips.${picker}`)} onClose={() => setPicker(undefined)}>
          {[["", t("common.all")] as const, ...(options[picker] ?? [])].map(([id, title]) => (
            <CabinButton
              key={id}
              selected={id === (filters[picker] ?? "")}
              title={title}
              onPress={() => {
                setFilterNames({ ...filterNames, [picker]: title });
                setFilters({ ...filters, [picker]: id });
                setExpanded(undefined);
                setLimit(40);
                setPicker(undefined);
              }}
            />
          ))}
        </CabinSheet>
      )}
      {(query || Object.values(filters).some(Boolean)) && (
        <CabinButton
          ghost
          title={t("trips.clear")}
          onPress={() => {
            setQuery("");
            setFilters({});
          }}
        />
      )}
      {entries.length === 0 && (
        <Section>
          <CabinText style={kit.muted}>{t("trips.empty")}</CabinText>
        </Section>
      )}
      {entries.length > 0 && (
        <CabinCard style={styles.money}>
          {entries.slice(0, limit).map(({ id, row, receipt, mismatch }, index) => {
            const ref = row.challanNo ?? receipt?.slip.challanNo;
            const status = tripStatus(row.status, printer);
            const when = String(row.deviceAt ?? receipt?.slip.deviceAt ?? "");
            const time = Number.isFinite(Date.parse(when))
              ? formatIST(when, lang, { hour: "numeric", minute: "2-digit" })
              : "";
            const mode = entryValue(row, receipt) === null ? null : (row.payMode ?? receipt?.slip.payMode);
            const amount = entryValue(row, receipt);
            const openRow = expanded === id;
            const items = (receipt?.slip.items ?? []).map((item) =>
              [item.materialName, `${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}`].join(" · "),
            );
            const ended = endedTrip(row.status);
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
            return (
              <View
                key={id}
                style={[
                  styles.trip,
                  index > 0 && styles.divider,
                  openRow && styles.openRow,
                  ended && styles.ended,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: openRow }}
                  onPress={() => setExpanded(openRow ? undefined : id)}
                  style={styles.tripHead}
                >
                  <View style={styles.flex}>
                    <CabinText strong style={styles.detail} numberOfLines={openRow ? undefined : 1}>
                      {String(row.partyName ?? receipt?.slip.partyName ?? row.vehicleReg ?? "—")}
                    </CabinText>
                    <CabinText numberOfLines={openRow ? undefined : 2}>
                      {[row.vehicleReg ?? receipt?.slip.vehicleReg, ...items].filter(Boolean).join(" · ")}
                    </CabinText>
                    <CabinText style={kit.muted}>
                      {[range === "week" && row.businessDate, time, ref ?? t("cabin.numberPending")]
                        .filter(Boolean)
                        .join(" · ")}
                    </CabinText>
                  </View>
                  <View style={styles.owedBox}>
                    {showMoney && amount !== null && <CabinText strong>{formatPaise(amount)}</CabinText>}
                    {showMoney && typeof mode === "string" && !ended && (
                      <Badge title={t(`payment.${mode}`)} tone={mode === "credit" ? "warning" : "success"} />
                    )}
                    {(ended || openRow || (printer && !mode)) && (
                      <Badge title={t(status.key)} tone={status.tone} />
                    )}
                  </View>
                </Pressable>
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
                        ) : undefined
                      }
                    />
                  ))}
                {mismatch && <Notice tone="warning" text={t("cabin.ocrMismatch")} />}
                {printer && editWaiting && receipt && (
                  <Notice tone="secondary" text={t("cabin.printAfterEdit")} />
                )}
                {openRow && (canPrint || canEndTrip(session, row)) && (
                  <View style={kit.pair}>
                    {canPrint && receipt && (
                      <CabinButton
                        tone="secondary"
                        disabled={printing}
                        title={t(receipt.status === "entered" ? "cabin.print" : "cabin.reprint")}
                        onPress={() => onPrint(receipt)}
                        style={kit.grow}
                      />
                    )}
                    {canEndTrip(session, row) && (
                      <CabinButton
                        title={`⋯ ${t("nav.more")}`}
                        label={`${t("nav.more")} ${typeof ref === "string" ? ref : ""}`}
                        onPress={() => setMenu(id)}
                        style={canPrint ? styles.more : kit.grow}
                      />
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </CabinCard>
      )}
      {entries.length > limit && <CabinButton title={t("nav.more")} onPress={() => setLimit(limit + 40)} />}
      {menu && (
        <CabinSheet t={t} title={t("nav.more")} onClose={() => setMenu(undefined)}>
          {cabinEditItems(session.db, menu).length > 0 && (
            <CabinButton
              title={t("web.work.edit")}
              onPress={() => {
                setQuantities({});
                setEditing(menu);
                setMenu(undefined);
              }}
            />
          )}
          <CabinButton title={t("cabin.cancelTrip")} onPress={() => open(menu, "cancel")} />
          {plant.rejectedLoadTracking && (
            <CabinButton title={t("cabin.returnLoad")} onPress={() => open(menu, "reject")} />
          )}
        </CabinSheet>
      )}
      {editing && (
        <CabinSheet t={t} title={t("web.work.edit")} onClose={() => setEditing(undefined)}>
          {editItems.map((line) => (
            <FormField
              key={line.id}
              label={`${line.name} · ${t(`units.${line.unit}`)}`}
              value={quantities[line.id] ?? String(line.quantity / 1000)}
              set={(value) => setQuantities((current) => ({ ...current, [line.id]: value }))}
              keyboard={numberKeyboard(3)}
              big
            />
          ))}
          {notice}
          <CabinButton
            tone="primary"
            title={t("cabin.save")}
            disabled={busy}
            onPress={() =>
              run(() => {
                editCabinTrip(session, editing, quantities);
                setEditing(undefined);
                engine.update();
                void engine.tick();
              })
            }
          />
        </CabinSheet>
      )}
      {target && (
        <CabinSheet
          t={t}
          title={t(target.kind === "cancel" ? "cabin.cancelTrip" : "cabin.returnLoad")}
          onClose={() => {
            if (!busy) setTarget(undefined);
          }}
        >
          <FormField label={t("cabin.reason")} value={reason} set={setReason} />
          {notice}
          <CabinButton
            tone="danger"
            title={t("cabin.confirm")}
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

export function SignScreen({ t, session, engine, photos }: Omit<Props, "plant"> & { photos: boolean }) {
  const [number, setNumber] = useState("");
  const [trip, setTrip] = useState<Awaited<ReturnType<typeof lookupUnsigned>>>();
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const [job, setJob] = useState<string>();
  const { busy, notice, run } = useOperation(t);
  const canSign = session.me.membership.plantIds.some((id) => can(session.me.membership, "trip.sign", id));
  const state = job ? engine.mediaState(job) : undefined;
  const vehicle = trip ? [trip.vehicle_reg, trip.party_name, trip.business_date].join(" · ") : "";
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

export function CashScreen({
  t,
  session,
  plant,
  engine,
  photos,
  entry,
  openDiesel,
  onSaved,
}: EntryProps & {
  entry?: "expense" | "in" | "handover";
  openDiesel?: (prefill: Pick<FuelDraft, "amount" | "payMethod">) => void;
}) {
  const member = session.me.membership;
  const actions = [
    ...(can(member, "expense.create", plant.id) ? ["expense" as const] : []),
    ...(!member.hideMoney && can(member, "transfer.handover", plant.id) ? ["handover" as const] : []),
    ...(!member.hideMoney &&
    ["owner", "partner"].includes(member.role) &&
    can(member, "payment.in.create", plant.id)
      ? ["in" as const]
      : []),
    ...(!member.hideMoney &&
    ["owner", "partner"].includes(member.role) &&
    can(member, "payment.out.create", plant.id)
      ? ["out" as const]
      : []),
  ];
  const [choice, setChoice] = useState<(typeof actions)[number] | undefined>(entry);
  const [selecting, setSelecting] = useState<"type" | "party">();
  const kind = choice && actions.includes(choice) ? choice : actions[0];
  const [amount, setAmount] = useState("");
  const [extra, setExtra] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [party, setParty] = useState("");
  const [partyLabel, setPartyLabel] = useState("");
  const [search, setSearch] = useState("");
  const [camera, setCamera] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const { busy, notice, setFeedback, run } = useOperation(t);
  const categories = kind === "expense" ? expenseCategories(session.db, plant.id) : [];
  const parties =
    kind === "in" || kind === "out" ? paymentParties(session.db, kind, search) : { rows: [], more: 0 };
  const recipients = session.me.plants.find((p) => p.id === plant.id)?.handoverRecipients ?? [];
  const save = () =>
    run(async () => {
      if (!kind) return;
      // "Diesel" is not a plain expense any more: it opens the Diesel Log.
      if (
        kind === "expense" &&
        openDiesel &&
        isDieselCategory(extra) &&
        can(member, "fuel.create", plant.id)
      ) {
        // Carry what was typed: the Diesel Log opens with the amount and method filled in.
        setExtra("");
        openDiesel(dieselPrefill(amount, method));
        return;
      }
      const id = newId();
      const owner = kind === "expense" ? "expense" : "payment";
      const { attachment, dropped } = await proofPhoto(
        kind !== "handover" ? photo : undefined,
        photoRequired(session, plant.id, owner),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: owner, owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveCash(
        session,
        plant.id,
        kind === "expense"
          ? { kind, amount, method, category: extra }
          : kind === "handover"
            ? { kind, amount, note: extra, recipient: party }
            : { kind, amount, method, party },
        new Date(trustedNow(session.db)),
        { id, attachment },
      );
      engine.update();
      void engine.tick();
      onSaved(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
    });
  if (!kind)
    return (
      <Page title={t("cabin.page.cash")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  return (
    <Page
      title={t("cabin.page.cash")}
      footer={
        <>
          {notice}
          <CabinButton
            tone="primary"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !amount}
            onPress={save}
          />
        </>
      }
    >
      {actions.length === 1 && <CabinText strong>{t(`cabin.cash.${kind}`)}</CabinText>}
      {actions.length > 1 && (
        <SelectField
          title={t(`cabin.cash.${kind}`)}
          icon="credit-card"
          onPress={() => setSelecting("type")}
        />
      )}
      {selecting === "type" && (
        <CabinSheet title={t("mobile.cabin.type")} t={t} onClose={() => setSelecting(undefined)}>
          {actions.map((key) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              onPress={() => {
                setSelecting(undefined);
                if (key === kind) return;
                setChoice(key);
                setExtra("");
                setPhoto(undefined);
                setAmount("");
                setParty("");
                setSearch("");
                setFeedback("");
              }}
            >
              <Row
                first={key === actions[0]}
                title={
                  <CabinText strong style={{ color: key === kind ? palette.brand : palette.text }}>
                    {t(`cabin.cash.${key}`)}
                  </CabinText>
                }
                right={key === kind ? <Icon name="check" color={palette.brand} /> : undefined}
              />
            </Pressable>
          ))}
        </CabinSheet>
      )}
      {kind === "expense" && (
        <Section title={t("cabin.expenseCategory")}>
          {categories.length > 0 && (
            <Choices
              t={t}
              options={categories.map((name) => ({ id: name, title: name }))}
              value={categories.find((name) => name.toLowerCase() === extra.trim().toLowerCase()) ?? ""}
              onChange={setExtra}
            />
          )}
          <FormField label={t("cabin.expenseCategory")} value={extra} set={setExtra} max={60} />
          {!!openDiesel && can(member, "fuel.create", plant.id) && (
            <CabinButton
              testID="cabin-expense-diesel"
              icon="droplet"
              title={t("mobile.cabin.fuel")}
              onPress={() => openDiesel(dieselPrefill(amount, method))}
            />
          )}
        </Section>
      )}
      {kind === "handover" && (
        <Section title={t("web.cash.recipient")}>
          <Choices
            t={t}
            options={recipients.map((r) => ({ id: r.id, title: r.name }))}
            value={party}
            onChange={setParty}
          />
          <FormField label={t("cabin.handoverNote")} value={extra} set={setExtra} max={300} />
        </Section>
      )}
      {(kind === "in" || kind === "out") && (
        <>
          <SelectField
            title={party ? partyLabel : t("cabin.chooseParty")}
            icon="user"
            onPress={() => {
              setSearch("");
              setSelecting("party");
            }}
          />
          {selecting === "party" && (
            <CabinSheet
              t={t}
              title={t("cabin.chooseParty")}
              onClose={() => setSelecting(undefined)}
              search={
                <View style={{ paddingHorizontal: 14 }}>
                  <Search label={t("common.search")} value={search} set={setSearch} />
                </View>
              }
            >
              {parties.rows.map((p, i) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  onPress={() => {
                    setParty(p.id);
                    setPartyLabel(p.name);
                    setSelecting(undefined);
                  }}
                >
                  <Row
                    first={i === 0}
                    title={p.name}
                    detail={p.type ? t(`cabin.partyType.${p.type}`) : undefined}
                    right={<Icon name={party === p.id ? "check" : "chevron-right"} />}
                  />
                </Pressable>
              ))}
              {parties.more > 0 && <CabinText>{t("cabin.morePartiesSearch", { n: parties.more })}</CabinText>}
              {!parties.rows.length && <CabinText>{t("web.ops.noMatches")}</CabinText>}
            </CabinSheet>
          )}
        </>
      )}
      <Section title={t("common.amount")}>
        <View style={styles.readout}>
          <CabinText strong style={[styles.amount, !amount && kit.muted]}>
            {["₹", amount || "0"].join(" ")}
          </CabinText>
          {!amount && <CabinText style={[styles.small, kit.muted]}>{t("cabin.positiveAmount")}</CabinText>}
        </View>
        <BigNumericPad t={t} decimal onKey={(key) => setAmount((value) => appendDigit(value, key, 2))} />
      </Section>
      {kind !== "handover" && (
        <Section title={t("trip.paidVia")}>
          <Choices
            t={t}
            columns={3}
            options={PAY_METHODS.map((key) => ({ id: key, title: t(`payment.${key}`) }))}
            value={method}
            onChange={(key) => setMethod(key as PayMethod)}
          />
          <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
        </Section>
      )}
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

export function DieselScreen({
  t,
  session,
  plant,
  engine,
  photos,
  prefill,
  onSaved,
}: EntryProps & { prefill?: Pick<FuelDraft, "amount" | "payMethod"> }) {
  const member = session.me.membership;
  const [picking, setPicking] = useState(false);
  const [log, setLog] = useState(false);
  const [target, setTarget] = useState<"truck" | "machine">("truck");
  const [draft, setDraft] = useState<FuelDraft>({ target: "truck", litres: "", ...prefill });
  const [open, setOpen] = useState<"" | "amount" | "more">(prefill?.amount ? "amount" : "");
  const [photo, setPhoto] = useState<string>();
  const [camera, setCamera] = useState(false);
  const { busy, notice, run } = useOperation(t);
  const update = <K extends keyof FuelDraft>(field: K, value: FuelDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  const trucks = fuelVehicles(session.db);
  const picked = trucks.find((v) => v.id === draft.vehicle);
  const machines = fuelMachinery(session.db, plant.id);
  const pumps = open === "amount" ? operationParties(session.db, "supplier") : [];
  const entries = todayFuel(session, plant.id);
  const litres = entries.filter((e) => !e.cancelled).reduce((n, e) => n + e.litresMilli, 0);
  if (!can(member, "fuel.create", plant.id))
    return (
      <Page title={t("cabin.page.diesel")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const save = () =>
    run(async () => {
      const id = newId();
      const { attachment, dropped } = await proofPhoto(
        photo,
        photoRequired(session, plant.id, "fuel"),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: "fuel", owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveFuel(session, plant.id, draft, new Date(trustedNow(session.db)), { id, attachment });
      engine.update();
      void engine.tick();
      onSaved(t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"));
    });
  return (
    <Page
      title={t("mobile.cabin.fuel")}
      right={
        <CabinButton ghost icon="clock" title={t("mobile.cabin.todayFuel")} onPress={() => setLog(true)} />
      }
      subtitle={`${t("cabin.diesel.today")}: ${formatQuantity(litres)} L`}
      footer={
        <>
          {notice}
          <CabinButton
            testID="cabin-diesel-save"
            tone="primary"
            height={60}
            title={t("cabin.save")}
            disabled={busy || !draft.litres}
            onPress={save}
          />
        </>
      }
    >
      <Segmented
        options={(["truck", "machine"] as const).map((kind) => ({
          id: kind,
          testID: `cabin-diesel-${kind}`,
          title: t(kind === "truck" ? "common.vehicle" : "cabin.diesel.machine"),
        }))}
        value={target}
        onChange={(id) => {
          const kind = id as "truck" | "machine";
          if (kind === target) return;
          setTarget(kind);
          setDraft((old) => ({
            ...old,
            target: kind,
            vehicle: undefined,
            reg: "",
            machinery: undefined,
            odometer: "",
            hours: "",
            meterChanged: false,
          }));
        }}
      />
      <SelectField
        icon={target === "truck" ? "truck" : "settings"}
        title={
          target === "truck"
            ? picked?.reg_no || draft.reg || t("trip.selectVehicle")
            : machines.find((m) => m.id === draft.machinery)?.name || t("mobile.cabin.machine")
        }
        onPress={() => setPicking(true)}
      />
      {picking && (
        <SelectionSheet
          t={t}
          title={t(target === "truck" ? "trip.selectVehicle" : "mobile.cabin.machine")}
          close={() => setPicking(false)}
          plate={target === "truck"}
          current={target === "truck" ? draft.vehicle : draft.machinery}
          testID="cabin-diesel-reg"
          options={
            target === "truck"
              ? trucks.map((v) => ({ id: v.id, title: v.reg_no }))
              : machines.map((m) => ({ id: m.id, title: m.name }))
          }
          add={
            target === "truck"
              ? (reg) => {
                  setDraft((old) => ({ ...old, vehicle: undefined, reg, odometer: "", meterChanged: false }));
                  setPicking(false);
                }
              : undefined
          }
          choose={(id) => {
            setPicking(false);
            setDraft((old) =>
              target === "truck"
                ? old.vehicle === id
                  ? old
                  : { ...old, vehicle: id, reg: "", odometer: "", meterChanged: false }
                : old.machinery === id
                  ? old
                  : { ...old, machinery: id, hours: "", meterChanged: false },
            );
          }}
        />
      )}
      <Section>
        <View style={kit.pair}>
          <FormField
            testID="cabin-diesel-litres"
            label={t("cabin.diesel.litres")}
            value={draft.litres}
            set={(v) => update("litres", v)}
            max={10}
            keyboard={numberKeyboard(3)}
            big
            style={kit.grow}
          />
          <FormField
            testID="cabin-diesel-meter"
            label={t(target === "truck" ? "cabin.diesel.odometer" : "cabin.diesel.hours")}
            value={(target === "truck" ? draft.odometer : draft.hours) ?? ""}
            set={(v) => update(target === "truck" ? "odometer" : "hours", v)}
            max={10}
            keyboard={numberKeyboard(target === "truck" ? 0 : 1)}
            big
            style={kit.grow}
          />
        </View>
        <CabinButton
          icon={draft.meterChanged ? "check-square" : "square"}
          ghost
          title={t("cabin.diesel.meterChanged")}
          selected={!!draft.meterChanged}
          onPress={() => update("meterChanged", !draft.meterChanged)}
        />
      </Section>
      <View style={kit.pair}>
        <CabinButton
          testID="cabin-diesel-amount-chip"
          title={`${open === "amount" ? "−" : "+"} ${t("cabin.diesel.amount")}`}
          selected={open === "amount"}
          onPress={() => setOpen(open === "amount" ? "" : "amount")}
          style={kit.grow}
        />
        <CabinButton
          title={`${open === "more" ? "−" : "+"} ${t("cabin.diesel.more")}`}
          selected={open === "more"}
          onPress={() => setOpen(open === "more" ? "" : "more")}
          style={kit.grow}
        />
      </View>
      {open === "amount" && (
        <Section title={t("cabin.diesel.amount")}>
          <FormField
            testID="cabin-diesel-amount"
            label={t("cabin.diesel.amountPaid")}
            value={draft.amount ?? ""}
            set={(v) => update("amount", v)}
            max={12}
            keyboard={numberKeyboard(2)}
            big
          />
          <Segmented
            options={(["cash", "upi", "credit"] as const).map((method) => ({
              id: method,
              title: t(`cabin.diesel.pay.${method}`),
            }))}
            value={draft.payMethod ?? "cash"}
            onChange={(id) => update("payMethod", id as "cash" | "upi" | "credit")}
          />
          <Choices
            t={t}
            options={pumps.map((p) => ({ id: p.id, title: p.name }))}
            value={draft.pump}
            onChange={(id) => update("pump", draft.pump === id ? undefined : id)}
          />
        </Section>
      )}
      {open === "more" && (
        <Section title={t("cabin.diesel.more")}>
          <FormField
            label={t("cabin.diesel.driver")}
            value={draft.driver ?? ""}
            set={(v) => update("driver", v)}
            max={80}
          />
          <FormField
            label={t("cabin.diesel.slip")}
            value={draft.slip ?? ""}
            set={(v) => update("slip", v)}
            max={40}
          />
        </Section>
      )}
      <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
      {log && (
        <CabinSheet t={t} title={t("mobile.cabin.todayFuel")} onClose={() => setLog(false)}>
          <Section
            title={t("cabin.diesel.today")}
            right={<CabinText strong>{[formatQuantity(litres), "L"].join(" ")}</CabinText>}
          >
            {entries.length === 0 && <CabinText>{t("web.ops.noMatches")}</CabinText>}
            {entries.map((e, i) => (
              <Row
                key={e.id}
                first={i === 0}
                title={e.name}
                detail={[
                  e.odometer !== null
                    ? `${e.odometer} km`
                    : e.hoursTenth !== null
                      ? `${e.hoursTenth / 10} h`
                      : "",
                  e.amountPaise === null ? "" : formatPaise(e.amountPaise),
                  e.cancelled ? t("web.boulder.status.cancelled") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                right={
                  <CabinText strong style={e.cancelled && styles.struck}>
                    {[formatQuantity(e.litresMilli), "L"].join(" ")}
                  </CabinText>
                }
              />
            ))}
          </Section>
        </CabinSheet>
      )}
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

export function BoulderScreen({ t, session, plant, engine, photos, onSaved }: EntryProps) {
  const [history, showHistory] = useState(false);
  const [picking, setPicking] = useState(false);

  const [draft, setDraft] = useState<BoulderDraft>({
    reg: "",
    supplier: "",
    mode: "per_ton",
    trips: "",
    tons: "",
    rate: "",
    gross: "",
    tare: "",
    transporter: "",
    transport: "",
  });
  const [open, setOpen] = useState<"" | "weigh" | "transport">("");
  const [photo, setPhoto] = useState<string>();
  const [activeMode, setMode] = useState<"intake" | "qr">("intake");
  const boulder = plant.boulderIntake === true && can(session.me.membership, "boulder.create", plant.id);
  const loads = history && boulder ? recentIntake(session, plant.id) : [];
  const digiTp = plant.royaltyMode === "per_trip" && can(session.me.membership, "trip.create", plant.id);
  const mode = !boulder ? "qr" : !digiTp ? "intake" : activeMode;
  const [raw, setRaw] = useState("");
  const [kind, setKind] = useState<"tp" | "zrtp">("tp");
  const [scan, setScan] = useState<{ id: string; job: string } | undefined>(
    () => JSON.parse(session.db.state(`cabin.digitp:${plant.id}`) || "null") ?? undefined,
  );
  const [readApplied, setReadApplied] = useState(false);
  const scanState = scan ? engine.mediaState(scan.job) : undefined;
  const suggested =
    scan && (scanState === "done" || scanState === "unclear") ? engine.passFields(scan.job) : undefined;
  const [passCamera, setPassCamera] = useState(false);
  const [pass, setPass] = useState("");
  const [brass, setBrass] = useState("");
  const [camera, setCamera] = useState(false);
  const { busy, notice, run } = useOperation(t);
  const update = <K extends keyof BoulderDraft>(field: K, value: BoulderDraft[K]) =>
    setDraft((old) => ({ ...old, [field]: value }));
  function choosePlate(reg: string) {
    setDraft((old) => (reg === old.reg ? old : { ...old, reg, tare: "", gross: "" }));
    setPicking(false);
  }
  const suppliers = operationParties(session.db, "supplier");
  const hideMoney = session.me.membership.hideMoney;
  const transporters = open === "transport" ? operationParties(session.db, "transporter") : [];
  const tare = draft.tare || (boulderTare(session.db, draft.reg)?.toString() ?? "");
  const batch = boulderBatch(draft);
  const net = Number(draft.gross) > Number(tare) ? Number(draft.gross) - Number(tare) : null;

  const netLabel = net === null ? "" : `${t("cabin.boulder.net")}: ${net} kg`;
  const toggle = (what: "weigh" | "transport") => setOpen((old) => (old === what ? "" : what));
  if (!boulder && !digiTp)
    return (
      <Page title={t("cabin.page.royalty")}>
        <Notice tone="secondary" text={t("cabin.forbidden")} />
      </Page>
    );
  const saveIntake = () =>
    run(async () => {
      const id = newId();
      const { attachment, dropped } = await proofPhoto(
        photo,
        photoRequired(session, plant.id, "boulder"),
        (image) =>
          engine.preparePhoto(
            image,
            { owner_type: "boulder", owner_id: id, plant_id: plant.id, kind: "proof" },
            newId(),
          ),
      );
      saveBoulder(
        session,
        plant.id,
        { ...draft, tare, weighed: open === "weigh" },
        new Date(trustedNow(session.db)),
        {
          id,
          attachment,
        },
      );
      engine.update();
      void engine.tick();
      onSaved(
        t(dropped ? "cabin.savedWithoutPhoto" : "cabin.recordSaved"),
        draft.mode === "bulk" ? undefined : id,
      );
    });
  const savePassEntry = () =>
    run(() => {
      savePass(session, plant.id, raw, pass, brass, new Date(trustedNow(session.db)), {
        id: scan?.id,
        type: kind,
        fromOcr: readApplied,
      });
      session.db.setState(`cabin.digitp:${plant.id}`, "");
      engine.update();
      void engine.tick();
      onSaved(t("cabin.recordSaved"));
    });
  return (
    <Page
      title={t(mode === "intake" ? "cabin.boulderIntake" : "cabin.digiQr")}
      right={
        mode === "intake" ? (
          <CabinButton
            ghost
            icon="clock"
            title={t("mobile.cabin.recent")}
            onPress={() => showHistory(true)}
          />
        ) : undefined
      }
      footer={
        <>
          {notice}
          {mode === "intake" ? (
            <CabinButton
              tone="primary"
              height={60}
              title={t("cabin.save")}
              disabled={busy}
              onPress={saveIntake}
            />
          ) : (
            <CabinButton
              tone="primary"
              height={60}
              title={t("cabin.save")}
              disabled={busy || !pass || !brass}
              onPress={savePassEntry}
            />
          )}
        </>
      }
    >
      {history && boulder && (
        <CabinSheet title={t("mobile.cabin.recent")} t={t} onClose={() => showHistory(false)}>
          {!loads.length && <CabinText>{t("web.ops.noMatches")}</CabinText>}
          {loads.map((load, i) => (
            <Row
              key={load.id}
              first={i === 0}
              title={load.reg || load.entry || "—"}
              detail={[
                load.stamp && Number.isFinite(Date.parse(load.stamp))
                  ? formatIST(new Date(load.stamp), "en", {
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : "",
                load.entry,
                load.gross != null && load.tare != null ? `${load.gross} − ${load.tare} kg` : "",
                load.status === "cancelled"
                  ? t("web.boulder.status.cancelled")
                  : load.status === "pending"
                    ? t("mobile.cabin.pending")
                    : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              right={
                load.tons != null ? (
                  <CabinText strong>{[formatQuantity(load.tons), t("cabin.ton")].join(" ")}</CabinText>
                ) : undefined
              }
            />
          ))}
        </CabinSheet>
      )}
      {digiTp && boulder && (
        <Segmented
          options={[
            { id: "intake", title: t("cabin.boulderIntake"), disabled: !boulder },
            { id: "qr", title: t("cabin.digiQr") },
          ]}
          value={mode}
          onChange={(id) => setMode(id as "intake" | "qr")}
        />
      )}
      {mode === "intake" ? (
        <>
          <Segmented
            options={(["per_ton", "per_trip", "bulk"] as const).map((k) => ({
              id: k,
              title: t(`cabin.boulder.${k}`),
            }))}
            value={draft.mode}
            onChange={(id) => update("mode", id as BoulderDraft["mode"])}
          />
          <SelectField
            icon="truck"
            title={draft.reg || t("trip.selectVehicle")}
            onPress={() => setPicking(true)}
          />
          {picking && (
            <SelectionSheet
              title={t("trip.selectVehicle")}
              t={t}
              plate
              placeholder={t("mobile.cabin.plateSearch")}
              options={fuelVehicles(session.db).map((v) => ({ id: v.reg_no, title: v.reg_no }))}
              close={() => setPicking(false)}
              current={draft.reg}
              add={choosePlate}
              choose={choosePlate}
            />
          )}
          <Section title={t("web.master.field.supplier_id")}>
            <Choices
              t={t}
              options={[
                { id: "", title: t("cabin.ownQuarry") },
                ...suppliers.map((p) => ({ id: p.id, title: p.name })),
              ]}
              value={draft.supplier}
              onChange={(id) => update("supplier", id)}
            />
          </Section>
          <Section title={t("common.qty")}>
            {draft.mode === "bulk" && (
              <FormField
                label={t("cabin.tripQuantity")}
                value={draft.trips}
                set={(v) => update("trips", v)}
                max={3}
                keyboard={numberKeyboard(0)}
                big
              />
            )}
            {open !== "weigh" && (
              <FormField
                label={t(draft.mode === "bulk" ? "cabin.boulder.tonsEach" : "cabin.ton")}
                value={draft.tons}
                set={(v) => update("tons", v)}
                max={10}
                keyboard={numberKeyboard(3)}
                big
              />
            )}
            {open === "weigh" && draft.mode !== "bulk" && (
              <>
                <View style={kit.pair}>
                  <FormField
                    label={t("cabin.boulder.gross")}
                    value={draft.gross ?? ""}
                    set={(v) => update("gross", v)}
                    max={7}
                    keyboard={numberKeyboard(0)}
                    big
                    style={kit.grow}
                  />
                  <FormField
                    label={t("cabin.boulder.tare")}
                    value={tare}
                    set={(v) => update("tare", v)}
                    max={7}
                    keyboard={numberKeyboard(0)}
                    big
                    style={kit.grow}
                  />
                </View>
                {netLabel !== "" && (
                  <View style={styles.readout}>
                    <CabinText strong style={styles.net}>
                      {netLabel}
                    </CabinText>
                  </View>
                )}
              </>
            )}
            {draft.mode !== "bulk" && (
              <CabinButton
                title={`${open === "weigh" ? "−" : "+"} ${t("cabin.boulder.weighed")}`}
                selected={open === "weigh"}
                onPress={() => {
                  toggle("weigh");
                  update("gross", "");
                  update("tare", "");
                }}
              />
            )}
          </Section>
          <Section title={t("cabin.rate")}>
            {!hideMoney ? (
              <FormField
                label={t(draft.mode === "per_ton" ? "cabin.boulder.ratePerTon" : "cabin.boulder.ratePerTrip")}
                value={draft.rate}
                set={(v) => update("rate", v)}
                max={12}
                keyboard={numberKeyboard(2)}
              />
            ) : (
              <CabinText style={kit.muted}>{t("cabin.boulder.priceLater")}</CabinText>
            )}
            {batch && (
              <CabinText strong testID="cabin-boulder-batch">
                {batch.amountPaise !== null && !hideMoney
                  ? t("cabin.boulder.batchTotal", {
                      n: batch.trips,
                      tons: formatQuantity(batch.tonsMilli),
                      amount: formatPaise(batch.amountPaise),
                    })
                  : t("cabin.boulder.batchTons", { n: batch.trips, tons: formatQuantity(batch.tonsMilli) })}
              </CabinText>
            )}
          </Section>
          <CabinButton
            title={`${open === "transport" ? "−" : "+"} ${t("cabin.boulder.transport")}`}
            selected={open === "transport"}
            onPress={() => toggle("transport")}
          />
          {open === "transport" && (
            <Section title={t("cabin.boulder.transporter")}>
              <Choices
                t={t}
                options={[
                  { id: "", title: t("cabin.boulder.sameAsSupplier") },
                  ...transporters.map((p) => ({ id: p.id, title: p.name })),
                ]}
                value={draft.transporter}
                onChange={(id) => update("transporter", id)}
              />
              {!hideMoney && (
                <FormField
                  label={t(
                    draft.mode === "bulk" ? "cabin.boulder.transportEach" : "cabin.boulder.transportAmount",
                  )}
                  value={draft.transport ?? ""}
                  set={(v) => update("transport", v)}
                  max={12}
                  keyboard={numberKeyboard(2)}
                />
              )}
            </Section>
          )}
          <PhotoButton t={t} photo={photo} disabled={!photos || busy} onPress={() => setCamera(true)} />
        </>
      ) : (
        <>
          <Section title={t("trip.scanPass")}>
            <View style={kit.pair}>
              <CabinButton
                title={raw ? `✓ ${t("cabin.qrCaptured")}` : t("cabin.scanQr")}
                selected={!!raw}
                onPress={() => setCamera(true)}
                style={kit.grow}
              />
              <CabinButton
                title={t("cabin.passPhoto")}
                lines={2}
                onPress={() => setPassCamera(true)}
                style={kit.grow}
              />
            </View>
            {suggested && !readApplied && (
              <CabinButton
                tone="primary"
                title={t("cabin.usePassRead")}
                onPress={() => {
                  if (suggested.pass_no) setPass(suggested.pass_no);
                  if (typeof suggested.brass === "number") setBrass(String(suggested.brass));
                  const suggestedType = suggested.pass_type?.toLowerCase();
                  if (suggestedType === "tp" || suggestedType === "zrtp") setKind(suggestedType);
                  setReadApplied(true);
                }}
              />
            )}
            {scanState && !suggested && (
              <Notice
                tone={scanState === "failed" || scanState === "unclear" ? "warning" : "secondary"}
                text={t(
                  scanState === "failed" || scanState === "unclear" ? "cabin.passFields" : "web.working",
                )}
              />
            )}
          </Section>
          <Section title={t("trip.passNo")}>
            <Segmented
              options={(["tp", "zrtp"] as const).map((type) => ({ id: type, title: type.toUpperCase() }))}
              value={kind}
              onChange={(id) => setKind(id as "tp" | "zrtp")}
            />
            <FormField label={t("cabin.passNumber")} value={pass} set={setPass} max={40} caps />
            <FormField
              label={t("units.brass")}
              value={brass}
              set={setBrass}
              max={10}
              keyboard={numberKeyboard(3)}
              big
            />
          </Section>
        </>
      )}
      {passCamera && (
        <CabinCamera
          t={t}
          mode="photo"
          device={session.device.id}
          close={() => setPassCamera(false)}
          result={(image) =>
            run(async () => {
              setScan(await engine.scanPass(plant.id, image));
              setReadApplied(false);
            })
          }
        />
      )}
      {camera && (
        <CabinCamera
          t={t}
          mode={mode === "intake" ? "photo" : "qr"}
          device={session.device.id}
          close={() => setCamera(false)}
          result={mode === "intake" ? setPhoto : setRaw}
        />
      )}
    </Page>
  );
}

export type QuickAction =
  | "today"
  | "trip"
  | "royalty"
  | "diesel"
  | "expense"
  | "in"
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
}: Props & {
  recent: ReturnType<typeof tripsInRange>;
  revision: EngineState;
  unlocked: () => boolean;
  open: (action: QuickAction) => void;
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
  const quick = [
    [
      "royalty",
      "cabin.boulderIntake",
      "package",
      plant.boulderIntake && can(actor, "boulder.create", plant.id),
    ],
    ["diesel", "cabin.page.diesel", "droplet", can(actor, "fuel.create", plant.id)],
    ["expense", "cabin.cash.expense", "file-minus", can(actor, "expense.create", plant.id)],
    ["in", "cabin.cash.in", "arrow-down-circle", can(actor, "payment.in.create", plant.id)],
    ["handover", "web.cash.transfer.handover", "repeat", can(actor, "transfer.handover", plant.id)],
  ] as const;
  // Customers already has a persistent tab.
  const shortcuts = (
    <ActionGrid
      actions={quick
        .filter(([, , , show]) => show)
        .map(([action, label, icon]) => ({
          id: action,
          testID: `cabin-quick-${action}`,
          title: t(label),
          icon,
          onPress: () => open(action),
        }))}
    />
  );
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
  const mixed = showFinance && [...stats.today.trips.values()].some((x) => x.value === null);
  const lowRoyalty = !!d?.alerts.some((alert) => alert.type === "low_royalty");
  const lowStock = !!d?.alerts.some((alert) => alert.type === "low_stock");
  const plants = [{ id: "all", name: t("plant.all") }, ...session.me.plants];
  const lang =
    session.me.user.language === "hi" || session.me.user.language === "en" ? session.me.user.language : "mr";
  const placeName = plants.find((p) => p.id === selectedPlant)?.name ?? plant.name;
  const today = formatIST(new Date(), lang, { weekday: "short", day: "numeric", month: "short" });
  const minus = (paise: number) => `− ${formatPaise(paise)}`;
  const money = d
    ? ([
        ["cabin.owner.cashIn", d.cash_paise, palette.green],
        ["cabin.owner.upiIn", d.upi_paise, "#0D74CE"],
        ["cabin.owner.cheques", d.other_paise, palette.secondary],
      ] as const)
    : [];
  return (
    <Page
      title={t("nav.dashboard")}
      subtitle={`${today} · ${placeName}`}
      right={
        <CabinButton
          ghost
          icon="refresh-cw"
          title={t("cabin.refresh")}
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
          <StatGrid>
            <Stat icon="truck" label={t("dashboard.tripsToday")} value={d.trips} />
            <Stat
              icon="layers"
              label={t("dashboard.brassSold")}
              value={formatQuantity(sold.brass)}
              sub={
                sold.others.map((o) => `${formatQuantity(o.milli)} ${t(`units.${o.unit}`)}`).join(" · ") ||
                undefined
              }
            />
            {showFinance && (
              <>
                <Stat
                  icon="trending-up"
                  sub={mixed ? t("mobile.partial") : undefined}
                  label={t("cabin.todaySales")}
                  value={formatPaise(d.sales_paise)}
                />
                <Stat
                  icon="users"
                  label={t("dashboard.totalUdhari")}
                  value={formatPaise(d.udhari_paise)}
                  tone={d.udhari_paise > 0 ? "danger" : undefined}
                />
              </>
            )}
          </StatGrid>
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
              {money.map(([label, value, dot]) => (
                <View key={label} style={styles.moneyRow}>
                  <View style={[styles.dot, { backgroundColor: dot }]} />
                  <CabinText style={kit.grow}>{t(label)}</CabinText>
                  <CabinText strong>{formatPaise(value)}</CabinText>
                </View>
              ))}
              <View style={styles.moneyRow}>
                <View style={styles.dot} />
                <CabinText style={kit.grow}>{t("cabin.cash.expense")}</CabinText>
                <CabinText strong style={styles.owed}>
                  {minus(d.expenses_paise)}
                </CabinText>
              </View>
              <View style={styles.moneyTotal}>
                <CabinText strong style={kit.grow}>
                  {t("cabin.owner.netToday")}
                </CabinText>
                <CabinText strong style={styles.moneyTitle}>
                  {formatPaise(netToday(d))}
                </CabinText>
              </View>
              {/* Cash in hand comes from the cash book (all days, all cash moves), so it stands apart from today's sum. */}
              {data.cash && (
                <View style={styles.moneyRow}>
                  <View style={styles.dot} />
                  <View style={kit.grow}>
                    <CabinText>{t("dashboard.cashInHand")}</CabinText>
                    <CabinText style={kit.muted}>{t("cabin.owner.cashBookNote")}</CabinText>
                  </View>
                  <CabinText strong>{formatPaise(data.cash.cash_in_hand_paise)}</CabinText>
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
                return (
                  <Row
                    key={JSON.stringify([item.entity, item.entity_id, item.code, item.at])}
                    first={i === 0}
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
                  right={
                    <View style={styles.owedBox}>
                      <CabinText strong>{formatPaise(row.balance_paise)}</CabinText>
                      <CabinText
                        strong
                        style={[
                          styles.overdue,
                          { color: row.overdue_days > 20 ? palette.red : palette.amber },
                        ]}
                      >
                        {t("dashboard.overdueDays", { n: row.overdue_days })}
                      </CabinText>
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
        <Section
          title={t("dashboard.liveTrips")}
          right={<CabinButton ghost title={t("cabin.seeAll")} onPress={() => open("today")} />}
        >
          {recent.slice(0, 5).map(({ id, row, receipt }, i) => {
            const amount = entryValue(row, receipt);
            return (
              <Row
                key={id}
                first={i === 0}
                title={String(row.partyName ?? receipt?.slip.partyName ?? "—")}
                detail={[
                  row.vehicleReg,
                  ...(receipt?.slip.items.map((i) =>
                    [i.materialName, formatQuantity(i.qtyMilli), t(`units.${i.unit}`)].join(" "),
                  ) ?? []),
                  row.challanNo ?? receipt?.slip.challanNo,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                right={
                  endedTrip(row.status) ? (
                    <Badge title={t(tripStatus(row.status, false).key)} tone="secondary" />
                  ) : showFinance && amount !== null ? (
                    <CabinText strong>{formatPaise(amount)}</CabinText>
                  ) : undefined
                }
              />
            );
          })}
        </Section>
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
      <CabinButton
        icon="key"
        title={t("web.admin.resetPassword")}
        selected={shown}
        disabled={busy && !shown}
        onPress={() => {
          setShown(!shown);
          if (!shown) run(async () => setOperators(await plantOperators(session, unlocked)));
        }}
      />
      {shown && (
        <>
          {!target && notice}
          {operators?.length === 0 && <Notice tone="secondary" text={t("common.none")} />}
          <Choices
            t={t}
            limit={20}
            options={(operators ?? []).map((o) => ({ id: o.id, title: o.name }))}
            value={undefined}
            onChange={(id) => {
              setTarget(operators?.find((o) => o.id === id));
              setPassword(undefined);
            }}
          />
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
              title={t("web.admin.resetPassword")}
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
}: {
  t: T;
  session: CabinSession;
  /** Money viewers with export access: date range and the two PDF buttons. */
  statements: boolean;
  engine: Engine;
  plant?: Plant;
  revision: EngineState;
  active: () => boolean;
}) {
  const [search, setSearch] = useState("");
  const [party, setParty] = useState<string>();
  const [group, setGroup] = useState("common.all");
  const [limit, setLimit] = useState(40);
  const [selectedTab, setTab] = useState<string>();
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [custom, setCustom] = useState(false);
  const [dates, setDates] = useState(false);
  const [editing, setEditing] = useState(false);
  const [contactError, setContactError] = useState(false);
  const [refresh, reload] = useState(0);
  const { busy, notice, setFeedback, run } = useOperation(t);
  const member = session.me.membership;
  const money = canReadBalances(member);
  const rangeError = statementRange(from, to);
  const manage = can(member, "settings");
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
  const editor = editing && manage && (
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
        title={t("mobile.cabin.details")}
        right={
          <CabinButton
            ghost
            icon="refresh-cw"
            title={t("cabin.refresh")}
            onPress={() => {
              setParty(undefined);
              reload(refresh + 1);
            }}
          />
        }
      >
        {editor}
        {manage && (
          <CabinButton icon="user-plus" title={t("Add customer")} onPress={() => setEditing(true)} />
        )}
        {showBalances && (
          <StatGrid>
            <Stat
              icon="users"
              label={t("To collect")}
              value={formatPaise(due.reduce((n, c) => n + balance(c.id), 0))}
              sub={t("dashboard.customersOwe", { n: due.length })}
            />
            <Stat
              icon="clock"
              tone="warning"
              label={t("Overdue")}
              value={formatPaise(late.reduce((n, c) => n + balance(c.id), 0))}
              sub={t("dashboard.customersOwe", { n: late.length })}
            />
          </StatGrid>
        )}
        {retry}
        {money && !dues && !failure && <Loading text={t("cabin.working")} />}
        {!showBalances && (
          <StatGrid>
            <Stat icon="users" label={t("nav.customers")} value={customers.length} />
            <Stat icon="truck" label={t("trips.week")} value={t("common.trips", { n: summary.trips.size })} />
          </StatGrid>
        )}
        <Search label={t("trip.searchCustomer")} value={search} set={setSearch} />
        {showBalances && (
          <Segmented
            options={["common.all", "Owe money", "Overdue"].map((id, i) => ({
              id,
              title: `${t(id)} ${[customers, due, late][i]!.length}`,
            }))}
            value={group}
            onChange={setGroup}
          />
        )}
        <Section>
          {!visible.length && <CabinText style={kit.muted}>{t("common.noResults")}</CabinText>}
          {visible.slice(0, limit).map((c, i) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => {
                setParty(c.id);
                setContactError(false);
                setTab(undefined);
                setFeedback("");
                setFailure("");
                setLedger(undefined);
              }}
            >
              <Row
                first={!i}
                title={c.name}
                detail={[
                  c.phone,
                  c.address,
                  ...Array.from(
                    summary.customerQty.get(c.id) ?? [],
                    ([unit, qty]) => `${formatQuantity(qty)} ${t(`units.${unit}`)}`,
                  ),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                right={
                  <View style={styles.owedBox}>
                    {available && balance(c.id) !== 0 && (
                      <CabinText strong>{customerBalance(t, balance(c.id))}</CabinText>
                    )}
                    <CabinText style={kit.muted}>
                      {t("common.trips", { n: summary.customers.get(c.id)?.size ?? 0 })}
                    </CabinText>
                    {overdue(c.id) > 0 ? (
                      <CabinText style={styles.owed}>
                        {t("dashboard.overdueDays", { n: overdue(c.id) })}
                      </CabinText>
                    ) : null}
                  </View>
                }
              />
            </Pressable>
          ))}
          {visible.length > limit && (
            <CabinButton title={t("nav.more")} onPress={() => setLimit(limit + 40)} />
          )}
        </Section>
      </Page>
    );
  const presets = [{ id: "week", from: addDays(today, -6), to: today }, ...statementPresets(today)];
  const report = money && ledger?.party.id === current.id && !rangeError ? ledger : undefined;

  const trips = report?.rows.filter((r) => r.source_type === "trip") ?? [];
  const currentBalance =
    report?.to === today ? report.closing_paise : available ? balance(current.id) : undefined;
  const phone = phoneNumber(current.phone ?? "");
  const contact = (url: string) => {
    setContactError(false);
    void Linking.openURL(url).catch(() => setContactError(true));
  };
  const selectedRange = presets.find((p) => p.from === from && p.to === to);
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
  return (
    <Page
      key={current.id}
      title={current.name}
      subtitle={[current.phone, current.address].filter(Boolean).join(" · ")}
      right={
        <CabinButton ghost disabled={busy} title={t("common.back")} onPress={() => setParty(undefined)} />
      }
    >
      {editor}
      <View style={styles.filters}>
        {!!phone && (
          <>
            <CabinButton icon="phone" title={t("mobile.call")} onPress={() => contact(`tel:${phone}`)} />
            <CabinButton
              icon="message-circle"
              title="WhatsApp"
              onPress={() => contact(`https://wa.me/${phone.slice(1)}`)}
            />
          </>
        )}
        {manage && (
          <CabinButton
            icon="edit-2"
            title={t(phone ? "common.edit" : "mobile.addPhone")}
            onPress={() => setEditing(true)}
          />
        )}
      </View>
      {contactError && <Notice tone="warning" text={t("cabin.operationFailed")} />}
      {currentBalance !== undefined &&
        (currentBalance !== 0 || hasLedgerMoney || (priced && !!current.creditLimit)) && (
          <Section
            title={t("challan.balanceDue")}
            hint={current.creditDays != null ? t("{n}-day credit", { n: current.creditDays }) : undefined}
            right={
              <CabinText strong style={styles.net}>
                {balanceText(currentBalance)}
              </CabinText>
            }
          >
            {priced && !!current.creditLimit && (
              <Row
                first
                title={t("Credit limit")}
                right={<CabinText strong>{formatPaise(current.creditLimit)}</CabinText>}
              />
            )}
          </Section>
        )}

      <CabinButton
        icon="calendar"
        title={
          custom || !selectedRange
            ? t("mobile.customDates")
            : t(selectedRange.id === "week" ? "trips.week" : `cabin.range.${selectedRange.id}`)
        }
        hint={`${from} – ${to}`}
        disabled={busy}
        onPress={() => setDates(true)}
      />
      {dates && (
        <CabinSheet t={t} title={t("mobile.date")} onClose={() => setDates(false)}>
          {presets.map((p) => (
            <CabinButton
              key={p.id}
              selected={!custom && selectedRange?.id === p.id}
              title={t(p.id === "week" ? "trips.week" : `cabin.range.${p.id}`)}
              onPress={() => {
                setDates(false);
                setCustom(false);
                setFrom(p.from);
                setTo(p.to);
              }}
            />
          ))}
          <CabinButton
            title={t("mobile.customDates")}
            onPress={() => {
              setDates(false);
              setCustom(true);
            }}
          />
        </CabinSheet>
      )}
      {custom && (
        <View style={kit.pair}>
          <FormField label={t("cabin.dateFrom")} value={from} set={setFrom} max={10} style={kit.grow} />
          <FormField label={t("cabin.dateTo")} value={to} set={setTo} max={10} style={kit.grow} />
        </View>
      )}
      {rangeError && <Notice tone="danger" text={t(rangeError)} />}

      {!rangeError && <Volume customer t={t} summary={summary} />}
      {!money && !rangeError && (
        <Section title={t("nav.trips")}>
          {[...summary.trips.entries()].map(([id, g]) => (
            <Row
              key={id}
              title={g.rows[0]?.ref || "—"}
              detail={[
                g.rows[0]?.date,
                g.rows[0]?.vehicle,
                ...g.rows.map((l) => `${l.material} ${formatQuantity(l.qty)} ${t(`units.${l.unit}`)}`),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Section>
      )}
      {money && (
        <>
          {retry}
          {!failure && !rangeError && !report && <Loading text={t("cabin.working")} />}
          {report && (
            <>
              <Row
                first
                title={t("common.trips", { n: trips.length })}
                detail={`${report.from} – ${report.to}`}
                right={
                  pricedRows.length ? (
                    <CabinText strong>
                      {formatPaise(pricedRows.reduce((n, r) => n + r.debit_paise, 0))}
                      {pricedRows.length < trips.length ? ` · ${t("mobile.partial")}` : ""}
                    </CabinText>
                  ) : undefined
                }
              />
              {hasLedgerMoney ? (
                <Segmented
                  options={["Statement", "nav.trips", "web.entity.payments", "cabin.credits"].map((id) => ({
                    id,
                    title: t(id),
                  }))}
                  value={tab}
                  onChange={setTab}
                />
              ) : null}
              <Section>
                {tab === "Statement" && hasLedgerMoney && (
                  <Row
                    first
                    title={t("Closing balance")}
                    right={<CabinText strong>{balanceText(report.closing_paise)}</CabinText>}
                  />
                )}
                {!rows.length && <CabinText style={kit.muted}>{t("web.ledger.noEntries")}</CabinText>}
                {rows.map((r, i) => (
                  <Row
                    key={r.source_type + r.source_id}
                    first={!i && tab !== "Statement"}
                    title={r.challan_no ?? t(`web.ledger.source.${r.source_type}`)}
                    detail={[
                      r.business_date,
                      summary.trips.get(r.source_id)?.rows[0]?.vehicle,
                      r.method && t(`payment.${r.method}`),
                      ...(summary.trips
                        .get(r.source_id)
                        ?.rows.map((l) => `${l.material} ${formatQuantity(l.qty)} ${t(`units.${l.unit}`)}`) ??
                        []),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    right={
                      r.source_type === "trip" &&
                      !r.debit_paise &&
                      !r.credit_paise &&
                      summary.trips.get(r.source_id)?.value !== 0 ? undefined : (
                        <View style={styles.owedBox}>
                          <CabinText strong style={r.credit_paise > 0 ? { color: palette.green } : undefined}>
                            {(r.credit_paise > 0 ? "− " : "+ ") +
                              formatPaise(r.credit_paise || r.debit_paise)}
                          </CabinText>
                          {tab === "Statement" && hasLedgerMoney && (
                            <CabinText style={kit.muted}>{balanceText(r.balance_paise)}</CabinText>
                          )}
                        </View>
                      )
                    }
                  />
                ))}
                {tab === "Statement" && hasLedgerMoney && (
                  <Row
                    title={t("Opening balance")}
                    right={<CabinText strong>{balanceText(report.opening_paise)}</CabinText>}
                  />
                )}
              </Section>
            </>
          )}
        </>
      )}
      {money && plant && (
        <RateEditor session={session} engine={engine} plant={plant} t={t} customer={current} />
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

function customerBalance(t: T, paise: number) {
  return paise < 0 ? t("{amount} advance", { amount: formatPaise(-paise) }) : formatPaise(paise);
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  trip: { paddingHorizontal: 16, paddingVertical: 13, gap: 6 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: -6 },
  divider: { borderTopWidth: 1, borderTopColor: palette.border },
  openRow: { backgroundColor: "#FFFAF5" },
  ended: { opacity: 0.7 },
  tripHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  challan: { fontSize: 18 },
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
  small: { fontSize: 13, textAlign: "center" },
  net: { fontSize: 22, lineHeight: 30 },
  owed: { color: palette.red },
  owedBox: { alignItems: "flex-end" },
  overdue: { fontSize: 13 },
  money: { overflow: "hidden" },
  moneyHead: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 6 },
  moneyTitle: { fontSize: 17 },
  moneyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  moneyTotal: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 14,
    backgroundColor: palette.brandSoft,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  struck: { textDecorationLine: "line-through", color: palette.secondary },
});
