import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, can, newId, TripStatus } from "@crusherdesk/shared";
import { and, desc, eq, gte, ilike, inArray, isNull, lte, notInArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import { plantWorkflows } from "../plants/workflows.ts";
import {
  assertTripEditable,
  deriveTripPostings,
  plateLike,
  refreshCreditState,
  tripItems,
  visibleTrip,
  visibleTripItem,
} from "./trip-core.ts";

// Online trip search and the lifecycle exits (docs/spec/sync-numbering.md "Endpoints", calc-posting.md
// scenarios 14–16): sign, cancel, reject. Postings are re-derived, never edited by hand.

type TripRow = typeof schema.trips.$inferSelect;

/** ILIKE pattern that matches the text literally anywhere. */
const contains = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

export const ListTripsQuery = z.object({
  plant: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  party: z.uuid().optional(),
  status: TripStatus.optional(),
  challan_no: z.string().trim().min(1).max(30).optional(),
  vehicle: z.string().trim().min(1).max(20).optional(),
  /** The trip using a royalty pass (41: a duplicate pass shows who has it). */
  royalty_pass_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type ListTripsQuery = z.infer<typeof ListTripsQuery>;

/** The plant filter, checked against the member's plants (53). */
function plantScope(member: Member, plant: string | undefined) {
  if (plant && !member.plantIds.includes(plant)) throw new AppError("forbidden");
  return plant ? [plant] : member.plantIds;
}

async function tripOf(tx: Tx, member: Member, id: string): Promise<TripRow> {
  const [trip] = await tx
    .select()
    .from(schema.trips)
    .where(
      and(
        eq(schema.trips.accountId, member.accountId),
        eq(schema.trips.id, id),
        inArray(schema.trips.plantId, member.plantIds),
        isNull(schema.trips.deletedAt),
      ),
    );
  if (!trip) throw new AppError("not_found", { entity: "trip" });
  return trip;
}

/** Trips with their live items (one query for all items), money stripped for Hide Money. */
async function present(tx: Tx, member: Member, trips: TripRow[]) {
  const items =
    trips.length === 0
      ? []
      : await tx
          .select()
          .from(schema.tripItems)
          .where(
            and(
              eq(schema.tripItems.accountId, member.accountId),
              inArray(
                schema.tripItems.tripId,
                trips.map((t) => t.id),
              ),
              isNull(schema.tripItems.deletedAt),
            ),
          );
  return trips.map((trip) => ({
    ...visibleTrip(trip, member),
    items: items.filter((i) => i.tripId === trip.id).map((i) => visibleTripItem(i, member)),
  }));
}

export const presentOne = async (tx: Tx, member: Member, trip: TripRow) =>
  (await present(tx, member, [trip]))[0]!;

/**
 * GET /v1/trips: online search beyond the device's local window. Members with a history window
 * (operators) still stop at it; everyone else reaches every age. Money is stripped for Hide Money.
 */
export async function listTrips(db: Db, member: Member, q: ListTripsQuery) {
  const t = schema.trips;
  // Later of: requested start, start of the member's window.
  const floor = [q.from, historyStart(member)]
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1);
  const filters: (SQL | undefined)[] = [
    eq(t.accountId, member.accountId),
    inArray(t.plantId, plantScope(member, q.plant)),
    isNull(t.deletedAt),
    floor ? gte(t.businessDate, floor) : undefined,
    q.to ? lte(t.businessDate, q.to) : undefined,
    q.party ? eq(t.partyId, q.party) : undefined,
    q.status ? eq(t.status, q.status) : undefined,
    q.challan_no ? ilike(t.challanNo, contains(q.challan_no)) : undefined,
    q.vehicle ? plateLike(t.vehicleReg, q.vehicle) : undefined,
    q.royalty_pass_id ? eq(t.royaltyPassId, q.royalty_pass_id) : undefined,
  ];
  return withTenant(db, member.accountId, async (tx) => {
    const rows = await tx
      .select()
      .from(t)
      .where(and(...filters))
      .orderBy(desc(t.businessDate), desc(t.deviceAt), desc(t.id))
      .limit(q.limit + 1)
      .offset(q.offset);
    return {
      trips: await present(tx, member, rows.slice(0, q.limit)),
      has_more: rows.length > q.limit,
    };
  });
}

/**
 * GET /v1/trips/lookup?challan_no=: one unsigned trip of any age (the history-window exception,
 * scenario 16). Minimal fields only: no money, no customer contact, no rates.
 */
export async function lookupTrip(db: Db, member: Member, challanNo: string) {
  const plants = member.plantIds.filter(
    (id) => can(member, "trip.create", id) || can(member, "trip.sign", id),
  );
  if (!plants.length) throw new AppError("forbidden");
  const t = schema.trips;
  return withTenant(db, member.accountId, async (tx) => {
    const [trip] = await tx
      .select()
      .from(t)
      .where(
        and(
          eq(t.accountId, member.accountId),
          eq(t.challanNo, challanNo.trim().toUpperCase()),
          inArray(t.plantId, plants),
          isNull(t.deletedAt),
          isNull(t.signedAt),
          notInArray(t.status, ["cancelled", "rejected"]),
        ),
      );
    if (!trip) throw new AppError("not_found", { entity: "trip" });
    const items = await tripItems(tx, member.accountId, trip.id);
    return {
      id: trip.id,
      challan_no: trip.challanNo,
      plant_id: trip.plantId,
      business_date: trip.businessDate,
      status: trip.status,
      vehicle_reg: trip.vehicleReg,
      party_name: trip.partyName,
      site_name: trip.siteName,
      items: items
        .filter((i) => !i.deletedAt)
        .map((i) => ({ material_name: i.materialName, qty_milli: i.qtyMilli, unit: i.unit })),
    };
  });
}

export const SignBody = z.object({ photo_attachment_id: z.uuid().optional() });
export const ReasonBody = z.object({ reason: z.string().trim().min(1).max(200) });
export const RejectBody = ReasonBody.extend({ diverted_trip_id: z.uuid().optional() });

async function audited(
  tx: Tx,
  member: Member,
  id: string,
  action: string,
  traceId: string,
  data: object = {},
) {
  await tx.insert(schema.auditLog).values({
    id: newId(),
    accountId: member.accountId,
    entity: "trips",
    entityId: id,
    action,
    actorUserId: member.userId,
    deviceId: member.deviceId,
    traceId,
    new: data,
  });
}

/**
 * POST /v1/trips/:id/sign: the signed slip came back (any age, plant scope only). Repeating it
 * changes nothing. A billed trip stays billed; it only gets its signature.
 */
export async function signTrip(
  db: Db,
  member: Member,
  id: string,
  body: z.infer<typeof SignBody>,
  traceId: string,
) {
  return withTenantWrite(db, member.accountId, async (tx) => {
    const trip = await tripOf(tx, member, id);
    if (!can(member, "trip.sign", trip.plantId)) throw new AppError("forbidden");
    if (trip.status === "cancelled" || trip.status === "rejected") throw new AppError("locked");
    if (trip.signedAt) return presentOne(tx, member, trip);
    const [signed] = await tx
      .update(schema.trips)
      .set({
        signedAt: new Date(),
        signedBy: member.userId,
        signedPhotoId: body.photo_attachment_id ?? null,
        status: trip.status === "billed" ? "billed" : "signed",
        updatedBy: member.userId,
      })
      .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)))
      .returning();
    await audited(tx, member, id, "sign", traceId);
    return presentOne(tx, member, signed!);
  });
}

