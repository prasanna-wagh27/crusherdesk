import { normalizeReg, type PayMode, TRIP_BIN_REASONS, TRIP_EDIT_REASONS } from "@crusherdesk/shared";
import { readLocalRow } from "@crusherdesk/sync";
import { useMemo, useState } from "react";
import { PickerSheet, SelectBox } from "../components/app.tsx";
import { CabinButton, CabinSheet, CabinText, type T } from "../components/cabin.tsx";
import { Choices, FormField, Segmented } from "../components/kit.tsx";
import {
  binCabinTrip,
  cabinEditItems,
  editCabinTrip,
  editChoices,
  numberKeyboard,
} from "../core/operations.ts";
import type { CabinSession } from "../core/session.ts";
import { useOperation } from "./operations.tsx";

type Done = () => void;

/** Preset reason chips plus a note (required for Other). */
function ReasonPicker({
  t,
  codes,
  code,
  setCode,
  note,
  setNote,
}: {
  t: T;
  codes: readonly string[];
  code: string;
  setCode: (code: string) => void;
  note: string;
  setNote: (note: string) => void;
}) {
  return (
    <>
      <CabinText medium className="text-sm text-muted-foreground">
        {t("tripChange.reason")}
      </CabinText>
      <Choices
        t={t}
        options={codes.map((id) => ({ id, title: t(`tripChange.reason.${id}`) }))}
        value={code}
        onChange={setCode}
      />
      <FormField
        label={code === "other" ? t("tripChange.noteRequired") : t("tripChange.note")}
        value={note}
        set={setNote}
      />
    </>
  );
}

const reasonOf = (code: string, note: string) => ({ code, ...(note.trim() ? { note: note.trim() } : {}) });

/**
 * Full cabin edit: vehicle number, customer, materials and quantities, payment, and a mandatory reason.
 * Rates stay the server's (quantities only), so Hide Money holds; it syncs like every cabin change.
 */
