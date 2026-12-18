import type { ApiClient, Trip, TripHistory } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import {
  type FieldChange,
  isMoneyChange,
  normalizeReg,
  PAY_MODES,
  type PayMode,
  TRIP_BIN_REASONS,
  TRIP_EDIT_REASONS,
  TRIP_RESTORE_REASONS,
} from "@crusherdesk/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useLang, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { useReady } from "@/lib/session.tsx";
import { type Choice, MasterPicker, namedChoice, Select } from "../operations.tsx";
import { RecordDrawer, TextField } from "../records.tsx";
import { type EditPicks, tripEditBody } from "./trip-edit.ts";

const REASONS = { edit: TRIP_EDIT_REASONS, bin: TRIP_BIN_REASONS, restore: TRIP_RESTORE_REASONS };
/** Queries a trip change touches: lists, dues, cash, stock, dashboards and Needs Attention. */
export const TRIP_CHANGE_KEYS = [
  ["trips"],
  ["bin"],
  ["reports"],
  ["dashboard"],
  ["attention"],
  ["cashbook"],
  ["closing"],
  ["ledger"],
  ["statement"],
  ["ageing"],
  ["customer-trips"],
  ["masters"],
];

/** Refetch everything a trip edit, bin or restore can change (keys carry the client's cache scope). */
export const refreshAfterTripChange = (cache: QueryClient, api: ApiClient) =>
  Promise.all(TRIP_CHANGE_KEYS.map((key) => cache.invalidateQueries({ queryKey: apiQueryKey(api, key) })));

/** Mandatory reason: a preset (named `reason`) and a note (`reasonNote`), required for Other. */
export function ReasonFields({
  kind,
  code,
  onCode,
}: {
  kind: keyof typeof REASONS;
  code: string;
  onCode: (code: string) => void;
}) {
  const t = useT();
  return (
    <>
      <Select
        label={t("tripChange.reason")}
        name="reason"
        value={code}
        placeholder={t("tripChange.pickReason")}
        onChange={onCode}
        options={REASONS[kind].map((id) => ({ id, label: t(`tripChange.reason.${id}`) }))}
      />
      <TextField
        name="reasonNote"
        label={code === "other" ? t("tripChange.noteRequired") : t("tripChange.note")}
        maxLength={200}
        required={code === "other"}
      />
    </>
  );
}

/** The reason a reason form carries, or undefined (with the field to highlight) when it is incomplete. */
export function reasonOf(
  code: string,
  form: FormData,
):
  | { field: "reason" | "reasonNote"; reason?: undefined }
  | { field?: undefined; reason: { code: string; note?: string } } {
  const note = String(form.get("reasonNote") ?? "").trim();
  if (!code) return { field: "reason" };
  if (code === "other" && !note) return { field: "reasonNote" };
  return { reason: { code, ...(note ? { note } : {}) } };
}

type Line = EditPicks["lines"][number] & {
  label: string;
  unit?: string;
  qtyMilli?: number;
  ratePaise?: number;
};

/**
 * Full trip edit (vehicle, customer and site, materials and quantities, weights, payment, note) with a
 * mandatory reason. Rates and the discount only for members who may price (money visible + trip.price);
 * Hide Money edits are re-priced by the server.
 */
