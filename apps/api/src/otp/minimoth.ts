import { createHash } from "node:crypto";
import { AppError } from "@crusherdesk/shared";
import type { Redis } from "ioredis";
import {
  ALERT_RATIO,
  lock,
  normalizeIndianPhone,
  OTP_COOLDOWN_SECONDS,
  OTP_LOCK_SECONDS,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_SECONDS,
  type OtpHealth,
  type OtpProvider,
  takeTry,
} from "./whatsapp-cloud.ts";

// MiniMoth OTP rail (OTP_PROVIDER=minimoth). MiniMoth generates, delivers and checks the six-digit
// code itself, so nothing secret is kept here and its session tokens are not used: a verified code
// only answers "yes" and CrusherDesk's own auth carries on. Every Valkey guardrail of the WhatsApp
// rail still stands in front of it: 60 s atomic resend cooldown, five wrong tries then a 15 minute
// lock, and the daily unique-recipient cap that feeds the console's health panel.

/** Per OTP sent, incl. GST. MiniMoth has no delivery callback, so the estimate counts sends. */
export const MINIMOTH_COST_INR = 0.35;
export const MINIMOTH_DEFAULT_BASE_URL = "https://api.minimoth.dev";
const ERROR_LIST_MAX = 50;

export interface MiniMothConfig {
  apiKey?: string;
  baseUrl?: string;
  dailyUniqueLimit: number;
}

export interface MiniMothDeps {
  redis: Redis;
  config: MiniMothConfig;
  /** Injectable for tests; the real call is a plain fetch. */
  fetch?: typeof fetch;
  now?: () => Date;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => d.toISOString().slice(0, 7);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function createMiniMothOtp(deps: MiniMothDeps): OtpProvider {
  const { redis, config } = deps;
  const http = deps.fetch ?? fetch;
  const now = () => (deps.now ? deps.now() : new Date());
  const base = (config.baseUrl || MINIMOTH_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const triesKey = (phone: string) => `otp:mm:tries:${sha(phone)}`;
  const coolKey = (phone: string) => `otp:mm:cool:${sha(phone)}`;
  const lockKey = (phone: string) => `otp:mm:lock:${sha(phone)}`;
  const uniqueKey = (d: Date) => `otp:mm:unique:${day(d)}`;
  const monthKey = (d: Date) => `otp:mm:month:${month(d)}`;
  const errorsKey = "otp:mm:errors";

  const configured = () => Boolean(config.apiKey);

  async function recordError(code: string, title: string) {
    const entry = JSON.stringify({
      at: now().toISOString(),
      code: code.slice(0, 20),
      title: title.slice(0, 120),
    });
    await redis.lpush(errorsKey, entry);
    await redis.ltrim(errorsKey, 0, ERROR_LIST_MAX - 1);
  }

  async function count(field: "sent" | "failed") {
    const key = monthKey(now());
    await redis.hincrby(key, field, 1);
    await redis.expire(key, 62 * 86400);
  }

  /** The phone and the code go over the wire to MiniMoth and nowhere else: never into errors or logs. */
  const call = (path: "send" | "verify", body: Record<string, string>) =>
    http(`${base}/v1/otp/${path}`, {
      method: "POST",
      headers: { "x-api-key": config.apiKey!, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  async function reason(res: Response) {
    const err = (await res.json().catch(() => null)) as {
      error?: string | { code?: string; message?: string };
      message?: string;
    } | null;
    const e = err?.error;
    return (typeof e === "string" ? e : (e?.message ?? err?.message ?? `http_${res.status}`)).slice(0, 120);
  }

  return {
    name: "minimoth",
    configured,

    /** Same order as the WhatsApp rail: lock, atomic cooldown, quota, then the provider call. */
    async send(rawPhone) {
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
      try {
        const res = await call("send", { phone });
        if (!res.ok)
          throw Object.assign(new Error("minimoth_rejected"), {
            code: String(res.status),
            title: await reason(res),
          });
      } catch (error) {
        await redis.del(coolKey(phone));
        const e = error as { code?: string; title?: string };
        await count("failed");
        await recordError(e.code ?? "network", e.title ?? "request_failed");
        throw new AppError("internal", { reason: "otp_send_failed" });
      }
      await redis.sadd(uniqueKey(at), sha(phone));
      await redis.expire(uniqueKey(at), 48 * 3600);
      await count("sent");
      await redis.del(triesKey(phone));
      return { expires_in: OTP_TTL_SECONDS, resend_in: OTP_COOLDOWN_SECONDS };
    },

    /**
     * 200 = verified. The try is counted before MiniMoth is asked, so a parallel burst gets at
     * most five checks. A 4xx from MiniMoth is a wrong or expired code: five burn the number for
     * 15 minutes. Network errors and 5xx are not the person's fault: they raise an error and give
     * the try back. A 401, 403 or 429 also lands in the console's error list, since those mean the
     * key or the account, not the code.
     */
    async verify(rawPhone, code) {
      const phone = normalizeIndianPhone(rawPhone);
      if (!phone || !/^\d{6}$/.test(code)) throw new AppError("validation", { fields: ["body/code"] });
      if (!configured()) throw new AppError("internal", { reason: "otp_not_configured" });
      if (await redis.exists(lockKey(phone)))
        throw new AppError("rate_limited", { reason: "otp_locked", retry_after: OTP_LOCK_SECONDS });
      const tries = await takeTry(redis, triesKey(phone));
      if (tries > OTP_MAX_ATTEMPTS) {
        await lock(redis, triesKey(phone), lockKey(phone));
        throw new AppError("rate_limited", { reason: "otp_locked", retry_after: OTP_LOCK_SECONDS });
      }
      let res: Response;
      try {
        res = await call("verify", { phone, code });
      } catch {
        await redis.decr(triesKey(phone));
        await recordError("network", "verify_request_failed");
        throw new AppError("internal", { reason: "otp_verify_failed" });
      }
      if (res.ok) {
        await redis.del(triesKey(phone));
        return true;
      }
      if (res.status < 400 || res.status >= 500) {
        await redis.decr(triesKey(phone));
        await recordError(String(res.status), await reason(res));
        throw new AppError("internal", { reason: "otp_verify_failed" });
      }
      if ([401, 403, 429].includes(res.status)) await recordError(String(res.status), await reason(res));
      if (tries >= OTP_MAX_ATTEMPTS) await lock(redis, triesKey(phone), lockKey(phone));
      return false;
    },

    /** MiniMoth sends no delivery callbacks; the route stays mounted for the WhatsApp rail only. */
    async webhook() {
      return { delivered: 0, failed: 0 };
    },

    async health(): Promise<OtpHealth> {
      const at = now();
      const unique = await redis.scard(uniqueKey(at));
      const m = await redis.hgetall(monthKey(at));
      const sent = Number(m.sent ?? 0);
      const raw = await redis.lrange(errorsKey, 0, 19);
      return {
        provider: "minimoth",
        cost_per_otp_inr: MINIMOTH_COST_INR,
        configured: configured(),
        daily: {
          unique,
          limit: config.dailyUniqueLimit,
          pct: Math.round((unique / config.dailyUniqueLimit) * 100),
          alert_80_pct: unique >= Math.ceil(config.dailyUniqueLimit * ALERT_RATIO),
        },
        month: {
          key: month(at),
          sent,
          delivered: 0,
          failed: Number(m.failed ?? 0),
          est_cost_inr: Math.round(sent * MINIMOTH_COST_INR * 100) / 100,
        },
        recent_errors: raw.map((r) => JSON.parse(r) as { at: string; code: string; title: string }),
      };
    },
  };
}
