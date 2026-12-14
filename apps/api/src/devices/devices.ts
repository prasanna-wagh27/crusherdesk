import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import {
  AppError,
  CHALLAN_BLOCK_SIZE,
  CHALLAN_SEQ_MAX,
  can,
  newId,
  nextDeviceCode,
} from "@crusherdesk/shared";
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, max, ne, sql } from "drizzle-orm";
import type { Member } from "../member.ts";
import { ensureBoulderSeries, ensureSeries } from "../trips/trip-core.ts";

// docs/spec/sync-numbering.md "Numbering": only mobile/desktop get a code and blocks.

/** A device may hold at most this many open blocks per series (current + one top-up). */
const MAX_OPEN_BLOCKS = 2;

/**
 * Each app install takes a new device code and a 1,000-number block in every series (a series
 * holds 999 blocks), so registrations are capped per rolling 24 hours: a few reinstalls a day per
 * person, and a whole team's phones on day one, but no retry loop can burn a series for good.
 */
export const DEVICE_REGISTRATIONS_PER_USER = 5;
export const DEVICE_REGISTRATIONS_PER_ACCOUNT = 50;
const REGISTRATION_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Non-web registrations in the last 24 h, for the account and for this user (under the account lock). */
async function assertRegistrationQuota(tx: Tx, accountId: string, userId: string, now: Date) {
  const recent = and(
    eq(schema.devices.accountId, accountId),
    ne(schema.devices.platform, "web"),
    gt(schema.devices.createdAt, new Date(now.getTime() - REGISTRATION_WINDOW_MS)),
  );
  const [counts] = await tx
    .select({
      account: count(),
      user: sql<number>`count(*) filter (where ${schema.devices.userId} = ${userId})`.mapWith(Number),
    })
    .from(schema.devices)
    .where(recent);
  if (
    (counts?.user ?? 0) >= DEVICE_REGISTRATIONS_PER_USER ||
    (counts?.account ?? 0) >= DEVICE_REGISTRATIONS_PER_ACCOUNT
  )
    throw new AppError("rate_limited", { reason: "device_registrations" });
}

export interface BlockOut {
  id: string;
  series_id: string;
  plant_id: string;
  prefix: string;
  start_no: number;
  end_no: number;
  next_no: number;
}

/**
 * Next 1,000 numbers of a series from max(end_no)+1, under the series row lock (plus the
 * account lock every write takes), so blocks of different devices never overlap (scenario 27).
 */
export async function issueBlock(
  tx: Tx,
  accountId: string,
  series: { id: string; plantId: string; prefix: string },
  deviceId: string,
  userId: string,
): Promise<BlockOut> {
  await tx
    .select({ id: schema.challanSeries.id })
    .from(schema.challanSeries)
    .where(and(eq(schema.challanSeries.accountId, accountId), eq(schema.challanSeries.id, series.id)))
    .for("update");
  const [top] = await tx
    .select({ end: max(schema.deviceNumberBlocks.endNo) })
    .from(schema.deviceNumberBlocks)
    .where(
      and(
        eq(schema.deviceNumberBlocks.accountId, accountId),
        eq(schema.deviceNumberBlocks.seriesId, series.id),
      ),
    );
  const startNo = (top?.end ?? 0) + 1;
  const endNo = startNo + CHALLAN_BLOCK_SIZE - 1;
  if (endNo > CHALLAN_SEQ_MAX) throw new AppError("validation", { keys: ["series_exhausted"] });
  const id = newId();
  await tx.insert(schema.deviceNumberBlocks).values({
    id,
    accountId,
    seriesId: series.id,
    deviceId,
    startNo,
    endNo,
    nextNo: startNo,
    createdBy: userId,
  });
  return {
    id,
    series_id: series.id,
    plant_id: series.plantId,
    prefix: series.prefix,
    start_no: startNo,
    end_no: endNo,
    next_no: startNo,
  };
}

/** Series a plant numbers dispatch challans in: its royalty mode, GST and non-GST when GST is on. */
export function dispatchCombos(settings: { gstEnabled: boolean; royaltyMode: string }) {
  const royalty = settings.royaltyMode !== "off";
  return (settings.gstEnabled ? [true, false] : [false]).map((gst) => ({ gst, royalty }));
}

/** Handsets seen within the mobile session length (30 days sliding) still hold a live session. */
const ACTIVE_HANDSET_MS = 30 * 86_400_000;

/**
 * After a GST or royalty change: ensure the plant's series and give every active handset that creates
 * trips there a first block in each series it lacks one for. The block rides the same pull as the new
 * settings, so a phone that goes offline right after it never saves a trip without a challan number.
 */