export function TripEditDrawer({
  trip,
  onClose,
  onSaved,
}: {
  trip: Trip;
  onClose: () => void;
  onSaved: (trip: Trip) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const { api, identity } = useReady();
  const cache = useQueryClient();
  const pricing = !identity.hideMoney && allowed(identity, "trip.price", trip.plantId);
  const [customer, setCustomer] = useState(trip.vehicleId === null && trip.vehicleReg === null);
  const [plate, setPlate] = useState(trip.vehicleReg ?? "");
  // Null while the person searches for another customer (the picker's search shows only then).
  const [party, setParty] = useState<Choice | null>({ id: trip.partyId, label: trip.partyName });
  const [site, setSite] = useState<Choice | null>(
    trip.siteId ? { id: trip.siteId, label: trip.siteName ?? "" } : null,
  );
  const [lines, setLines] = useState<Line[]>(
    trip.items.map((item) => ({
      key: item.id,
      id: item.id,
      materialId: item.materialId,
      label: item.materialName,
      unit: item.unit,
      qtyMilli: item.qtyMilli,
      ratePaise: "ratePaise" in item ? (item.ratePaise ?? undefined) : undefined,
    })),
  );
  const [adding, setAdding] = useState(false);
  const [payMode, setPayMode] = useState<PayMode>(trip.payMode);
  const [reasonCode, setReasonCode] = useState("");
  const [invalid, setInvalid] = useState<unknown>();
  const save = useMutation({
    mutationFn: (body: Parameters<typeof api.editTrip>[1]) => api.editTrip(trip.id, body),
    onSuccess: async (updated) => {
      await refreshAfterTripChange(cache, api);
      onSaved(updated as Trip);
    },
  });
  const paid = "paidNowPaise" in trip ? trip.paidNowPaise : undefined;
  return (
    <RecordDrawer
      title={t("tripChange.editTitle")}
      action={t("tripChange.save")}
      onClose={onClose}
      error={invalid ?? save.error}
      busy={save.isPending}
      onSave={(form) => {
        try {
          const vehicle = customer ? null : normalizeReg(plate) || undefined;
          const body = tripEditBody(
            trip,
            form,
            { vehicle, partyId: party?.id ?? "", siteId: site?.id ?? null, lines, payMode, reasonCode },
            pricing,
          );
          setInvalid(undefined);
          save.mutate(body);
        } catch (error) {
          setInvalid(error);
        }
      }}
    >
      <fieldset className="grid gap-3" disabled={save.isPending}>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={customer} onChange={(e) => setCustomer(e.target.checked)} />
          {t("challan.customerVehicle")}
        </label>
        {!customer && (
          <TextField
            name="vehicle"
            label={t("tripChange.vehicle")}
            value={plate}
            maxLength={20}
            onChange={(e) => setPlate(e.target.value)}
          />
        )}
        <MasterPicker
          entity="parties"
          name="party_id"
          label={t("tripChange.customer")}
          selected={party}
          option={namedChoice}
          filters={{ type: "customer", active: "true" }}
          onSelect={(row) => {
            setParty(row ? namedChoice(row) : null);
            setSite(null);
          }}
        />
        {party && (
          <MasterPicker
            key={party.id}
            entity="party_sites"
            name="site_id"
            label={t("web.trips.site")}
            selected={site}
            option={namedChoice}
            filters={{ party_id: party.id, active: "true" }}
            onSelect={(row) => setSite(row ? namedChoice(row) : null)}
          />
        )}
        {trip.grossKg !== null && (
          <div className="grid grid-cols-2 gap-2">
            <TextField
              name="gross"
              label={t("cabin.gross")}
              inputMode="numeric"
              defaultValue={trip.grossKg}
            />
            <TextField
              name="tare"
              label={t("cabin.tare")}
              inputMode="numeric"
              defaultValue={trip.tareKg ?? ""}
            />
          </div>
        )}
        {lines.map((line) => (
          <div key={line.key} className="grid gap-2 border-t pt-3">
            <MasterPicker
              entity="materials"
              name={`material-${line.key}`}
              label={t("tripChange.material")}
              selected={line.materialId ? { id: line.materialId, label: line.label } : null}
              filters={{ plant: trip.plantId, active: "true" }}
              option={(r) => ({
                id: String(r.id),
                label: String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr),
              })}
              onSelect={(r) =>
                setLines((all) =>
                  all.map((l) =>
                    l.key === line.key
                      ? {
                          ...l,
                          materialId: r ? String(r.id) : "",
                          label: r ? String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr) : "",
                          unit: r ? undefined : l.unit,
                          ratePaise: undefined,
                        }
                      : l,
                  ),
                )
              }
            />
            <div className="grid grid-cols-2 gap-2">
              <TextField
                name={`qty-${line.key}`}
                label={`${t("tripChange.quantity")}${line.unit ? ` · ${t(`units.${line.unit}`)}` : ""}`}
                inputMode="decimal"
                defaultValue={line.qtyMilli === undefined ? "" : line.qtyMilli / 1000}
              />
              {pricing && (
                <TextField
                  key={`${line.key}-${line.materialId}`}
                  name={`rate-${line.key}`}
                  label={t("web.trips.rate")}
                  inputMode="decimal"
                  defaultValue={line.ratePaise === undefined ? "" : line.ratePaise / 100}
                />
              )}
            </div>
            {lines.length > 1 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}
              >
                {t("tripChange.removeLine")}
              </Button>
            )}
          </div>
        ))}
        {lines.length < 10 &&
          (adding ? (
            <MasterPicker
              entity="materials"
              name="material"
              label={t("tripChange.material")}
              selected={null}
              filters={{ plant: trip.plantId, active: "true" }}
              option={(r) => ({
                id: String(r.id),
                label: String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr),
              })}
              onSelect={(r) => {
                if (!r) return;
                setAdding(false);
                setLines((all) => [
                  ...all,
                  {
                    key: crypto.randomUUID(),
                    materialId: String(r.id),
                    label: String(lang === "en" ? (r.nameEn ?? r.nameMr) : r.nameMr),
                  },
                ]);
              }}
            />
          ) : (
            <Button type="button" variant="outline" onClick={() => setAdding(true)}>
              {t("tripChange.addLine")}
            </Button>
          ))}
        {pricing && (
          <TextField
            name="discount"
            label={t("challan.discount")}
            inputMode="decimal"
            defaultValue={trip.discountPaise === undefined ? "" : (trip.discountPaise ?? 0) / 100}
          />
        )}
        <Select
          label={t("tripChange.payMode")}
          name="pay_mode"
          value={payMode}
          onChange={(mode) => setPayMode(mode as PayMode)}
          options={PAY_MODES.map((id) => ({ id, label: t(`payment.${id}`) }))}
        />
        {payMode !== "credit" && (pricing || payMode === "partial") && (
          <TextField
            key={payMode}
            name="gate"
            label={t("tripChange.gateAmount")}
            inputMode="decimal"
            defaultValue={payMode === "partial" && paid ? paid / 100 : ""}
            required={payMode === "partial"}
          />
        )}
        <TextField
          name="note"
          label={t("tripChange.tripNote")}
          maxLength={300}
          defaultValue={trip.note ?? ""}
        />
        <ReasonFields kind="edit" code={reasonCode} onCode={setReasonCode} />
      </fieldset>
    </RecordDrawer>
  );
}

