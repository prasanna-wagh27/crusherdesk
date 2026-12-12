import { type Db, schema } from "@crusherdesk/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "../auth.ts";
import { webHeaders } from "../member.ts";

function toWebRequest(req: FastifyRequest, baseURL: string): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined;
  return new Request(new URL(req.url, baseURL), {
    method: req.method,
    headers,
    ...(hasBody ? { body: typeof req.body === "string" ? req.body : JSON.stringify(req.body) } : {}),
  });
}

/** Better Auth's routes under /v1/auth/* (Tech Doc §15), bridged from Fastify to Fetch. */
export async function authRoutes(app: FastifyInstance, opts: { auth: Auth; baseURL: string; db: Db }) {
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    schema: { hide: true },
    handler: async (req, reply) => {
      // A password handed over by Outgrid must be changed; once it is, the flag is cleared.
      const changing = req.method === "POST" && req.url.split("?")[0] === "/v1/auth/change-password";
      const before = changing ? await opts.auth.api.getSession({ headers: webHeaders(req) }) : null;
      const res = await opts.auth.handler(toWebRequest(req, opts.baseURL));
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
