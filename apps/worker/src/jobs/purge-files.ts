import { readdir, rm } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { type Db, schema, withTenant } from "@crusherdesk/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

export interface PurgeFilesData {
  account_id: string;
  storage_keys: string[];
  case_nos: string[];
}

const CASE_NO_RE = /^CD-\d{4,}$/;

const CODE_DIR_RE = /^[A-Z0-9]{3,6}$/;

/**
 * Removes a case's bundle: `<support>/<company_code>/<case_no>/` (console bundles) and the older
 * `<support>/<case_no>/` layout. The company is not on the outbox row, so each code folder is
 * tried; a missing folder is already gone.
 */
export async function removeCaseFolders(support: string, caseNo: string) {
  await rm(resolve(support, caseNo), { recursive: true, force: true });
  const entries = await readdir(support, { withFileTypes: true }).catch(() => []);
  for (const e of entries)
    if (e.isDirectory() && CODE_DIR_RE.test(e.name))
      await rm(resolve(support, e.name, caseNo), { recursive: true, force: true });
}

/** A path under `root`, or null when the key tries to leave it (no `..`, no absolute paths). */
export function insideRoot(root: string, key: string): string | null {
  const base = resolve(root);
  const full = resolve(base, key);
  return full.startsWith(base + sep) ? full : null;
}

/**
 * After a purge commits (§19 step 6): delete the stored files of the purged records and the
 * /srv/support/<case_no>/ folders of cases that touched them, then mark those cases
 * bundle_deleted_at. Safe to run again: missing files are fine, so BullMQ may retry until it is done.
 */
export async function purgeFiles(db: Db, roots: { files: string; support: string }, data: PurgeFilesData) {
  for (const key of data.storage_keys) {
    const path = insideRoot(roots.files, key);
    if (path === null) throw new Error("storage_key_outside_root");
    await rm(path, { force: true });
  }
  const cases = data.case_nos.filter((c) => CASE_NO_RE.test(c));
  for (const c of cases) await removeCaseFolders(roots.support, c);
  if (cases.length > 0) {
    await withTenant(db, data.account_id, (tx) =>
      tx
        .update(schema.supportCases)
        .set({ bundleDeletedAt: new Date() })
        .where(
          and(eq(schema.supportCases.accountId, data.account_id), inArray(schema.supportCases.caseNo, cases)),
        ),
    );
  }
  return { files: data.storage_keys.length, cases: cases.length };
}

/** A class or code only (ENOENT, EACCES, storage_key_outside_root), never a path or a value. */
const errorClass = (err: unknown) => {
  const e = err as NodeJS.ErrnoException;
  return e?.code ?? (e?.message && /^[a-z_]+$/.test(e.message) ? e.message : e?.name) ?? "Error";
};

export interface DrainResult {
  done: number;
  failed: number;
}

/**
 * Drains the purge_cleanup outbox that purge_records() fills inside the purge transaction: removes
 * each stored file or support folder, then sets done_at (and bundle_deleted_at on the case). Runs
 * on worker start, every 15 minutes and when the API nudges it, so clean-up survives a Valkey
 * outage or a restart. Idempotent: a missing file is already removed; a failure only bumps
 * attempts and is tried again on the next drain.
 */
export async function drainPurgeCleanup(
  db: Db,
  roots: { files: string; support: string },
  limit = 500,
): Promise<DrainResult> {
  const out: DrainResult = { done: 0, failed: 0 };
  const accounts = await db.execute<{ id: string }>(sql`select purge_cleanup_account_ids() as id`);
  const pc = schema.purgeCleanup;
  for (const { id: accountId } of accounts.rows) {
    const rows = await withTenant(db, accountId, (tx) =>
      tx
        .select()
        .from(pc)
        .where(and(eq(pc.accountId, accountId), isNull(pc.doneAt)))
        .orderBy(asc(pc.createdAt), asc(pc.id))
        .limit(limit),
    );
    for (const row of rows) {
      try {
        if (row.kind === "file") {
          const path = insideRoot(roots.files, row.target);
          if (path === null) throw new Error("storage_key_outside_root");
          await rm(path, { force: true });
        } else if (row.kind === "support_case" && CASE_NO_RE.test(row.target)) {
          await removeCaseFolders(roots.support, row.target);
        } else {
          throw new Error("unknown_cleanup_target");
        }
        await withTenant(db, accountId, async (tx) => {
          await tx
            .update(pc)
            .set({ doneAt: new Date() })
            .where(and(eq(pc.accountId, accountId), eq(pc.id, row.id)));
          if (row.kind === "support_case")
            await tx
              .update(schema.supportCases)
              .set({ bundleDeletedAt: new Date() })
              .where(
                and(eq(schema.supportCases.accountId, accountId), eq(schema.supportCases.caseNo, row.target)),
              );
        });
        out.done++;
      } catch (err) {
        out.failed++;
        await withTenant(db, accountId, (tx) =>
          tx
            .update(pc)
            .set({ attempts: sql`${pc.attempts} + 1`, lastError: errorClass(err) })
            .where(and(eq(pc.accountId, accountId), eq(pc.id, row.id))),
        );
      }
    }
  }
  return out;
}
