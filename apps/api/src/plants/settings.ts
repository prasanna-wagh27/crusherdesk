import { type Db, schema, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, can, Language, newId, PlantMode, RoleCode, UnitCode } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { issueSeriesBlocks } from "../devices/devices.ts";
import type { Member } from "../member.ts";
import { ensureBoulderSeries } from "../trips/trip-core.ts";

import { supplierFields } from "./supplier.ts";

// GET/PUT /v1/plants/:id/settings (docs/spec/schema.md plant_settings).

export const SettingsBody = z
  .object({
    ...supplierFields,
    mode: PlantMode,
    default_unit: UnitCode,
    gst_enabled: z.boolean(),
    default_gst_bp: z.number().int().min(0).max(2800),
    royalty_mode: z.enum(["per_trip", "bulk", "off"]),
    royalty_as_bill_line: z.boolean(),
    photo_required: z.partialRecord(z.enum(["trip", "payment", "expense", "boulder", "fuel"]), z.boolean()),
    signed_slip_tracking: z.boolean(),
    rejected_load_tracking: z.boolean(),
    boulder_intake: z.boolean(),
    boulder_slip_print: z.boolean(),
    // Boulder typed in brass on the phone is stored as tons: 1 brass = this many tons (x1000).
    boulder_tons_per_brass_milli: z.number().int().min(1000).max(10_000),
    oversell: z.enum(["warn", "block"]),
    day_close_roles: z.array(RoleCode).min(1),
    challan_lang: Language,
    paper: z.enum(["80mm", "58mm", "a4"]),
    copies: z.number().int().min(1).max(3),
    print_amounts: z.boolean(),
    low_royalty_alert_milli: z.number().int().min(0).nullable(),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "empty" });

type SettingsRow = typeof schema.plantSettings.$inferSelect;

const present = (
  s: SettingsRow,
  supplier: { mode: string; address: string | null; gstin: string | null },
) => ({
  ...supplier,
  plant_id: s.plantId,
  default_unit: s.defaultUnit,
  gst_enabled: s.gstEnabled,
  default_gst_bp: s.defaultGstBp,
  royalty_mode: s.royaltyMode,
  royalty_as_bill_line: s.royaltyAsBillLine,
  photo_required: s.photoRequired,
  signed_slip_tracking: s.signedSlipTracking,
  rejected_load_tracking: s.rejectedLoadTracking,
  boulder_intake: s.boulderIntake,
  boulder_slip_print: s.boulderSlipPrint,
  boulder_tons_per_brass_milli: s.boulderTonsPerBrassMilli,
  oversell: s.oversell,
  day_close_roles: s.dayCloseRoles,
  challan_lang: s.challanLang,
  paper: s.paper,
  copies: s.copies,
  print_amounts: s.printAmounts,
  low_royalty_alert_milli: s.lowRoyaltyAlertMilli,
  version: s.version,
  updated_at: s.updatedAt,
});

/** The plant must be a live plant of this account (404) and one of the member's own (403). */
async function plantSettingsOf(
  tx: Parameters<Parameters<typeof withTenant>[2]>[0],
  member: Member,
  id: string,
) {
  const [plant] = await tx
    .select({ mode: schema.plants.mode, address: schema.plants.address, gstin: schema.plants.gstin })
    .from(schema.plants)
    .where(
      and(
        eq(schema.plants.accountId, member.accountId),
        eq(schema.plants.id, id),
        isNull(schema.plants.deletedAt),
      ),
    );
  if (!plant) throw new AppError("not_found", { entity: "plant" });
  if (!member.plantIds.includes(id)) throw new AppError("forbidden");
  const [row] = await tx
    .select()
    .from(schema.plantSettings)
    .where(and(eq(schema.plantSettings.accountId, member.accountId), eq(schema.plantSettings.plantId, id)));
  if (!row) throw new AppError("not_found", { entity: "plant_settings" });
  return { row, supplier: plant };
}

export const getSettings = (db: Db, member: Member, plantId: string) =>
  withTenant(db, member.accountId, async (tx) => {
    const { row, supplier } = await plantSettingsOf(tx, member, plantId);
    return present(row, supplier);
  });

/**
 * PUT /v1/plants/:id/settings: the fields sent change, the rest stay. Settings change what every
 * device prints and asks for, so the audit row keeps the old and new values (flags only; no money).
 */
