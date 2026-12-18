import { type Db, schema } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Auth } from "../auth.ts";
import { webHeaders } from "../member.ts";

function toWebRequest(req: FastifyRequest, baseURL: string): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  // The Android app's HTTP stack replays cookies (an old session, the two-factor step's cookie) without
  // an Origin, which Better Auth refuses as CSRF (403 MISSING_OR_NULL_ORIGIN). CSRF needs a browser, and
  // browsers always send Origin on POST, so a request without one is the app talking to its own server;
  // a foreign Origin is still refused.
  if (!headers.has("origin")) headers.set("origin", new URL(baseURL).origin);
  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined;
  return new Request(new URL(req.url, baseURL), {
    method: req.method,
    headers,
    ...(hasBody ? { body: typeof req.body === "string" ? req.body : JSON.stringify(req.body) } : {}),
  });
}

/**
 * Spec logging-security: 5 wrong passwords in 15 min lock that phone or email for the rest of the window,
 * whatever IP or device the tries come from (operators may have 6-digit passwords). Counted in Valkey so
 * every API process and restart sees the same count; OTP login has its own lock (otp/routes.ts).
 */
const PASSWORD_PATHS = new Set(["/v1/auth/sign-in/email", "/v1/auth/sign-in/phone-number"]);
const MAX_PASSWORD_FAILURES = 5;
const PASSWORD_WINDOW_S = 15 * 60;
/** INCR and the first EXPIRE in one step: a crash in between can never leave a counter without TTL. */
export const COUNT_FAILURE = `local n = redis.call("INCR", KEYS[1])
if n == 1 or redis.call("TTL", KEYS[1]) < 0 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return n`;
function loginKey(req: FastifyRequest): string | null {
  if (req.method !== "POST" || !PASSWORD_PATHS.has(req.url.split("?")[0]!)) return null;
  const body = (typeof req.body === "object" && req.body) as { email?: unknown; phoneNumber?: unknown };
  const id = typeof body?.email === "string" ? body.email : body?.phoneNumber;
  return typeof id === "string" && id.trim() ? `crusherdesk:login:fail:${id.trim().toLowerCase()}` : null;
}

/** Better Auth's routes under /v1/auth/* (Tech Doc §15), bridged from Fastify to Fetch. */
export async function authRoutes(
  app: FastifyInstance,
  opts: { auth: Auth; baseURL: string; db: Db; redis: Redis },
) {
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    schema: { hide: true },
    handler: async (req, reply) => {
      // A password handed over by Outgrid must be changed; once it is, the flag is cleared.
      const changing = req.method === "POST" && req.url.split("?")[0] === "/v1/auth/change-password";
      const before = changing ? await opts.auth.api.getSession({ headers: webHeaders(req) }) : null;
      const failKey = loginKey(req);
      if (failKey && Number(await opts.redis.get(failKey)) >= MAX_PASSWORD_FAILURES)
        throw new AppError("rate_limited", { reason: "password_locked" });
      const res = await opts.auth.handler(toWebRequest(req, opts.baseURL));
      if (failKey && res.status === 401) {
        await opts.redis.eval(COUNT_FAILURE, 1, failKey, PASSWORD_WINDOW_S);
      } else if (failKey && res.ok) await opts.redis.del(failKey);
      if (before && res.ok)
        await opts.db
          .update(schema.users)
          .set({ mustChangePassword: false })
          .where(eq(schema.users.authUserId, before.user.id));
      return sendFetchResponse(reply, res);
    },
  });
}

/** Relays a Better Auth (Fetch) response through Fastify: status, headers, every cookie, body. */
export async function sendFetchResponse(reply: FastifyReply, res: Response) {
  reply.status(res.status);
  for (const [key, value] of res.headers) {
    if (key.toLowerCase() !== "set-cookie") reply.header(key, value);
  }
  reply.header("cache-control", "no-store");
  const cookies = res.headers.getSetCookie();
  if (cookies.length > 0) reply.header("set-cookie", cookies);
  return reply.send(res.body ? Buffer.from(await res.arrayBuffer()) : null);
}
