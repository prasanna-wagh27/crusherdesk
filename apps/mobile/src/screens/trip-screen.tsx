import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import {
  challanSeriesPrefix,
  FREIGHT_PAYEES,
  formatReg,
  normalizeReg,
  UNIT_CODES,
} from "@crusherdesk/shared";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import {
  Button,
  Card,
  Chip,
  ChipRow,
  Choices,
  Field,
  NumberInput,
  PickerSheet,
  Screen,
  SelectBox,
} from "../components/app.tsx";
import { CabinButton, CabinSheet, CabinText, palette, type T } from "../components/cabin.tsx";
import { saleValue } from "../core/activity.ts";
import type { catalog } from "../core/catalog.ts";
import {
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
  customerEditor,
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
  /** Form to add a customer; `created` gets the new customer's id so the trip picks it. */
  customerEditor?: (name: string, close: () => void, created: (id: string) => void) => ReactNode;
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
    setRestoredNote(false);
    setError("");
  }
  const [sheet, setSheet] = useState<Sheet>();
  const [creating, setCreating] = useState<string>();
  // A customer added from the picker shows up after the next sync tick; pick it as soon as it does.
  const [added, setAdded] = useState<string>();
  useEffect(() => {
    if (!added) return;
    const party = data.parties.find((p) => p.id === added);
    if (!party) return;
    setAdded(undefined);
    setDraft((old) => selectParty(old, party, old.material));
    setSheet(undefined);
  }, [added, data.parties]);
  const [photo, setPhoto] = useState<string>();
  const [gatePhoto, setGatePhoto] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
      <Screen title={t("trip.title")} onClose={onClose} closeLabel={t("common.close")}>
        <Card>
          <Text testID="cabin-draft-restored" className="font-sans text-base text-foreground">
            {t("cabin.draftRestored")}
          </Text>
          <Text className="text-lg font-strong text-foreground">
            {[draft.reg && formatReg(draft.reg), draft.party?.name, draft.material?.name]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {draft.material && (brass ? draft.brass : draft.gross) ? (
            <Text className="font-sans text-base text-foreground">
              {brass
                ? [draft.brass, t(`units.${unit}`)].join(" ")
                : [t("cabin.gross"), draft.gross, t("units.kg")].join(" ")}
            </Text>
          ) : null}
          {draft.extras.map((line) => (
            <Text key={line.material.id} className="font-sans text-base text-foreground">
              {[line.material.name, line.quantity, t(`units.${unit}`)].join(" · ")}
            </Text>
          ))}
          <Button title={t("cabin.draftKeep")} onPress={() => setRestoredNote(false)} />
          <Button variant="outline" title={t("cabin.draftStartOver")} onPress={startOver} />
        </Card>
      </Screen>
    );
  const vehicleOk = (typed: string) => /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(normalizeReg(typed));
  const quantityField = brass ? "brass" : "gross";
  return (
    <View className="flex-1" accessibilityLabel={t("trip.title")}>
      <Screen
        title={t("trip.title")}
        onClose={onClose}
        closeLabel={t("common.close")}
        footer={
          <>
            {!!(quote?.issue || error) && (
              <Text accessibilityRole="alert" className="text-base font-strong text-destructive">
                {t(quote?.issue || error)}
              </Text>
            )}
            {!error && clockUnknown && (
              <Text testID="cabin-clock-unknown" className="font-sans text-sm text-muted-foreground">
                {t("cabin.clockUnknown")}
              </Text>
            )}
            {!error && (storageWarning || (enough && !numbered)) && (
              <Text className="font-sans text-sm text-muted-foreground">
                {t(
                  storageWarning
                    ? photosAllowed
                      ? "cabin.storageWarning"
                      : "cabin.photosPaused"
                    : "cabin.numberPending",
                )}
              </Text>
            )}
            {preview && !error && preview.value !== null && (
              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-base text-muted-foreground">{t("trip.amount")}</Text>
                <Text className="text-xl font-strong text-foreground">{formatPaise(preview.value)}</Text>
              </View>
            )}
            <Button
              title={t(busy ? "cabin.working" : enough ? "cabin.save" : missing, {
                unit: t(`units.${unit}`),
              })}
              testID="cabin-trip-submit"
              onPress={submit}
              disabled={!canSave || busy}
            />
          </>
        }
      >
        <Card>
          <Field label={t("trip.vehicle")}>
            <SelectBox
              testID="cabin-picked-vehicle"
              value={draft.reg ? formatReg(draft.reg) : undefined}
              placeholder={t("trip.selectVehicle")}
              onPress={() => open("vehicle")}
            />
            {!draft.reg && !!recent.length && (
              <ChipRow>
                {recent.slice(0, 4).map((row) => (
                  <Chip
                    key={row.reg}
                    testID={`cabin-vehicle-${row.reg}`}
                    title={formatReg(row.reg)}
                    onPress={() => choose(row.reg)}
                  />
                ))}
              </ChipRow>
            )}
          </Field>
          <Field
            label={t("trip.customer")}
            hint={
              draft.party?.credit === "block"
                ? t("cabin.creditBlockShort")
                : draft.party?.credit === "warn"
                  ? t("cabin.creditWarn")
                  : undefined
            }
          >
            <SelectBox
              value={draft.party?.name}
              hint={draft.site?.name}
              placeholder={t("trip.selectCustomer")}
              onPress={() => open("party")}
            />
          </Field>
          <Field label={t("trip.material")}>
            <Choices
              options={data.materials.slice(0, 6).map((m) => ({ id: m.id, title: m.name }))}
              value={draft.material?.id}
              onChange={(id) => {
                update("material", data.materials.find((m) => m.id === id) ?? null);
                setError("");
              }}
            />
            {data.materials.length > 6 && (
              <Button variant="ghost" title={t("cabin.seeAll")} onPress={() => open("material")} />
            )}
          </Field>
          <Field label={brass ? t("trip.quantity") : t("cabin.gross")}>
            <NumberInput
              testID="cabin-qty"
              value={draft[quantityField]}
              onChange={(value) => {
                update(quantityField, value);
                setError("");
              }}
              unit={brass ? t(`units.${unit}`) : t("units.kg")}
              decimals={brass ? 3 : 0}
            />
            {!brass && (
              <View className="flex-row items-center justify-between gap-3">
                <Chip title={`${t("cabin.tare")}: ${draft.tare || "—"}`} onPress={() => open("tare")} />
                <Text className="text-base font-strong text-foreground">
                  {t("cabin.net")}:{" "}
                  {net !== null ? `${formatQuantity(net)} ${t(`units.${unit}`)}` : (reading.net ?? "—")}
                </Text>
              </View>
            )}
          </Field>
        </Card>

        <Button
          variant="outline"
          icon={more ? "minus" : "plus"}
          title={t(money && showCharges ? "mobile.cabin.optional" : "mobile.tripOptions")}
          onPress={() => setMore(!more)}
        />
        {(more ||
          Boolean(draft.freight || draft.discount || draft.gate || draft.pass || draft.extras.length)) && (
          <ChipRow>
            {money && !showCharges && (
              <Chip title={t("mobile.tripCharges")} onPress={() => setFinance(true)} />
            )}
            {money && showCharges && (
              <Chip
                title={t("cabin.chip.freight")}
                on={Boolean(draft.freight)}
                onPress={() => open("freight")}
              />
            )}
            {money && showCharges && canDiscount && (hasRate || Boolean(draft.discount)) && (
              <Chip
                title={t("cabin.chip.discount")}
                on={Boolean(draft.discount)}
                onPress={() => open("discount")}
              />
            )}
            <Chip
              title={t("cabin.chip.moreMaterial")}
              on={draft.extras.length > 0}
              onPress={() => open("extras")}
            />
            {(!money || showCharges) && (
              <Chip
                title={t("cabin.chip.cashReceived")}
                on={Boolean(draft.gate)}
                onPress={() => open("gate")}
              />
            )}
            {plant.royaltyMode === "per_trip" && (
              <Chip title={t("cabin.chip.pass")} on={Boolean(draft.pass)} onPress={() => open("pass")} />
            )}
            {draft.party && (
              <Chip title={`+ ${t("trip.site")}`} on={Boolean(draft.site)} onPress={() => open("site")} />
            )}
            <Chip
              title={t(photo ? "trip.retake" : "cabin.scanSlip")}
              disabled={!photosAllowed}
              onPress={() => scanSlip()}
            />
          </ChipRow>
        )}
        {preview && !error && preview.lines.length > 1 && (
          <View className="gap-1">
            {preview.lines.map((l, position) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: read-only lines can repeat a material and quantity.
              <Text key={position} className="font-sans text-sm text-muted-foreground">
                {[l.material.name, formatQuantity(l.qty), t(`units.${l.material.unit}`)].join(" ")}
                {l.rate ? ` × ${formatPaise(l.rate)}` : ""}
              </Text>
            ))}
          </View>
        )}
      </Screen>

      <PickerSheet
        open={sheet === "vehicle"}
        vehicle
        title={t("trip.selectVehicle")}
        searchPlaceholder={t("mobile.cabin.plateSearch")}
        emptyText={t("mobile.add.plateHint")}
        current={draft.reg}
        onClose={() => setSheet(undefined)}
        onChoose={choose}
        options={data.vehicles.map((v) => {
          const last = recent.find((r) => r.reg === v.reg)?.partyName;
          return {
            id: v.reg,
            title: formatReg(v.reg),
            hint: last ? `${t("mobile.cabin.lastTrip")} · ${last}` : undefined,
          };
        })}
        add={{
          label: (typed) => t("mobile.add.plate", { plate: formatReg(typed) }),
          valid: vehicleOk,
          onAdd: (typed) => choose(normalizeReg(typed)),
        }}
      />
      <PickerSheet
        open={sheet === "party" && !(creating !== undefined && customerEditor)}
        title={t("trip.selectCustomer")}
        searchPlaceholder={t("trip.searchCustomer")}
        emptyText={t("mobile.add.none")}
        current={draft.party?.id}
        onClose={() => setSheet(undefined)}
        options={data.parties.map((p) => ({
          id: p.id,
          title: p.name,
          hint: [
            p.credit === "block"
              ? t("cabin.creditBlockShort")
              : p.credit === "warn"
                ? t("cabin.creditWarn")
                : "",
            p.address,
            p.phone,
          ]
            .filter(Boolean)
            .join(" · "),
        }))}
        add={
          customerEditor
            ? {
                label: (typed) => (typed ? t("mobile.add.named", { name: typed }) : t("Add customer")),
                onAdd: (typed) => setCreating(typed),
              }
            : undefined
        }
        onChoose={(id) => {
          const party = data.parties.find((p) => p.id === id);
          if (!party) return;
          setDraft((old) => selectParty(old, party, old.material));
          setSheet(undefined);
        }}
      />
      {sheet === "party" &&
        creating !== undefined &&
        customerEditor?.(
          creating,
          () => setCreating(undefined),
          (id) => setAdded(id),
        )}
      <PickerSheet
        open={sheet === "material"}
        title={t("trip.material")}
        searchPlaceholder={t("common.search")}
        emptyText={t("mobile.add.none")}
        current={draft.material?.id}
        onClose={() => setSheet(undefined)}
        options={data.materials.map((material) => ({ id: material.id, title: material.name }))}
        onChoose={(id) => {
          update("material", data.materials.find((m) => m.id === id) ?? null);
          setSheet(undefined);
        }}
      />
      <PickerSheet
        open={sheet === "site"}
        title={t("trip.site")}
        searchPlaceholder={t("common.search")}
        emptyText={t("mobile.add.none")}
        current={draft.site?.id ?? ""}
        onClose={() => setSheet(undefined)}
        options={[
          { id: "", title: t("trip.noSite") },
          ...data.sites
            .filter((site) => site.partyId === draft.party?.id)
            .map((site) => ({ id: site.id, title: site.name })),
        ]}
        onChoose={(id) => {
          update("site", data.sites.find((s) => s.id === id) ?? null);
          setSheet(undefined);
        }}
      />
      <PickerSheet
        open={sheet === "pass"}
        title={t("challan.pass")}
        searchPlaceholder={t("common.search")}
        emptyText={t("mobile.add.none")}
        current={draft.pass?.id ?? ""}
        onClose={() => setSheet(undefined)}
        options={[
          { id: "", title: t("trip.noRoyalty") },
          ...data.passes.map((pass) => ({ id: pass.id, title: pass.no })),
        ]}
        onChoose={(id) => {
          update("pass", data.passes.find((p) => p.id === id) ?? null);
          setSheet(undefined);
        }}
      />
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
                    <Chip
                      key={id}
                      title={t(`web.trips.freight.${id}`)}
                      on={(draft.freightBasis ?? "fixed") === id}
                      onPress={() => update("freightBasis", id)}
                    />
                  ))}
                </ChipRow>
                {draft.freightBasis === "per_unit" && (
                  <ChipRow>
                    {UNIT_CODES.map((unit) => (
                      <Chip
                        key={unit}
                        title={t(`units.${unit}`)}
                        on={(draft.freightUnit ?? "ton") === unit}
                        onPress={() => update("freightUnit", unit)}
                      />
                    ))}
                  </ChipRow>
                )}
                {draft.freightBasis === "per_ton_km" && (
                  <TextInput
                    className="font-sans min-h-14 rounded-lg border border-border px-3 text-foreground"
                    keyboardType="decimal-pad"
                    accessibilityLabel={t("web.trips.distance")}
                    placeholder={t("web.trips.distance")}
                    value={draft.freightKm ?? ""}
                    onChangeText={(value) => update("freightKm", value)}
                  />
                )}
                <ChipRow>
                  {FREIGHT_PAYEES.map((id) => (
                    <Chip
                      key={id}
                      title={t(`web.reports.payee.${id}`)}
                      on={(draft.freightPayee ?? "own") === id}
                      onPress={() => update("freightPayee", id)}
                    />
                  ))}
                </ChipRow>
                {draft.freightPayee === "transporter" && (
                  <ChipRow>
                    {data.transporters.map((p) => (
                      <Chip
                        key={p.id}
                        title={p.name}
                        on={draft.transporter === p.id}
                        onPress={() => update("transporter", p.id)}
                      />
                    ))}
                  </ChipRow>
                )}
                <Chip
                  title={t("web.trips.billFreight")}
                  on={draft.freightBilled ?? true}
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
  const scale = sheet === "tare" ? 0 : 2;
  return (
    <CabinSheet title={t(`cabin.number.${sheet}`)} t={t} onClose={onClose}>
      <NumberInput
        value={number}
        onChange={setNumber}
        decimals={scale}
        unit={sheet === "tare" ? t("units.kg") : "₹"}
      />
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
          <CabinText strong>{choice.name}</CabinText>
          <NumberInput value={qty} onChange={setQty} decimals={3} unit={t(`units.${unit}`)} />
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
  badgeDone: { backgroundColor: palette.brand, borderColor: palette.brand },
  badgeText: { fontSize: 15, color: palette.secondary },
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
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  pickedIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palette.brandSoft,
  },
  pickedText: { flex: 1 },
  pickedLabel: { fontSize: 13, color: palette.secondary },
  pickedValue: { fontSize: 17 },
  pickedChange: { flexDirection: "row", alignItems: "center", gap: 4 },
  pickedChangeText: { color: palette.brand, fontSize: 14 },
  material: { flexGrow: 1, flexBasis: "45%" },
  picker: { alignItems: "flex-start", minHeight: 60 },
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
