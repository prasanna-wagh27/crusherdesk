import { type Db, schema, type Tx } from "@crusherdesk/db";
import {
  ACTIONS,
  AppError,
  businessDateIST,
  financialYearCode,
  Language,
  newId,
  ROLE_CODES,
  type RoleCode,
} from "@crusherdesk/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { type Auth, PHONE_E164_IN, placeholderEmailForPhone } from "../auth.ts";
import { ensureInvoiceSeries } from "../billing/invoices.ts";
import { createLogin, otherCompanies, passwordFits, temporaryPassword } from "../members/members.ts";
import { CreatePlantBody, insertPlant, presentPlant } from "../plants/plants.ts";
import { advanceStage } from "./accounts.ts";
import { readablePassword } from "./crypto.ts";
import { type AdminCtx, superAdminTx } from "./tx.ts";

// Onboarding steps 2 and 3 (docs/spec/admin-panel.md §3), through the Phase 1 plant and member code.

export const OnboardPlantBody = CreatePlantBody.extend({
  code: z.string().regex(/^[A-Z0-9]{2,3}$/, "plant code is 2–3 uppercase letters or digits"),
  gst_enabled: z.boolean().default(false),
  challan_lang: Language.optional(),
  royalty_mode: z.enum(["per_trip", "bulk", "off"]).default("off"),
  royalty_as_bill_line: z.boolean().default(false),
  day_close_roles: z.array(z.enum(ROLE_CODES)).min(1).optional(),
  photo_required: z.record(z.string().max(40), z.boolean()).optional(),
})
  .strict()
  // GST invoices print the supplier's GSTIN and address (FR-D7): both are required before GST is on.
  .refine((b) => !b.gst_enabled || (b.gstin && b.address), {
    path: ["gstin"],
    message: "gstin_and_address_required",
  });

/**
 * Step 2: a plant with its settings, plus this financial year's GST and non-GST invoice series, so
 * the first invoice numbers are fixed before go-live. Advances the company to plants_added.
 */
export async function onboardPlant(
  db: Db,
  ctx: AdminCtx,
  accountId: string,
  b: z.infer<typeof OnboardPlantBody>,
) {
  return superAdminTx(db, ctx, accountId, { action: "plant.create" }, async (tx, audit) => {
    const [account] = await tx
      .select({ code: schema.accounts.companyCode, lang: schema.accounts.defaultLanguage })
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    if (!account) throw new AppError("not_found", { entity: "account" });
    const plant = await insertPlant(tx, accountId, null, b, {
      gstEnabled: b.gst_enabled,
      challanLang: b.challan_lang ?? account.lang,
      royaltyMode: b.royalty_mode,
      royaltyAsBillLine: b.royalty_as_bill_line,
      ...(b.day_close_roles && { dayCloseRoles: b.day_close_roles }),
      ...(b.photo_required && { photoRequired: b.photo_required }),
    });
    const fy = financialYearCode(businessDateIST(new Date()));
    for (const kind of ["gst", "non_gst"] as const)
      await ensureInvoiceSeries(tx, accountId, plant, kind, fy, null);
    const stage = await advanceStage(tx, accountId, "plants_added");
    audit.set({ targetCompanyCode: account.code, metadata: { plant_id: plant.id, plant_code: plant.code } });
    audit.tenant({ entity: "plants", entityId: plant.id, action: "create" });
    return { plant: presentPlant(plant), onboarding_stage: stage };
  });
}

export const OnboardMemberBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    phone: z.string().regex(PHONE_E164_IN),
    email: z.email().max(200).optional(),
    role: z.enum(ROLE_CODES),
    /** Omitted = generated (six digits for operators, ten readable characters otherwise). */
    password: z.string().min(6).max(128).optional(),
    must_change_password: z.boolean().optional(),
    /** Omitted = every live plant of the company. */
    plant_ids: z.array(z.uuid()).min(1).max(20).optional(),
    hide_money: z.boolean().default(false),
    history_days: z.number().int().min(1).max(365).nullable().optional(),
    permissions: z.partialRecord(z.enum(ACTIONS), z.boolean()).default({}),
    language: Language.optional(),
  })
  .strict()
  .refine((b) => b.password === undefined || passwordFits(b.role, b.password), {
    path: ["password"],
    message: "too_short",
  });

/** Company Admin must change the handed-over password; cabin operators keep theirs (no cabin friction). */
export const defaultMustChange = (role: RoleCode) => role !== "operator";

export const generatedPassword = (role: RoleCode) =>
  role === "operator" ? temporaryPassword() : readablePassword();

