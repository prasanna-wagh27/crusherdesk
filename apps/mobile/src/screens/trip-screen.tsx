import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import { challanSeriesPrefix, FREIGHT_PAYEES, normalizeReg, UNIT_CODES } from "@crusherdesk/shared";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import {
  BigNumericPad,
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  ChipRow,
  CloseButton,
  Icon,
  type IconName,
  palette,
  type T,
} from "../components/cabin.tsx";
import { saleValue } from "../core/activity.ts";
import type { catalog } from "../core/catalog.ts";
import {
  appendDigit,
  type Draft,
  decimal,
  draftStarted,
  emptyDraft,
  type Material,
  measured,
  netInUnit,
  type Plant,
  packDraft,
  quoteTrip,
  type Receipt,
  selectParty,
  selectVehicle,
  unpackDraft,
} from "../core/trip.ts";

type Data = ReturnType<typeof catalog>;
type Sheet =
  | "vehicle"
  | "party"
  | "material"
  | "site"
  | "tare"
  | "freight"
  | "discount"
  | "extras"
  | "gate"
  | "pass";
type EditNumber = "tare" | "freight" | "discount" | "gate";

export function TripScreen({
  t,
  plant,
  data,
  prices,
  hideMoney,
  canDiscount = true,
  printOnline,
  numberAvailable,
  photosAllowed,
  storageWarning,
  clockUnknown,
  onSave,
  capturePhoto,
  onReceipt,
  onClose,
  businessDate,
  savedDraft,
  keepDraft,
}: {
  t: T;
  plant: Plant;
  data: Data;
  prices: Parameters<typeof quoteTrip>[0]["rates"];
  hideMoney: boolean;
  /** Operators trip at the rates the owner or accountant set, so they get no discount chip. */
  canDiscount?: boolean;
  printOnline: boolean;
  numberAvailable: (prefix: string) => boolean;
  photosAllowed: boolean;
  storageWarning: boolean;
  clockUnknown?: boolean;
  onSave: (draft: Draft, photo: string | undefined, gatePhoto?: string) => Promise<Receipt>;
  capturePhoto: () => Promise<string | undefined>;
  onReceipt: (receipt: Receipt) => void;
  /** The × in the trip header: back to Home. */
  onClose: () => void;
  /** Today's business date; a draft kept from another day is not restored. */
  businessDate?: string;
  /** The half-filled trip kept for this plant, read once when the screen opens. */
  savedDraft?: string;
  /** Keeps the half-filled trip (null clears it) so a lock, × or plant switch doesn't lose it. */
  keepDraft?: (packed: string | null) => void;
}) {
  const [restored] = useState(() => (businessDate ? unpackDraft(savedDraft, businessDate, data) : null));
  const [draft, setDraft] = useState<Draft>(() => restored ?? emptyDraft());
  const [restoredNote, setRestoredNote] = useState(Boolean(restored));
  const kept = useRef(savedDraft ?? "");
  useEffect(() => {
    if (!keepDraft || !businessDate) return;
    const packed = draftStarted(draft) ? packDraft(draft, businessDate) : "";
    if (packed === kept.current) return;
    kept.current = packed;
    keepDraft(packed || null);
  }, [draft, businessDate, keepDraft]);
  function startOver() {
    setDraft(emptyDraft());
    setFinance(false);
    setPhoto(undefined);
    setGatePhoto(undefined);
    setReplaceNext(true);
    setRestoredNote(false);
    setError("");
  }
  const [sheet, setSheet] = useState<Sheet>();
  const [plate, setPlate] = useState("");
  const [photo, setPhoto] = useState<string>();
  const [gatePhoto, setGatePhoto] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replaceNext, setReplaceNext] = useState(true);
  const [more, setMore] = useState(false);
  const [finance, setFinance] = useState(false);
  const reading = measured(draft, plant.mode);
  const unit = plant.defaultUnit ?? "brass";
  const net = netInUnit(reading.net, plant, draft.material);
  const brass = plant.mode === "brass_only";
  const money = !hideMoney;
  const enough = Boolean(draft.reg && draft.party && draft.material && (brass ? reading.brass : reading.net));
  const quote = useMemo(() => {
    if (!enough || hideMoney) return;
    try {
      const { price, details } = quoteTrip({
        draft,
        plant,
        hideMoney,
        canDiscount,
        canOverrideCredit: true,
        rates: prices,
        now: new Date(),
      });
      const value = saleValue(
        price?.totalPaise,
        details.map((l) => ({ ratePaise: l.rate })),
      );
      return { preview: { value, lines: details } };
    } catch (cause) {
      return {
        issue: cause instanceof Error && cause.message.startsWith("cabin.") ? cause.message : "cabin.invalid",
      };
    }
  }, [draft, plant, prices, enough, canDiscount, hideMoney]);
  const preview = quote?.preview;
  const hasRate = preview?.lines.some((line) => line.rate > 0) ?? false;
  const showCharges = hasRate || finance || Boolean(draft.discount || draft.freight || draft.gate);
  const canSave = enough && !quote?.issue;
  const prefix = challanSeriesPrefix(
    plant.code,
    plant.gst && draft.party?.gst === 1,
    plant.royaltyMode !== "off",
  );
  const numbered = numberAvailable(prefix);
  const open = (value: Sheet) => {
    setSheet(value);
    setError("");
  };
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const submitLock = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const ready = Boolean(draft.reg && draft.party && draft.material);
  useEffect(() => {
    if (!ready || restoredNote) return;
    const frame = requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: more || finance }));
    return () => cancelAnimationFrame(frame);
  }, [ready, restoredNote, more, finance]);
  const recent = data.hints.length
    ? data.hints
    : data.vehicles.slice(0, 8).map((v) => ({
        reg: v.reg,
        vehicleId: v.id,
        partyId: "",
        partyName: "",
        siteId: null,
        siteName: null,
        materialId: "",
      }));
  // Four picks in order (vehicle, customer, material, quantity); nothing is filled in from earlier trips.
  function choose(reg: string) {
    const vehicle = data.vehicles.find((v) => v.reg === reg) ?? null;
    setDraft((old) => selectVehicle(vehicle, reg, old));
    setRestoredNote(false);
    setSheet(undefined);
  }
  function scanSlip(forGate = false) {
    void capturePhoto()
      .then((result) => {
        if (result) (forGate ? setGatePhoto : setPhoto)(result);
      })
      .catch(() => {
        setSheet(undefined);
        setError("cabin.cameraPermission");
      });
  }
  function submit() {
    if (!canSave || submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    void onSave(draft, photo, gatePhoto)
      .then((receipt) => {
        // Saving leaves this screen at once, so the kept draft is cleared here, not by the effect.
        kept.current = "";
        keepDraft?.(null);
        setDraft(emptyDraft());
        setPhoto(undefined);
        setGatePhoto(undefined);
        setReplaceNext(true);
        onReceipt(receipt);
      })
      .catch((error: unknown) =>
        setError(
          error instanceof Error && error.message.startsWith("cabin.") ? error.message : "cabin.invalid",
        ),
      )
      .finally(() => {
        submitLock.current = false;
        setBusy(false);
      });
  }
  function enter(key: string) {
    const field = brass ? "brass" : "gross";
    update(field, appendDigit(replaceNext ? "" : draft[field], key, brass ? 3 : 0));
    setReplaceNext(false);
    setError("");
  }

  const step = (n: number, title: string, done: boolean, children: ReactNode) => (
    <CabinCard style={styles.step}>
      <View style={styles.stepHead}>
        <View style={[styles.badge, done && styles.badgeDone]}>
          <CabinText strong style={[styles.badgeText, done && styles.badgeTextDone]}>
            {done ? "✓" : n}
          </CabinText>
        </View>
        <CabinText strong style={styles.stepTitle}>
          {title}
        </CabinText>
      </View>
      {children}
    </CabinCard>
  );
  // What to do next, shown above Save until the trip is complete.
  const missing = !draft.reg
    ? "trip.selectVehicle"
    : !draft.party
      ? "trip.selectCustomer"
      : !draft.material
        ? "trip.selectMaterial"
        : brass
          ? "trip.enterQty"
          : "cabin.gross";

  if (restoredNote)
    return (
      <View style={styles.body}>
        <View style={styles.top}>
          <CloseButton label={t("common.close")} onPress={onClose} />
          <CabinText strong style={styles.topTitle}>
            {t("trip.title")}
          </CabinText>
        </View>
        <ScrollView contentContainerStyle={styles.steps}>
          <CabinCard style={styles.step}>
            <CabinText testID="cabin-draft-restored">{t("cabin.draftRestored")}</CabinText>
            <CabinText>
              {[draft.reg, draft.party?.name, draft.material?.name].filter(Boolean).join(" · ")}
            </CabinText>
            {draft.material && (brass ? draft.brass : draft.gross) ? (
              <CabinText strong>
                {brass
                  ? [draft.brass, t(`units.${unit}`)].join(" ")
                  : [
                      t("cabin.gross"),
                      draft.gross,
                      t("units.kg"),
                      reading.net ? [t("cabin.net"), reading.net, t("units.kg")].join(" ") : "",
                    ].join(" ")}
              </CabinText>
            ) : null}
            {draft.extras.map((line) => (
              <CabinText key={line.material.id}>
                {[line.material.name, line.quantity, t(`units.${unit}`)].join(" · ")}
              </CabinText>
            ))}
            <View style={styles.wrap}>
              <CabinButton title={t("cabin.draftKeep")} onPress={() => setRestoredNote(false)} height={56} />
              <CabinButton title={t("cabin.draftStartOver")} onPress={startOver} height={56} />
            </View>
          </CabinCard>
        </ScrollView>
      </View>
    );
  return (
    <View style={styles.body} accessibilityLabel={t("trip.title")}>
      <View style={styles.top}>
        <CloseButton label={t("common.close")} onPress={onClose} />
        <CabinText strong accessibilityRole="header" style={styles.topTitle}>
          {t("trip.title")}
        </CabinText>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={styles.steps} keyboardShouldPersistTaps="handled">
        {draft.reg ? (
          <Picked
            t={t}
            icon="truck"
            label={t("trip.vehicle")}
            value={displayPlate(draft.reg)}
            testID="cabin-picked-vehicle"
            onPress={() => {
              setPlate("");
              open("vehicle");
            }}
          />
        ) : (
          step(
            1,
            t("trip.vehicle"),
            Boolean(draft.reg),
            <>
              <CabinButton
                title={draft.reg ? displayPlate(draft.reg) : t("trip.selectVehicle")}
                selected={Boolean(draft.reg)}
                onPress={() => {
                  setPlate("");
                  open("vehicle");
                }}
                style={[styles.picker, !draft.reg && styles.dashed]}
              />
              {!!recent.length && <CabinText style={styles.hint}>{t("trip.recentTap")}</CabinText>}
              <View style={styles.wrap}>
                {recent.slice(0, 4).map((row) => (
                  <CabinButton
                    key={row.reg}
                    testID={`cabin-vehicle-${row.reg}`}
                    title={displayPlate(row.reg)}
                    selected={draft.reg === row.reg}
                    onPress={() => choose(row.reg)}
                    height={56}
                    style={styles.plate}
                  />
                ))}
              </View>
            </>,
          )
        )}
        {draft.party ? (
          <Picked
            t={t}
            icon="user"
            label={t("trip.customer")}
            value={draft.party.name}
            hint={
              draft.party.credit === "block"
                ? t("cabin.creditBlockShort")
                : draft.party.credit === "warn"
                  ? t("cabin.creditWarn")
                  : draft.site?.name
            }
            onPress={() => open("party")}
          />
        ) : (
          step(
            2,
            t("trip.customer"),
            Boolean(draft.party),
            <CabinButton
              title={t("trip.selectCustomer")}
              icon="user"
              onPress={() => open("party")}
              disabled={!draft.reg}
              style={[styles.picker, !draft.party && styles.dashed]}
            />,
          )
        )}
        {draft.material ? (
          <Picked
            t={t}
            icon="layers"
            label={t("trip.material")}
            value={draft.material.name}
            onPress={() => open("material")}
          />
        ) : (
          draft.party &&
          step(
            3,
            t("trip.material"),
            Boolean(draft.material),
            <View style={styles.wrap}>
              {data.materials.slice(0, 6).map((material) => (
                <CabinButton
                  key={material.id}
                  title={material.name}
                  selected={draft.material?.id === material.id}
                  disabled={!draft.party}
                  height={56}
                  style={styles.material}
                  onPress={() => {
                    update("material", material);
                    setError("");
                  }}
                />
              ))}
              {data.materials.length > 6 && (
                <CabinButton
                  title={t("cabin.seeAll")}
                  onPress={() => open("material")}
                  style={styles.material}
                />
              )}
            </View>,
          )
        )}
        {ready &&
          step(
            4,
            t("trip.quantity"),
            Boolean(brass ? reading.brass : reading.net),
            <>
              <View style={styles.readouts}>
                <View
                  style={[styles.readout, (brass ? draft.brass : draft.gross) !== "" && styles.readoutOn]}
                >
                  <CabinText style={styles.readLabel}>{t(brass ? `units.${unit}` : "cabin.gross")}</CabinText>
                  <CabinText
                    strong
                    testID="cabin-qty"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[styles.bigNumber, !(brass ? draft.brass : draft.gross) && styles.placeholder]}
                  >
                    {(brass ? draft.brass : draft.gross) || "0"}
                  </CabinText>
                </View>
                {!brass && (
                  <CabinButton
                    title={draft.tare || "—"}
                    hint={t("cabin.tare")}
                    label={t("cabin.editTare")}
                    onPress={() => open("tare")}
                    style={styles.tare}
                  />
                )}
                {!brass && (
                  <View style={styles.readout}>
                    <CabinText style={styles.readLabel}>
                      {net !== null ? t(`units.${unit}`) : t("cabin.net")}
                    </CabinText>
                    <CabinText
                      strong
                      accessibilityLabel={t("cabin.net")}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.55}
                      style={styles.bigNumber}
                    >
                      {net !== null ? formatQuantity(net) : (reading.net ?? "—")}
                    </CabinText>
                  </View>
                )}
              </View>
              <BigNumericPad t={t} decimal={brass} onKey={enter} />
            </>,
          )}
        {ready && (
          <CabinButton
            icon={more ? "minus" : "plus"}
            title={t("mobile.tripOptions")}
            label={t("mobile.tripOptions")}
            onPress={() => setMore(!more)}
            style={styles.picker}
          />
        )}
        {(more ||
          Boolean(draft.freight || draft.discount || draft.gate || draft.pass || draft.extras.length)) && (
          <View style={styles.wrap}>
            {money && !showCharges && (
              <CabinButton
                title={t("mobile.tripCharges")}
                onPress={() => setFinance(true)}
                style={styles.chip}
              />
            )}
            {money && showCharges && (
              <>
                <CabinButton
                  title={t("cabin.chip.freight")}
                  selected={Boolean(draft.freight)}
                  onPress={() => open("freight")}
                  style={styles.chip}
                />
                {canDiscount && (hasRate || Boolean(draft.discount)) && (
                  <CabinButton
                    title={t("cabin.chip.discount")}
                    selected={Boolean(draft.discount)}
                    onPress={() => open("discount")}
                    style={styles.chip}
                  />
                )}
              </>
            )}
            <CabinButton
              title={t("cabin.chip.moreMaterial")}
              selected={draft.extras.length > 0}
              onPress={() => open("extras")}
              style={styles.chip}
            />
            {(!money || showCharges) && (
              <CabinButton
                title={t("cabin.chip.cashReceived")}
                selected={Boolean(draft.gate)}
                onPress={() => open("gate")}
                style={styles.chip}
              />
            )}
            {plant.royaltyMode === "per_trip" && (
              <CabinButton
                title={t("cabin.chip.pass")}
                selected={Boolean(draft.pass)}
                onPress={() => open("pass")}
                style={styles.chip}
              />
            )}
            {draft.party && (
              <CabinButton
                title={`+ ${t("trip.site")}`}
                selected={Boolean(draft.site)}
                onPress={() => open("site")}
                style={styles.chip}
              />
            )}
            <CabinButton
              title={t(photo ? "trip.retake" : "cabin.scanSlip")}
              disabled={!photosAllowed}
              onPress={() => scanSlip()}
              style={styles.chip}
            />
          </View>
        )}
        {preview && !error && (
          <View style={styles.quote}>
            <View style={styles.summary}>
              {preview.lines.map((l, position) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: read-only lines can repeat a material and quantity.
                <CabinText key={position} style={styles.hint}>
                  {[l.material.name, formatQuantity(l.qty), t(`units.${l.material.unit}`)].join(" ")}
                  {l.rate ? ` × ${formatPaise(l.rate)}` : ""}
                </CabinText>
              ))}
              {preview.lines.some((l) => !l.rate) && (
                <CabinText strong style={styles.hint}>
                  {t(preview.value === null ? "mobile.noRate" : "mobile.partial")}
                </CabinText>
              )}
            </View>
            {preview.value !== null && (
              <CabinText strong style={styles.topTitle}>
                {formatPaise(preview.value)}
              </CabinText>
            )}
          </View>
        )}
      </ScrollView>
      <View style={styles.footer}>
        {!!(quote?.issue || error) && (
          <CabinText strong accessibilityRole="alert" style={styles.warningText}>
            {t(quote?.issue || error)}
          </CabinText>
        )}
        {!error && clockUnknown && (
          <CabinText testID="cabin-clock-unknown" style={styles.note}>
            {t("cabin.clockUnknown")}
          </CabinText>
        )}
        {!error && (storageWarning || (enough && !numbered)) && (
          <CabinText style={styles.note}>
            {t(
              storageWarning
                ? photosAllowed
                  ? "cabin.storageWarning"
                  : "cabin.photosPaused"
                : "cabin.numberPending",
            )}
          </CabinText>
        )}
        {/* Fixed-height slot: the hint vanishing must not resize the footer and shift the keypad under the finger. */}
        {!error && (
          <View style={styles.missingSlot}>
            {!enough && (
              <CabinText strong style={styles.note}>
                {t(missing, { unit: t(`units.${unit}`) })}
              </CabinText>
            )}
          </View>
        )}
        <CabinButton
          height={60}
          tone="primary"
          title={t(busy ? "cabin.working" : printOnline && numbered ? "trip.saveAndPrint" : "cabin.save")}
          testID="cabin-trip-submit"
          onPress={submit}
          loading={busy}
          disabled={!canSave}
        />
      </View>

      {sheet === "vehicle" && (
        <CabinSheet t={t} title={t("cabin.addVehicle")} onClose={() => setSheet(undefined)}>
          <TextInput
            style={styles.textInput}
            autoCapitalize="characters"
            maxLength={20}
            value={plate}
            onChangeText={setPlate}
            accessibilityLabel={t("web.trips.newPlate")}
            placeholder={t("web.trips.newPlate")}
            placeholderTextColor={palette.secondary}
          />
          {normalizeReg(plate) && (
            <CabinButton
              tone="primary"
              title={t("web.trips.usePlate")}
              onPress={() => choose(normalizeReg(plate))}
            />
          )}
          {data.vehicles
            .filter((v) => !normalizeReg(plate) || v.reg.includes(normalizeReg(plate)))
            .slice(0, 24)
            .map((v) => (
              <CabinButton key={v.id} title={displayPlate(v.reg)} onPress={() => choose(v.reg)} />
            ))}
        </CabinSheet>
      )}
      {sheet === "party" && (
        <Picker
          title={t("trip.selectCustomer")}
          t={t}
          close={() => setSheet(undefined)}
          options={data.parties.map((party) => ({
            id: party.id,
            title: party.name,
            // Say up front that trips are paused, instead of only when Save is pressed.
            hint:
              party.credit === "block"
                ? t("cabin.creditBlockShort")
                : party.credit === "warn"
                  ? t("cabin.creditWarn")
                  : undefined,
          }))}
          choose={(id) => {
            const party = data.parties.find((p) => p.id === id)!;
            setDraft((old) => selectParty(old, party, old.material));
            setSheet(undefined);
          }}
        />
      )}
      {sheet === "material" && (
        <Picker
          title={t("trip.material")}
          t={t}
          close={() => setSheet(undefined)}
          options={data.materials.map((material) => ({ id: material.id, title: material.name }))}
          choose={(id) => {
            update("material", data.materials.find((m) => m.id === id)!);
            setSheet(undefined);
          }}
        />
      )}
      {sheet === "site" && (
        <Picker
          title={t("trip.site")}
          t={t}
          close={() => setSheet(undefined)}
          options={[
            { id: "", title: t("trip.noSite") },
            ...data.sites
              .filter((site) => site.partyId === draft.party?.id)
              .map((site) => ({ id: site.id, title: site.name })),
          ]}
          choose={(id) => {
            update("site", data.sites.find((s) => s.id === id) ?? null);
            setSheet(undefined);
          }}
        />
      )}
      {sheet === "pass" && (
        <Picker
          title={t("challan.pass")}
          t={t}
          close={() => setSheet(undefined)}
          options={[
            { id: "", title: t("trip.noRoyalty") },
            ...data.passes.map((pass) => ({ id: pass.id, title: pass.no })),
          ]}
          choose={(id) => {
            update("pass", data.passes.find((p) => p.id === id) ?? null);
            setSheet(undefined);
          }}
        />
      )}
      {(sheet === "tare" || sheet === "freight" || sheet === "discount" || sheet === "gate") && (
        <NumberSheet
          t={t}
          sheet={sheet}
          value={draft[sheet]}
          freightFields={
            sheet === "freight" ? (
              <>
                <ChipRow>
                  {(["fixed", "per_unit", "per_ton_km"] as const).map((id) => (
                    <CabinButton
                      key={id}
                      title={t(`web.trips.freight.${id}`)}
                      selected={(draft.freightBasis ?? "fixed") === id}
                      onPress={() => update("freightBasis", id)}
                    />
                  ))}
                </ChipRow>
                {draft.freightBasis === "per_unit" && (
                  <ChipRow>
                    {UNIT_CODES.map((unit) => (
                      <CabinButton
                        key={unit}
                        title={t(`units.${unit}`)}
                        selected={(draft.freightUnit ?? "ton") === unit}
                        onPress={() => update("freightUnit", unit)}
                      />
                    ))}
                  </ChipRow>
                )}
                {draft.freightBasis === "per_ton_km" && (
                  <TextInput
                    className="min-h-14 rounded-lg border border-border px-3 text-foreground"
                    keyboardType="decimal-pad"
                    accessibilityLabel={t("web.trips.distance")}
                    placeholder={t("web.trips.distance")}
                    value={draft.freightKm ?? ""}
                    onChangeText={(value) => update("freightKm", value)}
                  />
                )}
                <ChipRow>
                  {FREIGHT_PAYEES.map((id) => (
                    <CabinButton
                      key={id}
                      title={t(`web.reports.payee.${id}`)}
                      selected={(draft.freightPayee ?? "own") === id}
                      onPress={() => update("freightPayee", id)}
                    />
                  ))}
                </ChipRow>
                {draft.freightPayee === "transporter" && (
                  <ChipRow>
                    {data.transporters.map((p) => (
                      <CabinButton
                        key={p.id}
                        title={p.name}
                        selected={draft.transporter === p.id}
                        onPress={() => update("transporter", p.id)}
                      />
                    ))}
                  </ChipRow>
                )}
                <CabinButton
                  title={t("web.trips.billFreight")}
                  selected={draft.freightBilled ?? true}
                  onPress={() => update("freightBilled", !(draft.freightBilled ?? true))}
                />
              </>
            ) : undefined
          }
          method={draft.method}
          onMethod={(method) => update("method", method)}
          onClose={() => setSheet(undefined)}
          onSet={(field, input) => {
            update(field, input);
            setSheet(undefined);
          }}
          canPhoto={photosAllowed}
          photo={Boolean(sheet === "gate" ? gatePhoto : photo)}
          onPhoto={() => scanSlip(sheet === "gate")}
        />
      )}
      {sheet === "extras" && (
        <Extras
          t={t}
          unit={unit}
          existing={draft.extras}
          materials={data.materials}
          onClose={() => setSheet(undefined)}
          onSave={(value) => {
            update("extras", value);
            setSheet(undefined);
          }}
        />
      )}
    </View>
  );
}

