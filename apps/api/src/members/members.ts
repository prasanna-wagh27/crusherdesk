import { randomInt } from "node:crypto";
import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import {
  ACTIONS,
  AppError,
  can,
  canCloseDay,
  newId,
  type PermissionSubject,
  PLANT_ACTIONS,
  plantPermissions,
} from "@crusherdesk/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type Auth, PHONE_E164_IN, placeholderEmailForPhone } from "../auth.ts";
import { type Member, OUTGRID_ACTOR } from "../member.ts";

// Members of an account (docs/spec/logging-security.md §14): created and changed by the owner (or a
// partner allowed to), with 2FA for role changes and removals, and the two-tap operator password reset.

/** Owners are created by Outgrid; one owner per account in Phase 1. */
const MANAGED_ROLES = ["partner", "operator", "accountant"] as const;
const permissions = z.partialRecord(z.enum(ACTIONS), z.boolean());
const plantOverrides = z.record(z.uuid(), z.partialRecord(z.enum(PLANT_ACTIONS), z.boolean()));

/** Operators may use six digits; every other role needs 8+ characters (Tech Doc §14). */
export const passwordFits = (role: string, password: string) =>
  password.length >= 8 || (role === "operator" && /^\d{6}$/.test(password));

export const CreateMemberBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    phone: z.string().regex(PHONE_E164_IN),
    role: z.enum(MANAGED_ROLES),
    password: z.string().min(6).max(128),
    plant_ids: z.array(z.uuid()).min(1).max(20),
    hide_money: z.boolean().default(false),
    history_days: z.number().int().min(1).max(365).nullable().optional(),
    permissions: permissions.default({}),
    plant_permissions: plantOverrides.optional(),
  })
  .refine((b) => passwordFits(b.role, b.password), { path: ["password"], message: "too_short" });

export const UpdateMemberBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    role: z.enum(MANAGED_ROLES),
    plant_ids: z.array(z.uuid()).min(1).max(20),
    hide_money: z.boolean(),
    history_days: z.number().int().min(1).max(365).nullable(),
    permissions: permissions,
    plant_permissions: plantOverrides,
    active: z.boolean(),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "empty" });

type MembershipRow = typeof schema.memberships.$inferSelect;
type UserRow = typeof schema.users.$inferSelect;

const present = (m: MembershipRow, u: UserRow) => ({
  id: u.id,
  name: u.name,
  phone: u.phone,
  role: m.role,
  plant_ids: m.plantIds,
  hide_money: m.hideMoney,
  history_days: m.historyDays,
  permissions: m.permissions,
  plant_permissions: plantPermissions({
    role: m.role,
    permissions: m.permissions as PermissionSubject["permissions"],
  }),
  active: m.active,
});

function assertManager(member: Member) {
  if ((member.role !== "owner" && member.role !== "partner") || !can(member, "members"))
    throw new AppError("forbidden");
}

function assertPlantScope(member: Member, plants: string[]) {
  if (plants.some((plant) => !member.plantIds.includes(plant))) throw new AppError("forbidden");
}

function increasesPrivileges(
  member: Member,
  before: PermissionSubject,
  after: PermissionSubject,
  plants: string[] = [],
) {
  const increased =
    ACTIONS.some((action) => can(after, action) && !can(before, action)) ||
    plants.some(
      (plant) =>
        PLANT_ACTIONS.some((action) => can(after, action, plant) && !can(before, action, plant)) ||
        (canCloseDay(after, plant, [after.role]) && !canCloseDay(before, plant, [before.role])),
    );
  if (increased && member.role !== "owner") throw new AppError("forbidden");
  return increased;
}

function assertGrantCeiling(actor: Member, subject: PermissionSubject, plants: string[]) {
  if (actor.role === "owner") return;
  if (
    ACTIONS.some(
      (action) =>
        !PLANT_ACTIONS.some((scoped) => scoped === action) && can(subject, action) && !can(actor, action),
    ) ||
    plants.some((plant) =>
      PLANT_ACTIONS.some((action) => can(subject, action, plant) && !can(actor, action, plant)),
    )
  ) {
    throw new AppError("forbidden");
  }
}

function assertOverridePlants(overrides: Record<string, unknown> | undefined, plants: string[]) {
  if (Object.keys(overrides ?? {}).some((id) => !plants.includes(id))) throw new AppError("forbidden");
}