/**
 * POST /v1/trips/:id/mark-printed: a web trip is entered, then printed through the browser's print
 * dialog, which the server cannot see; this call records that it was, so the trip can be billed
 * (invoices take printed or signed trips only). Repeating it changes nothing.
 */
export async function markPrinted(db: Db, member: Member, id: string, traceId: string) {
  return withTenantWrite(db, member.accountId, async (tx) => {
    const trip = await tripOf(tx, member, id);
    if (!can(member, "trip.create", trip.plantId) && !can(member, "invoice.create", trip.plantId))
      throw new AppError("forbidden");
    if (trip.status === "cancelled" || trip.status === "rejected") throw new AppError("locked");
    if (trip.challanNo === null) throw new AppError("locked", { reason: "number_pending" });
    if (trip.status !== "entered") return presentOne(tx, member, trip);
    const [printed] = await tx
      .update(schema.trips)
      .set({ status: "printed", updatedBy: member.userId })
      .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)))
      .returning();
    await audited(tx, member, id, "print", traceId);
    return presentOne(tx, member, printed!);
  });
}

/**
 * Cancel and reject share one path: the trip keeps its number, its postings and stock sale are
 * removed, and any gate payment stays in `payments` as the customer's advance until a refund
 * (payment out) is recorded (15). Editing rules are the trip's own (closed day, billed, window).
 */
export async function leaveTrip(
  tx: Tx,
  member: Member,
  id: string,
  traceId: string,
  kind: "cancel" | "reject",
  reason: string,
  divertedTripId?: string,
) {
  const trip = await tripOf(tx, member, id);
  await assertTripEditable(tx, member, trip);
  if (kind === "reject" && !(await plantWorkflows(tx, member, trip.plantId)).rejectedLoadTracking)
    throw new AppError("forbidden");
  const diverted = divertedTripId ? await tripOf(tx, member, divertedTripId) : null;
  if (diverted && (diverted.id === id || diverted.status === "cancelled" || diverted.status === "rejected"))
    throw new AppError("validation", { fields: ["body/diverted_trip_id"], keys: ["invalid_diversion"] });

  const now = new Date();
  const [updated] = await tx
    .update(schema.trips)
    .set(
      kind === "cancel"
        ? { status: "cancelled", cancelledReason: reason, cancelledAt: now, updatedBy: member.userId }
        : {
            status: "rejected",
            rejectedReason: reason,
            divertedTripId: diverted?.id ?? null,
            divertedPartyId: diverted?.partyId ?? null,
            divertedSiteId: diverted?.siteId ?? null,
            updatedBy: member.userId,
          },
    )
    .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.id, id)))
    .returning();
  await deriveTripPostings(tx, updated!, await tripItems(tx, member.accountId, id));
  await refreshCreditState(tx, member.accountId, updated!.partyId, member.userId);
  await audited(tx, member, id, kind, traceId, { reason, diverted_trip_id: diverted?.id ?? null });

  const gate = await tx
    .select({ id: schema.payments.id })
    .from(schema.payments)
    .where(
      and(
        eq(schema.payments.accountId, member.accountId),
        eq(schema.payments.tripId, id),
        isNull(schema.payments.deletedAt),
      ),
    );
  return { trip: await presentOne(tx, member, updated!), gate_payment_ids: gate.map((g) => g.id) };
}

export const cancelTrip = (db: Db, member: Member, id: string, reason: string, traceId: string) =>
  withTenantWrite(db, member.accountId, (tx) => leaveTrip(tx, member, id, traceId, "cancel", reason));

export const rejectTrip = (
  db: Db,
  member: Member,
  id: string,
  body: z.infer<typeof RejectBody>,
  traceId: string,
) =>
  withTenantWrite(db, member.accountId, (tx) =>
    leaveTrip(tx, member, id, traceId, "reject", body.reason, body.diverted_trip_id),
  );
