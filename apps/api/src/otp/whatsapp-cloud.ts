import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { AppError, businessDateIST } from "@crusherdesk/shared";
import type { Redis } from "ioredis";

// Direct Meta WhatsApp Cloud API OTP rail (docs/spec/admin-panel.md §5). The code is six CSPRNG
// digits, kept in Valkey only as an HMAC for five minutes and burnt by its first correct use.
// Counters feed the console's health panel: daily unique recipients against Meta's unverified
// tier (250 per 24 h) and monthly sent / delivered / failed with an INR estimate.

export const OTP_TTL_SECONDS = 300;
export const OTP_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCK_SECONDS = 900;
/** Incl. 18 % GST, per delivered authentication message (spec §5). */
export const OTP_COST_INR = 0.136;
export const ALERT_RATIO = 0.8;
const ERROR_LIST_MAX = 50;

/** +91 and ten digits, the only numbers this rail serves. */
export const OTP_PHONE_RE = /^\+91[6-9]\d{9}$/;

export function normalizeIndianPhone(value: string): string | null {
  const s = value.trim().replace(/[\s()-]/g, "");
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(s);
  return m ? `+91${m[1]}` : null;
}

export interface WhatsAppConfig {
  phoneNumberId?: string;
  accessToken?: string;
  templateName: string;
  apiVersion: string;
  webhookVerifyToken?: string;
  dailyUniqueLimit: number;
}

export interface OtpDeps {
  redis: Redis;
  config: WhatsAppConfig;
  /** Server secret that keys the stored code hash. */
  secret: string;
  /** Injectable for tests; the real Meta call is a plain fetch. */
  fetch?: typeof fetch;
  now?: () => Date;
}

export type OtpProviderName = "whatsapp" | "minimoth";

export interface OtpHealth {
  /** Which rail is live (OTP_PROVIDER) and what the month's estimate assumes per OTP. */
  provider: OtpProviderName;
  cost_per_otp_inr: number;
  configured: boolean;
  daily: { unique: number; limit: number; pct: number; alert_80_pct: boolean };
  month: { key: string; sent: number; delivered: number; failed: number; est_cost_inr: number };
  recent_errors: { at: string; code: string; title: string }[];
}