function Picker({
  title,
  t,
  options,
  choose,
  close,
}: {
  title: string;
  t: T;
  options: { id: string; title: string; hint?: string }[];
  choose: (id: string) => void;
  close: () => void;
}) {
  const [search, setSearch] = useState("");
  const matches = options.filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <CabinSheet title={title} t={t} onClose={close}>
      <TextInput
        value={search}
        onChangeText={setSearch}
        style={styles.textInput}
        accessibilityLabel={t("web.ops.find")}
        placeholder={t("web.ops.find")}
        placeholderTextColor={palette.secondary}
      />
      {matches.slice(0, 60).map((item) => (
        <CabinButton key={item.id} title={item.title} hint={item.hint} onPress={() => choose(item.id)} />
      ))}
      {matches.length > 60 && (
        <CabinText>{t("cabin.morePartiesSearch", { n: matches.length - 60 })}</CabinText>
      )}
      {matches.length === 0 && <CabinText>{t("web.ops.noMatches")}</CabinText>}
    </CabinSheet>
  );
}

function NumberSheet({
  t,
  sheet,
  value,
  method,
  onSet,
  onClose,
  onMethod,
  canPhoto,
  photo,
  onPhoto,
  freightFields,
}: {
  t: T;
  sheet: EditNumber;
  value: string;
  method: Draft["method"];
  onSet: (key: EditNumber, value: string) => void;
  onClose: () => void;
  onMethod: (method: Draft["method"]) => void;
  canPhoto: boolean;
  photo: boolean;
  onPhoto: () => void;
  freightFields?: ReactNode;
}) {
  const [number, setNumber] = useState(value);
  const [replace, setReplace] = useState(true);
  const scale = sheet === "tare" ? 0 : 2;
  return (
    <CabinSheet title={t(`cabin.number.${sheet}`)} t={t} onClose={onClose}>
      <CabinText strong style={styles.numberModal}>
        {number || "—"}
      </CabinText>
      {freightFields}
      {sheet === "gate" && (
        <View style={styles.row}>
          {(["cash", "upi"] as const).map((kind) => (
            <CabinButton
              key={kind}
              title={t(`payment.${kind}`)}
              selected={method === kind}
              style={styles.summary}
              onPress={() => onMethod(kind)}
            />
          ))}
        </View>
      )}
      {(sheet === "tare" || sheet === "gate") && (
        <CabinButton
          title={t(photo ? "trip.retake" : "trip.addPhoto")}
          disabled={!canPhoto}
          onPress={onPhoto}
        />
      )}
      <BigNumericPad
        t={t}
        decimal={scale > 0}
        onKey={(key) => {
          setNumber((n) => appendDigit(replace ? "" : n, key, scale));
          setReplace(false);
        }}
      />
      <CabinButton
        tone="primary"
        title={t("cabin.confirm")}
        disabled={number !== "" && decimal(number, scale) === null}
        onPress={() => onSet(sheet, number)}
      />
      {sheet !== "tare" && <CabinButton title={t("trip.removeMaterial")} onPress={() => onSet(sheet, "")} />}
    </CabinSheet>
  );
}

