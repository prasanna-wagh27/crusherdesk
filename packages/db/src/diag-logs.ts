import { sql } from "drizzle-orm";
import { bigint, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Query-side definition of diag_logs (Tech Doc §26.4). The table is created by the
 * SQL migration as a range-partitioned parent with UNLOGGED day partitions, which
 * drizzle-kit cannot express, so this file is deliberately outside drizzle.config's schema.
 */
export const diagLogs = pgTable("diag_logs", {
  id: bigint({ mode: "number" }).notNull().default(sql`nextval('diag_logs_id_seq')`),
  receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  deviceAt: timestamp({ withTimezone: true }),
  clockOffsetMs: integer(),
  accountId: uuid().notNull(),
  plantId: uuid(),
  userId: uuid(),
  deviceId: uuid(),
  deviceSeq: bigint({ mode: "number" }),
  src: text().notNull(),
  lvl: text().notNull(),
  evt: text().notNull(),
  traceId: uuid(),
  sessionId: uuid(),
  opId: uuid(),
  entity: text(),
  entityIds: uuid().array().notNull(),
  appVersion: text(),
  data: jsonb().notNull(),
});
