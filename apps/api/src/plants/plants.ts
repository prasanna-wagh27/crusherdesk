import { type Db, schema, type Tx, withTenantWrite } from "@crusherdesk/db";
import { AppError, newId, PLANT_CODE_RE, PlantMode } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { audit } from "../sync/common.ts";

import { supplierFields } from "./supplier.ts";

export const CreatePlantBody = z.object({
  ...supplierFields,
  name: z.string().trim().min(1).max(80),
  code: z.string().regex(PLANT_CODE_RE),
  state_code: z
    .string()
    .regex(/^\d{2}$/)
    .default("27"),
  mode: PlantMode.default("weighbridge"),
});

/**
 * POST /v1/plants (owner): adds a plant with default settings and puts it on the owner's own
 * membership. The plan decides how many live plants an account may have: a single-plant account
 * asking for a second one gets `plan_limit` and the upgrade message (54).
 */
export async function createPlant(
  db: Db,
  member: Member,
  b: z.infer<typeof CreatePlantBody>,
  traceId: string,
) {
  if (member.role !== "owner") throw new AppError("forbidden");
  return withTenantWrite(db, member.accountId, async (tx) => {
    const plant = await insertPlant(tx, member.accountId, member.userId, b);
    const id = plant.id;
    await tx
      .update(schema.memberships)
      .set({
        plantIds: sql`array_append(${schema.memberships.plantIds}, ${id}::uuid)`,
        updatedBy: member.userId,
      })
      .where(
        and(eq(schema.memberships.accountId, member.accountId), eq(schema.memberships.userId, member.userId)),
      );
    await audit(
      tx,
      { member, traceId, serverAt: new Date() },
      { entity: "plants", entityId: id, action: "create" },
    );
    return presentPlant(plant);
  });
}

type PlantRow = typeof schema.plants.$inferSelect;

export const presentPlant = (p: PlantRow) => ({
  id: p.id,
  name: p.name,
  code: p.code,
  state_code: p.stateCode,
  address: p.address,
  gstin: p.gstin,
  mode: p.mode,
});

/**
 * Inserts a plant and its settings row in the caller's tenant write transaction, after the
 * plan's plant limit (54) and the live-code uniqueness checks. Shared by POST /v1/plants and
 * the super-admin onboarding step 2; `userId` is null when Outgrid creates it.
 */
export async function insertPlant(
  tx: Tx,
  accountId: string,
  userId: string | null,
  b: z.infer<typeof CreatePlantBody>,
  settings: Partial<typeof schema.plantSettings.$inferInsert> = {},
): Promise<PlantRow> {
  const [account] = await tx
    .select({ maxPlants: schema.accounts.maxPlants })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId));
  if (!account) throw new AppError("not_found", { entity: "account" });
  const [live] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.plants)
    .where(and(eq(schema.plants.accountId, accountId), isNull(schema.plants.deletedAt)));
  if (live!.n >= account.maxPlants)
    throw new AppError("plan_limit", { max_plants: account.maxPlants, upgrade: true });
  const [dup] = await tx
    .select({ id: schema.plants.id })
    .from(schema.plants)
    .where(
      and(
        eq(schema.plants.accountId, accountId),
        eq(schema.plants.code, b.code),
        isNull(schema.plants.deletedAt),
      ),
    );
  if (dup) throw new AppError("duplicate_key", { fields: ["body/code"] });
  const id = newId();
  const [plant] = await tx
    .insert(schema.plants)
    .values({
      id,
      accountId,
      name: b.name,
      code: b.code,
      address: b.address,
      gstin: b.gstin,
      stateCode: b.state_code,
      mode: b.mode,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  await tx.insert(schema.plantSettings).values({ ...settings, plantId: id, accountId, updatedBy: userId });
  return plant!;
}