export async function issueSeriesBlocks(
  tx: Tx,
  accountId: string,
  plant: { id: string; code: string },
  settings: { gstEnabled: boolean; royaltyMode: string },
  userId: string,
) {
  const series: { id: string; prefix: string; plantId: string }[] = [];
  for (const { gst, royalty } of dispatchCombos(settings))
    series.push({ ...(await ensureSeries(tx, accountId, plant, gst, royalty, userId)), plantId: plant.id });
  const d = schema.devices;
  const m = schema.memberships;
  const handsets = await tx
    .select({ id: d.id, role: m.role, plantIds: m.plantIds, permissions: m.permissions })
    .from(d)
    .innerJoin(m, and(eq(m.accountId, d.accountId), eq(m.userId, d.userId)))
    .where(
      and(
        eq(d.accountId, accountId),
        isNotNull(d.code),
        isNull(d.revokedAt),
        isNull(d.deletedAt),
        gte(d.lastSeenAt, new Date(Date.now() - ACTIVE_HANDSET_MS)),
        eq(m.active, true),
        isNull(m.deletedAt),
      ),
    )
    .orderBy(d.code);
  const b = schema.deviceNumberBlocks;
  const issued: BlockOut[] = [];
  for (const handset of handsets) {
    const subject = { role: handset.role, permissions: handset.permissions as Record<string, unknown> };
    if (!handset.plantIds.includes(plant.id) || !can(subject, "trip.create", plant.id)) continue;
    for (const s of series) {
      const [open] = await tx
        .select({ id: b.id })
        .from(b)
        .where(
          and(
            eq(b.accountId, accountId),
            eq(b.seriesId, s.id),
            eq(b.deviceId, handset.id),
            isNull(b.exhaustedAt),
            isNull(b.deletedAt),
          ),
        )
        .limit(1);
      if (!open) issued.push(await issueBlock(tx, accountId, s, handset.id, userId));
    }
  }
  return issued;
}

/**
 * POST /v1/devices/register. Web gets a row only. Mobile/desktop get a new 3-char code
 * (never reused: a reinstall is a new device, scenario 28) and, for trip creators, a first
 * block in every series their plants can use: the plant's royalty mode, GST and non-GST
 * when the plant has GST on (the customer's flag decides per trip).
 */
export async function registerDevice(
  db: Db,
  member: Member,
  body: { platform: "android" | "ios" | "desktop" | "web"; app_version?: string | undefined },
) {
  const { accountId, userId } = member;
  const id = newId();
  return withTenantWrite(db, accountId, async (tx) => {
    let code: string | null = null;
    const now = new Date();
    if (body.platform !== "web") {
      await assertRegistrationQuota(tx, accountId, userId, now);
      const [top] = await tx
        .select({ code: max(schema.devices.code) })
        .from(schema.devices)
        .where(eq(schema.devices.accountId, accountId));
      code = nextDeviceCode(top?.code ?? null);
    }
    await tx.insert(schema.devices).values({
      id,
      accountId,
      userId,
      code,
      platform: body.platform,
      appVersion: body.app_version ?? null,
      lastSeenAt: now,
      createdBy: userId,
    });

    const blocks: BlockOut[] = [];
    const dispatchPlants = member.plantIds.filter((plant) => can(member, "trip.create", plant));
    const boulderPlants = member.plantIds.filter((plant) => can(member, "boulder.create", plant));
    const numbered = [...new Set([...dispatchPlants, ...boulderPlants])];
    if (code && numbered.length) {
      const plants = await tx
        .select({
          id: schema.plants.id,
          code: schema.plants.code,
          gst: schema.plantSettings.gstEnabled,
          royaltyMode: schema.plantSettings.royaltyMode,
          boulderSlips: schema.plantSettings.boulderSlipPrint,
        })
        .from(schema.plants)
        .innerJoin(schema.plantSettings, eq(schema.plantSettings.plantId, schema.plants.id))
        .where(
          and(
            eq(schema.plants.accountId, accountId),
            inArray(schema.plants.id, numbered),
            isNull(schema.plants.deletedAt),
          ),
        )
        .orderBy(schema.plants.code);
      for (const p of plants) {
        if (dispatchPlants.includes(p.id))
          for (const { gst, royalty } of dispatchCombos({ gstEnabled: p.gst, royaltyMode: p.royaltyMode })) {
            const s = await ensureSeries(tx, accountId, p, gst, royalty, userId);
            blocks.push(await issueBlock(tx, accountId, { ...s, plantId: p.id }, id, userId));
          }
        // Boulder inward slips are numbered from their own series, only where the plant prints them.
        if (p.boulderSlips && boulderPlants.includes(p.id)) {
          const s = await ensureBoulderSeries(tx, accountId, p, userId);
          blocks.push(await issueBlock(tx, accountId, { ...s, plantId: p.id }, id, userId));
        }
      }
    }
    return { id, code, blocks };
  });
}

