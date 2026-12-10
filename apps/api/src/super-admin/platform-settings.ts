import { type Db, schema, type Tx } from "@crusherdesk/db";
import { inArray } from "drizzle-orm";
import { z } from "zod";

// platform_settings holds the APK version policy: `{ "version": "1.4.0" }` per key. The policy
// is advisory: old APKs show a non-blocking, post-sync update prompt (/v1/me exposes it).

export const RECOMMENDED_KEY = "recommended_apk_version";
export const MIN_SUPPORTED_KEY = "min_supported_apk_version";

export const ApkVersion = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);

export interface VersionPolicy {
  recommended: string | null;
  minSupported: string | null;
  updatedAt: string | null;
}

/** "1.4.2" or "1.4.2 (build 7)" as [1, 4, 2]; anything else is not comparable. */
export function parseVersion(v: string | null | undefined): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export async function readVersionPolicy(db: Db | Tx): Promise<VersionPolicy> {
  const rows = await db
    .select()
    .from(schema.platformSettings)
    .where(inArray(schema.platformSettings.key, [RECOMMENDED_KEY, MIN_SUPPORTED_KEY]));
  const get = (key: string) => rows.find((r) => r.key === key);
  const version = (key: string) => (get(key)?.valueJson as { version?: string } | undefined)?.version ?? null;
  const stamps = rows.map((r) => r.updatedAt.getTime());
  return {
    recommended: version(RECOMMENDED_KEY),
    minSupported: version(MIN_SUPPORTED_KEY),
    updatedAt: stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
  };
}

export async function writeSetting(tx: Tx, key: string, version: string | null, adminId: string) {
  const row = { valueJson: { version }, updatedBy: adminId, updatedAt: new Date() };
  await tx
    .insert(schema.platformSettings)
    .values({ key, ...row })
    .onConflictDoUpdate({ target: schema.platformSettings.key, set: row });
}