function Extras({
  t,
  unit,
  materials,
  existing,
  onClose,
  onSave,
}: {
  t: T;
  unit: NonNullable<Plant["defaultUnit"]>;
  materials: Material[];
  existing: Draft["extras"];
  onClose: () => void;
  onSave: (items: Draft["extras"]) => void;
}) {
  const [items, setItems] = useState(existing);
  const [choice, setChoice] = useState<Material>();
  const [qty, setQty] = useState("");
  const [query, setQuery] = useState("");
  const quantityLabel = `${choice?.name ?? ""} · ${qty || "—"} ${t(`units.${unit}`)}`;
  return (
    <CabinSheet title={t("cabin.chip.moreMaterial")} t={t} onClose={onClose}>
      {items.map((item, index) => (
        <CabinButton
          // biome-ignore lint/suspicious/noArrayIndexKey: no child state, and extras are edited by position.
          key={index}
          title={`${item.material.name} · ${item.quantity} ${t(`units.${unit}`)}`}
          hint={t("trip.removeMaterial")}
          onPress={() => setItems((old) => old.filter((_, i) => i !== index))}
        />
      ))}
      {choice ? (
        <>
          <CabinText strong>{quantityLabel}</CabinText>
          <BigNumericPad t={t} decimal onKey={(key) => setQty((old) => appendDigit(old, key, 3))} />
          <CabinButton
            tone="primary"
            title={t("trip.addMaterial")}
            disabled={!decimal(qty, 3)}
            onPress={() => {
              setItems((old) => [...old, { material: choice, quantity: qty }]);
              setChoice(undefined);
              setQty("");
            }}
          />
        </>
      ) : (
        <>
          {items.length < 9 && (
            <>
              <TextInput
                value={query}
                onChangeText={setQuery}
                style={styles.textInput}
                accessibilityLabel={t("web.ops.find")}
                placeholder={t("web.ops.find")}
                placeholderTextColor={palette.secondary}
              />
              {materials
                .filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
                .slice(0, 30)
                .map((m) => (
                  <CabinButton key={m.id} title={m.name} onPress={() => setChoice(m)} />
                ))}
            </>
          )}
          <CabinButton tone="primary" title={t("cabin.confirm")} onPress={() => onSave(items)} />
        </>
      )}
    </CabinSheet>
  );
}

