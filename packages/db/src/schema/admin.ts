import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { tstz } from "./_common.ts";

// Outgrid super-admin console (Phase 1.5, docs/spec/admin-panel.md). Global tables: no
// account_id, so no RLS; reached only through /v1/super-admin/*.

export const SUPER_ADMIN_ROLES = ["owner", "onboarding", "support", "billing"] as const;

/** Dealers who refer crusher companies to Outgrid. */
export const dealers = pgTable("dealers", {
  id: uuid().primaryKey(),
  name: text().notNull(),
  region: text(),
  phone: text(),
  commissionNotes: text(),
  isActive: boolean().notNull().default(true),
  createdAt: tstz().notNull().defaultNow(),
});

/** Outgrid staff. Separate from Better Auth: a tenant login can never become a super admin. */
export const superAdmins = pgTable(
  "super_admins",
  {
    id: uuid().primaryKey(),
    email: text().notNull(),
    name: text().notNull(),
    passwordHash: text().notNull(),
    role: text().notNull(),
    /** AES-256-GCM sealed base32 TOTP secret (apps/api/src/super-admin/totp.ts). */
    totpSecretEnc: text().notNull(),
    totpEnabled: boolean().notNull().default(true),
    isActive: boolean().notNull().default(true),
    lastLoginAt: tstz(),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("super_admins_email").on(sql`lower(${t.email})`),
    check("super_admins_role_chk", sql`role in ('owner','onboarding','support','billing')`),
  ],
);

/** Append-only (app_user: INSERT + SELECT). Codes and ids only; never passwords or amounts. */
export const superAdminAuditLog = pgTable(
  "super_admin_audit_log",
  {
    id: uuid().primaryKey(),
    superAdminId: uuid().references(() => superAdmins.id),
    action: text().notNull(),
    targetAccountId: uuid(),
    targetCompanyCode: text(),
    targetUserId: uuid(),
    reasonCode: text(),
    reasonNote: text(),
    metadataJson: jsonb(),
    ipAddress: text(),
    userAgent: text(),
    traceId: uuid(),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("super_admin_audit_log_at").on(t.createdAt.desc()),
    index("super_admin_audit_log_account").on(t.targetAccountId, t.createdAt.desc()),
  ],
);

/**
 * Platform-wide key/value config (no account_id, no RLS): `recommended_apk_version` and
 * `min_supported_apk_version` as `{ "version": "1.4.0" }`. Written only by the console.
 */
export const platformSettings = pgTable("platform_settings", {
  key: text().primaryKey(),
  valueJson: jsonb().notNull(),
  updatedBy: uuid().references(() => superAdmins.id),
  updatedAt: tstz().notNull().defaultNow(),
});

/** Monthly scratch-restore drills (pgBackRest / restic). Append-only for the app role. */
export const backupDrDrills = pgTable(
  "backup_dr_drills",
  {
    id: uuid().primaryKey(),
    verifiedAt: tstz().notNull(),
    verifiedBy: uuid()
      .notNull()
      .references(() => superAdmins.id),
    restoreDurationSec: integer().notNull(),
    notes: text(),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("backup_dr_drills_at").on(t.verifiedAt.desc()),
    check("backup_dr_drills_duration_chk", sql`restore_duration_sec >= 0`),
  ],
);
