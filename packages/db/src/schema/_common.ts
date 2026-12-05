import { bigint, integer, timestamp, uuid } from "drizzle-orm/pg-core";

/** timestamptz */
export const tstz = () => timestamp({ withTimezone: true });

/** Money in paise and quantities in milli-units (Tech Doc §4): bigint as JS number. */
export const big = () => bigint({ mode: "number" });

/**
 * STD columns (Tech Doc §5). server_seq is always overwritten by the stamp_row
 * trigger; the default only satisfies NOT NULL before the trigger runs.
 * version is bumped by the same trigger on every UPDATE.
 */
export const std = () => ({
  id: uuid().primaryKey(),
  accountId: uuid().notNull(),
  version: integer().notNull().default(1),
  serverSeq: big().notNull().default(0),
  createdBy: uuid(),
  createdAt: tstz().notNull().defaultNow(),
  updatedBy: uuid(),
  updatedAt: tstz().notNull().defaultNow(),
  deletedAt: tstz(),
  deletedBy: uuid(),
});