/**
 * POST /v1/numbering/blocks {series_id}: top-up the device asks for at 70% used. Retries
 * and early calls are harmless: with MAX_OPEN_BLOCKS open the newest one is returned again.
 */
export async function topUpBlock(db: Db, member: Member, seriesId: string) {
  const { accountId, userId, deviceId } = member;
  if (!deviceId || !member.deviceCode) throw new AppError("forbidden", { reason: "offline_device_only" });
  if (
    !member.plantIds.some(
      (plant) => can(member, "trip.create", plant) || can(member, "boulder.create", plant),
    )
  )
    throw new AppError("forbidden");
  return withTenantWrite(db, accountId, async (tx) => {
    const [series] = await tx
      .select()
      .from(schema.challanSeries)
      .where(
        and(
          eq(schema.challanSeries.accountId, accountId),
          eq(schema.challanSeries.id, seriesId),
          isNull(schema.challanSeries.deletedAt),
        ),
      );
    if (!series || !member.plantIds.includes(series.plantId))
      throw new AppError("not_found", { entity: "series" });
    // Boulder inward slips are numbered by whoever may enter boulders; dispatch challans by trip creators.
    if (!can(member, series.kind === "boulder_in" ? "boulder.create" : "trip.create", series.plantId))
      throw new AppError("forbidden");
    const open = await tx
      .select()
      .from(schema.deviceNumberBlocks)
      .where(
        and(
          eq(schema.deviceNumberBlocks.accountId, accountId),
          eq(schema.deviceNumberBlocks.seriesId, seriesId),
          eq(schema.deviceNumberBlocks.deviceId, deviceId),
          isNull(schema.deviceNumberBlocks.exhaustedAt),
          isNull(schema.deviceNumberBlocks.deletedAt),
        ),
      )
      .orderBy(desc(schema.deviceNumberBlocks.endNo));
    if (open.length >= MAX_OPEN_BLOCKS) {
      const b = open[0]!;
      const block: BlockOut = {
        id: b.id,
        series_id: b.seriesId,
        plant_id: series.plantId,
        prefix: series.prefix,
        start_no: b.startNo,
        end_no: b.endNo,
        next_no: b.nextNo,
      };
      return { block, issued: false };
    }
    return { block: await issueBlock(tx, accountId, series, deviceId, userId), issued: true };
  });
}

/** GET /v1/devices: last sync time first, so the owner sees what a revoke would lose (25). */
export async function listDevices(db: Db, member: Member) {
  if (!can(member, "devices")) throw new AppError("forbidden");
  return withTenant(db, member.accountId, (tx) =>
    tx
      .select({
        id: schema.devices.id,
        last_sync_at: schema.devices.lastSyncAt,
        code: schema.devices.code,
        platform: schema.devices.platform,
        user_id: schema.devices.userId,
        app_version: schema.devices.appVersion,
        last_seen_at: schema.devices.lastSeenAt,
        revoked_at: schema.devices.revokedAt,
      })
      .from(schema.devices)
      .where(and(eq(schema.devices.accountId, member.accountId), isNull(schema.devices.deletedAt)))
      .orderBy(sql`${schema.devices.lastSyncAt} desc nulls last`),
  );
}

/**
 * POST /v1/devices/:id/revoke (owner; the route has already required a fresh 2FA code). The device's next contact gets device_revoked;
 * its unused block ranges are closed (exhausted_at); numbers already used stay valid.
 */
export async function revokeDevice(db: Db, member: Member, id: string, traceId: string) {
  if (member.role !== "owner") throw new AppError("forbidden");
  return withTenantWrite(db, member.accountId, async (tx) => {
    const now = new Date();
    const [device] = await tx
      .update(schema.devices)
      .set({ revokedAt: now, updatedBy: member.userId })
      .where(
        and(
          eq(schema.devices.accountId, member.accountId),
          eq(schema.devices.id, id),
          isNull(schema.devices.revokedAt),
          isNull(schema.devices.deletedAt),
        ),
      )
      .returning();
    if (!device) throw new AppError("not_found", { entity: "device" });
    const closed = await tx
      .update(schema.deviceNumberBlocks)
      .set({ exhaustedAt: now, updatedBy: member.userId })
      .where(
        and(
          eq(schema.deviceNumberBlocks.accountId, member.accountId),
          eq(schema.deviceNumberBlocks.deviceId, id),
          isNull(schema.deviceNumberBlocks.exhaustedAt),
        ),
      )
      .returning({ id: schema.deviceNumberBlocks.id });
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId: member.accountId,
      entity: "devices",
      entityId: id,
      action: "revoke",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
    });
    return { id, revoked_at: now, last_sync_at: device.lastSyncAt, closed_blocks: closed.length };
  });
}
