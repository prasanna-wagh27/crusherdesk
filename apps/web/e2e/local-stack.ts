import { type ChildProcess, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, schema, withTenantWrite } from "@crusherdesk/db";
import { createTestDatabase } from "@crusherdesk/db/testing";
import { newId } from "@crusherdesk/shared";
import { createAccount } from "../../api/src/admin/create-account.ts";
import { createAuth, placeholderEmailForPhone } from "../../api/src/auth.ts";

const WEB = "http://127.0.0.1:5181";
const API = "http://127.0.0.1:3101";
export const PASSWORD = "Browser-test-password";
export const PHONES = {
  operations: "+919810100001",
  closing: "+919810100002",
  hidden: "+919810100003",
  enrollment: "+919810100004",
  purge: "+919810100005",
};

export function codeAt(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase().replace(/=+$/, "")]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", key).update(counter).digest();
  const index = digest[19]! & 15;
  return String((digest.readUInt32BE(index) & 0x7fffffff) % 1_000_000).padStart(6, "0");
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

export default async function localStack() {
  const valkey = process.env.TEST_WEB_VALKEY_URL;
  if (!valkey) throw new Error("Set TEST_WEB_VALKEY_URL to a dedicated local Valkey database");
  for (const url of [WEB, API]) {
    if (
      await fetch(url)
        .then(() => true)
        .catch(() => false)
    )
      throw new Error(`E2E port already in use at ${url}`);
  }
  const db = await createTestDatabase();
  const directory = await mkdtemp(join(tmpdir(), "crusherdesk-web-"));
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
    PORT: "3101",
    HOST: "127.0.0.1",
    LOG_LEVEL: "warn",
    SYNC_PUSH_PER_SEC: "100",
    RATE_LIMIT_PER_MIN: "1000",
  };
  try {
    const handle = createDb({ connectionString: db.appUrl });
    try {
      const auth = createAuth({
        db: handle.db,
        baseURL: WEB,
        secret,
        trustedOrigins: [WEB],
        production: false,
      });
      for (const [name, phone] of [
        ["Operations", PHONES.operations],
        ["Closing", PHONES.closing],
        ["Purge", PHONES.purge],
        ["Enrollment", PHONES.enrollment],
      ] as const) {
        const account = await createAccount(
          { db: handle.db, auth },
          {
            accountName: name,
            language: "en",
            ownerName: name,
            ownerPhone: phone,
            ownerPassword: PASSWORD,
            plantName: "Chakan",
            plantCode: "CK",
            plan: "single_plant",
            status: "active",
          },
        );
        if (phone === PHONES.closing || phone === PHONES.purge) {
          const session = await auth.api.signInPhoneNumber({
            body: { phoneNumber: phone, password: PASSWORD },
            returnHeaders: true,
          });
          const authorization = new Headers({
            authorization: `Bearer ${session.headers.get("set-auth-token")}`,
          });
          const enrolled = await auth.api.enableTwoFactor({
            body: { password: PASSWORD },
            headers: authorization,
          });
          if (enrolled.method !== "totp") throw new Error("Expected TOTP enrollment");
          const totp = new URL(enrolled.totpURI).searchParams.get("secret")!;
          await auth.api.verifyTOTP({ body: { code: codeAt(totp) }, headers: authorization });
          process.env[phone === PHONES.closing ? "WEB_E2E_CLOSING_TOTP" : "WEB_E2E_PURGE_TOTP"] = totp;
        }
        const accountId = account.accountId;
        await withTenantWrite(handle.db, accountId, async (tx) => {
          await tx.insert(schema.parties).values([
            { id: newId(), accountId, name: "Patil Builders", type: "customer" },
            { id: newId(), accountId, name: "Shinde Infra", type: "customer" },
          ]);
          await tx
            .insert(schema.vehicles)
            .values({ id: newId(), accountId, regNo: "MH12AB1234", tareKg: 3000, ownerType: "hired" });
          await tx.insert(schema.materials).values({
            id: newId(),
            accountId,
            nameMr: "खडी",
            nameEn: "Aggregate",
            tonsPerBrassMilli: 3500,
            defaultRatePaise: 100_000,
          });
          if (phone === PHONES.operations) {
            const context = await auth.$context;
            const user = await context.internalAdapter.createUser(
              { name: "Cabin", email: placeholderEmailForPhone(PHONES.hidden) },
              { method: "admin" },
            );
            await context.internalAdapter.updateUser(user.id, { phoneNumber: PHONES.hidden });
            await context.internalAdapter.linkAccount({
              userId: user.id,
              providerId: "credential",
              accountId: user.id,
              password: await context.password.hash(PASSWORD),
            });
            const id = newId();
            await tx
              .insert(schema.users)
              .values({ id, authUserId: user.id, name: "Cabin", phone: PHONES.hidden, language: "en" });
            await tx.insert(schema.memberships).values({
              id: newId(),
              accountId,
              userId: id,
              role: "operator",
              plantIds: [account.plantId],
              hideMoney: true,
            });
          }
        });
      }
    } finally {
      await handle.close();
    }
    const api = start("../../api/src/server.ts", env);
    await waitFor(`${API}/readyz`, api);
    start("../../worker/src/worker.ts", env);
    const web = start(
      "../node_modules/vite/bin/vite.js",
      { API_PROXY: API, NODE_ENV: "development" },
      "--host",
      "127.0.0.1",
      "--port",
      "5181",
      "--strictPort",
    );
    await waitFor(WEB, web);
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