/**
 * A choice already made (vehicle, customer, material): label, the picked value and "Change". Shown as a
 * filled green card, so it never looks like an empty search box still waiting for input.
 */
function Picked({
  t,
  icon,
  label,
  value,
  hint,
  onPress,
  testID,
}: {
  t: T;
  icon: IconName;
  label: string;
  value: string;
  hint?: string | undefined;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}. ${t("common.change")}`}
      onPress={onPress}
      android_ripple={{ color: palette.brandSoft }}
      style={styles.pickedRow}
    >
      <View style={styles.pickedIcon}>
        <Icon name={icon} size={20} color={palette.green} />
      </View>
      <View style={styles.pickedText}>
        <CabinText style={styles.pickedLabel}>{label}</CabinText>
        <CabinText strong numberOfLines={2} style={styles.pickedValue}>
          {value}
        </CabinText>
        {!!hint && (
          <CabinText numberOfLines={1} style={styles.pickedLabel}>
            {hint}
          </CabinText>
        )}
      </View>
      <View style={styles.pickedChange}>
        <Icon name="edit-2" size={16} color={palette.brand} />
        <CabinText strong style={styles.pickedChangeText}>
          {t("common.change")}
        </CabinText>
      </View>
    </Pressable>
  );
}

const displayPlate = (plate: string) =>
  plate.replace(/^([A-Z]{2})(\d{2})([A-Z]{1,3})(\d{1,4})$/, "$1 $2 $3 $4");
const styles = StyleSheet.create({
  body: { flex: 1 },
  steps: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  quote: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  step: { padding: 12, gap: 10 },
  stepHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  badge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeDone: { backgroundColor: palette.green, borderColor: palette.green },
  badgeText: { fontSize: 15, color: palette.secondary },
  badgeTextDone: { color: "#FFFFFF" },
  stepTitle: { fontSize: 16 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  plate: { flexGrow: 1, flexBasis: "45%" },
  pickedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#B4E5CB",
    backgroundColor: "#F3FBF6",
  },
  pickedIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#DDF3E6",
  },
  pickedText: { flex: 1 },
  pickedLabel: { fontSize: 13, color: palette.secondary },
  pickedValue: { fontSize: 17 },
  pickedChange: { flexDirection: "row", alignItems: "center", gap: 4 },
  pickedChangeText: { color: palette.brand, fontSize: 14 },
  material: { flexGrow: 1, flexBasis: "45%" },
  picker: { alignItems: "flex-start", minHeight: 60 },
  dashed: { borderStyle: "dashed", borderWidth: 1.5, borderColor: "#C8C8C8" },
  hint: { fontSize: 14, color: palette.secondary },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 4,
    minHeight: 64,
    backgroundColor: palette.card,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  topTitle: { fontSize: 22 },
  chip: { flexGrow: 1 },
  readouts: { flexDirection: "row", gap: 8 },
  readout: {
    flex: 1,
    minHeight: 72,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: palette.background,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  readLabel: { fontSize: 13, color: palette.secondary },
  bigNumber: { fontSize: 40, lineHeight: 52 },
  placeholder: { color: "#BDBDBD" },
  readoutOn: { borderColor: palette.brand, backgroundColor: palette.brandSoft },
  tare: { flex: 1, minHeight: 72 },
  warningText: { color: palette.red, textAlign: "center" },
  note: { color: palette.secondary, textAlign: "center" },
  missingSlot: { minHeight: 28, justifyContent: "center" },
  row: { flexDirection: "row", gap: 8 },
  summary: { flex: 1 },
  footer: {
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: palette.card,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  textInput: {
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: palette.border,
    borderRadius: 8,
    color: palette.text,
    backgroundColor: palette.card,
    fontSize: 16,
    paddingHorizontal: 9,
  },
  numberModal: { fontSize: 28, textAlign: "center" },
});
