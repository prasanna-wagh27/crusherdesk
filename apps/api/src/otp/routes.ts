import { createHmac, timingSafeEqual } from "node:crypto";
import { type Db, schema } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import { normalizeIndianPhone, type OtpProvider } from "./whatsapp-cloud.ts";

const IP_LIMIT = 10;

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Public OTP routes. Phone verification and recovery call /v1/auth/otp/*; Meta calls the
 * webhook. Nothing here reveals whether a phone has an account.
 */
export async function otpRoutes(
  base: FastifyInstance,
  opts: { otp: OtpProvider; db: Db; redis: Redis; verifyToken?: string; appSecret?: string },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const phone = z.string().trim().min(10).max(20);

  app.post("/v1/auth/otp/send", { schema: { body: z.object({ phone }).strict() } }, async (req, reply) => {
    // One address cannot spend the company's daily OTP quota on its own (either provider).
    const key = `otp:${opts.otp.name === "minimoth" ? "mm" : "wa"}:ip:${req.ip}`;
    const n = await opts.redis.incr(key);
    if (n === 1) await opts.redis.expire(key, 3600);
    if (n > IP_LIMIT) throw new AppError("rate_limited", { reason: "otp_ip_limit", retry_after: 3600 });
    reply.header("cache-control", "no-store");
    return opts.otp.send(req.body.phone);
  });

  app.post(
    "/v1/auth/otp/verify",
    { schema: { body: z.object({ phone, code: z.string().regex(/^\d{6}$/) }).strict() } },
    async (req, reply) => {
      reply.header("cache-control", "no-store");
      const ok = await opts.otp.verify(req.body.phone, req.body.code);
      if (!ok) throw new AppError("validation", { fields: ["body/code"], keys: ["otp_invalid"] });
      const normalized = normalizeIndianPhone(req.body.phone)!;
      await opts.db
        .update(schema.authUser)
        .set({ phoneNumberVerified: true })
        .where(eq(schema.authUser.phoneNumber, normalized));
      return { verified: true };
    },
  );

  // Meta's one-time subscription handshake.
  app.get(
    "/v1/webhooks/whatsapp",
    {
      schema: {
        hide: true,
        querystring: z.object({
          "hub.mode": z.string().optional(),
          "hub.verify_token": z.string().optional(),
          "hub.challenge": z.string().max(200).optional(),
        }),
      },
    },
    async (req, reply) => {
      const q = req.query;
      if (
        !opts.verifyToken ||
        q["hub.mode"] !== "subscribe" ||
        !q["hub.verify_token"] ||
        !safeEqual(q["hub.verify_token"], opts.verifyToken)
      )
        throw new AppError("forbidden");
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    },
  );

  // Delivery statuses and errors; always 200 so Meta does not retry what we already counted.
  // With WHATSAPP_APP_SECRET set, the body must carry Meta's HMAC (X-Hub-Signature-256 over the
  // raw bytes) or the call is refused with 401. The raw-body parser lives in its own scope so
  // every other JSON route keeps Fastify's default parser.
  await app.register(async (hook) => {
    hook.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, raw, done) => {
      if (opts.appSecret) {
        const sent = String(req.headers["x-hub-signature-256"] ?? "");
        const expected = `sha256=${createHmac("sha256", opts.appSecret).update(raw).digest("hex")}`;
        if (!safeEqual(sent, expected))
          return done(new AppError("unauthorized", { reason: "bad_signature" }));
      }
      try {
        done(null, raw.length === 0 ? {} : JSON.parse(raw.toString("utf8")));
      } catch {
        done(new AppError("validation", { fields: ["body"] }));
      }
    });
    hook.post("/v1/webhooks/whatsapp", { schema: { hide: true } }, async (req) => {
      await opts.otp.webhook(req.body).catch(() => undefined);
      return {};
    });
  });
}
