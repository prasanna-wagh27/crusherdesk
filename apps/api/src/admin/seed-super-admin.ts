/**
 * Creates the first Outgrid super admin (role owner). Idempotent: an existing email is left
 * unchanged, so re-running is safe.
 *
 *   SUPER_ADMIN_INITIAL_PASSWORD='…' pnpm --filter @crusherdesk/api admin:seed-super-admin -- \
 *     --email ops@outgrid.in --name "Outgrid Ops" [--role owner]
 *
 * The password comes from the environment so it never lands in shell history. The TOTP secret is
 * printed once, as an otpauth:// URI to scan into an authenticator app; only its sealed form is
 * stored. Connects as app_user (DATABASE_URL), like the API.
 */
import { parseArgs } from "node:util";
import { createDb, type Db, schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { loadEnv } from "../env.ts";
import { newTotpSecret, otpauthUri, seal, sealKey } from "../super-admin/crypto.ts";

export const SeedInput = z.object({
  email: z.email().max(200),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(12, "super-admin passwords need at least 12 characters").max(128),
  role: z.enum(["owner", "onboarding", "support", "billing"]).default("owner"),
});

export type SeedResult = { created: false; id: string } | { created: true; id: string; otpauth: string };

export async function seedSuperAdmin(
  db: Db,
  totpKey: Buffer,
  raw: z.input<typeof SeedInput>,
): Promise<SeedResult> {
  const input = SeedInput.parse(raw);
  const [found] = await db
    .select({ id: schema.superAdmins.id })
    .from(schema.superAdmins)
    .where(sql`lower(${schema.superAdmins.email}) = lower(${input.email})`);
  if (found) return { created: false, id: found.id };
  const secret = newTotpSecret();
  const id = newId();
  await db.transaction(async (tx) => {
    await tx.insert(schema.superAdmins).values({
      id,
      email: input.email.toLowerCase(),
      name: input.name,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      totpSecretEnc: seal(totpKey, secret),
      totpEnabled: true,
    });
    await tx.insert(schema.superAdminAuditLog).values({
      id: newId(),
      superAdminId: id,
      action: "super_admin.seed",
      metadataJson: { role: input.role },
    });
  });
  return { created: true, id, otpauth: otpauthUri(input.email.toLowerCase(), secret) };
}

/**
 * Drizzle wraps the driver error: err.message is only "Failed query: ...", the real Postgres
 * error (code, message) is in err.cause. Print the whole chain, and hint on the common case.
 */
export function reportError(err: unknown): void {
  console.error(err instanceof Error ? err.message : err);
  let missingTables = false;
  for (let cause = err instanceof Error ? err.cause : undefined; cause; ) {
    console.error("caused by:", cause);
    if (cause instanceof Error) {
      const code = (cause as { code?: unknown }).code;
      if (code !== undefined) console.error(`  code: ${String(code)}`);
      console.error(`  message: ${cause.message}`);
      if (code === "42P01") missingTables = true;
      cause = cause.cause;
    } else break;
  }
  if (missingTables) {
    console.error("Tables not found - run database migrations against this DATABASE_URL first.");
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const { values } = parseArgs({
    args: argv[0] === "--" ? argv.slice(1) : argv,
    options: { email: { type: "string" }, name: { type: "string" }, role: { type: "string" } },
    strict: true,
  });
  const env = loadEnv();
  const { db, close } = createDb({
    connectionString: env.DATABASE_URL,
    max: 1,
    applicationName: "crusherdesk-admin",
  });
  try {
    const r = await seedSuperAdmin(db, sealKey(env.SUPER_ADMIN_SECRET ?? env.BETTER_AUTH_SECRET), {
      email: values.email ?? "",
      name: values.name ?? "",
      password: process.env.SUPER_ADMIN_INITIAL_PASSWORD ?? "",
      role: values.role as never,
    });
    if (r.created) {
      console.log(`super admin created: ${r.id}`);
      console.log("Scan this into an authenticator app now; it is not shown again:");
      console.log(r.otpauth);
    } else {
      console.log(`super admin already exists: ${r.id} (unchanged)`);
    }
  } catch (err) {
    reportError(err);
    process.exitCode = 1;
  } finally {
    await close();
  }
}
