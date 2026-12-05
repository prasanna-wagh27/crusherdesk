import type { Db } from "@crusherdesk/db";
import { sql } from "drizzle-orm";

/**
 * diag-retention (Tech Doc §26.4), step 1: create the next 2 days of UNLOGGED diag_logs
 * partitions plus any missing one for today and yesterday (also after a crash or restore).
 * Steps 2–6 (summaries + drop after 14 days, 90-day summary cleanup, case-hold expiry,
 * account-closure wipe) are built with the diagnostics feature.
 */
export async function ensureDiagPartitions(db: Db): Promise<number> {
  const result = await db.execute<{ created: number }>(sql`select diag_ensure_partitions(2) as created`);
  return Number(result.rows[0]?.created ?? 0);
}
