import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { dealers } from "./admin.ts";
import { planCode, roleCode } from "./enums.ts";

// Tech Doc §5: accounts, plants, users, devices, settings

export const accounts = pgTable(
  "accounts",
  {
    id: uuid().primaryKey(),
    name: text().notNull(),
    /** Null until the Company Admin is created (onboarding step 3). */
    ownerUserId: uuid(),
    plan: planCode().notNull(), // limits used by Phase 1 code; plan_code is the commercial plan
    maxPlants: smallint().notNull(), // 1 or 3
    renewsOn: date({ mode: "string" }), // renewal date
    status: text().notNull().default("active"), // trial | active | grace | read_only | suspended | closed
    dealerId: uuid().references(() => dealers.id),
    defaultLanguage: text().notNull().default("mr"),
    createdAt: tstz().notNull().defaultNow(),
    /** 3–6 uppercase letters or digits; login disambiguation, exports, support paths. */
    companyCode: varchar({ length: 6 }).notNull(),
    onboardingStage: text().notNull().default("company_created"),
    planCode: text().notNull().default("starter"), // starter | growth | multi_plant
    trialEndsAt: date({ mode: "string" }),
    maxDevices: smallint(), // null = no limit
    internalNotes: text(),
    contactPhone: text(),
    contactEmail: text(),
    city: text(),
  },
  (t) => [
    uniqueIndex("accounts_company_code").on(sql`lower(${t.companyCode})`),
    check(
      "accounts_company_code_chk",
      sql`company_code ~ '^[A-Z0-9]{3,6}$' and company_code not in ('ADMIN','OUTGRD','SYS','TEST')`,
    ),
    check(
      "accounts_onboarding_stage_chk",
      sql`onboarding_stage in ('company_created','plants_added','team_created','masters_imported','live')`,
    ),
    check("accounts_plan_code_chk", sql`plan_code in ('starter','growth','multi_plant')`),
    check("accounts_status_chk", sql`status in ('trial','active','grace','read_only','suspended','closed')`),
  ],
);

export const plants = pgTable(
  "plants",
  {
    ...std(),
    name: text().notNull(),
    code: text().notNull(), // used in challan and invoice numbers
    address: text(),
    gstin: text(),
    stateCode: char({ length: 2 }).notNull().default("27"),
    mode: text().notNull().default("weighbridge"), // weighbridge | brass_only
  },
  (t) => [
    check("plants_code_chk", sql`code ~ '^[A-Z0-9]{1,3}$'`),
    uniqueIndex("plants_code").on(t.accountId, t.code).where(sql`deleted_at is null`),
    index("plants_seq").on(t.accountId, t.serverSeq),
  ],
);

/** Our user profile; Better Auth owns credentials in auth_* tables. */
export const users = pgTable("users", {
  id: uuid().primaryKey(),
  authUserId: text().notNull().unique(),
  name: text().notNull(),
  phone: text(),
  email: text(),
  language: text().notNull().default("mr"),
  /** Set by Outgrid when it hands out a password; cleared when the user changes it. */
  mustChangePassword: boolean().notNull().default(false),
  createdAt: tstz().notNull().defaultNow(),
});

/** Never soft-deleted; use active = false. */
export const memberships = pgTable(
  "memberships",
  {
    ...std(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    role: roleCode().notNull(),
    plantIds: uuid().array().notNull(),
    hideMoney: boolean().notNull().default(false),
    historyDays: smallint(), // null = unlimited; default 2 for operators
    permissions: jsonb().notNull().default({}),
    active: boolean().notNull().default(true),
  },
  (t) => [
    unique("memberships_account_user").on(t.accountId, t.userId),
    index("memberships_seq").on(t.accountId, t.serverSeq),
  ],
);

export const devices = pgTable(
  "devices",
  {
    ...std(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    code: char({ length: 3 }), // base36 '000'-'ZZZ'; only mobile/desktop get one; null for web
    platform: text().notNull(), // android | ios | desktop | web
    appVersion: text(),
    lastSyncAt: tstz(),
    lastSeenAt: tstz(),
    revokedAt: tstz(),
  },
  (t) => [
    unique("devices_account_code").on(t.accountId, t.code), // full unique: codes are never reused
    // WEB and SRV are server challan series codes and must never be issued to a device
    check("devices_code_chk", sql`code is null or (code ~ '^[0-9A-Z]{3}$' and code not in ('WEB','SRV'))`),
    index("devices_seq").on(t.accountId, t.serverSeq),
  ],
);

export const plantSettings = pgTable(
  "plant_settings",
  {
    plantId: uuid()
      .primaryKey()
      .references(() => plants.id),
    accountId: uuid().notNull(),
    defaultUnit: text().notNull().default("brass"),
    gstEnabled: boolean().notNull().default(false),
    defaultGstBp: integer().notNull().default(500),
    royaltyMode: text().notNull().default("off"), // per_trip | bulk | off
    royaltyAsBillLine: boolean().notNull().default(false),
    photoRequired: jsonb().notNull().default({}),
    signedSlipTracking: boolean().notNull().default(false),
    rejectedLoadTracking: boolean().notNull().default(false),
    boulderIntake: boolean().notNull().default(false),
    boulderSlipPrint: boolean().notNull().default(false), // numbered boulder inward slip (migration 0012)
    boulderTonsPerBrassMilli: integer().notNull().default(4500), // boulder typed in brass -> tons (migration 0015)
    oversell: text().notNull().default("warn"), // warn | block
    dayCloseRoles: roleCode().array().notNull().default(sql`'{owner,partner,accountant}'::role_code[]`),
    challanLang: text().notNull().default("mr"),
    paper: text().notNull().default("80mm"), // 80mm | 58mm | a4
    copies: smallint().notNull().default(1),
    printAmounts: boolean().notNull().default(false), // ignored on Hide Money devices
    lowRoyaltyAlertMilli: bigint({ mode: "number" }),
    version: integer().notNull().default(1),
    serverSeq: big().notNull().default(0),
    updatedBy: uuid(),
    updatedAt: tstz().notNull().defaultNow(),
  },
  (t) => [index("plant_settings_seq").on(t.accountId, t.serverSeq)],
);