export async function putSettings(
  db: Db,
  member: Member,
  plantId: string,
  b: z.infer<typeof SettingsBody>,
  traceId: string,
) {
  if (!can(member, "settings")) throw new AppError("forbidden");
  return withTenantWrite(db, member.accountId, async (tx) => {
    const { row: before, supplier } = await plantSettingsOf(tx, member, plantId);
    if (b.mode !== undefined || b.address !== undefined || b.gstin !== undefined) {
      await tx
        .update(schema.plants)
        .set({ mode: b.mode, address: b.address, gstin: b.gstin, updatedBy: member.userId })
        .where(and(eq(schema.plants.accountId, member.accountId), eq(schema.plants.id, plantId)));
    }
    const updatedSupplier = {
      mode: b.mode ?? supplier.mode,
      address: b.address === undefined ? supplier.address : b.address,
      gstin: b.gstin === undefined ? supplier.gstin : b.gstin,
    };
    const [after] = await tx
      .update(schema.plantSettings)
      .set({
        ...(b.default_unit !== undefined && { defaultUnit: b.default_unit }),
        ...(b.gst_enabled !== undefined && { gstEnabled: b.gst_enabled }),
        ...(b.default_gst_bp !== undefined && { defaultGstBp: b.default_gst_bp }),
        ...(b.royalty_mode !== undefined && { royaltyMode: b.royalty_mode }),
        ...(b.royalty_as_bill_line !== undefined && { royaltyAsBillLine: b.royalty_as_bill_line }),
        ...(b.photo_required !== undefined && { photoRequired: b.photo_required }),
        ...(b.signed_slip_tracking !== undefined && { signedSlipTracking: b.signed_slip_tracking }),
        ...(b.rejected_load_tracking !== undefined && { rejectedLoadTracking: b.rejected_load_tracking }),
        ...(b.boulder_intake !== undefined && { boulderIntake: b.boulder_intake }),
        ...(b.boulder_slip_print !== undefined && { boulderSlipPrint: b.boulder_slip_print }),
        ...(b.boulder_tons_per_brass_milli !== undefined && {
          boulderTonsPerBrassMilli: b.boulder_tons_per_brass_milli,
        }),
        ...(b.oversell !== undefined && { oversell: b.oversell }),
        ...(b.day_close_roles !== undefined && { dayCloseRoles: b.day_close_roles }),
        ...(b.challan_lang !== undefined && { challanLang: b.challan_lang }),
        ...(b.paper !== undefined && { paper: b.paper }),
        ...(b.copies !== undefined && { copies: b.copies }),
        ...(b.print_amounts !== undefined && { printAmounts: b.print_amounts }),
        ...(b.low_royalty_alert_milli !== undefined && { lowRoyaltyAlertMilli: b.low_royalty_alert_milli }),
        updatedBy: member.userId,
      })
      .where(
        and(eq(schema.plantSettings.accountId, member.accountId), eq(schema.plantSettings.plantId, plantId)),
      )
      .returning();
    const royalty = after!.royaltyMode !== "off";
    if (before.gstEnabled !== after!.gstEnabled || (before.royaltyMode !== "off") !== royalty) {
      const [plant] = await tx
        .select({ id: schema.plants.id, code: schema.plants.code })
        .from(schema.plants)
        .where(and(eq(schema.plants.accountId, member.accountId), eq(schema.plants.id, plantId)));
      // Handsets get their blocks with the settings, not from a later top-up they may not reach.
      await issueSeriesBlocks(tx, member.accountId, plant!, after!, member.userId);
    }
    if (after!.boulderSlipPrint && !before.boulderSlipPrint) {
      // The numbered inward slip needs its series (kind boulder_in); devices pull it and ask for blocks.
      const [plant] = await tx
        .select({ id: schema.plants.id, code: schema.plants.code })
        .from(schema.plants)
        .where(and(eq(schema.plants.accountId, member.accountId), eq(schema.plants.id, plantId)));
      await ensureBoulderSeries(tx, member.accountId, plant!, member.userId);
    }
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId: member.accountId,
      entity: "plant_settings",
      entityId: plantId,
      action: "update",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
      old: present(before, supplier),
      new: present(after!, updatedSupplier),
    });
    return present(after!, updatedSupplier);
  });
}
