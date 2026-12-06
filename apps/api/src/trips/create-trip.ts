import { type Db, schema, withTenantWrite } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  can,
  exceedsCreditLimit,
  formatChallanNo,
  hasClockDrift,
  newId,
  WEB_SERIES_CODE,
} from "@crusherdesk/shared";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { requireProof } from "../plants/workflows.ts";
import {
  assertNoHiddenMoney,
  auditNewVehicle,
  derivePaymentPostings,
  deriveTripPostings,
  ensureSeries,
  hasRecentDuplicate,
  invalid,
  isDayClosed,
  nextServerNo,
  oversoldMaterial,
  partyBalance,
  positive,
  refreshCreditState,
  resolveTrip,
  TripInput,
  tripItems,
  visibleTrip,
  visibleTripItem,
} from "./trip-core.ts";

export const CreateTripBody = TripInput.extend({
  id: z.uuid().optional(),
  royalty_pass_id: z.uuid().optional(),
  device_at: z.iso.datetime({ offset: true }).optional(),
  gate_payment: z
    .object({ id: z.uuid().optional(), method: z.enum(["cash", "upi"]), amount_paise: positive })
    .optional(),
  credit_override: z.boolean().default(false),
});
export type CreateTripBody = z.infer<typeof CreateTripBody>;

/**
 * Online trip entry (web, WEB series), docs/spec/calc-posting.md + sync-numbering.md.
 * One tenant transaction under the account's advisory lock: price, number, insert trip +
 * items + gate payment, derive postings, refresh credit_state, audit.
 */