export function TripEditSheet({
  t,
  session,
  id,
  plantId,
  onClose,
  onSaved,
}: {
  t: T;
  session: CabinSession;
  id: string;
  plantId: string;
  onClose: Done;
  onSaved: Done;
}) {
  const lang =
    session.me.user.language === "en" || session.me.user.language === "hi" ? session.me.user.language : "mr";
  const row = useMemo(() => readLocalRow(session.db, "trips", id), [session.db, id]);
  const choices = useMemo(() => editChoices(session.db, plantId, lang), [session.db, plantId, lang]);
  const [plate, setPlate] = useState(typeof row?.vehicleReg === "string" ? row.vehicleReg : "");
  const [party, setParty] = useState({ id: String(row?.partyId ?? ""), name: String(row?.partyName ?? "") });
  const [lines, setLines] = useState(() =>
    cabinEditItems(session.db, id).map((item) => ({
      key: item.id,
      id: item.id as string | undefined,
      materialId: item.materialId,
      name: item.name,
      unit: item.unit,
      quantity: String(item.quantity / 1000),
    })),
  );
  const [payMode, setPayMode] = useState<PayMode>((row?.payMode as PayMode | undefined) ?? "credit");
  const [gate, setGate] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [picker, setPicker] = useState<{ kind: "party" } | { kind: "material"; key: string }>();
  const { busy, notice, run } = useOperation(t);
  const showMoney = !session.me.membership.hideMoney;
  return (
    <>
      <CabinSheet t={t} title={t("tripChange.editTitle")} onClose={() => !busy && onClose()}>
        <FormField
          label={t("tripChange.vehicle")}
          value={plate}
          set={(value) => setPlate(value.toUpperCase())}
          max={20}
          caps
        />
        <CabinText medium className="text-sm text-muted-foreground">
          {t("tripChange.customer")}
        </CabinText>
        <SelectBox
          value={party.name}
          placeholder={t("tripChange.customer")}
          onPress={() => setPicker({ kind: "party" })}
        />
        {lines.map((line) => (
          <LineFields
            key={line.key}
            t={t}
            line={line}
            removable={lines.length > 1}
            onMaterial={() => setPicker({ kind: "material", key: line.key })}
            onQuantity={(quantity) =>
              setLines((all) => all.map((l) => (l.key === line.key ? { ...l, quantity } : l)))
            }
            onRemove={() => setLines((all) => all.filter((l) => l.key !== line.key))}
          />
        ))}
        {lines.length < 10 && (
          <CabinButton
            title={t("tripChange.addLine")}
            onPress={() => setPicker({ kind: "material", key: "" })}
          />
        )}
        <CabinText medium className="text-sm text-muted-foreground">
          {t("tripChange.payMode")}
        </CabinText>
        <Segmented
          value={payMode}
          options={(["cash", "upi", "credit", "partial"] as const).map((mode) => ({
            id: mode,
            title: t(`payment.${mode}`),
          }))}
          onChange={(mode) => {
            setPayMode(mode as PayMode);
            setGate("");
          }}
        />
        {(payMode === "partial" || (showMoney && payMode !== "credit")) && (
          <FormField
            label={t("tripChange.gateAmount")}
            value={gate}
            set={setGate}
            keyboard={numberKeyboard(2)}
            big
          />
        )}
        <ReasonPicker
          t={t}
          codes={TRIP_EDIT_REASONS}
          code={code}
          setCode={setCode}
          note={note}
          setNote={setNote}
        />
        {notice}
        <CabinButton
          tone="primary"
          title={t("tripChange.save")}
          disabled={busy || !code || (code === "other" && !note.trim())}
          onPress={() =>
            run(() => {
              editCabinTrip(session, id, {
                vehicleReg: normalizeReg(plate) === row?.vehicleReg ? undefined : plate,
                party: party.id === row?.partyId ? undefined : party,
                lines: lines.map(({ id: lineId, materialId, quantity }) => ({
                  ...(lineId ? { id: lineId } : {}),
                  materialId,
                  quantity,
                })),
                payMode: payMode === row?.payMode ? undefined : payMode,
                gate,
                reason: reasonOf(code, note),
              });
              onSaved();
            })
          }
        />
      </CabinSheet>
      <PickerSheet
        open={!!picker}
        title={t(picker?.kind === "party" ? "tripChange.customer" : "tripChange.material")}
        searchPlaceholder={t("common.search")}
        options={
          picker?.kind === "party"
            ? choices.parties.map((p) => ({ id: p.id, title: p.name }))
            : choices.materials.map((m) => ({ id: m.id, title: m.name, hint: t(`units.${m.unit}`) }))
        }
        current={
          picker?.kind === "party"
            ? party.id
            : picker?.kind === "material"
              ? lines.find((l) => l.key === picker.key)?.materialId
              : undefined
        }
        emptyText={t("trips.empty")}
        onClose={() => setPicker(undefined)}
        onChoose={(choice) => {
          if (picker?.kind === "party") {
            const found = choices.parties.find((p) => p.id === choice);
            if (found) setParty(found);
          } else if (picker?.kind === "material") {
            const found = choices.materials.find((m) => m.id === choice);
            if (found) {
              const fresh = { materialId: found.id, name: found.name, unit: found.unit };
              setLines((all) =>
                picker.key
                  ? all.map((l) => (l.key === picker.key ? { ...l, ...fresh } : l))
                  : [...all, { key: `new-${all.length}-${found.id}`, id: undefined, quantity: "", ...fresh }],
              );
            }
          }
          setPicker(undefined);
        }}
      />
    </>
  );
}

function LineFields({
  t,
  line,
  removable,
  onMaterial,
  onQuantity,
  onRemove,
}: {
  t: T;
  line: { name: string; unit: string; quantity: string };
  removable: boolean;
  onMaterial: Done;
  onQuantity: (quantity: string) => void;
  onRemove: Done;
}) {
  return (
    <>
      <SelectBox value={line.name} placeholder={t("tripChange.material")} onPress={onMaterial} />
      <FormField
        label={`${t("tripChange.quantity")} · ${t(`units.${line.unit}`)}`}
        value={line.quantity}
        set={onQuantity}
        keyboard={numberKeyboard(3)}
        big
      />
      {removable && <CabinButton title={t("tripChange.removeLine")} onPress={onRemove} />}
    </>
  );
}

/** Move to Bin with a mandatory reason: the trip leaves every list here at once and syncs. */
export function TripBinSheet({
  t,
  session,
  id,
  onClose,
  onBinned,
}: {
  t: T;
  session: CabinSession;
  id: string;
  onClose: Done;
  onBinned: Done;
}) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const { busy, notice, run } = useOperation(t);
  return (
    <CabinSheet t={t} title={t("tripChange.binTitle")} onClose={() => !busy && onClose()}>
      <CabinText className="text-sm text-muted-foreground">{t("tripChange.binBody")}</CabinText>
      <ReasonPicker
        t={t}
        codes={TRIP_BIN_REASONS}
        code={code}
        setCode={setCode}
        note={note}
        setNote={setNote}
      />
      {notice}
      <CabinButton
        tone="danger"
        title={t("tripChange.binConfirm")}
        disabled={busy || !code || (code === "other" && !note.trim())}
        onPress={() =>
          run(() => {
            binCabinTrip(session, id, reasonOf(code, note));
            onBinned();
          })
        }
      />
    </CabinSheet>
  );
}