/** Move to Bin with a mandatory reason; the trip's gate payment is reversed with it. */
export function BinTripForm({ trip, onBinned }: { trip: Trip; onBinned: () => void }) {
  const t = useT();
  const { api } = useReady();
  const cache = useQueryClient();
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState<string>();
  const bin = useMutation({
    mutationFn: (reason: { code: string; note?: string }) =>
      api.binTrip(trip.id, { reason: reason as Parameters<typeof api.binTrip>[1]["reason"] }),
    onSuccess: async () => {
      await refreshAfterTripChange(cache, api);
      onBinned();
    },
  });
  return (
    <form
      className="grid gap-2 border-t pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        const picked = reasonOf(code, new FormData(e.currentTarget));
        setInvalid(picked.field);
        if (picked.reason) bin.mutate(picked.reason);
      }}
    >
      <p className="font-semibold">{t("tripChange.binTitle")}</p>
      <p className="text-sm text-body">{t("tripChange.binBody")}</p>
      <ReasonFields kind="bin" code={code} onCode={setCode} />
      {invalid && (
        <p role="alert">{t(invalid === "reason" ? "tripChange.pickReason" : "tripChange.noteRequired")}</p>
      )}
      <Button type="submit" variant="destructive" disabled={bin.isPending}>
        {t("tripChange.binConfirm")}
      </Button>
      {bin.isError && <p role="alert">{errorText(t, bin.error)}</p>}
    </form>
  );
}

/** One diff line: field, before → after; money for money members only, quantities with their unit. */
export function changeText(
  t: ReturnType<typeof useT>,
  f: ReturnType<typeof useFormat>,
  c: FieldChange,
): { label: string; before: string; after: string; money: boolean } {
  const money = isMoneyChange(c);
  const show = (v: FieldChange["before"]) => {
    if (v === null || v === "") return "—";
    if (money && typeof v === "number") return f.paise(v);
    if (c.field.startsWith("item.") && c.field !== "item.material" && typeof v === "number")
      return `${f.qty(v)}${c.unit ? ` ${t(`units.${c.unit}`)}` : ""}`;
    if (c.field === "payMode" || c.field === "gate.method") return t(`payment.${v}`);
    return String(v);
  };
  const label = `${t(`tripChange.field.${c.field}`)}${c.item ? ` · ${c.item}` : ""}`;
  return { label, before: show(c.before), after: show(c.after), money };
}

/** Who changed the trip, when and why, with the before/after of every edit (owner / partner). */
export function TripHistoryPanel({ tripId }: { tripId: string }) {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const history = useQuery(apiQuery(api, ["trips", "history", tripId], (a, o) => a.tripHistory(tripId, o)));
  if (history.isError) return <p role="alert">{errorText(t, history.error)}</p>;
  if (!history.data) return null;
  return (
    <section className="grid gap-2 border-t pt-3">
      <h3 className="font-semibold">{t("tripChange.history")}</h3>
      {history.data.entries.length === 0 ? (
        <p className="text-sm text-body">{t("tripChange.noHistory")}</p>
      ) : (
        <ol className="grid gap-3">
          {history.data.entries.map((entry: TripHistory["entries"][number]) => (
            <li key={entry.id} className="grid gap-1 text-sm">
              <span className="font-medium">
                {t(`tripChange.action.${entry.action}`)} · {f.dateTime(entry.at)}
                {entry.actor_name ? ` · ${t("tripChange.by", { name: entry.actor_name })}` : ""}
              </span>
              {entry.reason_code && (
                <span className="text-body">
                  {t(`tripChange.reason.${entry.reason_code}`)}
                  {entry.reason_note ? ` — ${entry.reason_note}` : ""}
                </span>
              )}
              {entry.changes.length > 0 && (
                <ul className="grid gap-0.5 text-body">
                  {entry.changes
                    .map((c) => changeText(t, f, c))
                    .filter((c) => !(c.money && identity.hideMoney))
                    .map((c) => (
                      <li key={`${c.label}-${c.before}-${c.after}`}>
                        {c.label}: {c.before} → {c.after}
                      </li>
                    ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
