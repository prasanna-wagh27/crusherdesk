import type { Db } from "@crusherdesk/db";
import { AppError, Language, newId } from "@crusherdesk/shared";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import Fastify, { LogController } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import type { Logger } from "pino";
import { z } from "zod";
import type { Auth } from "./auth.ts";
import type { ApiEnv } from "./env.ts";
import { type Jobs, noJobs } from "./jobs.ts";
import { changeLanguage, getMe } from "./member.ts";
import { createMiniMothOtp } from "./otp/minimoth.ts";
import { otpRoutes } from "./otp/routes.ts";
import { createWhatsAppOtp, type OtpProvider } from "./otp/whatsapp-cloud.ts";
import { authRoutes } from "./plugins/auth-routes.ts";
import { billingRoutes } from "./plugins/billing-routes.ts";
import { binRoutes } from "./plugins/bin-routes.ts";
import { boulderRoutes } from "./plugins/boulder-routes.ts";
import { cashRoutes } from "./plugins/cash-routes.ts";
import { diagRoutes } from "./plugins/diag-routes.ts";
import { errorHandling } from "./plugins/errors.ts";
import { fileRoutes } from "./plugins/file-routes.ts";
import { fuelRoutes } from "./plugins/fuel-routes.ts";
import { healthRoutes } from "./plugins/health.ts";
import { importRoutes } from "./plugins/import-routes.ts";
import { mastersRoutes } from "./plugins/masters-routes.ts";
import { memberRoutes } from "./plugins/member-routes.ts";
import { ocrRoutes } from "./plugins/ocr-routes.ts";
import { pdfRoutes } from "./plugins/pdf-routes.ts";
import { reportRoutes } from "./plugins/report-routes.ts";
import { requestContext } from "./plugins/request-context.ts";
import { syncRoutes } from "./plugins/sync-routes.ts";
import { tripRoutes } from "./plugins/trip-routes.ts";
import { sealKey } from "./super-admin/crypto.ts";
import { superAdminRoutes } from "./super-admin/routes.ts";

export interface AppDeps {
  env: ApiEnv;
  log: Logger;
  db: Db;
  redis: Redis;
  auth: Auth;
  /** Hand-off to the worker (purge-files, exports); omitted = jobs are dropped. */
  jobs?: Jobs;
  /** diag_writer connection; without it /v1/diag/batch answers 500 `diag_not_configured`. */
  diagDb?: Db | null;
  /** Meta Cloud API client for the OTP rail; tests inject a fake, production uses fetch. */
  whatsappFetch?: typeof fetch;
  minimothFetch?: typeof fetch;
}