async function livePlantIds(tx: Tx, accountId: string, wanted: string[] | undefined): Promise<string[]> {
  const rows = await tx
    .select({ id: schema.plants.id })
    .from(schema.plants)
    .where(
      and(
        eq(schema.plants.accountId, accountId),
        isNull(schema.plants.deletedAt),
        ...(wanted ? [inArray(schema.plants.id, wanted)] : []),
      ),
    );
  if (rows.length === 0) throw new AppError("validation", { keys: ["plants_required"] });
  if (wanted && rows.length !== new Set(wanted).size)
    throw new AppError("validation", { fields: ["body/plant_ids"] });
  return rows.map((r) => r.id);
}

/**
 * Step 3: the Company Admin (role owner, first and only once) and then team logins. The password
 * is hashed by Better Auth and returned once in this response for the WhatsApp handover; it is
 * never stored or shown again. One phone belongs to one company at a time: a phone with a
 * membership in another company (removed or not) is refused. A login left without any membership
 * keeps its password and gets this membership.
 */
export async function onboardMember(
  deps: { db: Db; auth: Auth },
  ctx: AdminCtx,
  accountId: string,
  b: z.infer<typeof OnboardMemberBody>,
) {
  const authCtx = await deps.auth.$context;
  const existing = await authCtx.internalAdapter.findUserByEmail(placeholderEmailForPhone(b.phone));
  const password = existing ? null : (b.password ?? generatedPassword(b.role));
  const mustChange = existing ? false : (b.must_change_password ?? defaultMustChange(b.role));
  const authUserId = existing
    ? existing.user.id
    : (await createLogin(deps.auth, { name: b.name, phone: b.phone, password: password! })).id;

  try {
    return await superAdminTx(deps.db, ctx, accountId, { action: "member.create" }, async (tx, audit) => {
      const [account] = await tx
        .select({
          code: schema.accounts.companyCode,
          owner: schema.accounts.ownerUserId,
          lang: schema.accounts.defaultLanguage,
        })
        .from(schema.accounts)
        .where(eq(schema.accounts.id, accountId));
      if (!account) throw new AppError("not_found", { entity: "account" });
      if (!account.owner && b.role !== "owner")
        throw new AppError("locked", { reason: "owner_required_first" });
      if (account.owner && b.role === "owner")
        throw new AppError("duplicate_key", { reason: "owner_exists" });
      if (existing && (await otherCompanies(tx, authUserId, accountId)).length > 0)
        throw new AppError("duplicate_key", { fields: ["body/phone"] });
      const plantIds = await livePlantIds(tx, accountId, b.plant_ids);

      // users has one row per Better Auth login (auth_user_id is unique); reuse a login left without a company.
      const [found] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.authUserId, authUserId));
      const userId = found?.id ?? newId();
      if (found) {
        const [dup] = await tx
          .select({ id: schema.memberships.id })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.accountId, accountId), eq(schema.memberships.userId, userId)));
        if (dup) throw new AppError("duplicate_key", { fields: ["body/phone"] });
      } else {
        await tx.insert(schema.users).values({
          id: userId,
          authUserId,
          name: b.name,
          phone: b.phone,
          email: b.email ?? null,
          language: b.language ?? account.lang,
          mustChangePassword: mustChange,
        });
      }
      const membershipId = newId();
      await tx.insert(schema.memberships).values({
        id: membershipId,
        accountId,
        userId,
        role: b.role,
        plantIds,
        hideMoney: b.hide_money,
        // operators see two days of history unless Outgrid says otherwise (Tech Doc §14)
        historyDays: b.history_days === undefined ? (b.role === "operator" ? 2 : null) : b.history_days,
        permissions: b.permissions,
      });
      if (b.role === "owner")
        await tx
          .update(schema.accounts)
          .set({ ownerUserId: userId })
          .where(eq(schema.accounts.id, accountId));
      const stage = await advanceStage(tx, accountId, "team_created");
      audit.set({
        targetCompanyCode: account.code,
        targetUserId: userId,
        metadata: { role: b.role, existing_login: Boolean(existing), must_change_password: mustChange },
      });
      audit.tenant({
        entity: "memberships",
        entityId: membershipId,
        action: "create",
        new: { role: b.role },
      });
      return {
        member: {
          user_id: userId,
          membership_id: membershipId,
          name: b.name,
          phone: b.phone,
          role: b.role,
          plant_ids: plantIds,
          must_change_password: mustChange,
          existing_login: Boolean(existing),
        },
        /** One-time handover; null when the phone already had a login. */
        credentials: password ? { company_code: account.code, login: b.phone, password } : null,
        onboarding_stage: stage,
      };
    });
  } catch (err) {
    if (!existing) await authCtx.internalAdapter.deleteUser(authUserId);
    throw err;
  }
}
