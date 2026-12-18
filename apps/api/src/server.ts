import { createDb } from "@crusherdesk/db";
import { Redis } from "ioredis";
import { buildApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import { loadEnv } from "./env.ts";
import { createJobs } from "./jobs.ts";
import { createLogger, logEvent } from "./logger.ts";

const env = loadEnv();
const log = createLogger({
  level: env.LOG_LEVEL,
  service: "api",
  appVersion: env.APP_VERSION,
  pretty: env.NODE_ENV === "development",
});

const { db, close: closeDb } = createDb({
  connectionString: env.DATABASE_URL,
  applicationName: "crusherdesk-api",
  onError: (error) =>
    logEvent(log, "error", "infra.error", { source: "db.pool", error_class: error.name, code: error.code }),
});
const redis = new Redis(env.VALKEY_URL, { maxRetriesPerRequest: 3, lazyConnect: false });
const auth = createAuth({
  db,
  baseURL: env.PUBLIC_API_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.CORS_ORIGINS,
  production: env.NODE_ENV === "production",
});

const diag = env.DIAG_DATABASE_URL
  ? createDb({
      connectionString: env.DIAG_DATABASE_URL,
      max: 4,
      applicationName: "crusherdesk-api-diag",
      onError: (error) =>
        logEvent(log, "error", "infra.error", {
          source: "db.diag",
          error_class: error.name,
          code: error.code,
        }),
    })
  : null;
const jobs = createJobs(redis);
const app = await buildApp({ env, log, db, redis, auth, jobs, diagDb: diag?.db ?? null });

let stopping = false;
async function shutdown(reason: string) {
  if (stopping) return;
  stopping = true;
  logEvent(log, "info", "infra.shutdown", { service: "api", reason });
  const force = setTimeout(() => process.exit(1), 10_000).unref();
  try {
    await app.close();
    await Promise.allSettled([closeDb(), diag?.close(), jobs.close(), redis.quit()]);
  } finally {
    clearTimeout(force);
    process.exit(0);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: env.HOST, port: env.PORT });
logEvent(log, "info", "infra.boot", { service: "api", app_version: env.APP_VERSION });
