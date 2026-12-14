import { formatQuantity } from "@crusherdesk/i18n";
import {
  challanSeriesPrefix,
  convertQty,
  FREIGHT_PAYEES,
  normalizeReg,
  UNIT_CODES,
} from "@crusherdesk/shared";
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import {
  BigNumericPad,
  CabinButton,
  CabinCard,
  CabinSheet,
  CabinText,
  ChipRow,
  palette,
  type T,
} from "../components/cabin.tsx";
import type { catalog } from "../core/catalog.ts";
import {
  appendDigit,
  type Draft,
  decimal,
  emptyDraft,
  type Material,
  measured,
  type Plant,
  type Receipt,
  selectParty,
  selectVehicle,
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
  hideMoney,
  printOnline,
  numberAvailable,
  photosAllowed,
  storageWarning,
  onSave,
  capturePhoto,
  onReceipt,
  onPages,
  onSlips,
}: {
  t: T;
  plant: Plant;
  data: Data;
  hideMoney: boolean;
  printOnline: boolean;
  numberAvailable: (prefix: string) => boolean;
  photosAllowed: boolean;
  storageWarning: boolean;
  onSave: (draft: Draft, photo: string | undefined, gatePhoto?: string) => Promise<Receipt>;
  capturePhoto: () => Promise<string | undefined>;
  onReceipt: (receipt: Receipt) => void;
  onPages?: () => void;
  onSlips: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [sheet, setSheet] = useState<Sheet>();
  const [plate, setPlate] = useState("");
  const [photo, setPhoto] = useState<string>();
  const [gatePhoto, setGatePhoto] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replaceNext, setReplaceNext] = useState(true);
  const reading = measured(draft, plant.mode);
  const brass = plant.mode === "brass_only";
  const money = !hideMoney;
  const enough = Boolean(draft.reg && draft.party && draft.material && (brass ? reading.brass : reading.net));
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
  function choose(reg: string) {
    const vehicle = data.vehicles.find((v) => v.reg === reg) ?? null;
    const hint = data.recent.find((r) => r.reg === reg);
    const lastMaterial = data.recent.find((r) => r.partyId === hint?.partyId)?.materialId;
    const next = selectVehicle(vehicle, reg, hint, data.parties, data.materials, lastMaterial);
    if (next.brass && next.material && plant.defaultUnit && plant.defaultUnit !== "brass") {
      next.brass = String(
        convertQty(decimal(next.brass, 3)!, "brass", plant.defaultUnit, next.material.factor) / 1000,
      );
    } else if (next.brass && plant.defaultUnit && plant.defaultUnit !== "brass") next.brass = "";
    setDraft(next);
    setReplaceNext(true);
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
    if (!enough || submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    void onSave(draft, photo, gatePhoto)
      .then((receipt) => {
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

  return (
    <View style={styles.body} accessibilityLabel={t("trip.title")}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
        <ChipRow>
          {recent.map((row) => (
            <CabinButton
              key={row.reg}
              testID={`cabin-vehicle-${row.reg}`}
              title={displayPlate(row.reg)}
              hint={row.partyName || undefined}
              selected={draft.reg === row.reg}
              onPress={() => choose(row.reg)}
              style={styles.vehicle}
            />
          ))}
          <CabinButton
            title={t("cabin.addVehicle")}
            onPress={() => {
              setPlate("");
              open("vehicle");
            }}
          />
        </ChipRow>
        <View style={styles.row}>
          <CabinButton
            title={draft.party?.name ?? t("trip.selectCustomer")}
            hint={
              draft.party?.credit === "block"
                ? t("cabin.creditBlockShort")
                : draft.party?.credit === "warn"
                  ? t("cabin.creditWarn")
                  : (draft.site?.name ?? t("trip.customer"))
            }
            label={draft.party?.name ?? t("trip.selectCustomer")}
            onPress={() => open("party")}
            disabled={!draft.reg}
            style={styles.summary}
          />
          <CabinButton
            title={draft.material?.name ?? t("trip.material")}
            hint={draft.party && draft.material ? t("cabin.change") : undefined}
            label={draft.material?.name ?? t("trip.material")}
            onPress={() => open("material")}
            disabled={!draft.party}
            style={styles.summary}
          />
        </View>
        <View style={styles.row}>
          <CabinCard style={styles.readout}>
            <CabinText strong>
              {t(
                !brass
                  ? "cabin.gross"
                  : plant.defaultUnit && plant.defaultUnit !== "brass"
                    ? `units.${plant.defaultUnit}`
                    : "cabin.brassPrompt",
              )}
            </CabinText>
            <CabinText strong numberOfLines={1} adjustsFontSizeToFit style={styles.inputNumber}>
              {(brass ? draft.brass : draft.gross) || "—"}
            </CabinText>
          </CabinCard>
          {brass ? (
            <CabinButton
              title={t("cabin.change")}
              hint={t(`units.${plant.defaultUnit ?? "brass"}`)}
              style={styles.summary}
              onPress={() => {
                update("brass", "");
                setReplaceNext(false);
              }}
            />
          ) : (
            <CabinButton
              title={draft.tare || "—"}
              hint={t("cabin.tare")}
              label={t("cabin.editTare")}
              onPress={() => open("tare")}
              style={styles.summary}
            />
          )}
          <CabinCard style={styles.readout}>
            <CabinText strong>
              {brass
                ? t("cabin.ton")
                : reading.brass !== null
                  ? `${formatQuantity(reading.brass)} ${t("units.brass")}`
                  : t("cabin.net")}
            </CabinText>
            <CabinText
              strong
              accessibilityLabel={t(brass ? "cabin.ton" : "cabin.net")}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.55}
              style={styles.net}
            >
              {brass && reading.brass && draft.material
                ? formatQuantity(
                    convertQty(reading.brass, plant.defaultUnit ?? "brass", "ton", draft.material.factor),
                  )
                : (reading.net ?? "—")}
            </CabinText>
          </CabinCard>
        </View>
        <BigNumericPad t={t} decimal={brass} onKey={enter} />
        <ChipRow>
          {money && (
            <>
              <CabinButton
                title={t("cabin.chip.freight")}
                selected={Boolean(draft.freight)}
                onPress={() => open("freight")}
              />
              <CabinButton
                title={t("cabin.chip.discount")}
                selected={Boolean(draft.discount)}
                onPress={() => open("discount")}
              />
            </>
          )}
          <CabinButton
            title={t("cabin.chip.moreMaterial")}
            selected={draft.extras.length > 0}
            onPress={() => open("extras")}
          />
          <CabinButton
            title={t("cabin.chip.cashReceived")}
            selected={Boolean(draft.gate)}
            onPress={() => open("gate")}
          />
          {plant.royaltyMode === "per_trip" && (
            <CabinButton
              title={t("cabin.chip.pass")}
              selected={Boolean(draft.pass)}
              onPress={() => open("pass")}
            />
          )}
          {draft.party && (
            <CabinButton title={t("trip.site")} selected={Boolean(draft.site)} onPress={() => open("site")} />
          )}
          <CabinButton
            title={t(photo ? "trip.retake" : "cabin.scanSlip")}
            disabled={!photosAllowed}
            onPress={() => scanSlip()}
          />
          <CabinButton title={t("cabin.savedSlips")} onPress={onSlips} />
          {onPages && <CabinButton testID="cabin-more" title={t("nav.more")} onPress={onPages} />}
        </ChipRow>
      </ScrollView>
      {!!error && (
        <View accessibilityRole="alert" style={styles.warning}>
          <CabinText strong style={styles.warningText}>
            {t(error)}
          </CabinText>
        </View>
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
      <View style={styles.footer}>
        <CabinButton
          height={64}
          tone="primary"
          title={t(busy ? "cabin.working" : printOnline && numbered ? "cabin.savePrint" : "cabin.save")}
          testID="cabin-trip-submit"
          onPress={submit}
          disabled={!enough || busy}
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
          options={data.parties.map((party) => ({ id: party.id, title: party.name }))}
          choose={(id) => {
            const party = data.parties.find((p) => p.id === id)!;
            const current = data.recent.find((r) => r.partyId === party.id);
            setDraft((old) =>
              selectParty(old, party, data.materials.find((m) => m.id === current?.materialId) ?? null),
            );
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
                    style={{ fontFamily: "CabinNoto" }}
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
  options: { id: string; title: string }[];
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
        <CabinButton key={item.id} title={item.title} onPress={() => choose(item.id)} />
      ))}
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
  freightFields?: React.ReactNode;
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
  materials,
  existing,
  onClose,
  onSave,
}: {
  t: T;
  materials: Material[];
  existing: Draft["extras"];
  onClose: () => void;
  onSave: (items: Draft["extras"]) => void;
}) {
  const [items, setItems] = useState(existing);
  const [choice, setChoice] = useState<Material>();
  const [qty, setQty] = useState("");
  const [query, setQuery] = useState("");
  const quantityLabel = `${choice?.name ?? ""} · ${qty || "—"} ${t("units.brass")}`;
  return (
    <CabinSheet title={t("cabin.chip.moreMaterial")} t={t} onClose={onClose}>
      {items.map((item, index) => (
        <CabinButton
          // biome-ignore lint/suspicious/noArrayIndexKey: no child state, and extras are edited by position.
          key={index}
          title={`${item.material.name} · ${item.quantity} ${t("units.brass")}`}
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

const displayPlate = (plate: string) =>
  plate.replace(/^([A-Z]{2})(\d{2})([A-Z]{1,3})(\d{1,4})$/, "$1 $2 $3 $4");
const styles = StyleSheet.create({
  body: { flex: 1, paddingHorizontal: 6, paddingTop: 3, gap: 4 },
  fields: { gap: 4, paddingBottom: 4 },
  row: { flexDirection: "row", gap: 4 },
  vehicle: { minWidth: 120 },
  summary: { flex: 1 },
  readout: { flex: 1, minHeight: 56, paddingHorizontal: 4, justifyContent: "center", alignItems: "center" },
  inputNumber: { fontSize: 21 },
  net: { fontSize: 32 },
  warning: {
    padding: 4,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: palette.red,
    backgroundColor: palette.card,
  },
  warningText: { color: palette.red },
  note: {
    color: palette.secondary,
    backgroundColor: palette.background,
    textAlign: "center",
  },
  footer: { flexShrink: 0 },
  textInput: {
    fontFamily: "CabinNoto",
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
