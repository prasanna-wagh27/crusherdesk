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
  /** An idle connection dropped by Postgres (restart, network blip). The pool replaces it. */
  onError?: (error: Error & { code?: string }) => void;
}

/** A request waits this long for a free pooled connection, then fails instead of hanging. */
const CONNECT_TIMEOUT_MS = 10_000;

export function createDb({
  connectionString,
  max = 10,
  applicationName = "crusherdesk",
  onError,
}: CreateDbOptions): DbHandle {
  const pool = new pg.Pool({
    connectionString,
    max,
    application_name: applicationName,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  // Without a listener, pg's "error" event on an idle client crashes the whole process.
  pool.on("error", (error) => onError?.(error));
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { db, pool, close: () => pool.end() };
}

/**
 * Runs fn in one transaction scoped to a tenant (Tech Doc §4 "Tenancy").
 * app.account_id is set with is_local = true, so it ends with the transaction and a
 * pooled connection can never carry one tenant's id into another request. Row-level
 * security policies read it as the backstop behind every query's own account filter.
 */
export async function withTenant<T>(
  db: Db,
  accountId: string,
  fn: (tx: Tx) => Promise<T>,
  config?: Parameters<Db["transaction"]>[1],
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.account_id', ${accountId}, true)`);
    return fn(tx);
  }, config);
}

/** Takes the account's sync lock (docs/spec/sync-numbering.md); held until the transaction ends. */
export async function lockAccount(tx: Tx, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId}::text, 0))`);
}

/**
 * Limits for one write transaction. All of an account's writes queue on its lock and every waiter holds
 * a pooled connection, so one long write (a big import, a large invoice) must not stall the pool for
 * every company: a wait or statement past these limits fails and the caller can retry.
 */
const WRITE_LOCK_TIMEOUT = "20s";
const WRITE_STATEMENT_TIMEOUT = "60s";

/**
 * Every write transaction starts here: tenant scope + the account advisory lock first, so
 * server_seq follows commit order even before the stamp_row trigger (the backstop) runs.
 */
export async function withTenantWrite<T>(db: Db, accountId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withTenant(db, accountId, async (tx) => {
    await tx.execute(
      sql`select set_config('lock_timeout', ${WRITE_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${WRITE_STATEMENT_TIMEOUT}, true)`,
    );
    await lockAccount(tx, accountId);
    return fn(tx);
  });
}
