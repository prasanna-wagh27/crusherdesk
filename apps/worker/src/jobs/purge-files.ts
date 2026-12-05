import { rm } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { type Db, schema, withTenant } from "@crusherdesk/db";
import { and, eq, inArray } from "drizzle-orm";

export interface PurgeFilesData {
  account_id: string;
  storage_keys: string[];
  case_nos: string[];
}

const CASE_NO_RE = /^CD-\d{4,}$/;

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
  for (const c of cases) await rm(resolve(roots.support, c), { recursive: true, force: true });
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
