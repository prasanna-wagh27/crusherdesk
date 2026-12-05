import { AppError } from "@crusherdesk/shared";
import type { FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Auth } from "../auth.ts";
import { type Member, webHeaders } from "../member.ts";

/** Header that carries the 6-digit authenticator code of the action being confirmed. */
export const TOTP_HEADER = "x-totp-code";

const CODE_RE = /^\d{6}$/;
/** Better Auth accepts the previous, current and next 30 s step; a used code stays burnt that long. */
const USED_TTL_S = 90;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_S = 300;

const key = (...parts: string[]) => ["crusherdesk", "2fa", ...parts].join(":");

/**
 * Step-up check for owner actions that need a fresh authenticator code (logging-security.md
 * "Owner 2FA": revoke device, reopen a closed day, purge, role changes). A login that once
 * passed TOTP is not enough: the code must be in this request (`x-totp-code`), valid now,
 * and unused. Wrong codes are counted per user; after five in five minutes the user waits.
 * Every failure is `needs_2fa` with a reason key and nothing else.
 */
export async function requireFresh2FA(
  deps: { auth: Auth; redis: Redis },
  member: Member,
  req: FastifyRequest,
): Promise<void> {
  const header = req.headers[TOTP_HEADER];
  const code = typeof header === "string" ? header.trim() : "";
  if (!CODE_RE.test(code)) throw new AppError("needs_2fa", { reason: "code_required" });
  // twoFactorEnabled only turns true once enrolment was confirmed with a code.
  if (!member.twoFactor) throw new AppError("needs_2fa", { reason: "not_enrolled" });

  const failKey = key("fail", member.userId);
  if (Number(await deps.redis.get(failKey)) >= MAX_FAILURES) throw new AppError("rate_limited");

  let valid = false;
  try {
    await deps.auth.api.verifyTOTP({ body: { code }, headers: webHeaders(req) });
    valid = true;
  } catch {
    // Better Auth throws for a wrong code and for a user without a TOTP secret alike.
  }
  if (!valid) {
    const n = await deps.redis.incr(failKey);
    if (n === 1) await deps.redis.expire(failKey, FAILURE_WINDOW_S);
    throw new AppError("needs_2fa", { reason: "invalid_code" });
  }

  // One use per code, so a code seen by a bystander or in a log cannot be replayed.
  const fresh = await deps.redis.set(key("used", member.userId, code), "1", "EX", USED_TTL_S, "NX");
  if (fresh !== "OK") throw new AppError("needs_2fa", { reason: "code_used" });
  await deps.redis.del(failKey);
}