/** The daily cap rolls over at IST midnight, the business day, not at 05:30 IST (UTC midnight). */
export const otpDay = (d: Date) => businessDateIST(d);
const day = otpDay;
const month = (d: Date) => d.toISOString().slice(0, 7);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function createWhatsAppOtp(deps: OtpDeps) {
  const { redis, config } = deps;
  const http = deps.fetch ?? fetch;
  const now = () => (deps.now ? deps.now() : new Date());
  const codeKey = (phone: string) => `otp:wa:code:${sha(phone)}`;
  const triesKey = (phone: string) => `otp:wa:tries:${sha(phone)}`;
  const coolKey = (phone: string) => `otp:wa:cool:${sha(phone)}`;
  const lockKey = (phone: string) => `otp:wa:lock:${sha(phone)}`;
  const uniqueKey = (d: Date) => `otp:wa:unique:${day(d)}`;
  const monthKey = (d: Date) => `otp:wa:month:${month(d)}`;
  const errorsKey = "otp:wa:errors";

  /** HMAC(secret, phone + code): a leaked Valkey dump cannot be turned back into codes cheaply, and a hash is bound to its phone. */
  const digest = (phone: string, code: string) =>
    createHmac("sha256", deps.secret).update(`${phone}:${code}`).digest("hex");

  const configured = () => Boolean(config.phoneNumberId && config.accessToken);

  async function recordError(code: string, title: string) {
    const entry = JSON.stringify({
      at: now().toISOString(),
      code: code.slice(0, 20),
      title: title.slice(0, 120),
    });
    await redis.lpush(errorsKey, entry);
    await redis.ltrim(errorsKey, 0, ERROR_LIST_MAX - 1);
  }

  async function count(field: "sent" | "delivered" | "failed") {
    const key = monthKey(now());
    await redis.hincrby(key, field, 1);
    await redis.expire(key, 62 * 86400);
  }

  async function post(phone: string, code: string) {
    const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
    const body = {
      messaging_product: "whatsapp",
      to: phone.slice(1),
      type: "template",
      template: {
        name: config.templateName,
        language: { code: "en" },
        components: [
          { type: "body", parameters: [{ type: "text", text: code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
        ],
      },
    };
    const res = await http(url, {
      method: "POST",
      headers: { authorization: `Bearer ${config.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return;
    const err = (await res.json().catch(() => null)) as {
      error?: { code?: number; message?: string };
    } | null;
    throw Object.assign(new Error("whatsapp_rejected"), {
      metaCode: String(err?.error?.code ?? res.status),
      metaTitle: err?.error?.message ?? `http_${res.status}`,
    });
  }

  return {
    name: "whatsapp" as OtpProviderName,
    configured,

    /**
     * Sends a fresh code. Order matters: cheap refusals first (lock, cooldown, quota), the cooldown
     * is taken atomically (SET NX) so two parallel taps send once, and a failed send gives the
     * cooldown back so the person can retry at once.
     */
    async send(rawPhone: string): Promise<{ expires_in: number; resend_in: number }> {
      const phone = normalizeIndianPhone(rawPhone);
      if (!phone) throw new AppError("validation", { fields: ["body/phone"] });
      if (!configured()) throw new AppError("internal", { reason: "otp_not_configured" });
      if (await redis.exists(lockKey(phone)))
        throw new AppError("rate_limited", { reason: "otp_locked", retry_after: OTP_LOCK_SECONDS });
      const took = await redis.set(coolKey(phone), "1", "EX", OTP_COOLDOWN_SECONDS, "NX");
      if (!took) {
        const ttl = await redis.ttl(coolKey(phone));
        throw new AppError("rate_limited", { reason: "otp_cooldown", retry_after: Math.max(ttl, 1) });
      }
      const at = now();
      const known = await redis.sismember(uniqueKey(at), sha(phone));
      if (!known && (await redis.scard(uniqueKey(at))) >= config.dailyUniqueLimit) {
        await redis.del(coolKey(phone));
        throw new AppError("rate_limited", { reason: "daily_unique_limit", retry_after: 3600 });
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      try {
        await post(phone, code);
      } catch (error) {
        await redis.del(coolKey(phone));
        const e = error as { metaCode?: string; metaTitle?: string };
        await count("failed");
        await recordError(e.metaCode ?? "network", e.metaTitle ?? "request_failed");
        throw new AppError("internal", { reason: "otp_send_failed" });
      }
      await redis.sadd(uniqueKey(at), sha(phone));
      await redis.expire(uniqueKey(at), 48 * 3600);
      await count("sent");
      await redis.set(codeKey(phone), digest(phone, code), "EX", OTP_TTL_SECONDS);
      await redis.del(triesKey(phone));
      return { expires_in: OTP_TTL_SECONDS, resend_in: OTP_COOLDOWN_SECONDS };
    },

    /**
     * True once, for the right code; the stored hash is deleted on that use. Each try is counted
     * (atomic INCR) before the code is compared, so a parallel burst gets at most five compares;
     * the fifth wrong one burns the code and locks the number for 15 minutes. A wrong code never
     * says whether one exists.
     */
    async verify(rawPhone: string, code: string): Promise<boolean> {
      const phone = normalizeIndianPhone(rawPhone);
      if (!phone || !/^\d{6}$/.test(code)) throw new AppError("validation", { fields: ["body/code"] });
      if (await redis.exists(lockKey(phone)))
        throw new AppError("rate_limited", { reason: "otp_locked", retry_after: OTP_LOCK_SECONDS });
      const tries = await takeTry(redis, triesKey(phone));
      if (tries > OTP_MAX_ATTEMPTS) {
        await lock(redis, triesKey(phone), lockKey(phone), codeKey(phone));
        throw new AppError("rate_limited", { reason: "otp_locked", retry_after: OTP_LOCK_SECONDS });
      }
      const stored = await redis.get(codeKey(phone));
      const a = Buffer.from(stored ?? "0".repeat(64));
      const b = Buffer.from(digest(phone, code));
      if (stored && a.length === b.length && timingSafeEqual(a, b)) {
        // GETDEL-style single use: only the caller that deletes the key wins.
        if ((await redis.del(codeKey(phone))) === 1) {
          await redis.del(triesKey(phone));
          return true;
        }
        return false;
      }
      if (tries >= OTP_MAX_ATTEMPTS) await lock(redis, triesKey(phone), lockKey(phone), codeKey(phone));
      return false;
    },

    /** Meta's delivery callbacks: statuses and errors, no phone numbers or message text kept. */
    async webhook(body: unknown): Promise<{ delivered: number; failed: number }> {
      const out = { delivered: 0, failed: 0 };
      const entries = (body as { entry?: unknown[] } | null)?.entry;
      if (!Array.isArray(entries)) return out;
      for (const entry of entries) {
        const changes = (entry as { changes?: unknown[] }).changes;
        if (!Array.isArray(changes)) continue;
        for (const change of changes) {
          const value = (change as { value?: { statuses?: unknown[]; errors?: unknown[] } }).value;
          for (const s of value?.statuses ?? []) {
            const st = s as { status?: string; errors?: { code?: number; title?: string }[] };
            if (st.status === "delivered") {
              out.delivered++;
              await count("delivered");
            } else if (st.status === "failed") {
              out.failed++;
              await count("failed");
              const e = st.errors?.[0];
              await recordError(String(e?.code ?? "unknown"), e?.title ?? "delivery_failed");
            }
          }
          for (const e of (value?.errors ?? []) as { code?: number; title?: string }[]) {
            out.failed++;
            await count("failed");
            await recordError(String(e.code ?? "unknown"), e.title ?? "webhook_error");
          }
        }
      }
      return out;
    },

    async health(): Promise<OtpHealth> {
      const at = now();
      const unique = await redis.scard(uniqueKey(at));
      const m = await redis.hgetall(monthKey(at));
      const delivered = Number(m.delivered ?? 0);
      const raw = await redis.lrange(errorsKey, 0, 19);
      return {
        provider: "whatsapp",
        cost_per_otp_inr: OTP_COST_INR,
        configured: configured(),
        daily: {
          unique,
          limit: config.dailyUniqueLimit,
          pct: Math.round((unique / config.dailyUniqueLimit) * 100),
          alert_80_pct: unique >= Math.ceil(config.dailyUniqueLimit * ALERT_RATIO),
        },
        month: {
          key: month(at),
          sent: Number(m.sent ?? 0),
          delivered,
          failed: Number(m.failed ?? 0),
          est_cost_inr: Math.round(delivered * OTP_COST_INR * 100) / 100,
        },
        recent_errors: raw.map((r) => JSON.parse(r) as { at: string; code: string; title: string }),
      };
    },
  };
}

/** Counts one verify try before the code is checked; the count lives as long as a code. */
export async function takeTry(redis: Redis, key: string): Promise<number> {
  const tries = await redis.incr(key);
  if (tries === 1) await redis.expire(key, OTP_TTL_SECONDS);
  return tries;
}

/**
 * Burns the code and locks the number. The try counter is kept for the whole lock, so a request
 * that passed the lock check just before cannot start a fresh count.
 */
export async function lock(redis: Redis, triesKey: string, lockKey: string, codeKey?: string) {
  if (codeKey) await redis.del(codeKey);
  await redis.expire(triesKey, OTP_LOCK_SECONDS);
  await redis.set(lockKey, "1", "EX", OTP_LOCK_SECONDS);
}

export type WhatsAppOtp = ReturnType<typeof createWhatsAppOtp>;

/** What the routes and the console need from either rail (OTP_PROVIDER). */
export interface OtpProvider {
  name: OtpProviderName;
  configured(): boolean;
  send(phone: string): Promise<{ expires_in: number; resend_in: number }>;
  verify(phone: string, code: string): Promise<boolean>;
  webhook(body: unknown): Promise<{ delivered: number; failed: number }>;
  health(): Promise<OtpHealth>;
}
