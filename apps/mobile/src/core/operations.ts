import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import type { ClientRow, LocalDatabase } from "@crusherdesk/local-db";
import {
  addDays,
  businessDateIST,
  can,
  DEFAULT_TONS_PER_BRASS_MILLI,
  isDieselCategory,
  newId,
  normalizeReg,
  type PayMethod,
  type PayMode,
  roundDiv,
  TripBinReason,
  TripEditReason,
} from "@crusherdesk/shared";

export { isDieselCategory };

import { readLocalRow, stageBoulderInTransaction, stageOperation } from "@crusherdesk/sync";
import { entryValue } from "./activity.ts";
import type { CabinSession } from "./session.ts";
import { decimal, receiptOf, TripIssue } from "./trip.ts";

/** Cancelled trips and returned loads still list, but they are not trips made today or slips to print. */
export const endedTrip = (status: unknown) => status === "cancelled" || status === "rejected";

/** Home and Today count the same way: live trips, and live trips whose slip hasn't printed. */
export function tripCounts(entries: { row: { status?: unknown }; receipt?: { status: string } | null }[]) {
  const live = entries.filter((e) => !endedTrip(e.row.status));
  return {
    live: live.length,
    unprinted: live.filter((e) => (e.receipt ? e.receipt.status !== "printed" : e.row.status === "entered"))
      .length,
  };
}

export function todayTrips(db: LocalDatabase, plant: string, now = new Date()) {
  const date = businessDateIST(now);
  return tripsInRange(db, plant, date, date);
}

export function tripsInRange(db: LocalDatabase, plant: string, from: string, to: string) {
  const rows = db.all<{ id: string }>(
    `SELECT id FROM trips WHERE plant_id = ? AND business_date BETWEEN ? AND ? AND deleted_at IS NULL
     UNION SELECT id FROM cabin_receipts WHERE plant_id = ?
       AND id IN (SELECT entity_id FROM outbox WHERE entity = 'trips')`,
    plant,
    from,
    to,
    plant,
  );
  return rows
    .flatMap(({ id }) => {
      const row = readLocalRow(db, "trips", id);
      if (
        !row ||
        row.plantId !== plant ||
        typeof row.businessDate !== "string" ||
        row.businessDate < from ||
        row.businessDate > to ||
        row.deletedAt
      )
        return [];
      return [
        {
          id,
          row,
          receipt: receiptOf(db, id),
          mismatch:
            db.one("SELECT id FROM cabin_media WHERE trip_id = ? AND state = 'mismatch' LIMIT 1", id) !==
            undefined,
        },
      ];
    })
    .sort((a, b) =>
      String(b.receipt?.slip.deviceAt ?? b.row.deviceAt).localeCompare(
        String(a.receipt?.slip.deviceAt ?? a.row.deviceAt),
      ),
    );
}

/** A trip of the member's plant inside their history window (operators may change any, not only their own). */
function inReach(session: CabinSession, row: ClientRow, now = new Date()) {
  const member = session.me.membership;
  const days = member.historyDays;
  return (
    typeof row.plantId === "string" &&
    typeof row.businessDate === "string" &&
    member.plantIds.includes(row.plantId) &&
    !row.invoiceId &&
    String(row.status) !== "billed" &&
    (days === null || days === undefined || row.businessDate >= addDays(businessDateIST(now), -(days - 1)))
  );
}

export function canEndTrip(session: CabinSession, row: ClientRow, now = new Date()) {
  const member = session.me.membership;
  return (
    inReach(session, row, now) &&
    !["cancelled", "rejected"].includes(String(row.status)) &&
    (can(member, "trip.edit.any", String(row.plantId)) || can(member, "trip.edit.own", String(row.plantId)))
  );
}

/** Move to Bin: operators and owners alike, with trip.bin at the plant; cancelled trips too. */
export function canBinTrip(session: CabinSession, row: ClientRow, now = new Date()) {
  return inReach(session, row, now) && can(session.me.membership, "trip.bin", String(row.plantId));
}

/**
 * Stages the trip's delete with its reason. The server bins it (reversing any gate payment) and the
 * row leaves every list here at once; only the owner restores it, from the web Bin.
 */
export function binCabinTrip(session: CabinSession, id: string, reason: { code: string; note?: string }) {
  const trip = readLocalRow(session.db, "trips", id);
  if (!trip || !canBinTrip(session, trip)) throw new TripIssue("cabin.cannotChange");
  const parsed = TripBinReason.safeParse(reason);
  if (!parsed.success) throw new TripIssue("tripChange.pickReason");
  stageOperation(session.db, {
    entity: "trips",
    entityId: id,
    action: "delete",
    baseVersion: typeof trip.version === "number" ? trip.version : null,
    payload: { reason: parsed.data },
  });
}

export async function endTrip(
  session: CabinSession,
  id: string,
  action: "cancel" | "reject",
  reason: string,
) {
  const trip = readLocalRow(session.db, "trips", id);
  if (!trip || !canEndTrip(session, trip)) throw new TripIssue("cabin.cannotChange");
  const cleaned = reason.trim();
  if (!cleaned || cleaned.length > 200) throw new TripIssue("cabin.reason");
  stageOperation(session.db, {
    entity: "trips",
    entityId: id,
    action: "upsert",
    payload: { trip_end: { kind: action, reason: cleaned } },
    optimisticRow: { status: action === "cancel" ? "cancelled" : "rejected" },
  });
}