/** Plants must be live plants of this account, and ones the person granting them has. */
async function assertPlants(tx: Tx, member: Member, plantIds: string[]) {
  const unique = [...new Set(plantIds)];
  const live = await tx
    .select({ id: schema.plants.id })
    .from(schema.plants)
    .where(
      and(
        eq(schema.plants.accountId, member.accountId),
        inArray(schema.plants.id, unique),
        isNull(schema.plants.deletedAt),
      ),
    );
  if (live.length !== unique.length) throw new AppError("not_found", { entity: "plant" });
  assertPlantScope(member, unique);
  return unique;
}

/**
 * Companies other than `accountId` in which this login has a membership (removed ones included
 * unless `activeOnly`). One phone belongs to one company at a time; this is the cross-tenant check.
 */
export async function otherCompanies(tx: Tx, authUserId: string, accountId: string, activeOnly = false) {
  const found = await tx.execute<{ account_id: string; active: boolean }>(
    sql`select account_id, active from member_accounts(${authUserId}) where account_id <> ${accountId}::uuid`,
  );
  return found.rows.filter((r) => !activeOnly || r.active);
}

/** The login (password, name) is shared by every membership: never change it from one company for another. */
async function assertSingleCompany(tx: Tx, authUserId: string, accountId: string) {
  if ((await otherCompanies(tx, authUserId, accountId, true)).length > 0)
    throw new AppError("forbidden", { reason: "member_of_another_company" });
}

/** A partner manages operators and accountants only; nobody edits the owner here. */
function assertManageable(member: Member, target: MembershipRow) {
  if (target.role === "owner") throw new AppError("forbidden");
  if (member.role !== "owner" && (target.role === "partner" || target.userId === member.userId))
    throw new AppError("forbidden");
  assertPlantScope(member, target.plantIds);
}

async function target(tx: Tx, member: Member, userId: string) {
  const [row] = await tx
    .select({ m: schema.memberships, u: schema.users })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.accountId, member.accountId), eq(schema.memberships.userId, userId)));
  if (!row) throw new AppError("not_found", { entity: "member" });
  return row;
}

async function currentManager(tx: Tx, member: Member): Promise<Member> {
  // The Outgrid console acts as the company's owner without a membership row.
  if (member.userId === OUTGRID_ACTOR) return member;
  const { m } = await target(tx, member, member.userId);
  if (!m.active) throw new AppError("forbidden");
  const actor = {
    ...member,
    role: m.role,
    plantIds: m.plantIds,
    permissions: m.permissions as Member["permissions"],
  };
  assertManager(actor);
  return actor;
}

/** GET /v1/members: everyone in the account; a partner sees those who share one of their plants. */
export async function listMembers(db: Db, member: Member) {
  assertManager(member);
  return withTenant(db, member.accountId, async (tx) => {
    const rows = await tx
      .select({ m: schema.memberships, u: schema.users })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.accountId, member.accountId))
      .orderBy(schema.users.name);
    return {
      members: rows
        .filter(({ m }) => member.role === "owner" || m.plantIds.some((p) => member.plantIds.includes(p)))
        .map(({ m, u }) => present(m, u)),
    };
  });
}

/**
 * A Better Auth login (phone + password, hashed by Better Auth) for a new member. Better Auth
 * writes through its own connection, so callers delete it again if their transaction fails.
 */
export async function createLogin(auth: Auth, b: { name: string; phone: string; password: string }) {
  const ctx = await auth.$context;
  const authUser = await ctx.internalAdapter.createUser(
    { name: b.name, email: placeholderEmailForPhone(b.phone) },
    { method: "admin" },
  );
  try {
    await ctx.internalAdapter.updateUser(authUser.id, { phoneNumber: b.phone, phoneNumberVerified: false });
    await ctx.internalAdapter.linkAccount({
      userId: authUser.id,
      providerId: "credential",
      accountId: authUser.id,
      password: await ctx.password.hash(b.password),
    });
  } catch (err) {
    await ctx.internalAdapter.deleteUser(authUser.id);
    throw err;
  }
  return authUser;
}

