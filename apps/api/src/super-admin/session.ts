import { createHash, randomBytes } from "node:crypto";
import { type Db, schema } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import { unseal, verifyTotp } from "./crypto.ts";

/** Super-admin roles (docs/spec/admin-panel.md §5). */
export type SuperAdminRole = "owner" | "onboarding" | "support" | "billing";

export interface SuperAdmin {
  id: string;
  email: string;
  name: string;
  role: SuperAdminRole;
}

export interface SuperAdminDeps {
  db: Db;
  redis: Redis;
  /** Key that seals TOTP secrets (sealKey of SUPER_ADMIN_SECRET or BETTER_AUTH_SECRET). */
  totpKey: Buffer;
  production: boolean;
}

export const SESSION_COOKIE = "cd_sa";
export const TOTP_HEADER = "x-totp-code";
const SESSION_TTL_S = 8 * 60 * 60;
const CHALLENGE_TTL_S = 5 * 60;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_S = 5 * 60;
const LOGIN_WINDOW_S = 15 * 60;
/** TOTP accepts the previous, current and next 30 s step; a used step stays burnt that long. */
const USED_TTL_S = 90;

const key = (...parts: string[]) => ["crusherdesk", "sa", ...parts].join(":");
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

// A hash of a random password, so a login for an unknown email costs the same as a real one.
let dummyHash: Promise<string> | null = null;

function cookies(req: FastifyRequest): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out.set(part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim()));
  }
  return out;
}

/**
 * Tenant credentials never reach the console: a bearer token or a Better Auth cookie on any
 * /v1/super-admin/* request is refused with 403 before anything else runs.
 */
export function rejectTenantCredentials(req: FastifyRequest): void {
  const tenantCookie = [...cookies(req).keys()].some((k) => k.includes("better-auth"));
  if (req.headers.authorization !== undefined || tenantCookie)
    throw new AppError("forbidden", { reason: "tenant_token" });
}

async function countFailure(redis: Redis, k: string, windowS: number): Promise<void> {
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, windowS);
}

const locked = async (redis: Redis, k: string) => Number(await redis.get(k)) >= MAX_FAILURES;

type Row = typeof schema.superAdmins.$inferSelect;

function present(r: Row): SuperAdmin {
  return { id: r.id, email: r.email, name: r.name, role: r.role as SuperAdminRole };
}

async function byId(db: Db, id: string): Promise<Row | undefined> {
  const [r] = await db.select().from(schema.superAdmins).where(eq(schema.superAdmins.id, id));
  return r;
}

/**
 * Checks a 6-digit code against the admin's secret: five wrong codes in five minutes lock
 * the admin out (Valkey), and a matched time step can be used once (90 s replay guard).
 */
export async function checkTotp(deps: SuperAdminDeps, admin: Row, code: string): Promise<void> {
  const failKey = key("2fa", "fail", admin.id);
  if (await locked(deps.redis, failKey)) throw new AppError("rate_limited");
  if (!admin.totpEnabled) throw new AppError("needs_2fa", { reason: "not_enrolled" });
  let step: number | null = null;
  try {
    step = verifyTotp(unseal(deps.totpKey, admin.totpSecretEnc), code);
  } catch {
    step = null; // a secret sealed with another key counts as a wrong code
  }
  if (step === null) {
    await countFailure(deps.redis, failKey, FAILURE_WINDOW_S);
    throw new AppError("needs_2fa", { reason: "invalid_code" });
  }
  const fresh = await deps.redis.set(key("2fa", "used", admin.id, String(step)), "1", "EX", USED_TTL_S, "NX");
  if (fresh !== "OK") throw new AppError("needs_2fa", { reason: "code_used" });
  await deps.redis.del(failKey);
}

/** Step 1 of login: email + password. Returns a short-lived challenge for the TOTP step. */
export async function startLogin(deps: SuperAdminDeps, email: string, password: string): Promise<string> {
  const failKey = key("login", "fail", email.toLowerCase());
  if (await locked(deps.redis, failKey)) throw new AppError("rate_limited");
  const [row] = await deps.db
    .select()
    .from(schema.superAdmins)
    .where(sql`lower(${schema.superAdmins.email}) = lower(${email})`);
  dummyHash ??= hashPassword(newToken());
  const ok = await verifyPassword({ hash: row?.passwordHash ?? (await dummyHash), password });
  if (!row || !ok || !row.isActive) {
    await countFailure(deps.redis, failKey, LOGIN_WINDOW_S);
    throw new AppError("unauthorized", { reason: "bad_credentials" });
  }
  await deps.redis.del(failKey);
  const challenge = newToken();
  await deps.redis.set(key("challenge", digest(challenge)), row.id, "EX", CHALLENGE_TTL_S);
  return challenge;
}

/** Step 2 of login: the challenge plus a TOTP code opens a session (cookie). */
export async function finishLogin(
  deps: SuperAdminDeps,
  challenge: string,
  code: string,
  reply: FastifyReply,
): Promise<SuperAdmin> {
  const cKey = key("challenge", digest(challenge));
  const id = await deps.redis.get(cKey);
  const row = id ? await byId(deps.db, id) : undefined;
  if (!row?.isActive) throw new AppError("unauthorized", { reason: "challenge_expired" });
  await checkTotp(deps, row, code);
  await deps.redis.del(cKey);
  const token = newToken();
  await deps.redis.set(key("session", digest(token)), row.id, "EX", SESSION_TTL_S);
  await deps.db
    .update(schema.superAdmins)
    .set({ lastLoginAt: new Date() })
    .where(eq(schema.superAdmins.id, row.id));
  reply.header("set-cookie", sessionCookie(token, SESSION_TTL_S, deps.production));
  return present(row);
}

function sessionCookie(value: string, maxAge: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${value}`,
    "Path=/v1/super-admin",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export async function logout(deps: SuperAdminDeps, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = cookies(req).get(SESSION_COOKIE);
  if (token) await deps.redis.del(key("session", digest(token)));
  reply.header("set-cookie", sessionCookie("", 0, deps.production));
}

/** The signed-in super admin, or 401. Deactivated admins lose their sessions at once. */
export async function loadSuperAdmin(deps: SuperAdminDeps, req: FastifyRequest): Promise<SuperAdmin> {
  const token = cookies(req).get(SESSION_COOKIE);
  const id = token ? await deps.redis.get(key("session", digest(token))) : null;
  const row = id ? await byId(deps.db, id) : undefined;
  if (!row?.isActive) throw new AppError("unauthorized");
  return present(row);
}

/** RBAC: the owner role may do everything; other roles only what the route lists. */
export function requireRole(admin: SuperAdmin, ...roles: SuperAdminRole[]): void {
  if (admin.role !== "owner" && !roles.includes(admin.role)) throw new AppError("forbidden");
}

/** Step-up for sensitive mutations: a fresh, unused TOTP code in `x-totp-code`. */
export async function requireFresh2FA(deps: SuperAdminDeps, admin: SuperAdmin, req: FastifyRequest) {
  const header = req.headers[TOTP_HEADER];
  const code = typeof header === "string" ? header.trim() : "";
  if (!/^\d{6}$/.test(code)) throw new AppError("needs_2fa", { reason: "code_required" });
  const row = await byId(deps.db, admin.id);
  if (!row) throw new AppError("unauthorized");
  await checkTotp(deps, row, code);
}
