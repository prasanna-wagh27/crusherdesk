import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, schema, withTenantWrite } from "@crusherdesk/db";
import { createTestDatabase } from "@crusherdesk/db/testing";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import { createAccount } from "../../api/src/admin/create-account.ts";
import { seedSuperAdmin } from "../../api/src/admin/seed-super-admin.ts";
import { createAuth } from "../../api/src/auth.ts";
import { sealKey, totpAt, totpStep } from "../../api/src/super-admin/crypto.ts";

const WEB = "http://127.0.0.1:5182";
const API = "http://127.0.0.1:3102";
export const PASSWORD = "Outgrid-e2e-password-1";
export const OWNER_EMAIL = "owner@outgrid.test";
export const SUPPORT_EMAIL = "support.engineer@outgrid.test";
export const CASE_NO = "CD-10001";
export const SEED_COMPANY = "Seed Stone Works";

const used = new Set<number>();

/**
 * A TOTP code for a time step that was not used yet. The API accepts the previous, current and next
 * step and burns each once (replay guard), so one admin can use three codes per 90 s window;
 * after that the helper waits for the next step.
 */
export async function freshCode(secret: string): Promise<string> {
  for (let attempt = 0; attempt < 120; attempt++) {
    const now = totpStep();
    for (const step of [now, now - 1, now + 1]) {
      if (used.has(step)) continue;
      used.add(step);
      return totpAt(secret, step);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("no unused TOTP step available");
}

async function waitFor(url: string, process: ChildProcess) {
  for (let attempt = 0; attempt < 250; attempt++) {
    if (process.exitCode !== null || process.signalCode !== null)
      throw new Error(`Service exited before ${url}`);
    if (
      await fetch(url)
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const secretOf = (otpauth: string) => new URL(otpauth).searchParams.get("secret") as string;

export default async function localStack() {
  const valkey = process.env.TEST_ADMIN_VALKEY_URL ?? process.env.TEST_WEB_VALKEY_URL;
  if (!valkey)
    throw new Error("Set TEST_WEB_VALKEY_URL (or TEST_ADMIN_VALKEY_URL) to a dedicated Valkey database");
  for (const url of [WEB, API]) {
    if (
      await fetch(url)
        .then(() => true)
        .catch(() => false)
    )
      throw new Error(`E2E port already in use at ${url}`);
  }
  const db = await createTestDatabase();
  const directory = await mkdtemp(join(tmpdir(), "crusherdesk-admin-"));
  const children: ChildProcess[] = [];
  async function cleanup() {
    await Promise.all(
      children.map(
        (p) =>
          new Promise<void>((resolve) => {
            if (p.exitCode !== null || p.signalCode !== null) {
              resolve();
              return;
            }
            const force = setTimeout(() => p.kill("SIGKILL"), 6000);
            p.once("exit", () => {
              clearTimeout(force);
              resolve();
            });
            p.kill("SIGTERM");
          }),
      ),
    );
    await db.drop();
    await rm(directory, { force: true, recursive: true });
  }
  const start = (path: string, variables: Record<string, string>, ...args: string[]) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(path, import.meta.url)), ...args], {
      env: { ...process.env, ...variables },
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: "inherit",
    });
    children.push(child);
    return child;
  };
  const secret = randomBytes(32).toString("hex");
  const env = {
    NODE_ENV: "test",
    DATABASE_URL: db.appUrl,
    DIAG_DATABASE_URL: db.diagUrl,
    VALKEY_URL: valkey,
    PUBLIC_API_URL: WEB,
    CORS_ORIGINS: WEB,
    BETTER_AUTH_SECRET: secret,
    FILES_ROOT: join(directory, "files"),
    SUPPORT_ROOT: join(directory, "support"),
    PORT: "3102",
    HOST: "127.0.0.1",
    LOG_LEVEL: "warn",
    RATE_LIMIT_PER_MIN: "1000",
  };
  try {
    const handle = createDb({ connectionString: db.appUrl });
    try {
      const totpKey = sealKey(secret);
      for (const [name, email, role, key] of [
        ["Asha Owner", OWNER_EMAIL, "owner", "ADMIN_E2E_OWNER_TOTP"],
        ["Ravi Support", SUPPORT_EMAIL, "support", "ADMIN_E2E_SUPPORT_TOTP"],
      ] as const) {
        const r = await seedSuperAdmin(handle.db, totpKey, { email, name, password: PASSWORD, role });
        if (!r.created) throw new Error("seed super admin");
        process.env[key] = secretOf(r.otpauth);
      }
      // A live company with an open support case from its cabin, to triage in the console.
      const auth = createAuth({
        db: handle.db,
        baseURL: WEB,
        secret,
        trustedOrigins: [WEB],
        production: false,
      });
      const seeded = await createAccount(
        { db: handle.db, auth },
        {
          accountName: SEED_COMPANY,
          language: "en",
          ownerName: "Seed Owner",
          ownerPhone: "+919810200001",
          ownerPassword: "Seed-owner-password-1",
          plantName: "Chakan",
          plantCode: "CK",
          plan: "single_plant",
          status: "active",
        },
      );
      await withTenantWrite(handle.db, seeded.accountId, async (tx) => {
        // Renews in five days: shows up in the overview's renewal alerts.
        await tx
          .update(schema.accounts)
          .set({ renewsOn: addDays(businessDateIST(new Date()), 5) })
          .where(eq(schema.accounts.id, seeded.accountId));
        await tx.insert(schema.supportCases).values({
          id: newId(),
          caseNo: CASE_NO,
          accountId: seeded.accountId,
          category: "print",
          note: "Challan print stops halfway",
          severity: "blocking",
          status: "open",
        });
      });
    } finally {
      await handle.close();
    }
    const api = start("../../api/src/server.ts", env);
    await waitFor(`${API}/readyz`, api);
    const web = start(
      "../node_modules/vite/bin/vite.js",
      { API_PROXY: API, NODE_ENV: "development" },
      "--host",
      "127.0.0.1",
      "--port",
      "5182",
      "--strictPort",
    );
    await waitFor(WEB, web);
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