export function cabinEditItems(db: LocalDatabase, id: string) {
  const rows = db.all<{ id: string; materialId: string; name: string; unit: string; quantity: number }>(
    `SELECT id, material_id AS materialId, material_name AS name, unit, qty_milli AS quantity FROM trip_items
     WHERE trip_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    id,
  );
  if (rows.length) return rows;
  const receipt = receiptOf(db, id);
  const lines = receipt?.payload.items as { id: string; material_id: string }[] | undefined;
  if (!receipt || !lines) return [];
  return receipt.slip.items.flatMap((item, index) =>
    lines[index]
      ? [
          {
            id: lines[index].id,
            materialId: lines[index].material_id,
            name: item.materialName,
            unit: item.unit,
            quantity: item.qtyMilli,
          },
        ]
      : [],
  );
}

/** Customers and this plant's materials, for the edit sheet's pickers. */
export function editChoices(db: LocalDatabase, plantId: string, language: string) {
  return {
    parties: db.all<{ id: string; name: string }>(
      "SELECT id, name FROM parties WHERE deleted_at IS NULL AND active = 1 AND type = 'customer' ORDER BY name",
    ),
    materials: db.all<{ id: string; name: string; unit: string }>(
      `SELECT id, CASE WHEN ? = 'en' THEN coalesce(name_en, name_mr) ELSE name_mr END AS name, sell_unit AS unit
       FROM materials WHERE deleted_at IS NULL AND active = 1 AND (plant_id IS NULL OR plant_id = ?) ORDER BY name`,
      language,
      plantId,
    ),
  };
}

export interface CabinEdit {
  /** Normalised plate; undefined keeps the saved one. */
  vehicleReg?: string;
  party?: { id: string; name: string };
  /** Saved lines keep their id; a line without one is added. Quantities as typed. */
  lines: { id?: string; materialId: string; quantity: string }[];
  payMode?: PayMode;
  /** Rupees paid at the gate (partial, or a changed cash/UPI amount); blank lets the server use the total. */
  gate?: string;
  reason: { code: string; note?: string };
}

/**
 * Stages a full cabin edit (vehicle, customer, materials and quantities, payment) with its mandatory
 * reason. Prices are the server's: the edit carries quantities only, so Hide Money holds.
 */
export function editCabinTrip(session: CabinSession, id: string, edit: CabinEdit) {
  const trip = readLocalRow(session.db, "trips", id);
  if (!trip || !canEndTrip(session, trip)) throw new TripIssue("cabin.cannotChange");
  if (
    !cabinEditItems(session.db, id).length ||
    session.db.one(
      `SELECT op_id FROM outbox WHERE entity = 'trips' AND entity_id = ?
    AND state = 'pending' AND json_type(payload, '$.cabin_edit') IS NOT NULL`,
      id,
    )
  )
    throw new TripIssue("cabin.cannotChange");
  const reason = TripEditReason.safeParse(edit.reason);
  if (!reason.success) throw new TripIssue("tripChange.pickReason");
  if (!edit.lines.length || edit.lines.length > 10 || edit.lines.some((l) => !l.materialId))
    throw new TripIssue("trip.pickMaterial");
  // A blank plate keeps the customer's own truck; it cannot clear a saved plate.
  const typed = edit.vehicleReg === undefined ? "" : normalizeReg(edit.vehicleReg);
  const reg = typed && typed !== trip.vehicleReg ? typed : undefined;
  if (edit.vehicleReg !== undefined && !typed && trip.vehicleReg) throw new TripIssue("trip.needVehicle");
  const mode = edit.payMode ?? (trip.payMode as PayMode | undefined);
  const gate = mode === "credit" || !edit.gate?.trim() ? undefined : positive(edit.gate, 2);
  if (mode === "partial" && gate === undefined && edit.payMode && edit.payMode !== trip.payMode)
    throw new TripIssue("cabin.positiveAmount");
  stageOperation(session.db, {
    entity: "trips",
    entityId: id,
    action: "upsert",
    baseVersion: typeof trip.version === "number" ? trip.version : null,
    payload: {
      cabin_edit: {
        items: edit.lines.map((line) => ({
          ...(line.id ? { id: line.id } : {}),
          material_id: line.materialId,
          qty_milli: positive(line.quantity, 3),
        })),
        ...(reg === undefined ? {} : { vehicle_id: null, vehicle_reg: reg }),
        ...(edit.party && edit.party.id !== trip.partyId ? { party_id: edit.party.id, site_id: null } : {}),
        ...(edit.payMode && edit.payMode !== trip.payMode ? { pay_mode: edit.payMode } : {}),
        ...(gate === undefined ? {} : { gate_payment: { amount_paise: gate } }),
        reason: reason.data,
      },
    },
    optimisticRow: {
      ...(reg !== undefined ? { vehicleReg: reg } : {}),
      ...(edit.party ? { partyId: edit.party.id, partyName: edit.party.name } : {}),
      ...(edit.payMode ? { payMode: edit.payMode } : {}),
    },
  });
}

export async function findUnsigned(session: CabinSession, value: string) {
  const number = value.trim().toUpperCase();
  if (!number || number.length > 20) throw new TripIssue("cabin.lookupNumber");
  const row =
    session.db.one<{ id: string }>(
      "SELECT id FROM trips WHERE challan_no = ? AND deleted_at IS NULL",
      number,
    ) ??
    session.db.one<{ id: string }>(
      `SELECT entity_id AS id FROM outbox
       WHERE entity = 'trips' AND json_extract(optimistic_row, '$.challanNo') = ?
       ORDER BY sequence DESC LIMIT 1`,
      number,
    );
  if (!row) return lookupUnsigned(session.api, number);
  const local = readLocalRow(session.db, "trips", row.id);
  if (
    !local ||
    local.signedAt ||
    session.db.one(
      "SELECT id FROM cabin_media WHERE trip_id = ? AND kind = 'sign' AND state IN ('queued','done')",
      row.id,
    ) ||
    ["signed", "cancelled", "rejected"].includes(String(local.status)) ||
    typeof local.plantId !== "string" ||
    !session.me.membership.plantIds.includes(local.plantId) ||
    !can(session.me.membership, "trip.sign", local.plantId)
  )
    throw new TripIssue("cabin.foundNothing");
  return {
    id: row.id,
    challan_no: number,
    plant_id: local.plantId,
    business_date: String(local.businessDate),
    status: local.status as Awaited<ReturnType<typeof lookupUnsigned>>["status"],
    vehicle_reg: String(local.vehicleReg),
    party_name: String(local.partyName),
    site_name: typeof local.siteName === "string" ? local.siteName : null,
    items: cabinEditItems(session.db, row.id).map((line) => ({
      material_name: line.name,
      unit: line.unit as Awaited<ReturnType<typeof lookupUnsigned>>["items"][number]["unit"],
      qty_milli: line.quantity,
    })),
  };
}

export function lookupUnsigned(api: Pick<ApiClient, "lookupTrip">, value: string) {
  const challan = value.trim().toUpperCase();
  if (!challan || challan.length > 20) throw new TripIssue("cabin.lookupNumber");
  // The exact lookup is intentionally independent of the SQLite history window.
  return api.lookupTrip(challan, { traceId: newId() });
}

type ProofKind = "expense" | "payment" | "fuel" | "boulder";

/** Whether the plant's settings require a proof photo for this kind of entry. */
export function photoRequired(session: CabinSession, plant: string, kind: ProofKind) {
  const settings = session.me.plants.find((p) => p.id === plant)?.settings;
  return !!(settings?.photoRequired as Record<string, boolean> | undefined)?.[kind];
}

/**
 * Queues an entry's proof photo. When storage has paused photos, an optional photo is dropped (`dropped`)
 * and a required one is waived (`skipped`): the entry saves and the server flags it for the owner,
 * instead of a full phone stopping every save.
 */
export async function proofPhoto(
  photo: string | undefined,
  required: boolean,
  prepare: (photo: string) => Promise<string>,
  paused = false,
): Promise<{ attachment?: string; dropped: boolean; skipped?: boolean }> {
  if (!photo) return required && paused ? { dropped: false, skipped: true } : { dropped: false };
  try {
    return { attachment: await prepare(photo), dropped: false };
  } catch (error) {
    if (error instanceof TripIssue && error.key === "cabin.photosPaused")
      return required ? { dropped: false, skipped: true } : { dropped: true };
    throw error;
  }
}

/** `photo_skipped` on the payload: the server accepts a required photo's absence and flags it. */
const skippedPhoto = (proof?: Proof) => (proof?.skipped && !proof.attachment ? { photo_skipped: true } : {});
type Proof = { id: string; attachment?: string; skipped?: boolean };

/** The Android keyboard for a typed number: digits only for whole numbers, with a point otherwise. */
export const numberKeyboard = (scale: 0 | 1 | 2 | 3): "number-pad" | "decimal-pad" =>
  scale === 0 ? "number-pad" : "decimal-pad";

function positive(value: string, scale: 0 | 2 | 3) {
  const n = decimal(value, scale);
  if (!n || n < 1) throw new TripIssue("cabin.positiveAmount");
  return n;
}

function checkPlant(session: CabinSession, plant: string) {
  if (!session.me.membership.plantIds.includes(plant)) throw new TripIssue("cabin.forbidden");
}

export function operationParties(
  db: LocalDatabase,
  type: "supplier" | "customer" | "transporter" | null,
  search = "",
) {
  return db.all<{ id: string; name: string }>(
    `SELECT id, name FROM parties WHERE deleted_at IS NULL AND active = 1
     AND (? IS NULL OR type = ?) AND (? = '' OR instr(lower(name), lower(?)) > 0)
     ORDER BY name LIMIT ?`,
    type,
    type,
    search.trim(),
    search.trim(),
    type ? 200 : 20,
  );
}

/**
 * Parties for a payment: customers first for money in, suppliers and transporters first for money out,
 * each with its type, and how many more a search would show.
 */
export function paymentParties(db: LocalDatabase, kind: "in" | "out", search = "", limit = 40) {
  const term = search.trim();
  const where = `deleted_at IS NULL AND active = 1 AND (? = '' OR instr(lower(name), lower(?)) > 0)`;
  const rows = db.all<{ id: string; name: string; type: string | null }>(
    `SELECT id, name, type FROM parties WHERE ${where}
     ORDER BY CASE WHEN (type = 'customer') = ? THEN 0 ELSE 1 END, name LIMIT ?`,
    term,
    term,
    kind === "in" ? 1 : 0,
    limit,
  );
  const total = db.one<{ n: number }>(`SELECT count(*) AS n FROM parties WHERE ${where}`, term, term)?.n ?? 0;
  return { rows, more: Math.max(0, total - rows.length) };
}

/** The plant's most used expense categories, so a tap fills the field and spellings stay the same. */
export function expenseCategories(db: LocalDatabase, plant: string, limit = 8) {
  const rows = db.all<{ category: string }>(
    `SELECT trim(category) AS category FROM expenses
     WHERE plant_id = ? AND deleted_at IS NULL AND trim(coalesce(category, '')) <> ''
     ORDER BY created_at DESC LIMIT 500`,
    plant,
  );
  // One entry per spelling, case aside: the latest spelling shows, the most used come first.
  const seen = new Map<string, { name: string; count: number }>();
  for (const { category } of rows) {
    const found = seen.get(category.toLowerCase());
    if (found) found.count++;
    else seen.set(category.toLowerCase(), { name: category, count: 1 });
  }
  return [...seen.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((entry) => entry.name);
}

export type CashKind = "expense" | "in" | "out" | "handover";

export function cashKinds(session: CabinSession, plant: string): CashKind[] {
  const m = session.me.membership;
  const kinds: CashKind[] = [];
  if (!m.hideMoney && ["owner", "partner"].includes(m.role)) {
    if (can(m, "payment.in.create", plant)) kinds.push("in");
    if (can(m, "payment.out.create", plant)) kinds.push("out");
  }
  if (can(m, "expense.create", plant)) kinds.push("expense");
  if (!m.hideMoney && can(m, "transfer.handover", plant)) kinds.push("handover");
  return kinds;
}

/** Use payment postings only (including gate cash). An acknowledged local save can
 * remain in the queue until the next pull, so the canonical row always wins. */
export function cashLog(session: CabinSession, plant: string, kind: CashKind, from: string, to: string) {
  checkPlant(session, plant);
  if (session.me.membership.hideMoney || !cashKinds(session, plant).includes(kind)) return [];
  const expense = kind === "expense";
  const transfer = kind === "handover";
  const table = expense ? "expenses" : transfer ? "cash_transfers" : "payments";
  const subject = expense ? "category" : transfer ? "to_user_id" : "party_id";
  const filter = expense ? "" : transfer ? "AND kind = 'handover'" : "AND direction = ?";
  const pendingFilter = expense
    ? ""
    : transfer
      ? "AND json_extract(payload,'$.kind') = 'handover'"
      : "AND json_extract(payload,'$.direction') = ?";
  const args = expense || transfer ? [] : [kind];
  const recipients = session.me.plants.find((p) => p.id === plant)?.handoverRecipients ?? [];
  const rows = session.db.all<{
    id: string;
    date: string;
    at: string | null;
    subject: string | null;
    name: string | null;
    method: string | null;
    amount: number;
    note: string | null;
  }>(
    `WITH entries AS (
       SELECT id, business_date AS date, device_at AS at, ${subject} AS subject,
              ${transfer ? "'cash'" : "method"} AS method, amount_paise AS amount, note
       FROM ${table} r
       WHERE plant_id = ? AND deleted_at IS NULL AND business_date BETWEEN ? AND ? ${filter}
         AND NOT EXISTS (SELECT 1 FROM outbox d WHERE d.entity = '${table}' AND d.entity_id = r.id AND d.action = 'delete')
       UNION ALL
       SELECT entity_id, date(json_extract(payload,'$.device_at'), '+330 minutes'),
              json_extract(payload,'$.device_at'), json_extract(payload,'$.${subject}'),
              COALESCE(json_extract(payload,'$.method'),'cash'), json_extract(payload,'$.amount_paise'),
              json_extract(payload,'$.note')
       FROM outbox o WHERE entity = ? AND action = 'upsert' AND json_extract(payload,'$.plant_id') = ?
         ${pendingFilter}
         AND NOT EXISTS (SELECT 1 FROM ${table} WHERE id = o.entity_id)
         AND sequence = (SELECT max(sequence) FROM outbox WHERE entity=o.entity AND entity_id=o.entity_id)
     )
     SELECT e.*, p.name FROM entries e LEFT JOIN parties p ON p.id=e.subject
     WHERE e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.at DESC, e.id DESC`,
    plant,
    from,
    to,
    ...args,
    table,
    plant,
    ...args,
    from,
    to,
  );
  return rows.map((r) => ({
    ...r,
    name: expense ? r.subject : transfer ? recipients.find((u) => u.id === r.subject)?.name : r.name,
  }));
}

const CASH_TABLE = {
  expense: "expenses",
  handover: "cash_transfers",
  in: "payments",
  out: "payments",
} as const;

/**
 * Removing a cash entry sends it to the owner's Recycle Bin (server: record.delete, owner and partner).
 * Gate cash belongs to its trip, so it goes only with the trip; an entry still uploading can't go yet.
 */
export function canRemoveCash(session: CabinSession, kind: CashKind, id: string, now = new Date()) {
  const member = session.me.membership;
  const row = readLocalRow(session.db, CASH_TABLE[kind], id);
  return !!row && !row.tripId && inReach(session, row, now) && can(member, "record.delete");
}

export function removeCash(session: CabinSession, kind: CashKind, id: string, now = new Date()) {
  const row = readLocalRow(session.db, CASH_TABLE[kind], id);
  if (!row || !canRemoveCash(session, kind, id, now)) throw new TripIssue("cabin.cannotChange");
  stageOperation(session.db, {
    entity: CASH_TABLE[kind],
    entityId: id,
    action: "delete",
    baseVersion: typeof row.version === "number" ? row.version : null,
    payload: {},
  });
}

type CashDraft =
  | { kind: "expense"; amount: string; method?: PayMethod; category: string }
  | { kind: "handover"; amount: string; note: string; recipient: string }
  | { kind: "in" | "out"; amount: string; method: PayMethod; party: string };
export function saveCash(
  session: CabinSession,
  plant: string,
  draft: CashDraft,
  now = new Date(),
  proof?: Proof,
) {
  checkPlant(session, plant);
  const member = session.me.membership;
  const amount = positive(draft.amount, 2);
  const action =
    draft.kind === "expense"
      ? "expense.create"
      : draft.kind === "handover"
        ? "transfer.handover"
        : draft.kind === "in"
          ? "payment.in.create"
          : "payment.out.create";
  if (
    !can(member, action, plant) ||
    (draft.kind !== "expense" && member.hideMoney) ||
    ((draft.kind === "in" || draft.kind === "out") && !["owner", "partner"].includes(member.role))
  )
    throw new TripIssue("cabin.forbidden");
  const id = proof?.id ?? newId();
  const traceId = newId();
  const base = { plant_id: plant, amount_paise: amount, device_at: now.toISOString() };
  let entity: "expenses" | "cash_transfers" | "payments";
  let payload: ClientRow;
  if (draft.kind === "expense") {
    const category = draft.category.trim();
    if (!category || category.length > 60) throw new TripIssue("cabin.expenseCategory");
    // New diesel goes to the Diesel Log; members who cannot use it still book the plain expense.
    if (isDieselCategory(category) && can(member, "fuel.create", plant))
      throw new TripIssue("cabin.useDieselLog");
    entity = "expenses";
    payload = { ...base, category, method: draft.method ?? "cash" };
  } else if (draft.kind === "handover") {
    entity = "cash_transfers";
    const recipients = session.me.plants.find((p) => p.id === plant)?.handoverRecipients ?? [];
    if (!recipients.some((r) => r.id === draft.recipient)) throw new TripIssue("web.cash.recipientRequired");
    payload = {
      ...base,
      kind: "handover",
      to_user_id: draft.recipient,
      note: draft.note.trim().slice(0, 300) || null,
    };
  } else {
    if (!draft.party) throw new TripIssue("cabin.chooseParty");
    entity = "payments";
    payload = { ...base, direction: draft.kind, party_id: draft.party, method: draft.method };
  }
  const key = draft.kind === "handover" ? null : draft.kind === "expense" ? "expense" : "payment";
  if (
    key &&
    (
      session.me.plants.find((p) => p.id === plant)?.settings?.photoRequired as
        | Record<string, boolean>
        | undefined
    )?.[key] &&
    !proof?.attachment &&
    !proof?.skipped
  )
    throw new TripIssue("cabin.photoRequired");
  stageOperation(
    session.db,
    {
      entity,
      action: "upsert",
      entityId: id,
      payload: {
        ...payload,
        proof_ids: proof?.attachment ? [proof.attachment] : undefined,
        ...skippedPhoto(proof),
      },
      traceId,
    },
    now,
  );
  return { id, traceId };
}

export type BoulderDraft = {
  reg: string;
  supplier: string;
  /**
   * How the load is measured and priced: by tonne, by brass or by trip. "bulk" is the older name for
   * several per-trip loads at once (same as `per_trip` with `bulk`).
   */
  mode: "per_ton" | "per_brass" | "per_trip" | "bulk";
  /** Several identical loads in one go (`trips` of them). */
  bulk?: boolean;
  trips: string;
  tons: string;
  /** Brass per load when `mode` is `per_brass`, up to 3 decimals. */
  brass?: string;
  /** Rupees per tonne, per brass or per trip, as `mode` says. */
  rate: string;
  /** Weighed entry (single only), in kg. Tare falls back to the vehicle's last tare. */
  gross?: string;
  tare?: string;
  /** The Weighed section is open: the weights decide the tons, and a hidden Ton value is never used. */
  weighed?: boolean;
  /** Collapsed "Transport" chip: a separate transporter and/or a typed amount (rupees). */
  transporter?: string;
  transport?: string;
};

export { DEFAULT_TONS_PER_BRASS_MILLI };

/** Brass (x1000) to tons (x1000) at the plant's boulder factor, half away from zero. */
export const brassToTonsMilli = (brassMilli: number, tonsPerBrassMilli: number) =>
  roundDiv(brassMilli * tonsPerBrassMilli, 1000);

/**
 * What one Save adds up to, for the summary above Save and to decide whether Save is ready.
 * Null while a needed number is missing or wrong. Tons are null when unknown (a per-trip load the
 * phone has no tons for: the server uses the truck's usual load).
 */
export function boulderPreview(
  draft: Pick<BoulderDraft, "mode" | "bulk" | "trips" | "tons" | "brass" | "rate" | "gross" | "weighed">,
  tonsPerBrassMilli = DEFAULT_TONS_PER_BRASS_MILLI,
  tareKg: number | null = null,
) {
  const bulk = draft.bulk === true || draft.mode === "bulk";
  const basis = draft.mode === "bulk" ? "per_trip" : draft.mode;
  const loads = bulk ? decimal(draft.trips, 0) : 1;
  if (!loads || loads > 200) return null;
  let tons: number | null = null;
  let brass: number | null = null;
  if (draft.weighed && !bulk && basis !== "per_brass") {
    const gross = decimal(draft.gross ?? "", 0);
    if (!gross || tareKg === null || gross <= tareKg) return null;
    tons = gross - tareKg;
  } else if (basis === "per_brass") {
    brass = decimal(draft.brass ?? "", 3);
    if (!brass) return null;
    tons = brassToTonsMilli(brass, tonsPerBrassMilli);
  } else if (basis === "per_ton" || draft.tons) {
    tons = decimal(draft.tons, 3);
    if (!tons) return null;
  }
  const rate = draft.rate ? decimal(draft.rate, 2) : null;
  if (draft.rate && !rate) return null;
  const each =
    rate === null
      ? null
      : basis === "per_trip"
        ? rate
        : basis === "per_brass"
          ? roundDiv(brass! * rate, 1000)
          : roundDiv(tons! * rate, 1000);
  return {
    loads,
    tonsMilli: tons === null ? null : tons * loads,
    brassMilli: brass === null ? null : brass * loads,
    amountPaise: each === null ? null : each * loads,
  };
}

/** The truck's usual boulder load (tons x1000), set by the office; null when not set or unknown truck. */
export function boulderTonsPerTrip(db: LocalDatabase, reg: string) {
  const plate = normalizeReg(reg);
  if (!plate) return null;
  return (
    db.one<{ tons: number | null }>(
      "SELECT boulder_tons_per_trip_milli AS tons FROM vehicles WHERE reg_no = ? AND deleted_at IS NULL",
      plate,
    )?.tons ?? null
  );
}

/** The vehicle's last weighed tare (kg), to pre-fill the tare field. */
export function boulderTare(db: LocalDatabase, reg: string) {
  const plate = normalizeReg(reg);
  if (!plate) return null;
  return (
    db.one<{ tare_kg: number | null }>(
      "SELECT tare_kg FROM vehicles WHERE reg_no = ? AND deleted_at IS NULL",
      plate,
    )?.tare_kg ?? null
  );
}

/** The device's own `boulder_in` series for numbered slips; null while the plant does not print them. */
function boulderSeries(db: LocalDatabase, plant: string) {
  const on = db.one<{ printing: number | null }>(
    "SELECT boulder_slip_print AS printing FROM plant_settings WHERE plant_id = ?",
    plant,
  );
  if (!on?.printing) return null;
  return (
    db.one<{ id: string }>(
      "SELECT id FROM challan_series WHERE plant_id = ? AND kind = 'boulder_in' AND deleted_at IS NULL ORDER BY id LIMIT 1",
      plant,
    )?.id ?? null
  );
}

export function saveBoulder(
  session: CabinSession,
  plant: string,
  draft: BoulderDraft,
  now = new Date(),
  proof?: Proof,
) {
  checkPlant(session, plant);
  const member = session.me.membership;
  if (!can(member, "boulder.create", plant)) throw new TripIssue("cabin.forbidden");
  const reg = normalizeReg(draft.reg);
  if (!reg || reg.length > 20) throw new TripIssue("cabin.incomplete");
  const bulk = draft.bulk === true || draft.mode === "bulk";
  const basis = draft.mode === "bulk" ? "per_trip" : draft.mode;
  const count = bulk ? positive(draft.trips, 0) : 1;
  if (count > 200) throw new TripIssue("cabin.batchLimit");
  if (draft.weighed && !draft.gross) throw new TripIssue("cabin.boulder.grossNeeded");
  const weighed = !!draft.gross && basis !== "per_brass";
  if (weighed && bulk) throw new TripIssue("cabin.incomplete");
  const gross = weighed ? positive(draft.gross ?? "", 0) : null;
  const tare = weighed
    ? draft.tare
      ? (decimal(draft.tare, 0) ?? Number.NaN)
      : (boulderTare(session.db, reg) ?? Number.NaN)
    : null;
  if (weighed && !(Number.isSafeInteger(tare) && gross! > tare!)) throw new TripIssue("cabin.incomplete");
  const perBrass = (
    session.me.plants.find((p) => p.id === plant)?.settings as { boulderTonsPerBrassMilli?: unknown }
  )?.boulderTonsPerBrassMilli;
  const brass = basis === "per_brass" ? positive(draft.brass ?? "", 3) : null;
  const tons =
    brass !== null
      ? brassToTonsMilli(
          brass,
          typeof perBrass === "number" && perBrass > 0 ? perBrass : DEFAULT_TONS_PER_BRASS_MILLI,
        )
      : !weighed && (draft.tons || basis === "per_ton")
        ? positive(draft.tons, 3)
        : null;
  const typedRate = !member.hideMoney && draft.rate ? positive(draft.rate, 2) : undefined;
  // A brass rate is kept exact: the load's amount is sent as a per-trip price (brass x rate), so no
  // per-tonne conversion rounds it. Without a typed rate the server prices the tons from its rate card.
  const rate = typedRate !== undefined && brass !== null ? roundDiv(brass * typedRate, 1000) : typedRate;
  const billing =
    basis === "per_ton" || (basis === "per_brass" && rate === undefined) ? "per_ton" : "per_trip";
  const transport = !member.hideMoney && draft.transport ? positive(draft.transport, 2) : undefined;
  const settings = session.me.plants.find((p) => p.id === plant)?.settings;
  if (settings?.boulderIntake === false) throw new TripIssue("cabin.forbidden");
  if (
    (settings?.photoRequired as Record<string, boolean> | undefined)?.boulder &&
    !proof?.attachment &&
    !proof?.skipped
  )
    throw new TripIssue("cabin.photoRequired");
  const firstId = proof?.id ?? newId();
  const batch = bulk ? firstId : null;
  const traceId = newId();
  const vehicle = session.db.one<{ id: string }>(
    "SELECT id FROM vehicles WHERE reg_no = ? AND deleted_at IS NULL",
    reg,
  );
  const seriesId = boulderSeries(session.db, plant);
  session.db.transaction(() => {
    for (let i = 0; i < count; i++)
      stageBoulderInTransaction(
        session.db,
        {
          entityId: i ? newId() : firstId,
          traceId,
          seriesId,
          deviceCode: session.device.code,
          payload: {
            plant_id: plant,
            supplier_id: draft.supplier || null,
            transporter_id: draft.transporter || null,
            vehicle_reg: reg,
            vehicle_id: vehicle?.id,
            billing,
            batch_id: batch,
            proof_ids: proof?.attachment ? [proof.attachment] : undefined,
            ...skippedPhoto(proof),
            tons_milli: tons,
            gross_kg: gross ?? undefined,
            tare_kg: gross === null ? undefined : (tare ?? undefined),
            rate_paise: rate,
            transport_paise: transport,
            device_at: now.toISOString(),
          },
        },
        now,
      );
  });
  return count;
}

/**
 * Bulk boulder copies the tons and the rate onto every trip, so the screen shows what the whole batch
 * adds up to before Save. Null until the trip count and tons are both valid.
 */
export function boulderBatch(draft: Pick<BoulderDraft, "mode" | "bulk" | "trips" | "tons" | "rate">) {
  if (draft.mode !== "bulk" && !draft.bulk) return null;
  const all = boulderPreview(draft);
  if (!all || all.tonsMilli === null) return null;
  return { trips: all.loads, tonsMilli: all.tonsMilli, amountPaise: all.amountPaise };
}

/** The owner card's bottom line: what came in today minus today's expenses, so the rows above add up to it. */
export const netToday = (d: {
  cash_paise: number;
  upi_paise: number;
  other_paise: number;
  expenses_paise: number;
}) => d.cash_paise + d.upi_paise + d.other_paise - d.expenses_paise;

/** What a Cash expense typed as "Diesel" carries into the Diesel Log: the amount and, where it has one, the method. */
export function dieselPrefill(amount: string, method: PayMethod): Pick<FuelDraft, "amount" | "payMethod"> {
  return method === "cash" || method === "upi" ? { amount, payMethod: method } : { amount };
}

export type FuelDraft = {
  target: "truck" | "machine";
  /** A truck chip (vehicle id) or a typed number plate. */
  vehicle?: string;
  reg?: string;
  machinery?: string;
  /** Litres, up to 3 decimals. */
  litres: string;
  /** Optional: rupees paid at the pump, and how. Blank = own diesel, nothing posts. */
  amount?: string;
  payMethod?: "cash" | "upi" | "credit";
  pump?: string;
  /** Whole km (truck) or hours with one decimal (machine). Optional: a skipped reading is fine. */
  odometer?: string;
  hours?: string;
  meterChanged?: boolean;
  driver?: string;
  slip?: string;
};

/** Trucks to choose from, in plate order. */
export function fuelVehicles(db: LocalDatabase) {
  return db.all<{ id: string; reg_no: string }>(
    "SELECT id, reg_no FROM vehicles WHERE deleted_at IS NULL ORDER BY reg_no",
  );
}

/** Active machines usable on this plant (all-plants machines have no plant). */
export function fuelMachinery(db: LocalDatabase, plant: string) {
  return db.all<{ id: string; name: string }>(
    `SELECT id, name FROM machinery WHERE deleted_at IS NULL AND COALESCE(active, 1) = 1
     AND (plant_id IS NULL OR plant_id = ?) ORDER BY name`,
    plant,
  );
}

/** Today's diesel entries of the plant, newest first, with the truck or machine's name. Amounts only for money viewers. */
export function todayFuel(session: CabinSession, plant: string, now = new Date()) {
  const date = businessDateIST(now);
  return fuelLog(session, plant, date, date);
}

/**
 * The Diesel Log: entries of the plant between two business dates (inclusive), newest first, with the
 * truck or machine's name. `target` narrows to trucks or machines. Amounts only for money viewers.
 */
export function fuelLog(
  session: CabinSession,
  plant: string,
  from: string,
  to: string,
  target?: "truck" | "machine",
) {
  const hide = session.me.membership.hideMoney;
  return session.db
    .all<Record<string, unknown>>(
      `SELECT f.id, f.business_date, f.device_at, f.litres_milli, f.amount_paise, f.pay_method, f.status, f.odometer_km,
         f.hour_meter_tenth, f.machinery_id, COALESCE(f.vehicle_reg, v.reg_no, m.name) AS name
       FROM (
         SELECT id, plant_id, business_date, device_at, vehicle_id, vehicle_reg, machinery_id,
                litres_milli, amount_paise, pay_method, status, odometer_km, hour_meter_tenth
         FROM fuel_entries WHERE deleted_at IS NULL
         UNION ALL
         SELECT entity_id, json_extract(optimistic_row,'$.plantId'), json_extract(optimistic_row,'$.businessDate'),
                json_extract(optimistic_row,'$.deviceAt'), json_extract(optimistic_row,'$.vehicleId'),
                json_extract(optimistic_row,'$.vehicleReg'), json_extract(optimistic_row,'$.machineryId'),
                json_extract(optimistic_row,'$.litresMilli'), json_extract(optimistic_row,'$.amountPaise'),
                json_extract(optimistic_row,'$.payMethod'), json_extract(optimistic_row,'$.status'),
                json_extract(optimistic_row,'$.odometerKm'), json_extract(optimistic_row,'$.hourMeterTenth')
         FROM outbox o
         WHERE entity = 'fuel_entries' AND action = 'upsert' AND optimistic_row IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM fuel_entries WHERE id = o.entity_id)
           AND sequence = (SELECT MAX(sequence) FROM outbox WHERE entity = o.entity AND entity_id = o.entity_id)
       ) f
       LEFT JOIN vehicles v ON v.id = f.vehicle_id
       LEFT JOIN machinery m ON m.id = f.machinery_id
       WHERE f.plant_id = ? AND f.business_date BETWEEN ? AND ?
         AND (? IS NULL OR (f.machinery_id IS NOT NULL) = (? = 'machine'))
       ORDER BY f.business_date DESC, f.device_at DESC, f.id DESC`,
      plant,
      from,
      to,
      target ?? null,
      target ?? null,
    )
    .map((row) => ({
      id: String(row.id),
      date: String(row.business_date),
      at: row.device_at == null ? null : String(row.device_at),
      name: String(row.name ?? ""),
      machine: row.machinery_id != null,
      litresMilli: Number(row.litres_milli),
      odometer: row.odometer_km == null ? null : Number(row.odometer_km),
      hoursTenth: row.hour_meter_tenth == null ? null : Number(row.hour_meter_tenth),
      amountPaise: hide || row.amount_paise === null ? null : Number(row.amount_paise),
      payMethod: hide ? null : ((row.pay_method as string | null) ?? null),
      cancelled: row.status === "cancelled",
    }));
}

/** Saves one diesel entry offline (Fuel & Boulder spec v1.5 §4.4). Returns the entry id. */
/**
 * Cancel a diesel entry with a reason: its typist, or an owner or partner, inside the history window.
 * Not under Hide Money: the phone never has the amount, and the cancel resends the whole entry.
 */
export function canCancelFuel(session: CabinSession, id: string, now = new Date()) {
  const member = session.me.membership;
  const row = readLocalRow(session.db, "fuel_entries", id);
  return (
    !member.hideMoney &&
    !!row &&
    typeof row.version === "number" &&
    row.status !== "cancelled" &&
    inReach(session, row, now) &&
    can(member, "fuel.create", String(row.plantId)) &&
    (["owner", "partner"].includes(member.role) || row.createdBy === session.me.user.id)
  );
}

export function cancelFuel(session: CabinSession, id: string, reason: string, now = new Date()) {
  const row = readLocalRow(session.db, "fuel_entries", id);
  const cleaned = reason.trim();
  if (!row || !canCancelFuel(session, id, now)) throw new TripIssue("cabin.cannotChange");
  if (!cleaned || cleaned.length > 200) throw new TripIssue("cabin.reason");
  // The full entry as it stands, so the server's one save path does the cancel (as on web).
  stageOperation(session.db, {
    entity: "fuel_entries",
    entityId: id,
    action: "upsert",
    baseVersion: row.version as number,
    payload: {
      plant_id: row.plantId,
      vehicle_id: row.vehicleId ?? null,
      vehicle_reg: row.vehicleReg ?? null,
      machinery_id: row.machineryId ?? null,
      driver_name: row.driverName ?? null,
      litres_milli: row.litresMilli,
      amount_paise: row.amountPaise ?? null,
      pay_method: row.payMethod ?? null,
      supplier_id: row.supplierId ?? null,
      odometer_km: row.odometerKm ?? null,
      hour_meter_tenth: row.hourMeterTenth ?? null,
      meter_changed: !!row.meterChanged,
      pump_slip_no: row.pumpSlipNo ?? null,
      device_at: row.deviceAt,
      status: "cancelled",
      cancelled_reason: cleaned,
    },
    optimisticRow: { status: "cancelled" },
  });
}

export function saveFuel(
  session: CabinSession,
  plant: string,
  draft: FuelDraft,
  now = new Date(),
  proof?: Proof,
) {
  checkPlant(session, plant);
  const member = session.me.membership;
  if (!can(member, "fuel.create", plant)) throw new TripIssue("cabin.forbidden");
  const litres = positive(draft.litres, 3);
  let vehicleId: string | undefined;
  let reg: string | undefined;
  let machineryId: string | undefined;
  if (draft.target === "truck") {
    const plate = draft.vehicle ? undefined : normalizeReg(draft.reg ?? "");
    const known = draft.vehicle
      ? session.db.one<{ id: string }>(
          "SELECT id FROM vehicles WHERE id = ? AND deleted_at IS NULL",
          draft.vehicle,
        )
      : plate
        ? session.db.one<{ id: string }>(
            "SELECT id FROM vehicles WHERE reg_no = ? AND deleted_at IS NULL",
            plate,
          )
        : undefined;
    if (draft.vehicle && !known) throw new TripIssue("cabin.fuelTarget");
    if (!draft.vehicle && (!plate || plate.length > 20)) throw new TripIssue("cabin.fuelTarget");
    vehicleId = known?.id;
    reg = vehicleId ? undefined : plate;
    if (draft.hours) throw new TripIssue("cabin.fuelTarget");
  } else {
    if (
      !draft.machinery ||
      !fuelMachinery(session.db, plant).some((m) => m.id === draft.machinery) ||
      draft.odometer
    )
      throw new TripIssue("cabin.fuelTarget");
    machineryId = draft.machinery;
  }
  const odometer = draft.odometer ? decimal(draft.odometer, 0) : null;
  const hours = draft.hours ? decimal(draft.hours, 1) : null;
  if ((draft.odometer && odometer === null) || (draft.hours && hours === null))
    throw new TripIssue("cabin.positiveAmount");
  const amount = draft.amount ? positive(draft.amount, 2) : null;
  const payMethod = amount ? (draft.payMethod ?? "cash") : null;
  if (payMethod === "credit" && !draft.pump) throw new TripIssue("cabin.fuelPump");
  const settings = session.me.plants.find((p) => p.id === plant)?.settings;
  if (
    (settings?.photoRequired as Record<string, boolean> | undefined)?.fuel &&
    !proof?.attachment &&
    !proof?.skipped
  )
    throw new TripIssue("cabin.photoRequired");
  const id = proof?.id ?? newId();
  const driver = draft.driver?.trim().slice(0, 80) || null;
  const slip = draft.slip?.trim().slice(0, 40) || null;
  const row = {
    plant_id: plant,
    vehicle_id: vehicleId,
    vehicle_reg: reg,
    machinery_id: machineryId,
    litres_milli: litres,
    amount_paise: amount ?? undefined,
    pay_method: payMethod ?? undefined,
    supplier_id: amount && draft.pump ? draft.pump : undefined,
    odometer_km: odometer ?? undefined,
    hour_meter_tenth: hours ?? undefined,
    meter_changed: !!draft.meterChanged && (odometer !== null || hours !== null),
    pump_slip_no: slip ?? undefined,
    driver_name: driver ?? undefined,
  };
  stageOperation(
    session.db,
    {
      entity: "fuel_entries",
      entityId: id,
      action: "upsert",
      traceId: newId(),
      payload: {
        ...row,
        proof_ids: proof?.attachment ? [proof.attachment] : undefined,
        ...skippedPhoto(proof),
        device_at: now.toISOString(),
      },
      // Hide Money devices keep no amount on the phone, even their own.
      optimisticRow: {
        id,
        plantId: plant,
        vehicleId: vehicleId ?? null,
        vehicleReg: reg ?? null,
        machineryId: machineryId ?? null,
        litresMilli: litres,
        amountPaise: member.hideMoney ? null : amount,
        payMethod: member.hideMoney ? null : payMethod,
        odometerKm: odometer,
        hourMeterTenth: hours,
        status: "active",
        businessDate: businessDateIST(now),
        deviceAt: now.toISOString(),
      },
    },
    now,
  );
  return id;
}

export function savePass(
  session: CabinSession,
  plant: string,
  raw: string,
  number: string,
  brass: string,
  now = new Date(),
  options?: { id?: string; type?: "tp" | "zrtp"; fromOcr?: boolean },
) {
  checkPlant(session, plant);
  if (!can(session.me.membership, "trip.create", plant)) throw new TripIssue("cabin.forbidden");
  const pass = number.trim();
  if (raw.length > 2000 || !pass || pass.length > 40) throw new TripIssue("cabin.passFields");
  const id = options?.id ?? newId();
  stageOperation(
    session.db,
    {
      entity: "royalty_passes",
      entityId: id,
      action: "upsert",
      payload: {
        plant_id: plant,
        pass_no: pass,
        brass_milli: positive(brass, 3),
        raw_qr: raw || undefined,
        pass_type: options?.type ?? "tp",
        capture_method: options?.fromOcr ? "ocr" : raw.trim() ? "qr" : "typed",
      },
      optimisticRow: { id, plantId: plant, passNo: pass },
    },
    now,
  );
  return id;
}

export function operationMessage(error: unknown) {
  if (error instanceof TripIssue) return error.key;
  if (error instanceof ApiError) {
    if (error.code === "not_found") return "cabin.foundNothing";
    if (error.code === "forbidden") return "cabin.forbidden";
    if (error.code === "locked" || error.code === "day_closed") return "cabin.cannotChange";
  }
  return "cabin.operationFailed";
}

const ownerCacheKey = (plant: string) => `cabin.ownerDashboard:${plant}`;
type Api = CabinSession["api"];
export type OwnerData = {
  dashboard: Awaited<ReturnType<Api["dashboard"]>>;
  cash: { cash_in_hand_paise: number } | null;
  items: Awaited<ReturnType<Api["attention"]>>["items"];
  missing: boolean;
  /** When the figures were read, if they are the last ones kept from earlier today. */
  stale?: string;
};
/** Owners and partners see the dashboard; the server checks the same (reports access). */
export const dashboardViewer = (member: { role: string; hideMoney: boolean }) =>
  (member.role === "owner" || member.role === "partner") && !member.hideMoney;

/**
 * Today's figures for the owner screen. Only the dashboard itself is required: cash in hand and Needs
 * Attention fill in when they load, so one failing call doesn't blank the page.
 * Offline, the last figures loaded today are shown with the time they were read.
 */
export async function ownerDashboard(
  session: CabinSession,
  plant: string | "all",
  unlocked: () => boolean,
): Promise<OwnerData> {
  if (plant !== "all") checkPlant(session, plant);
  if (!unlocked() || !dashboardViewer(session.me.membership)) throw new TripIssue("cabin.forbidden");
  const date = businessDateIST(new Date());
  const optional = <V>(work: () => Promise<V>) =>
    work().then(
      (value) => ({ value }),
      () => undefined,
    );
  let dashboard: OwnerData["dashboard"];
  const extras = Promise.all([
    optional(() =>
      Promise.all(
        (plant === "all" ? session.me.membership.plantIds : [plant]).map((id) =>
          session.api.cashbook({ plant: id, date }),
        ),
      ),
    ),
    optional(() => session.api.attention({ date })),
  ]);
  try {
    dashboard = await session.api.dashboard({ plant, date });
  } catch (error) {
    await extras;
    if (!unlocked()) throw new TripIssue("cabin.forbidden");
    const cached = session.db.state(ownerCacheKey(plant));
    const saved = cached ? (JSON.parse(cached) as OwnerData & { date: string; readAt: string }) : undefined;
    if (saved?.date === date) return { ...saved, stale: saved.readAt };
    throw error;
  }
  const [cash, attention] = await extras;
  if (!unlocked()) throw new TripIssue("cabin.forbidden");
  const data: OwnerData = {
    dashboard,
    cash: cash ? { cash_in_hand_paise: cash.value.reduce((sum, c) => sum + c.cash_in_hand_paise, 0) } : null,
    items: (attention?.value.items ?? []).filter(
      (item) => plant === "all" || item.plant_id === plant || item.plant_id === null,
    ),
    /** Parts that didn't load, so the screen can say the page is incomplete. */
    missing: !cash || !attention,
  };
  session.db.setState(
    ownerCacheKey(plant),
    JSON.stringify({ ...data, date, readAt: new Date().toISOString() }),
  );
  return data;
}

/**
 * The "Brass sold" tile: brass as typed, plus a line for tons or cubic feet only when trips were really
 * entered in them. Older cached figures without per-unit totals show brass alone, never the converted tons.
 */
export function soldQuantities(d: {
  qty_brass_milli: number;
  qty_entered_milli?: { brass: number; ton: number; cft: number };
}) {
  const entered = d.qty_entered_milli;
  if (!entered) return { brass: d.qty_brass_milli, others: [] };
  return {
    brass: entered.brass,
    others: (["ton", "cft"] as const)
      .filter((unit) => entered[unit] > 0)
      .map((unit) => ({ unit, milli: entered[unit] })),
  };
}

/** The owner screen's headings are shown only when something is listed under them. */
export function ownerSections(data: Pick<Awaited<ReturnType<typeof ownerDashboard>>, "dashboard" | "items">) {
  return {
    overdue: data.dashboard.top_overdue.length > 0,
    attention:
      data.items.length > 0 ||
      data.dashboard.alerts.some((alert) => alert.type === "low_royalty" || alert.type === "low_stock"),
  };
}

/** Active operators on the owner's plants, for password reset in Settings. Owners only, online only. */
export async function plantOperators(session: CabinSession, unlocked: () => boolean) {
  const member = session.me.membership;
  if (!unlocked() || member.role !== "owner") throw new TripIssue("cabin.forbidden");
  const { members } = await session.api.members();
  if (!unlocked()) throw new TripIssue("cabin.forbidden");
  return members.filter(
    (m) => m.active && m.role === "operator" && m.plant_ids.some((id) => member.plantIds.includes(id)),
  );
}

export async function resetOperator(
  session: CabinSession,
  operator: { id: string; role: string; active: boolean },
  unlocked: () => boolean,
) {
  if (
    !unlocked() ||
    session.me.membership.role !== "owner" ||
    operator.role !== "operator" ||
    !operator.active
  )
    throw new TripIssue("cabin.forbidden");
  const result = await session.api.resetOperatorPassword(operator.id, { traceId: newId() });
  return unlocked() ? result.temporary_password : undefined;
}

/** One-tap statement ranges, so nobody has to type YYYY-MM-DD for the usual cases. */
export function statementPresets(today: string) {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const first = `${today.slice(0, 7)}-01`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevFirst = `${prevYear}-${String(prevMonth).padStart(2, "0")}-01`;
  return [
    { id: "last30", from: addDays(today, -29), to: today },
    { id: "thisMonth", from: first, to: today },
    { id: "lastMonth", from: prevFirst, to: addDays(first, -1) },
  ] as const;
}

/** Checks a typed YYYY-MM-DD range; returns the message key to show, or null when it is fine. */
export function statementRange(from: string, to: string) {
  const real = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number) as [number, number, number];
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  };
  if (!real(from) || !real(to)) return "cabin.dateInvalid";
  if (from > to) return "cabin.dateOrder";
  return null;
}

export async function customerPdf(
  session: CabinSession,
  customer: string,
  from: string,
  to: string,
  kind: "statement" | "trips",
  active: () => boolean,
  delay: (ms: number) => Promise<void>,
) {
  const role = session.me.membership;
  if (!active() || role.hideMoney || !can(role, "exports")) throw new TripIssue("cabin.forbidden");
  const badRange = statementRange(from, to);
  if (badRange) throw new TripIssue(badRange);
  const { job_id } = await (kind === "statement"
    ? session.api.requestStatement(customer, { from, to })
    : session.api.createExport({ report: "customer_trips", party_id: customer, from, to }));
  for (let attempt = 0; active() && attempt < 30; attempt++) {
    const status = await session.api.exportStatus(job_id);
    if (status.status === "failed") break;
    if (status.status === "done") {
      const link = await session.api.exportDownload(job_id);
      return session.api.downloadFile(link.url);
    }
    await delay(1000);
  }
  throw new TripIssue("cabin.operationFailed");
}

export function canReadBalances(member: CabinSession["me"]["membership"]) {
  return !member.hideMoney && can(member, "reports.view");
}
export function customerTab(hasMoney: boolean, trips: number, priced: number, selected?: string) {
  if (!hasMoney) return "nav.trips";
  return selected ?? (trips && !priced ? "nav.trips" : "Statement");
}
export function matchesLedgerTab(tab: string, row: { source_type: string; credit_paise: number }) {
  switch (tab) {
    case "nav.trips":
      return row.source_type === "trip";
    case "web.entity.payments":
      return row.source_type === "payment";
    case "cabin.credits":
      return row.credit_paise > 0;
    default:
      return true;
  }
}

export function tripStatus(
  status: unknown,
  printer: boolean,
): { key: string; tone: "success" | "warning" | "danger" | "secondary" } {
  if (status === "cancelled") return { key: "cabin.cancelledTrip", tone: "secondary" };
  if (status === "rejected") return { key: "cabin.loadReturned", tone: "danger" };
  if (!printer) return { key: "challan.savedTitle", tone: "success" };
  if (status === "entered") return { key: "cabin.notPrinted", tone: "warning" };
  return { key: "cabin.printed", tone: "success" };
}

/** Spaces and punctuation are ignored when searching, so "PUNN005004003" finds challan "PUNN--005-004003". */
const SEARCH_SEPARATORS = /[\s\-_./\\]+/g;

export function tripList(
  all: ReturnType<typeof tripsInRange>,
  query: string,
  filters: Record<string, string>,
  printer: boolean,
  showMoney: boolean,
  t: (key: string) => string,
  filterNames: Record<string, string> = {},
) {
  const options: Record<string, Map<string, string>> = {
    customer: new Map(),
    material: new Map(),
    ...(showMoney ? { payment: new Map() } : {}),
    status: new Map(),
  };
  const entries = all.filter(({ row, receipt }) => {
    const customer = String(row.partyName ?? receipt?.slip.partyName ?? "");
    const material = receipt?.slip.items.map((i) => i.materialName) ?? [];
    const payment =
      showMoney && entryValue(row, receipt) !== null
        ? String(row.payMode ?? receipt?.slip.payMode ?? "")
        : "";
    const status = tripStatus(row.status, printer).key;
    const customerId = String(row.partyId ?? customer);
    if (customer) options.customer!.set(customerId, customer);
    for (const name of material) options.material!.set(name, name);
    if (payment && showMoney) options.payment!.set(payment, t(`payment.${payment}`));
    options.status!.set(status, t(status));
    return (
      (!filters.customer || filters.customer === customerId) &&
      (!filters.material || material.includes(filters.material)) &&
      (!filters.payment || payment === filters.payment) &&
      (!filters.status || status === filters.status) &&
      [
        customer,
        row.vehicleReg,
        receipt?.slip.vehicleReg,
        row.challanNo,
        receipt?.slip.challanNo,
        ...material,
      ]
        .join(" ")
        .toLowerCase()
        .replace(SEARCH_SEPARATORS, "")
        .includes(query.toLowerCase().replace(SEARCH_SEPARATORS, ""))
    );
  });
  const totals = entries.reduce(
    (acc, { row, receipt }) => {
      if (!endedTrip(row.status)) {
        for (const item of receipt?.slip.items ?? []) acc[item.unit] += item.qtyMilli;
        const amount = entryValue(row, receipt);
        if (typeof amount === "number") acc.sales += amount;
        else acc.complete = false;
      }
      return acc;
    },
    { brass: 0, ton: 0, cft: 0, sales: 0, complete: true },
  );
  // Retain active choices even when a date range has no matching rows.
  for (const [key, id] of Object.entries(filters)) {
    if (!id || !filterNames[key] || (key === "payment" && !showMoney)) continue;
    options[key] ??= new Map<string, string>();
    const choices = options[key];
    if (!choices.has(id)) choices.set(id, filterNames[key]);
  }
  // A filter with nothing to choose (e.g. payment on a quantity-only plant) is not shown at all.
  const shown = Object.fromEntries(Object.entries(options).filter(([, items]) => items.size > 0));
  return { entries, options: shown, totals };
}

/** Scope recent loads to the selected plant. Pending loads use the same IDs as pulled rows. */
export function recentIntake(session: CabinSession, plant: string) {
  checkPlant(session, plant);
  if (
    !session.me.plants.find((p) => p.id === plant)?.settings?.boulderIntake ||
    !can(session.me.membership, "boulder.create", plant)
  )
    return [];
  return session.db.all<{
    id: string;
    reg: string;
    stamp: string;
    tons: number | null;
    gross: number | null;
    tare: number | null;
    status: string;
    entry: string | null;
  }>(
    `
 SELECT id,vehicle_reg AS reg,device_at AS stamp,coalesce(tons_milli,net_kg) AS tons,gross_kg AS gross,tare_kg AS tare,status,entry_no AS entry
 FROM boulder_entries WHERE plant_id=? AND deleted_at IS NULL
 UNION ALL
 SELECT entity_id,json_extract(payload,'$.vehicle_reg'),json_extract(payload,'$.device_at'),
 coalesce(json_extract(payload,'$.tons_milli'),json_extract(payload,'$.gross_kg')-json_extract(payload,'$.tare_kg')),
 json_extract(payload,'$.gross_kg'),json_extract(payload,'$.tare_kg'),'pending',json_extract(payload,'$.entry_no')
 FROM outbox WHERE entity='boulder_entries' AND json_extract(payload,'$.plant_id')=? AND entity_id NOT IN (SELECT id FROM boulder_entries)
 ORDER BY stamp DESC,id DESC LIMIT 50`,
    plant,
    plant,
  );
}