/** POST /v1/members: a login (phone + password) and a membership with its plants and limits. */
export async function createMember(
  deps: { db: Db; auth: Auth },
  member: Member,
  b: z.infer<typeof CreateMemberBody>,
  traceId: string,
  stepUp: () => Promise<void>,
) {
  assertManager(member);
  if (member.role !== "owner" && b.role === "partner") throw new AppError("forbidden");
  assertOverridePlants(b.plant_permissions, b.plant_ids);
  const subject = {
    role: b.role,
    permissions: { ...b.permissions, ...(b.plant_permissions && { plants: b.plant_permissions }) },
  };
  assertGrantCeiling(member, subject, b.plant_ids);
  if (increasesPrivileges(member, { role: b.role }, subject, b.plant_ids)) await stepUp();
  const ctx = await deps.auth.$context;
  if (await ctx.internalAdapter.findUserByEmail(placeholderEmailForPhone(b.phone)))
    throw new AppError("duplicate_key", { fields: ["body/phone"] });

  const authUser = await createLogin(deps.auth, b);
  try {
    const userId = newId();
    const row = await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const actor = await currentManager(tx, member);
      if (b.role === "partner" && actor.role !== "owner") throw new AppError("forbidden");
      const plantIds = await assertPlants(tx, actor, b.plant_ids);
      assertGrantCeiling(actor, subject, plantIds);
      increasesPrivileges(actor, { role: b.role }, subject, plantIds);
      const [u] = await tx
        .insert(schema.users)
        .values({ id: userId, authUserId: authUser.id, name: b.name, phone: b.phone })
        .returning();
      const [m] = await tx
        .insert(schema.memberships)
        .values({
          id: newId(),
          accountId: member.accountId,
          userId,
          role: b.role,
          plantIds,
          hideMoney: b.hide_money,
          // operators see two days of history unless the owner says otherwise (Tech Doc §14)
          historyDays: b.history_days === undefined ? (b.role === "operator" ? 2 : null) : b.history_days,
          permissions: subject.permissions,
          createdBy: member.userId,
          updatedBy: member.userId,
        })
        .returning();
      await tx.insert(schema.auditLog).values({
        id: newId(),
        accountId: member.accountId,
        entity: "memberships",
        entityId: m!.id,
        action: "create",
        actorUserId: member.userId,
        deviceId: member.deviceId,
        traceId,
      });
      return present(m!, u!);
    });
    return row;
  } catch (err) {
    // Better Auth wrote through its own connection: take its user back out.
    await ctx.internalAdapter.deleteUser(authUser.id);
    throw err;
  }
}

/** Every live device of the user is revoked and its unused number block closed (52). */
async function revokeDevicesOf(tx: Tx, member: Member, userId: string) {
  const now = new Date();
  const revoked = await tx
    .update(schema.devices)
    .set({ revokedAt: now, updatedBy: member.userId })
    .where(
      and(
        eq(schema.devices.accountId, member.accountId),
        eq(schema.devices.userId, userId),
        isNull(schema.devices.revokedAt),
      ),
    )
    .returning({ id: schema.devices.id });
  if (revoked.length > 0)
    await tx
      .update(schema.deviceNumberBlocks)
      .set({ exhaustedAt: now, updatedBy: member.userId })
      .where(
        and(
          eq(schema.deviceNumberBlocks.accountId, member.accountId),
          inArray(
            schema.deviceNumberBlocks.deviceId,
            revoked.map((d) => d.id),
          ),
          isNull(schema.deviceNumberBlocks.exhaustedAt),
        ),
      );
  return revoked.length;
}

/**
 * PUT /v1/members/:id. Check privilege changes against the current locked membership.
 * Removing a member revokes all their devices (52); their next
 * contact is `device_revoked` and the app wipes its local data.
 */
