import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, businessDateIST, can, newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { money } from "../trips/trip-core.ts";
import { type CashbookQuery, cashInHand, closingView } from "./cashbook.ts";

export const CloseDayBody = z.object({
  plant_id: z.uuid(),
  /** Defaults to today (IST, server clock); an earlier date closes a day left open (35). */
  business_date: z.iso.date().optional(),
  counted_cash_paise: money,
  difference_reason: z.string().trim().min(1).max(200).optional(),
});

async function audited(
  tx: Tx,
  member: Member,
  id: string,
  action: string,
  traceId: string,
  old: unknown,
  value: unknown,
) {
  await tx.insert(schema.auditLog).values({
    id: newId(),
    accountId: member.accountId,
    entity: "day_closings",
    entityId: id,
    action,
    actorUserId: member.userId,
    deviceId: member.deviceId,
    traceId,
    old: old ?? null,
    new: value,
  });
}

/**
 * POST /v1/day-closings: expected = Cash in Hand at the end of the day, counted = what the
 * member typed, difference = counted − expected (33). The close time is the server's, never the
 * device's (23). Closing a reopened day overwrites its row: the day needs a new count (34).
 */
export async function closeDay(db: Db, member: Member, body: z.infer<typeof CloseDayBody>, traceId: string) {
  if (!can(member, "day.close") || !member.plantIds.includes(body.plant_id)) throw new AppError("forbidden");
  // The count is money; a Hide Money member never sees the expected figure it is compared with.
  if (member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });
  const now = new Date();
  const businessDate = body.business_date ?? businessDateIST(now);
  if (businessDate > businessDateIST(now))
    throw new AppError("validation", { fields: ["body/business_date"], keys: ["future_date"] });

  return withTenantWrite(db, member.accountId, async (tx) => {
    const [settings] = await tx
      .select({ roles: schema.plantSettings.dayCloseRoles })
      .from(schema.plantSettings)
      .where(
        and(
          eq(schema.plantSettings.accountId, member.accountId),
          eq(schema.plantSettings.plantId, body.plant_id),
        ),
      );
    if (!settings) throw new AppError("not_found", { entity: "plant" });
    // Per plant settings: only the listed roles close (the owner always can).
    if (member.role !== "owner" && !settings.roles.includes(member.role)) throw new AppError("forbidden");

    const dc = schema.dayClosings;
    const [existing] = await tx
      .select()
      .from(dc)
      .where(
        and(
          eq(dc.accountId, member.accountId),
          eq(dc.plantId, body.plant_id),
          eq(dc.businessDate, businessDate),
        ),
      );
    if (existing && !existing.reopenedAt) throw new AppError("day_closed");

    const expected = await cashInHand(tx, member.accountId, body.plant_id, businessDate);
    const difference = body.counted_cash_paise - expected;
    if (difference !== 0 && !body.difference_reason)
      throw new AppError("validation", { fields: ["body/difference_reason"], keys: ["reason_required"] });

    const values = {
      expectedCashPaise: expected,
      countedCashPaise: body.counted_cash_paise,
      differencePaise: difference,
      differenceReason: difference === 0 ? null : (body.difference_reason ?? null),
      closedBy: member.userId,
      closedServerAt: now,
      reopenedAt: null,
      reopenedBy: null,
      updatedBy: member.userId,
    };
    const [row] = existing
      ? await tx
          .update(dc)
          .set(values)
          .where(and(eq(dc.accountId, member.accountId), eq(dc.id, existing.id)))
          .returning()
      : await tx
          .insert(dc)
          .values({
            ...values,
            id: newId(),
            accountId: member.accountId,
            plantId: body.plant_id,
            businessDate,
            createdBy: member.userId,
          })
          .returning();
    await audited(
      tx,
      member,
      row!.id,
      "close",
      traceId,
      existing ? closingView(existing) : null,
      closingView(row!),
    );
    return closingView(row!);
  });
}

/**
 * POST /v1/day-closings/:id/reopen: owner only. The route has already required a fresh 2FA code.
 * The row stays (never deleted); writes into that day are allowed again until it is closed anew.
 */
export async function reopenDay(db: Db, member: Member, id: string, traceId: string) {
  return withTenantWrite(db, member.accountId, async (tx) => {
    const dc = schema.dayClosings;
    const [closing] = await tx
      .select()
      .from(dc)
      .where(and(eq(dc.accountId, member.accountId), eq(dc.id, id)));
    if (!closing || !member.plantIds.includes(closing.plantId))
      throw new AppError("not_found", { entity: "day_closing" });
    if (closing.reopenedAt) throw new AppError("validation", { fields: ["params/id"], keys: ["not_closed"] });
    const [row] = await tx
      .update(dc)
      .set({ reopenedAt: new Date(), reopenedBy: member.userId, updatedBy: member.userId })
      .where(and(eq(dc.accountId, member.accountId), eq(dc.id, id)))
      .returning();
    await audited(tx, member, id, "reopen", traceId, closingView(closing), closingView(row!));
    return closingView(row!);
  });
}

/** Drawer figures for a member allowed to close the day, independent of access to the cash book. */
export async function closingPreview(db: Db, member: Member, q: z.infer<typeof CashbookQuery>) {
  if (!can(member, "day.close") || member.hideMoney || !member.plantIds.includes(q.plant))
    throw new AppError("forbidden");
  const date = q.date ?? businessDateIST(new Date());
  return withTenant(db, member.accountId, async (tx) => {
    const settings = schema.plantSettings;
    const [s] = await tx
      .select({ roles: settings.dayCloseRoles })
      .from(settings)
      .where(and(eq(settings.accountId, member.accountId), eq(settings.plantId, q.plant)));
    if (!s || (member.role !== "owner" && !s.roles.includes(member.role))) throw new AppError("forbidden");
    const dc = schema.dayClosings;
    const [closing] = await tx
      .select()
      .from(dc)
      .where(and(eq(dc.accountId, member.accountId), eq(dc.plantId, q.plant), eq(dc.businessDate, date)));
    return {
      expected_cash_paise: await cashInHand(tx, member.accountId, q.plant, date),
      business_date: date,
      closed: closing !== undefined && closing.reopenedAt === null,
      closing: closing ? closingView(closing) : null,
    };
  });
}
