import { formatPaise, formatQuantity } from "@crusherdesk/i18n";
import {
  challanSeriesPrefix,
  FREIGHT_PAYEES,
  formatReg,
  isValidReg,
  newId,
  normalizeReg,
  UNIT_CODES,
} from "@crusherdesk/shared";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import {
  Button,
  Card,
  Chip,
  ChipRow,
  Choices,
  ListGroup,
  ListRow,
  NumberInput,
  PickerSheet,
  Screen,
  SelectBox,
} from "../components/app.tsx";
import { FormStepCard, StickyFormFooter } from "../components/blocks.tsx";
import { CabinButton, CabinSheet, Money, type T } from "../components/cabin.tsx";
import { saleValue } from "../core/activity.ts";
import type { CapturePurpose } from "../core/capture.ts";
import type { catalog } from "../core/catalog.ts";
import {
  type Draft,
  decimal,
  draftIdOf,
  draftStarted,
  emptyDraft,
  type Material,
  measured,
  missingPhotos,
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

function NewVehicleSheet({
  t,
  initial,
  vehicles,
  choose,
  close,
}: {
  t: T;
  initial: string;
  vehicles: Data["vehicles"];
  choose: (reg: string, owner?: Draft["newVehicleOwner"]) => void;
  close: () => void;
}) {
  const [plate, setPlate] = useState(initial);
  const [owner, setOwner] = useState<"own" | "customer">("customer");
  const reg = normalizeReg(plate);
  const matches = vehicles.filter((v) => reg && v.reg.endsWith(reg));
  const known = matches.some((v) => v.reg === reg);
  return (
    <CabinSheet title={t("mobile.add.vehicle")} t={t} onClose={close}>
      <TextInput
        autoFocus
        autoCapitalize="characters"
        autoCorrect={false}
        testID="cabin-new-plate"
        accessibilityLabel={t("web.master.field.reg_no")}
        maxLength={20}
        placeholder={t("web.master.field.reg_no")}
        value={plate}
        onChangeText={setPlate}
        className="min-h-14 rounded-xl border-[1.5px] border-primary bg-card px-4 font-sans text-lg text-foreground"
      />
      <Text className="font-sans text-sm text-muted-foreground">{t("mobile.add.typePlate")}</Text>
      {reg.length === 4 && matches.length > 0 && (
        <ChipRow>
          {matches.map((v) => (
            <Chip key={v.id} title={formatReg(v.reg)} onPress={() => choose(v.reg)} />
          ))}
        </ChipRow>
      )}
      {!known && (
        <>
          <Text className="font-strong text-sm text-foreground">{t("web.master.field.owner_type")}</Text>
          <Choices
            options={["customer", "own"].map((id) => ({ id, title: t(`web.master.option.${id}`) }))}
            value={owner}
            onChange={(id) => setOwner(id === "own" ? "own" : "customer")}
          />
        </>
      )}
      <Button
        title={known ? formatReg(reg) : t("common.add")}
        icon={known ? "check" : "plus"}
        disabled={!known && !isValidReg(plate)}
        onPress={() => choose(reg, known ? undefined : owner)}
      />
    </CabinSheet>
  );
}

export function TripScreen({
  t,
  plant,
  data,
  prices,
  hideMoney,
  canDiscount = true,
  canOverrideCredit = false,
  canGate = true,
  now = () => new Date(),
  customerEditor,
  numberAvailable,
  photosAllowed,
  storageWarning,
  clockUnknown,
  onSave,
  capturePhoto,
  recoverPhoto,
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
  /** The discount chip requires permission to override trip pricing. */
  canDiscount?: boolean;
  /** The preview checks credit with the same permission the save uses. */
  canOverrideCredit?: boolean;
  /** Cash at the gate needs `payment.in.gate`; without it the row is hidden instead of failing on Save. */
  canGate?: boolean;
  /** Server-trusted time, the same clock the save dates the trip with. */
  now?: () => Date;
  /** Form to add a customer; `created` gets the new customer's id so the trip picks it. */
  customerEditor?: (name: string, close: () => void, created: (id: string) => void) => ReactNode;
  numberAvailable: (prefix: string) => boolean;
  photosAllowed: boolean;
  storageWarning: boolean;
  clockUnknown?: boolean;
  onSave: (draft: Draft, photo: string | undefined, gatePhoto?: string) => Promise<Receipt>;
  /** `target` is written down before the camera opens so a photo recovered after a restart finds its field. */
  capturePhoto: (target: { purpose: CapturePurpose; draftId: string }) => Promise<string | undefined>;
  /** A photo taken just before Android closed the app; it goes back to its own field of the same trip. */
  recoverPhoto?: (draftId: string) => Promise<{ photo: string; purpose: CapturePurpose } | undefined>;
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
  const [draftId, setDraftId] = useState(
    () => (businessDate ? draftIdOf(savedDraft, businessDate) : undefined) ?? newId(),
  );
  useEffect(() => {
    if (!keepDraft || !businessDate) return;
    const packed = draftStarted(draft) ? packDraft(draft, businessDate, draftId) : "";
    if (packed === kept.current) return;
    kept.current = packed;
    keepDraft(packed || null);
  }, [draft, businessDate, keepDraft, draftId]);
  function startOver() {
    setDraft(emptyDraft());
    setDraftId(newId());
    setPhoto(undefined);
    setGatePhoto(undefined);
    setRestoredNote(false);
    setError("");
  }
  const [newPlate, setNewPlate] = useState<string>();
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once when the screen opens.
  useEffect(() => {
    if (!photosAllowed || !recoverPhoto) return;
    let live = true;
    void recoverPhoto(draftId)
      .then((found) => {
        if (found && live) (found.purpose === "gate" ? setGatePhoto : setPhoto)(found.photo);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const reading = measured(draft, plant.mode);
  const unit = plant.defaultUnit ?? "brass";
  const net = netInUnit(reading.net, plant, draft.material);
  const brass = plant.mode === "brass_only";
  const money = !hideMoney;
  const hasVehicle = Boolean(draft.reg || draft.customerVehicle);
  const enough = Boolean(
    hasVehicle && draft.party && draft.material && (brass ? reading.brass : reading.net),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: now() is read fresh each time the draft changes.
  const quote = useMemo(() => {
    if (!enough || hideMoney) return;
    try {
      const { price, details } = quoteTrip({
        draft,
        plant,
        hideMoney,
        canDiscount,
        canOverrideCredit,
        rates: prices,
        now: now(),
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
  }, [draft, plant, prices, enough, canDiscount, canOverrideCredit, hideMoney]);
  const preview = quote?.preview;
  // A photo the plant requires is a step like the others: shown open and named in what's left (spec §25.1).
  const { trip: photoMissing, gate: gatePhotoMissing } = missingPhotos({
    draft,
    required: plant.photoRequired,
    photosAllowed,
    photo,
    gatePhoto,
  });
  const ready = enough && !photoMissing && !gatePhotoMissing;
  const canSave = ready && !quote?.issue;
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
  const recent = data.hints.some((h) => h.reg)
    ? data.hints.filter((h) => h.reg)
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
  function choose(reg: string, owner?: Draft["newVehicleOwner"]) {
    const vehicle = data.vehicles.find((v) => v.reg === reg) ?? null;
    const after = selectVehicle(vehicle, reg, draft, owner);
    setNewPlate(undefined);
    setDraft(after);
    setRestoredNote(false);
    setSheet(undefined);
  }
  function scanSlip(forGate = false) {
    // The draft and its id are kept first, so a restart mid-camera brings back the same trip.
    if (keepDraft && businessDate) {
      kept.current = packDraft(draft, businessDate, draftId);
      keepDraft(kept.current);
    }
    void capturePhoto({ purpose: forGate ? "gate" : "trip", draftId })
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
        setDraftId(newId());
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
  if (restoredNote)
    return (
      <Screen title={t("trip.title")} onClose={onClose} closeLabel={t("common.close")}>
        <Card>
          <Text testID="cabin-draft-restored" className="font-sans text-base text-foreground">
            {t("cabin.draftRestored")}
          </Text>
          <Text className="text-lg font-strong text-foreground">
            {[
              draft.reg ? formatReg(draft.reg) : draft.customerVehicle && t("mobile.trip.customerVehicle"),
              draft.party?.name,
              draft.material?.name,
            ]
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
  const quantityField = brass ? "brass" : "gross";
  const unitLabel = brass ? t(`units.${unit}`) : t("units.kg");
  const nextStep =
    !draft.reg && !draft.customerVehicle
      ? "vehicle"
      : !draft.party
        ? "party"
        : !draft.material
          ? "material"
          : "qty";
  const left = [
    !draft.reg && !draft.customerVehicle && t("trip.vehicle"),
    !draft.party && t("trip.customer"),
    !draft.material && t("trip.material"),
    !(brass ? reading.brass : reading.net) && (brass ? t("trip.quantity") : t("cabin.gross")),
    photoMissing && t("cabin.scanSlip"),
    gatePhotoMissing && t("cabin.gatePhoto"),
  ].filter(Boolean);
  const amount = preview && preview.value !== null ? formatPaise(preview.value) : undefined;
  const partyHint =
    draft.party?.credit === "block"
      ? t("cabin.creditBlockShort")
      : draft.party?.credit === "warn"
        ? t("cabin.creditWarn")
        : (draft.site?.name ?? draft.party?.address ?? undefined);
  const setMoney = (value: string) => (value ? `₹ ${value}` : undefined);
  return (
    <View className="flex-1" accessibilityLabel={t("trip.title")}>
      <Screen
        title={t("trip.title")}
        onClose={onClose}
        closeLabel={t("common.close")}
        footer={
          <StickyFormFooter missing={ready ? undefined : `${t("mobile.trip.left")}: ${left.join(", ")}`}>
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
            {enough && (
              <View className="flex-row items-center justify-between gap-3">
                <Text numberOfLines={1} className="flex-1 text-base font-strong text-foreground">
                  {[
                    draft.material?.name,
                    brass
                      ? `${draft.brass} ${unitLabel}`
                      : net !== null && `${formatQuantity(net)} ${t(`units.${unit}`)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {!!amount && <Money value={amount} size={20} />}
              </View>
            )}
            <CabinButton
              tone="primary"
              title={t(busy ? "cabin.working" : "cabin.save")}
              icon="check"
              testID="cabin-trip-submit"
              onPress={submit}
              disabled={!canSave || busy}
              height={56}
            />
          </StickyFormFooter>
        }
      >
        {draft.reg || draft.customerVehicle ? (
          <FormStepCard
            n={1}
            state="done"
            testID="cabin-picked-vehicle"
            title={t("trip.vehicle")}
            value={draft.reg ? formatReg(draft.reg) : t("mobile.trip.customerVehicle")}
            {...(draft.reg ? {} : { hint: t("mobile.trip.customerVehicleHint") })}
            change={t("common.change")}
            onPress={() => open("vehicle")}
          />
        ) : (
          <FormStepCard n={1} title={t("trip.vehicle")} state="current">
            <SelectBox
              icon="truck"
              placeholder={t("trip.selectVehicle")}
              open={sheet === "vehicle"}
              onPress={() => open("vehicle")}
            />
            {/* Shared cabin buttons: orange-soft for adding, white outline for the other choice. */}
            <CabinButton
              tone="soft"
              icon="plus"
              title={t("mobile.add.vehicle")}
              testID="cabin-new-vehicle"
              onPress={() => setNewPlate("")}
            />
            {!!recent.length && (
              <>
                <Text className="font-sans text-sm text-muted-foreground">{t("trip.recentVehicles")}</Text>
                <ChipRow>
                  {recent.slice(0, 8).map((row) => (
                    <Chip
                      key={row.reg}
                      testID={`cabin-vehicle-${row.reg}`}
                      title={formatReg(row.reg)}
                      onPress={() => choose(row.reg)}
                    />
                  ))}
                </ChipRow>
              </>
            )}
            <CabinButton
              tone="secondary"
              icon="user"
              testID="cabin-customer-vehicle"
              title={t("mobile.trip.customerVehicle")}
              onPress={() => {
                setDraft({ ...selectVehicle(null, "", draft), customerVehicle: true });
                setRestoredNote(false);
              }}
            />
          </FormStepCard>
        )}
        {draft.party ? (
          <FormStepCard
            n={2}
            state="done"
            title={t("trip.customer")}
            value={draft.party.name}
            {...(partyHint ? { hint: partyHint } : {})}
            change={t("common.change")}
            onPress={() => open("party")}
          />
        ) : (
          <FormStepCard n={2} title={t("trip.customer")} state={hasVehicle ? "current" : "todo"}>
            <SelectBox
              icon="user"
              placeholder={t("trip.selectCustomer")}
              open={sheet === "party"}
              onPress={() => open("party")}
            />
          </FormStepCard>
        )}
        {draft.material ? (
          <FormStepCard
            n={3}
            state="done"
            title={t("trip.material")}
            value={draft.material.name}
            change={t("common.change")}
            onPress={() => open("material")}
          />
        ) : (
          <FormStepCard
            n={3}
            title={t("trip.material")}
            state={hasVehicle && draft.party ? "current" : "todo"}
          >
            <Choices
              options={data.materials.slice(0, 6).map((m) => ({ id: m.id, title: m.name }))}
              value={undefined}
              onChange={(id) => {
                update("material", data.materials.find((m) => m.id === id) ?? null);
                setError("");
              }}
            />
            {data.materials.length > 6 && (
              <Button variant="ghost" title={t("cabin.seeAll")} onPress={() => open("material")} />
            )}
          </FormStepCard>
        )}
        <FormStepCard
          n={4}
          title={brass ? t("trip.quantity") : t("cabin.gross")}
          state={nextStep === "qty" ? "current" : "todo"}
        >
          <NumberInput
            testID="cabin-qty"
            value={draft[quantityField]}
            onChange={(value) => {
              update(quantityField, value);
              setError("");
            }}
            unit={unitLabel}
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
        </FormStepCard>

        {photosAllowed && plant.photoRequired?.trip && (
          <ListGroup>
            <ListRow
              icon="camera"
              label={t("cabin.scanSlip")}
              value={photo ? t("trip.photoAdded") : undefined}
              placeholder="—"
              onPress={() => scanSlip()}
            />
          </ListGroup>
        )}
        {(draft.reg || draft.customerVehicle) && (
          <ListGroup title={more ? t("mobile.tripOptions") : undefined}>
            {more ? (
              [
                money && (
                  <ListRow
                    key="freight"
                    icon="navigation"
                    label={t("trip.freight")}
                    value={setMoney(draft.freight)}
                    placeholder="—"
                    onPress={() => open("freight")}
                  />
                ),
                money && canDiscount && (
                  <ListRow
                    key="discount"
                    icon="percent"
                    label={t("trip.discount")}
                    value={setMoney(draft.discount)}
                    placeholder="—"
                    onPress={() => open("discount")}
                  />
                ),
                canGate && (
                  <ListRow
                    key="gate"
                    icon="credit-card"
                    label={t("mobile.trip.cash")}
                    value={setMoney(draft.gate)}
                    placeholder="—"
                    onPress={() => open("gate")}
                  />
                ),
                <ListRow
                  key="extras"
                  icon="plus-square"
                  label={t("mobile.trip.moreMaterial")}
                  value={
                    draft.extras.length
                      ? draft.extras
                          .map((line) => `${line.material.name} ${line.quantity} ${t(`units.${unit}`)}`)
                          .join(", ")
                      : undefined
                  }
                  placeholder="—"
                  onPress={() => open("extras")}
                />,
                draft.party && (
                  <ListRow
                    key="site"
                    icon="map-pin"
                    label={t("trip.site")}
                    value={draft.site?.name}
                    placeholder="—"
                    onPress={() => open("site")}
                  />
                ),
                plant.royaltyMode === "per_trip" && (
                  <ListRow
                    key="pass"
                    icon="file-text"
                    label={t("challan.pass")}
                    value={draft.pass?.no}
                    placeholder="—"
                    onPress={() => open("pass")}
                  />
                ),
                photosAllowed && !plant.photoRequired?.trip && (
                  <ListRow
                    key="photo"
                    icon="camera"
                    label={t("cabin.scanSlip")}
                    value={photo ? t("trip.photoAdded") : undefined}
                    placeholder="—"
                    onPress={() => scanSlip()}
                  />
                ),
              ].filter(Boolean)
            ) : (
              <ListRow
                icon="sliders"
                value={t("mobile.tripOptions")}
                hint={t("trip.extras")}
                chevron="chevron-down"
                onPress={() => setMore(true)}
              />
            )}
          </ListGroup>
        )}
        {preview && !error && preview.lines.length > 1 && (
          <View className="gap-1 px-1">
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

      {newPlate !== undefined && (
        <NewVehicleSheet
          t={t}
          initial={newPlate}
          vehicles={data.vehicles}
          choose={choose}
          close={() => setNewPlate(undefined)}
        />
      )}
      <PickerSheet
        open={sheet === "vehicle"}
        vehicle
        icon="truck"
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
          label: (typed) =>
            typed ? t("mobile.add.plate", { plate: formatReg(typed) }) : t("mobile.add.vehicle"),
          valid: isValidReg,
          hint: t("mobile.add.typePlate"),
          openEditor: true,
          onAdd: (typed) => {
            setSheet(undefined);
            setNewPlate(typed);
          },
        }}
      />
      <PickerSheet
        open={sheet === "party" && !(creating !== undefined && customerEditor)}
        icon="user"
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
          const after = selectParty(draft, party, draft.material);
          setDraft(after);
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
        icon="layers"
        title={t("trip.material")}
        searchPlaceholder={t("common.search")}
        emptyText={t("mobile.add.none")}
        current={draft.material?.id}
        onClose={() => setSheet(undefined)}
        options={data.materials.map((material) => ({ id: material.id, title: material.name }))}
        onChoose={(id) => {
          const after = { ...draft, material: data.materials.find((m) => m.id === id) ?? null };
          setDraft(after);
          setError("");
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
                    className="font-sans min-h-12 rounded-xl border-[1px] border-input bg-card px-4 text-[15px] text-foreground"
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
        <ChipRow>
          {(["cash", "upi"] as const).map((kind) => (
            <Chip
              key={kind}
              title={t(`payment.${kind}`)}
              on={method === kind}
              role="radio"
              onPress={() => onMethod(kind)}
            />
          ))}
        </ChipRow>
      )}
      {(sheet === "tare" || sheet === "gate") && (
        <Button
          variant="outline"
          icon="camera"
          title={t(photo ? "trip.retake" : "trip.addPhoto")}
          disabled={!canPhoto}
          onPress={onPhoto}
        />
      )}
      <Button
        title={t("cabin.confirm")}
        disabled={number !== "" && decimal(number, scale) === null}
        onPress={() => onSet(sheet, number)}
      />
      {sheet !== "tare" && (
        <Button variant="ghost" title={t("trip.removeMaterial")} onPress={() => onSet(sheet, "")} />
      )}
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
      {items.length > 0 && (
        <ListGroup>
          {items.map((item, index) => (
            <ListRow
              // biome-ignore lint/suspicious/noArrayIndexKey: no child state, and extras are edited by position.
              key={index}
              icon="package"
              value={`${item.material.name} · ${item.quantity} ${t(`units.${unit}`)}`}
              hint={t("trip.removeMaterial")}
              chevron="x"
              onPress={() => setItems((old) => old.filter((_, i) => i !== index))}
            />
          ))}
        </ListGroup>
      )}
      {choice ? (
        <>
          <Text className="font-strong text-lg text-foreground">{choice.name}</Text>
          <NumberInput value={qty} onChange={setQty} decimals={3} unit={t(`units.${unit}`)} />
          <Button
            icon="plus"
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
                accessibilityLabel={t("web.ops.find")}
                placeholder={t("web.ops.find")}
                placeholderTextColorClassName="accent-muted-foreground"
                className="min-h-14 rounded-xl border-[1px] border-input bg-card px-4 font-sans text-base text-foreground"
              />
              <ListGroup>
                {materials
                  .filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
                  .slice(0, 30)
                  .map((m) => (
                    <ListRow
                      key={m.id}
                      icon="package"
                      value={m.name}
                      chevron="plus"
                      onPress={() => setChoice(m)}
                    />
                  ))}
              </ListGroup>
            </>
          )}
          <Button title={t("cabin.confirm")} onPress={() => onSave(items)} />
        </>
      )}
    </CabinSheet>
  );
}
