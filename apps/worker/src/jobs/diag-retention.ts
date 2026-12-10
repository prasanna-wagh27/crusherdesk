import type { Db } from "@crusherdesk/db";
import { sql } from "drizzle-orm";
import { purgeFiles } from "./purge-files.ts";

/** One global constant, no per-account setting (docs/spec/logging-security.md "Retention"). */
export const DIAG_KEEP_DAYS = 14;
export const SUMMARY_KEEP_DAYS = 90;

/**
 * diag-retention step 1: create the next 2 days of UNLOGGED diag_logs partitions plus any
 * missing one for today and yesterday (also after a crash or restore).
 */
export async function ensureDiagPartitions(db: Db): Promise<number> {
  const result = await db.execute<{ created: number }>(sql`select diag_ensure_partitions(2) as created`);
  return Number(result.rows[0]?.created ?? 0);
}

export interface DiagRetentionResult {
  created: number;
  dropped: number;
  summarized: number;
  prunedSummaries: number;
  expiredCases: number;
  expiredBundles: number;
}

/**
 * The nightly diagnostics retention (Tech Doc §26.4), in the order the spec lists it:
 * 1. partitions for today, tomorrow and the day after;
 * 2. every partition older than 14 IST days is summarized (warn and error lines: counts and ids)
 *    and dropped, in one transaction inside the database;
 * 3. summaries older than 90 days go;
 * 4. closed cases past their hold lose their frozen log lines, then their /srv/support folder,
 *    and only then are marked `bundle_deleted_at` (a failed delete is retried next night).
 * Console bundles live 24 h (`bundle_expires_at`, also set to now when a case closes): their
 * folders go the same way, so a bundle never outlives its day.
 * Step 5 (account-closure wipe) waits for the account-closure feature.
 */
export async function runDiagRetention(
  db: Db,
  roots: { files: string; support: string },
): Promise<DiagRetentionResult> {
  const created = await ensureDiagPartitions(db);
  const ret = await db.execute<{ dropped: number; summarized: number }>(
    sql`select * from diag_retention_run(${DIAG_KEEP_DAYS})`,
  );
  const pruned = await db.execute<{ n: number }>(sql`select diag_prune_summaries(${SUMMARY_KEEP_DAYS}) as n`);
  const cases = await db.execute<{ account_id: string; case_no: string }>(
    sql`select account_id, case_no from support_expire_cases()`,
  );
  const byAccount = Map.groupBy(cases.rows, (c) => c.account_id);
  for (const [accountId, list] of byAccount)
    await purgeFiles(db, roots, {
      account_id: accountId,
      storage_keys: [],
      case_nos: list.map((c) => c.case_no),
    });
  const stale = await db.execute<{ account_id: string; case_no: string }>(
    sql`select account_id, case_no from support_expired_bundles()`,
  );
  for (const [accountId, list] of Map.groupBy(stale.rows, (c) => c.account_id))
    await purgeFiles(db, roots, {
      account_id: accountId,
      storage_keys: [],
      case_nos: list.map((c) => c.case_no),
    });
  return {
    expiredBundles: stale.rows.length,
    created,
    dropped: Number(ret.rows[0]?.dropped ?? 0),
    summarized: Number(ret.rows[0]?.summarized ?? 0),
    prunedSummaries: Number(pruned.rows[0]?.n ?? 0),
    expiredCases: cases.rows.length,
  };
}