export async function createTrip(deps: { db: Db }, member: Member, body: CreateTripBody, traceId: string) {
  const { accountId } = member;
  if (!can(member, "trip.create", body.plant_id) || !member.plantIds.includes(body.plant_id))
    throw new AppError("forbidden");
  if (body.gate_payment && !can(member, "payment.in.gate", body.plant_id)) throw new AppError("forbidden");
  assertNoHiddenMoney(member, body);
  if ((body.pay_mode === "credit") !== !body.gate_payment) throw invalid("gate_payment", "pay_mode_mismatch");

  const serverAt = new Date();
  const deviceAt = body.device_at ? new Date(body.device_at) : serverAt;
  const businessDate = businessDateIST(deviceAt);

  const result = await withTenantWrite(deps.db, accountId, async (tx) => {
    const [device] = await tx
      .select({ platform: schema.devices.platform })
      .from(schema.devices)
      .where(and(eq(schema.devices.accountId, accountId), eq(schema.devices.id, member.deviceId!)));
    // Offline devices number trips from their own blocks and arrive through sync.
    if (device?.platform !== "web") throw new AppError("forbidden", { reason: "web_only" });
    if (body.id) {
      const t = schema.trips;
      const [existing] = await tx
        .select()
        .from(t)
        .where(and(eq(t.accountId, accountId), eq(t.id, body.id)));
      if (existing) {
        if (
          existing.deletedAt ||
          existing.plantId !== body.plant_id ||
          existing.createdBy !== member.userId ||
          existing.deviceId !== member.deviceId
        )
          throw new AppError("not_found", { entity: "trip" });
        const p = schema.payments;
        const a = schema.auditLog;
        const [items, [payment], [entry]] = await Promise.all([
          tripItems(tx, accountId, existing.id),
          body.gate_payment?.id
            ? tx
                .select({ id: p.id })
                .from(p)
                .where(
                  and(
                    eq(p.accountId, accountId),
                    eq(p.tripId, existing.id),
                    eq(p.id, body.gate_payment.id),
                    isNull(p.deletedAt),
                  ),
                )
            : [],
          tx
            .select({ flags: a.flags })
            .from(a)
            .where(
              and(
                eq(a.accountId, accountId),
                eq(a.entity, "trips"),
                eq(a.entityId, existing.id),
                eq(a.action, "create"),
              ),
            )
            .limit(1),
        ]);
        return {
          trip: existing,
          items: items.filter((item) => !item.deletedAt),
          paymentId: payment?.id ?? null,
          flags: entry?.flags ?? [],
        };
      }
    }
    if (await isDayClosed(tx, accountId, body.plant_id, businessDate)) throw new AppError("day_closed");

    const r = await resolveTrip(tx, member, body, businessDate, { createVehicle: true });
    const flags = r.flags;
    const recordId = body.id ?? newId();
    await requireProof(tx, member, body.plant_id, r.settings.photoRequired, "trip", recordId);
    const gateId = body.gate_payment?.id ?? newId();
    if (body.gate_payment)
      await requireProof(tx, member, body.plant_id, r.settings.photoRequired, "payment", gateId);
    if (body.royalty_pass_id) {
      if (r.settings.royaltyMode !== "per_trip") throw invalid("royalty_pass_id", "pass_not_enabled");
      const p = schema.royaltyPasses;
      const [pass] = await tx
        .select({ brassMilli: p.brassMilli })
        .from(p)
        .where(
          and(
            eq(p.accountId, accountId),
            eq(p.plantId, r.plant.id),
            eq(p.id, body.royalty_pass_id),
            isNull(p.deletedAt),
          ),
        );
      if (!pass) throw new AppError("not_found", { entity: "royalty_pass" });
      const t = schema.trips;
      const [used] = await tx
        .select({ challan_no: t.challanNo, plantId: t.plantId })
        .from(t)
        .where(
          and(
            eq(t.accountId, accountId),
            eq(t.royaltyPassId, body.royalty_pass_id),
            isNull(t.deletedAt),
            notInArray(t.status, ["cancelled", "rejected"]),
          ),
        );
      if (used)
        throw new AppError(
          "duplicate_key",
          member.plantIds.includes(used.plantId) ? { challan_no: used.challan_no } : {},
        );
      if (pass.brassMilli < r.itemValues.reduce((sum, item) => sum + item.qtyBrassMilli, 0))
        flags.push("pass_short");
    }
    if (await hasRecentDuplicate(tx, accountId, r, deviceAt)) flags.push("duplicate_trip_warning"); // 17

    // Credit check (scenarios 8, 9): balance + this trip's unpaid part vs limit.
    const paidNow = body.gate_payment?.amount_paise ?? 0;
    const balance = await partyBalance(tx, accountId, r.party.id);
    if (
      r.party.creditPolicy !== "off" &&
      exceedsCreditLimit(balance, r.pricing.totalPaise - paidNow, r.party.creditLimitPaise)
    ) {
      if (
        r.party.creditPolicy === "block" &&
        !(body.credit_override && can(member, "credit.override", body.plant_id))
      ) {
        throw new AppError("credit_limit_block");
      }
      flags.push("credit_override");
    }
    // Oversell (scenario 11): stock = Σ stock_postings per plant + material.
    const short = await oversoldMaterial(tx, accountId, r);
    if (short && r.settings.oversell === "block")
      throw new AppError("oversell_block", { material_id: short });
    if (short) flags.push("oversell_warning");

    // Challan number from the plant's WEB server series, in this transaction.
    const series = await ensureSeries(tx, accountId, r.plant, r.gst, r.royalty, member.userId);
    const challanNo = formatChallanNo(
      series.prefix,
      WEB_SERIES_CODE,
      await nextServerNo(tx, accountId, series.id, WEB_SERIES_CODE),
    );

    const tripId = recordId;
    const audit = { createdBy: member.userId, updatedBy: member.userId };
    const [trip] = await tx
      .insert(schema.trips)
      .values({
        id: tripId,
        accountId,
        ...audit,
        ...r.tripValues,
        royaltyPassId: body.royalty_pass_id ?? null,
        deviceId: member.deviceId!,
        seriesId: series.id,
        challanNo,
        businessDate,
        deviceAt,
        serverAt,
        clockDrift: hasClockDrift(deviceAt, serverAt),
        pricingSource: member.hideMoney ? "server" : "device",
        paidNowPaise: paidNow, // display only; the payments row posts
      })
      .returning();
    const items = await tx
      .insert(schema.tripItems)
      .values(r.itemValues.map((i) => ({ ...i, id: newId(), accountId, ...audit, tripId })))
      .returning();
    await deriveTripPostings(tx, trip!, items);

    let paymentId: string | null = null;
    if (body.gate_payment) {
      paymentId = gateId;
      const [payment] = await tx
        .insert(schema.payments)
        .values({
          id: paymentId,
          accountId,
          plantId: r.plant.id,
          businessDate,
          ...audit,
          partyId: r.party.id,
          direction: "in",
          method: body.gate_payment.method,
          amountPaise: paidNow,
          tripId,
          deviceAt,
          serverAt,
        })
        .returning();
      await derivePaymentPostings(tx, payment!);
    }
    await refreshCreditState(tx, accountId, r.party.id, member.userId);

    await auditNewVehicle(tx, member, r.newVehicle, traceId);
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId,
      entity: "trips",
      entityId: tripId,
      action: "create",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
      flags: [...new Set(flags)],
    });

    return { trip: trip!, items, paymentId, flags: [...new Set(flags)] };
  });

  if (!member.hideMoney) return result;
  // Hide Money: strip every money field server-side; the gate cash typed is the one amount returned.
  return {
    trip: visibleTrip(result.trip, member),
    items: result.items.map((i) => visibleTripItem(i, member)),
    paymentId: result.paymentId,
    flags: result.flags.filter((x) => x !== "rate_override"),
  };
}
