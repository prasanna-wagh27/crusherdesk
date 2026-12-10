import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, type RoleCode } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { passwordFits } from "../members/members.ts";
import { defaultMustChange, generatedPassword } from "./onboarding.ts";
import { type AdminCtx, superAdminTx } from "./tx.ts";

// Emergency recovery (docs/spec/admin-panel.md §7, scenario 64): owner 2FA reset and member
// password reset. Both are one super_admin_tx, so the credential change, the session kill and
// both audit rows commit or roll back together.

export const VERIFICATION_METHODS = ["owner_callback", "signed_letterhead", "dealer_confirmed"] as const;

export const Reset2faBody = z
  .object({
    verification_method: z.enum(VERIFICATION_METHODS),
    reason_note: z.string().trim().min(1).max(300),
  })
  .strict();

export const ResetPasswordBody = z
  .object({
    password: z.string().min(6).max(128).optional(),
    must_change_password: z.boolean().optional(),
    reason_note: z.string().trim().max(300).optional(),
  })
  .strict();

export const RevokeDeviceBody = z.object({ reason_note: z.string().trim().min(1).max(300) }).strict();

/**
 * Scenario 64: the owner lost password-manager and authenticator. After Outgrid has verified who
 * is calling, the owner's TOTP secret and backup codes are deleted, the 2FA flag is cleared and
 * every session is killed. Sensitive owner actions then answer `needs_2fa: not_enrolled` until a
 * new authenticator is enrolled, and the owner signs in again first.
 */
export async function resetOwner2fa(
  db: Db,
  ctx: AdminCtx,
  accountId: string,
  b: z.infer<typeof Reset2faBody>,
) {
  return superAdminTx(
    db,
    ctx,
    accountId,
    { action: "owner.reset_2fa", reasonCode: b.verification_method, reasonNote: b.reason_note },
    async (tx, audit) => {
      const [row] = await tx
        .select({
          code: schema.accounts.companyCode,
          ownerId: schema.accounts.ownerUserId,
          authUserId: schema.users.authUserId,
        })
        .from(schema.accounts)
        .leftJoin(schema.users, eq(schema.users.id, schema.accounts.ownerUserId))
        .where(eq(schema.accounts.id, accountId));
      if (!row) throw new AppError("not_found", { entity: "account" });
      if (!row.ownerId || !row.authUserId) throw new AppError("locked", { reason: "owner_required_first" });
      const factors = await tx
        .delete(schema.authTwoFactor)
        .where(eq(schema.authTwoFactor.userId, row.authUserId))
        .returning({ id: schema.authTwoFactor.id });
      await tx
        .update(schema.authUser)
        .set({ twoFactorEnabled: false })
        .where(eq(schema.authUser.id, row.authUserId));
      const sessions = await tx
        .delete(schema.authSession)
        .where(eq(schema.authSession.userId, row.authUserId))
        .returning({ id: schema.authSession.id });
      audit.set({
        targetCompanyCode: row.code,
        targetUserId: row.ownerId,
        metadata: {
          verification_method: b.verification_method,
          factors_removed: factors.length,
          sessions_killed: sessions.length,
        },
      });
      audit.tenant({
        entity: "users",
        entityId: row.ownerId,
        action: "two_factor_reset",
        new: { verification_method: b.verification_method },
      });
      return { user_id: row.ownerId, factors_removed: factors.length, sessions_killed: sessions.length };
    },
  );
}

/** The membership an admin is about to reset: role decides who may do it and whether 2FA is needed. */
export async function resetTarget(db: Db, accountId: string, userId: string) {
  return withTenant(db, accountId, async (tx) => {
    const [row] = await tx
      .select({ role: schema.memberships.role, active: schema.memberships.active })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.accountId, accountId), eq(schema.memberships.userId, userId)));
    if (!row) throw new AppError("not_found", { entity: "member" });
    return row;
  });
}

/**
 * Sets a new password (the given one, or a generated one), hashed by Better Auth, signs the user
 * out everywhere and sets must_change_password (default: true for the Company Admin and other
 * managers, false for operators). The plain password is returned once and never stored.
 */
export async function resetMemberPassword(
  deps: { db: Db; auth: Auth },
  ctx: AdminCtx,
  accountId: string,
  userId: string,
  b: z.infer<typeof ResetPasswordBody>,
  role: RoleCode,
) {
  if (b.password !== undefined && !passwordFits(role, b.password))
    throw new AppError("validation", { fields: ["body/password"] });
  const password = b.password ?? generatedPassword(role);
  const mustChange = b.must_change_password ?? defaultMustChange(role);
  const hash = await (await deps.auth.$context).password.hash(password);
  return superAdminTx(
    deps.db,
    ctx,
    accountId,
    { action: "member.reset_password", targetUserId: userId, reasonNote: b.reason_note ?? null },
    async (tx, audit) => {
      const [u] = await tx
        .select({ authUserId: schema.users.authUserId })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      if (!u) throw new AppError("not_found", { entity: "member" });
      const [credential] = await tx
        .update(schema.authAccount)
        .set({ password: hash })
        .where(
          and(eq(schema.authAccount.userId, u.authUserId), eq(schema.authAccount.providerId, "credential")),
        )
        .returning({ id: schema.authAccount.id });
      if (!credential) throw new AppError("internal");
      const sessions = await tx
        .delete(schema.authSession)
        .where(eq(schema.authSession.userId, u.authUserId))
        .returning({ id: schema.authSession.id });
      await tx
        .update(schema.users)
        .set({ mustChangePassword: mustChange })
        .where(eq(schema.users.id, userId));
      audit.set({
        metadata: {
          role,
          generated: b.password === undefined,
          must_change_password: mustChange,
          sessions_killed: sessions.length,
        },
      });
      audit.tenant({
        entity: "users",
        entityId: userId,
        action: "password_reset",
        new: { must_change_password: mustChange },
      });
      return {
        user_id: userId,
        password,
        must_change_password: mustChange,
        sessions_killed: sessions.length,
      };
    },
  );
}