const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function buildApp(deps: AppDeps) {
  const app = Fastify({
    loggerInstance: deps.log,
    // Fastify's own request lines include raw URLs; we log route patterns instead.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => newId(),
    // A hop count, not `true`: only the entries our own proxies wrote are believed (per-IP limits).
    // As a function, because Fastify fails closed on a bare number.
    trustProxy: (_address: string, hop: number) => hop < deps.env.TRUST_PROXY,
    bodyLimit: 1024 * 1024, // JSON bodies; file uploads get their own route and limit
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(requestContext, { log: deps.log });
  await app.register(errorHandling, { log: deps.log });

  if (deps.env.CORS_ORIGINS.length > 0) {
    await app.register(cors, {
      origin: deps.env.CORS_ORIGINS,
      credentials: true,
      allowedHeaders: [
        "content-type",
        "content-encoding",
        "authorization",
        "x-device-id",
        "x-trace-id",
        "x-totp-code",
        "x-company-code",
      ],
      exposedHeaders: ["x-trace-id", "x-request-id", "set-auth-token"],
    });
  }

  // Tech Doc §15: 600 requests/min per device. Keyed by x-device-id when it is a UUID,
  // otherwise by IP. The header is only trusted for this once device auth checks it.
  await app.register(rateLimit, {
    max: deps.env.RATE_LIMIT_PER_MIN,
    timeWindow: "1 minute",
    redis: deps.redis,
    nameSpace: "crusherdesk:rl:",
    keyGenerator: (req) => {
      const device = req.headers["x-device-id"];
      return typeof device === "string" && DEVICE_ID_RE.test(device) ? `d:${device}` : `ip:${req.ip}`;
    },
    allowList: (req) => req.url === "/healthz" || req.url === "/readyz",
    errorResponseBuilder: () => new AppError("rate_limited"),
  });

  await app.register(swagger, {
    openapi: { info: { title: "CrusherDesk API", version: deps.env.APP_VERSION } },
    transform: jsonSchemaTransform,
  });
  app.get("/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  await app.register(healthRoutes, { db: deps.db, redis: deps.redis });
  await app.register(authRoutes, {
    auth: deps.auth,
    baseURL: deps.env.PUBLIC_API_URL,
    db: deps.db,
    redis: deps.redis,
  });
  const otp: OtpProvider =
    deps.env.OTP_PROVIDER === "minimoth"
      ? createMiniMothOtp({
          redis: deps.redis,
          fetch: deps.minimothFetch,
          config: {
            apiKey: deps.env.MINIMOTH_API_KEY,
            baseUrl: deps.env.MINIMOTH_BASE_URL,
            dailyUniqueLimit: deps.env.WHATSAPP_DAILY_UNIQUE_LIMIT,
          },
        })
      : createWhatsAppOtp({
          redis: deps.redis,
          secret: deps.env.BETTER_AUTH_SECRET,
          fetch: deps.whatsappFetch,
          config: {
            phoneNumberId: deps.env.WHATSAPP_PHONE_NUMBER_ID,
            accessToken: deps.env.WHATSAPP_ACCESS_TOKEN,
            templateName: deps.env.WHATSAPP_OTP_TEMPLATE_NAME,
            apiVersion: deps.env.WHATSAPP_API_VERSION,
            webhookVerifyToken: deps.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
            dailyUniqueLimit: deps.env.WHATSAPP_DAILY_UNIQUE_LIMIT,
          },
        });
  // The exact /v1/auth/otp/* paths win over authRoutes' /v1/auth/* wildcard.
  await app.register(otpRoutes, {
    otp,
    db: deps.db,
    auth: deps.auth,
    redis: deps.redis,
    verifyToken: deps.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    appSecret: deps.env.WHATSAPP_APP_SECRET,
  });
  await app.register(superAdminRoutes, {
    otp,
    support: deps.env.SUPPORT_ROOT,
    db: deps.db,
    redis: deps.redis,
    auth: deps.auth,
    jobs: deps.jobs ?? noJobs,
    root: deps.env.FILES_ROOT,
    secret: deps.env.BETTER_AUTH_SECRET,
    totpKey: sealKey(deps.env.SUPER_ADMIN_SECRET ?? deps.env.BETTER_AUTH_SECRET),
    production: deps.env.NODE_ENV === "production",
    hosts: deps.env.SUPER_ADMIN_HOSTS,
  });
  app.get("/v1/me", async (req, reply) => {
    reply.header("cache-control", "private, no-store");
    return getMe(deps, req);
  });
  app.put("/v1/me/language", { schema: { body: z.object({ language: Language }).strict() } }, async (req) =>
    changeLanguage(deps, req, req.body.language),
  );
  await app.register(tripRoutes, { db: deps.db, auth: deps.auth });
  await app.register(boulderRoutes, { db: deps.db, auth: deps.auth });
  await app.register(fuelRoutes, { db: deps.db, auth: deps.auth });
  await app.register(mastersRoutes, { db: deps.db, auth: deps.auth });
  await app.register(cashRoutes, { db: deps.db, auth: deps.auth, redis: deps.redis });
  await app.register(billingRoutes, { db: deps.db, auth: deps.auth });
  await app.register(binRoutes, {
    db: deps.db,
    auth: deps.auth,
    redis: deps.redis,
    jobs: deps.jobs ?? noJobs,
    log: deps.log,
  });
  await app.register(importRoutes, { db: deps.db, auth: deps.auth });
  await app.register(memberRoutes, { db: deps.db, auth: deps.auth, redis: deps.redis });
  await app.register(fileRoutes, {
    db: deps.db,
    auth: deps.auth,
    root: deps.env.FILES_ROOT,
    secret: deps.env.BETTER_AUTH_SECRET,
  });
  await app.register(ocrRoutes, {
    db: deps.db,
    auth: deps.auth,
    redis: deps.redis,
    jobs: deps.jobs ?? noJobs,
  });
  await app.register(pdfRoutes, {
    db: deps.db,
    auth: deps.auth,
    redis: deps.redis,
    jobs: deps.jobs ?? noJobs,
    root: deps.env.FILES_ROOT,
    secret: deps.env.BETTER_AUTH_SECRET,
  });
  await app.register(reportRoutes, {
    db: deps.db,
    auth: deps.auth,
    jobs: deps.jobs ?? noJobs,
    root: deps.env.FILES_ROOT,
    secret: deps.env.BETTER_AUTH_SECRET,
  });
  await app.register(diagRoutes, {
    db: deps.db,
    diagDb: deps.diagDb ?? null,
    auth: deps.auth,
    redis: deps.redis,
  });
  await app.register(syncRoutes, {
    db: deps.db,
    auth: deps.auth,
    log: deps.log,
    redis: deps.redis,
    pushPerSec: deps.env.SYNC_PUSH_PER_SEC,
  });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