export async function updateMember(
  db: Db,
  member: Member,
  userId: string,
  b: z.infer<typeof UpdateMemberBody>,
  traceId: string,
  stepUp: () => Promise<void>,
) {
  assertManager(member);
  return withTenantWrite(db, member.accountId, async (tx) => {
    const actor = await currentManager(tx, member);
    const { m: before, u } = await target(tx, member, userId);
    assertManageable(actor, before);
    if (b.role !== undefined && actor.role !== "owner") throw new AppError("forbidden");
    const plantIds = b.plant_ids ? await assertPlants(tx, actor, b.plant_ids) : undefined;
    const role = b.role ?? before.role;
    const scope = plantIds ?? before.plantIds;
    assertOverridePlants(b.plant_permissions, scope);
    const previous = {
      role: before.role,
      permissions: before.permissions as PermissionSubject["permissions"],
    };
    const kept = Object.fromEntries(
      Object.entries(plantPermissions(previous)).filter(([id]) => scope.includes(id)),
    );
    const overrides = b.plant_permissions ?? kept;
    const nextPermissions = {
      ...(b.permissions ?? previous.permissions),
      ...(b.plant_permissions || Object.keys(kept).length || previous.permissions?.plants
        ? { plants: overrides }
        : {}),
    };
    const next = { role, permissions: nextPermissions };
    if (
      b.permissions !== undefined ||
      b.plant_permissions !== undefined ||
      plantIds?.some((id) => !before.plantIds.includes(id))
    ) {
      assertGrantCeiling(actor, next, scope);
    }
    const increased =
      (b.permissions !== undefined || b.plant_permissions !== undefined) &&
      increasesPrivileges(actor, previous, next, scope);
    if (b.role !== undefined || b.active === false || increased) await stepUp();

    const [after] = await tx
      .update(schema.memberships)
      .set({
        ...(b.role !== undefined && { role: b.role }),
        ...(plantIds && { plantIds }),
        ...(b.hide_money !== undefined && { hideMoney: b.hide_money }),
        ...(b.history_days !== undefined && { historyDays: b.history_days }),
        ...((b.permissions !== undefined || b.plant_permissions !== undefined || plantIds) && {
          permissions: nextPermissions,
        }),
        ...(b.active !== undefined && { active: b.active }),
        updatedBy: member.userId,
      })
      .where(and(eq(schema.memberships.accountId, member.accountId), eq(schema.memberships.userId, userId)))
      .returning();
    let name: UserRow = u;
    if (b.name !== undefined && b.name !== u.name) {
      await assertSingleCompany(tx, u.authUserId, member.accountId);
      const [renamed] = await tx
        .update(schema.users)
        .set({ name: b.name })
        .where(eq(schema.users.id, userId))
        .returning();
      name = renamed!;
    }
    let revoked = 0;
    if (b.active === false && before.active) revoked = await revokeDevicesOf(tx, member, userId);
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId: member.accountId,
      entity: "memberships",
      entityId: before.id,
      action: b.active === false ? "deactivate" : b.role !== undefined ? "role_change" : "update",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
      // roles and flags only; no names, phones or passwords
      old: { role: before.role, active: before.active, hide_money: before.hideMoney },
      new: {
        role: after!.role,
        active: after!.active,
        hide_money: after!.hideMoney,
        permissions: after!.permissions,
      },
    });
    return { ...present(after!, name), revoked_devices: revoked };
  });
}

/** Six random digits, not a pattern a person would guess (no run of one digit). */
export function temporaryPassword(): string {
  for (;;) {
    const p = String(randomInt(0, 1_000_000)).padStart(6, "0");
    if (!/^(\d)\1{5}$/.test(p)) return p;
  }
}

/**
 * POST /v1/members/:id/reset-password: the owner's two-tap reset of an operator (UX rule 5). The
 * server picks a temporary 6-digit password, returns it once, signs the operator out everywhere
 * and writes an audit row (who and when; never the password).
 */
export async function resetOperatorPassword(
  deps: { db: Db; auth: Auth },
  member: Member,
  userId: string,
  traceId: string,
) {
  if (member.role !== "owner") throw new AppError("forbidden");
  const ctx = await deps.auth.$context;
  const password = temporaryPassword();
  const hash = await ctx.password.hash(password);
  await withTenantWrite(deps.db, member.accountId, async (tx) => {
    const actor = await currentManager(tx, member);
    if (actor.role !== "owner") throw new AppError("forbidden");
    const { m, u } = await target(tx, member, userId);
    assertManageable(actor, m);
    if (m.role !== "operator" || !m.active) throw new AppError("forbidden", { reason: "not_an_operator" });
    await assertSingleCompany(tx, u.authUserId, member.accountId);
    const [credential] = await tx
      .update(schema.authAccount)
      .set({ password: hash })
      .where(
        and(eq(schema.authAccount.userId, u.authUserId), eq(schema.authAccount.providerId, "credential")),
      )
      .returning({ id: schema.authAccount.id });
    if (!credential) throw new AppError("internal");
    await tx.delete(schema.authSession).where(eq(schema.authSession.userId, u.authUserId));
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId: member.accountId,
      entity: "memberships",
      entityId: m.id,
      action: "password_reset",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
    });
  });
  return { id: userId, temporary_password: password };
}
