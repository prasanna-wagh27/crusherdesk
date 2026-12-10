import { type Db, schema, withTenant } from "@crusherdesk/db";
import {
  AccountStatus,
  CompanyCode,
  Language,
  newId,
  PLANT_CODE_RE,
  PlanCode,
  PlantMode,
} from "@crusherdesk/shared";
import { z } from "zod";
import { type Auth, PHONE_E164_IN, placeholderEmailForPhone } from "../auth.ts";

/** Plants per plan (PRD §13: ₹25k = 1 plant, ₹40k = 2–3 plants). */
export const MAX_PLANTS: Record<PlanCode, number> = { single_plant: 1, multi_plant: 3 };

import { supplierFields } from "../plants/supplier.ts";
import { withCompanyCode } from "../super-admin/accounts.ts";

export const CreateAccountInput = z.object({
  accountName: z.string().trim().min(1),
  /** Omitted = suggested from the account name (first free code). */
  companyCode: CompanyCode.optional(),
  plan: PlanCode,
  status: AccountStatus.extract(["trial", "active"]),
  language: Language.default("mr"),
  ownerName: z.string().trim().min(1),
  ownerPhone: z.string().regex(PHONE_E164_IN, "phone must be +91 followed by 10 digits"),
  ownerEmail: z.email().optional(),
  ownerPassword: z.string().min(8, "owner passwords need at least 8 characters").max(128),
  plantAddress: supplierFields.address,
  plantGstin: supplierFields.gstin,
  plantName: z.string().trim().min(1),
  plantCode: z.string().regex(PLANT_CODE_RE, "plant code is 1–3 uppercase letters or digits"),
  plantStateCode: z
    .string()
    .regex(/^\d{2}$/)
    .default("27"),
  plantMode: PlantMode.default("weighbridge"),
});
export type CreateAccountInput = z.input<typeof CreateAccountInput>;

export interface CreatedAccount {
  accountId: string;
  companyCode: string;
  ownerUserId: string;
  plantId: string;
}

/**
 * Creates a client account with its owner login and first plant (Phase 1: run by Outgrid
 * as a logged admin script; the admin console arrives in Phase 1.5, PRD FR-H3).
 * Better Auth writes through its own connection, so its user is created first and
 * removed again if the tenant transaction fails.
 */
export async function createAccount(
  deps: { db: Db; auth: Auth },
  raw: CreateAccountInput,
): Promise<CreatedAccount> {
  const input = CreateAccountInput.parse(raw);
  const ctx = await deps.auth.$context;

  const authUser = await ctx.internalAdapter.createUser(
    {
      name: input.ownerName,
      email: (input.ownerEmail ?? placeholderEmailForPhone(input.ownerPhone)).toLowerCase(),
    },
    { method: "admin" },
  );
  // createUser keeps core fields only; the phoneNumber plugin's field is set separately.
  await ctx.internalAdapter.updateUser(authUser.id, {
    phoneNumber: input.ownerPhone,
    phoneNumberVerified: false,
  });
  await ctx.internalAdapter.linkAccount({
    userId: authUser.id,
    providerId: "credential",
    accountId: authUser.id,
    password: await ctx.password.hash(input.ownerPassword),
  });

  const accountId = newId();
  const ownerUserId = newId();
  const plantId = newId();
  const membershipId = newId();

  let companyCode = "";
  try {
    await withCompanyCode(deps.db, input.accountName, input.companyCode, (code) =>
      withTenant(deps.db, accountId, async (tx) => {
        companyCode = code;
        await tx.insert(schema.users).values({
          id: ownerUserId,
          authUserId: authUser.id,
          name: input.ownerName,
          phone: input.ownerPhone,
          email: input.ownerEmail ?? null,
          language: input.language,
        });
        await tx.insert(schema.accounts).values({
          id: accountId,
          name: input.accountName,
          companyCode,
          planCode: input.plan === "multi_plant" ? "multi_plant" : "starter",
          onboardingStage: "live",
          contactPhone: input.ownerPhone,
          ownerUserId,
          plan: input.plan,
          maxPlants: MAX_PLANTS[input.plan],
          status: input.status,
          defaultLanguage: input.language,
        });
        await tx.insert(schema.plants).values({
          id: plantId,
          accountId,
          name: input.plantName,
          code: input.plantCode,
          address: input.plantAddress,
          gstin: input.plantGstin,
          stateCode: input.plantStateCode,
          mode: input.plantMode,
          createdBy: ownerUserId,
        });
        await tx.insert(schema.plantSettings).values({ plantId, accountId, challanLang: input.language });
        await tx.insert(schema.memberships).values({
          id: membershipId,
          accountId,
          userId: ownerUserId,
          role: "owner",
          plantIds: [plantId],
          createdBy: ownerUserId,
        });
        // Content of these rows is in the tables themselves; the audit line records who and how.
        await tx.insert(schema.auditLog).values(
          [
            ["accounts", accountId],
            ["plants", plantId],
            ["memberships", membershipId],
          ].map(([entity, entityId]) => ({
            id: newId(),
            accountId,
            entity: entity!,
            entityId: entityId!,
            action: "create",
            flags: ["admin_script"],
          })),
        );
      }),
    );
  } catch (err) {
    await ctx.internalAdapter.deleteUser(authUser.id);
    throw err;
  }

  return { accountId, companyCode, ownerUserId, plantId };
}
