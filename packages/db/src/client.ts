import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.ts";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  connectionString: string;
  max?: number;
  applicationName?: string;
}

export function createDb({
  connectionString,
  max = 10,
  applicationName = "crusherdesk",
}: CreateDbOptions): DbHandle {
  const pool = new pg.Pool({ connectionString, max, application_name: applicationName });
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { db, pool, close: () => pool.end() };
}

/**
 * Runs fn in one transaction scoped to a tenant (Tech Doc §4 "Tenancy").
 * app.account_id is set with is_local = true, so it ends with the transaction and a
 * pooled connection can never carry one tenant's id into another request. Row-level
 * security policies read it as the backstop behind every query's own account filter.
 */
export async function withTenant<T>(db: Db, accountId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.account_id', ${accountId}, true)`);
    return fn(tx);
  });
}
