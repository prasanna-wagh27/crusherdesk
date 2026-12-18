import { createHmac, timingSafeEqual } from "node:crypto";
import { type Db, schema } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { webHeaders } from "../member.ts";
import { sendFetchResponse } from "../plugins/auth-routes.ts";
import { normalizeIndianPhone, type OtpProvider } from "./whatsapp-cloud.ts";

const IP_LIMIT = 10;
/** Verify tries per address per hour: five per code, for a few people behind one office router. */
export const VERIFY_IP_LIMIT = 30;

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Auth user id of a phone that may sign in: an active membership in a company that is not
 * suspended. Checked before the OTP rail is called, so unknown numbers never spend a paid OTP.
 */
export async function registeredAuthUser(db: Db, phone: string): Promise<string | null> {
  const [u] = await db
    .select({ id: schema.authUser.id })
    .from(schema.authUser)
    .where(eq(schema.authUser.phoneNumber, phone));
  if (!u) return null;
  const found = await db.execute<{ active: boolean; account_status: string }>(
    sql`select active, account_status from member_accounts(${u.id})`,
  );
  return found.rows.some((r) => r.active && r.account_status !== "suspended" && r.account_status !== "closed")
    ? u.id
    : null;
}

/**
 * Login with OTP (WhatsApp or MiniMoth rail, OTP_PROVIDER). Send refuses numbers that are not an
 * active member (`not_registered`, 404) before the rail is called; the per-IP cap comes first so
 * probing numbers is as slow as sending. Verify checks the code (five wrong tries lock the number)
 * and opens the same Better Auth session as password sign-in: cookie for the web, set-auth-token
 * for the app, TOTP still asked of owners who enrolled. Meta calls the webhook.
 */
export async function otpRoutes(
  base: FastifyInstance,
  opts: {
    otp: OtpProvider;
    db: Db;
    auth: Auth;
    redis: Redis;
    verifyToken?: string;
    appSecret?: string;
  },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const phone = z.string().trim().min(10).max(20);
  const registered = async (raw: string) => {
    const normalized = normalizeIndianPhone(raw);
    if (!normalized) throw new AppError("validation", { fields: ["body/phone"], keys: ["phone_invalid"] });
    const authUserId = await registeredAuthUser(opts.db, normalized);
    if (!authUserId) throw new AppError("not_found", { reason: "not_registered" });
    return { normalized, authUserId };
  };

  /** Fixed one-hour window per address and route, counted before anything else is checked. */
  const perIp = async (kind: "ip" | "vip", ip: string, limit: number) => {
    const key = `otp:${opts.otp.name === "minimoth" ? "mm" : "wa"}:${kind}:${ip}`;
    const n = await opts.redis.incr(key);
    if (n === 1) await opts.redis.expire(key, 3600);
    if (n > limit) throw new AppError("rate_limited", { reason: "otp_ip_limit", retry_after: 3600 });
  };

  app.post("/v1/auth/otp/send", { schema: { body: z.object({ phone }).strict() } }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    // One address cannot spend the company's daily OTP quota on its own (either provider).
    await perIp("ip", req.ip, IP_LIMIT);
    const { normalized } = await registered(req.body.phone);
    return opts.otp.send(normalized);
  });

  app.post(
    "/v1/auth/otp/verify",
    { schema: { body: z.object({ phone, code: z.string().regex(/^\d{6}$/) }).strict() } },
    async (req, reply) => {
      reply.header("cache-control", "no-store");
      // One address cannot guess codes across many numbers (the per-number lock is in the rail).
      await perIp("vip", req.ip, VERIFY_IP_LIMIT);
      const { normalized, authUserId } = await registered(req.body.phone);
      const ok = await opts.otp.verify(normalized, req.body.code);
      if (!ok) throw new AppError("validation", { fields: ["body/code"], keys: ["otp_invalid"] });
      await opts.db
        .update(schema.authUser)
        .set({ phoneNumberVerified: true })
        .where(eq(schema.authUser.id, authUserId));
      const res = await opts.auth.api.signInPhoneOtp({
        body: { phoneNumber: normalized },
        headers: webHeaders(req),
        asResponse: true,
      });
      return sendFetchResponse(reply, res);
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
