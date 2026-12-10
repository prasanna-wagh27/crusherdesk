/**
 * pnpm --filter @crusherdesk/api admin:create-account -- \
 *   --account-name "Shree Stone Crusher" [--company-code SHREE] --plan single_plant --status trial \
 *   --owner-name "Owner Name" --owner-phone +919800000000 [--owner-email a@b.c] \
 *   --plant-name "Main Plant" --plant-code A1 [--plant-mode brass_only] [--language mr]
 *
 * The owner's first password comes from OWNER_INITIAL_PASSWORD so it never lands in
 * shell history. Connects as app_user (DATABASE_URL), like the API.
 */
import { parseArgs } from "node:util";
import { createDb } from "@crusherdesk/db";
import { createAccount } from "../admin/create-account.ts";
import { createAuth } from "../auth.ts";
import { loadEnv } from "../env.ts";
import { createLogger, logEvent } from "../logger.ts";

// `pnpm run x -- --flag` passes the "--" through; drop it.
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === "--" ? argv.slice(1) : argv,
  options: {
    "account-name": { type: "string" },
    "company-code": { type: "string" },
    plan: { type: "string" },
    status: { type: "string" },
    language: { type: "string" },
    "owner-name": { type: "string" },
    "owner-phone": { type: "string" },
    "owner-email": { type: "string" },
    "plant-name": { type: "string" },
    "plant-code": { type: "string" },
    "plant-state": { type: "string" },
    "plant-address": { type: "string" },
    "plant-gstin": { type: "string" },
    "plant-mode": { type: "string" },
  },
  strict: true,
});

const env = loadEnv();
const log = createLogger({ level: "info", service: "admin", appVersion: env.APP_VERSION });
const { db, close } = createDb({
  connectionString: env.DATABASE_URL,
  max: 2,
  applicationName: "crusherdesk-admin",
});
const auth = createAuth({
  db,
  baseURL: env.PUBLIC_API_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.CORS_ORIGINS,
  production: env.NODE_ENV === "production",
});

try {
  const created = await createAccount(
    { db, auth },
    {
      accountName: values["account-name"] ?? "",
      companyCode: values["company-code"],
      plan: values.plan as never,
      status: values.status as never,
      language: values.language as never,
      ownerName: values["owner-name"] ?? "",
      ownerPhone: values["owner-phone"] ?? "",
      ownerEmail: values["owner-email"],
      ownerPassword: process.env.OWNER_INITIAL_PASSWORD ?? "",
      plantName: values["plant-name"] ?? "",
      plantCode: values["plant-code"] ?? "",
      plantAddress: values["plant-address"],
      plantGstin: values["plant-gstin"],
      plantStateCode: values["plant-state"],
      plantMode: values["plant-mode"] as never,
    },
  );
  logEvent(
    log,
    "info",
    "admin.script",
    { script: "create-account", result: "ok" },
    { account_id: created.accountId },
  );
  console.log(JSON.stringify(created, null, 2));
} catch (err) {
  logEvent(log, "error", "admin.script", { script: "create-account", result: "failed" });
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await close();
}
