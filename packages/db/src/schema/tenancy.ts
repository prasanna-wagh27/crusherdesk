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
} from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { planCode, roleCode } from "./enums.ts";

// Tech Doc §5: accounts, plants, users, devices, settings

export const accounts = pgTable("accounts", {
  id: uuid().primaryKey(),
  name: text().notNull(),
  ownerUserId: uuid().notNull(),
  plan: planCode().notNull(),
  maxPlants: smallint().notNull(), // 1 or 3
  renewsOn: date({ mode: "string" }), // tracked manually in Phase 1
  status: text().notNull().default("active"), // trial | active | grace | read_only | closed (Phase 1.5 enforces)
  dealerId: uuid(),
  defaultLanguage: text().notNull().default("mr"),
  createdAt: tstz().notNull().defaultNow(),
});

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
