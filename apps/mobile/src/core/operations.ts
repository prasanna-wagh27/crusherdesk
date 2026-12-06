import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import type { ClientRow, LocalDatabase } from "@crusherdesk/local-db";
import { businessDateIST, can, newId, normalizeReg, type PayMethod } from "@crusherdesk/shared";
import { readLocalRow, stageOperation } from "@crusherdesk/sync";
import type { CabinSession } from "./session.ts";
import { decimal, receiptOf, TripIssue } from "./trip.ts";

export function todayTrips(db: LocalDatabase, plant: string, now = new Date()) {
  const date = businessDateIST(now);
  const rows = db.all<{ id: string }>(
    `SELECT id FROM trips WHERE plant_id = ? AND business_date = ? AND deleted_at IS NULL
     UNION SELECT id FROM cabin_receipts WHERE plant_id = ?`,
    plant,
    date,
    plant,
  );
  return rows
    .flatMap(({ id }) => {
      const row = readLocalRow(db, "trips", id);
      if (!row || row.businessDate !== date || row.deletedAt) return [];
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

const closed = (db: LocalDatabase, plant: string, date: string) =>
  Boolean(
    db.one(
      "SELECT id FROM day_closings WHERE plant_id = ? AND business_date = ? AND reopened_at IS NULL AND deleted_at IS NULL",
      plant,
      date,
    ),
  );

export function canEndTrip(session: CabinSession, row: ClientRow) {
  const member = session.me.membership;
  const own =
    row.createdBy === session.me.user.id ||
    (!row.createdBy &&
      typeof row.id === "string" &&
      session.db.one("SELECT id FROM cabin_receipts WHERE id = ?", row.id) !== undefined);
  return (
    typeof row.plantId === "string" &&
    typeof row.businessDate === "string" &&
    member.plantIds.includes(row.plantId) &&
    !closed(session.db, row.plantId, row.businessDate) &&
    !row.invoiceId &&
    !["billed", "cancelled", "rejected"].includes(String(row.status)) &&
    (can(member, "trip.edit.any", row.plantId) || (own && can(member, "trip.edit.own", row.plantId)))
  );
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
  const options = { traceId: newId() };
  await (action === "cancel"
    ? session.api.cancelTrip(id, { reason: cleaned }, options)
    : session.api.rejectTrip(id, { reason: cleaned }, options));
}

export function lookupUnsigned(api: Pick<ApiClient, "lookupTrip">, value: string) {
  const challan = value.trim().toUpperCase();
  if (!challan || challan.length > 20) throw new TripIssue("cabin.lookupNumber");
  // The exact lookup is intentionally independent of the SQLite history window.
  return api.lookupTrip(challan, { traceId: newId() });
}

function positive(value: string, scale: 0 | 2 | 3) {
  const n = decimal(value, scale);
  if (!n || n < 1) throw new TripIssue("cabin.positiveAmount");
  return n;
}

function checkPlant(session: CabinSession, plant: string) {
  if (!session.me.membership.plantIds.includes(plant)) throw new TripIssue("cabin.forbidden");
}

export function operationParties(db: LocalDatabase, type: "supplier" | null, search = "") {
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

type CashDraft =
  | { kind: "expense"; amount: string; method: PayMethod; category: string }
  | { kind: "handover"; amount: string; note: string; recipient: string }
  | { kind: "in" | "out"; amount: string; method: PayMethod; party: string };
export function saveCash(session: CabinSession, plant: string, draft: CashDraft, now = new Date()) {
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
  if (closed(session.db, plant, businessDateIST(now))) throw new TripIssue("cabin.cannotChange");
  const id = newId();
  const traceId = newId();
  const base = { plant_id: plant, amount_paise: amount, device_at: now.toISOString() };
  let entity: "expenses" | "cash_transfers" | "payments";
  let payload: ClientRow;
  if (draft.kind === "expense") {
    const category = draft.category.trim();
    if (!category || category.length > 60) throw new TripIssue("cabin.expenseCategory");
    entity = "expenses";
    payload = { ...base, category, method: draft.method };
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
  stageOperation(session.db, { entity, action: "upsert", entityId: id, payload, traceId }, now);
  return { id, traceId };
}

export type BoulderDraft = {
  reg: string;
  supplier: string;
  mode: "per_ton" | "per_trip" | "bulk";
  trips: string;
  tons: string;
  rate: string;
};
export function saveBoulder(session: CabinSession, plant: string, draft: BoulderDraft, now = new Date()) {
  checkPlant(session, plant);
  const member = session.me.membership;
  if (!can(member, "boulder.create", plant)) throw new TripIssue("cabin.forbidden");
  if (closed(session.db, plant, businessDateIST(now))) throw new TripIssue("cabin.cannotChange");
  const reg = normalizeReg(draft.reg);
  if (!reg || reg.length > 20) throw new TripIssue("cabin.incomplete");
  const count = draft.mode === "bulk" ? positive(draft.trips, 0) : 1;
  if (count > 200) throw new TripIssue("cabin.batchLimit");
  const tons = draft.tons || draft.mode === "per_ton" ? positive(draft.tons, 3) : null;
  const rate = !member.hideMoney && draft.rate ? positive(draft.rate, 2) : undefined;
  const batch = draft.mode === "bulk" ? newId() : null;
  const traceId = newId();
  const vehicle = session.db.one<{ id: string }>(
    "SELECT id FROM vehicles WHERE reg_no = ? AND deleted_at IS NULL",
    reg,
  );
  session.db.transaction(() => {
    for (let i = 0; i < count; i++)
      stageOperation(
        session.db,
        {
          entity: "boulder_entries",
          entityId: newId(),
          action: "upsert",
          traceId,
          payload: {
            plant_id: plant,
            supplier_id: draft.supplier || null,
            vehicle_reg: reg,
            vehicle_id: vehicle?.id,
            billing: draft.mode === "per_ton" ? "per_ton" : "per_trip",
            batch_id: batch,
            tons_milli: tons,
            rate_paise: rate,
            device_at: now.toISOString(),
          },
        },
        now,
      );
  });
  return count;
}

export function savePass(
  session: CabinSession,
  plant: string,
  raw: string,
  number: string,
  brass: string,
  now = new Date(),
) {
  checkPlant(session, plant);
  if (!can(session.me.membership, "trip.create", plant)) throw new TripIssue("cabin.forbidden");
  const pass = number.trim();
  if (!raw.trim() || raw.length > 2000 || !pass || pass.length > 40) throw new TripIssue("cabin.passFields");
  const id = newId();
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
        raw_qr: raw,
        capture_method: "qr",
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

export async function ownerDashboard(session: CabinSession, plant: string, unlocked: () => boolean) {
  checkPlant(session, plant);
  if (!unlocked() || session.me.membership.role !== "owner" || session.me.membership.hideMoney)
    throw new TripIssue("cabin.forbidden");
  const date = businessDateIST(new Date());
  const [dashboard, cash, attention, roster] = await Promise.all([
    session.api.dashboard({ plant, date }),
    session.api.cashbook({ plant, date }),
    session.api.attention({ date }),
    session.api.members(),
  ]);
  if (!unlocked()) throw new TripIssue("cabin.forbidden");
  return {
    dashboard,
    cash,
    items: attention.items.filter((item) => item.plant_id === plant || item.plant_id === null),
    operators: roster.members.filter(
      (member) => member.active && member.role === "operator" && member.plant_ids.includes(plant),
    ),
  };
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
