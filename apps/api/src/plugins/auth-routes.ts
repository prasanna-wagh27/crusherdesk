import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Auth } from "../auth.ts";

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
export async function authRoutes(app: FastifyInstance, opts: { auth: Auth; baseURL: string }) {
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    schema: { hide: true },
    handler: async (req, reply) => {
      const res = await opts.auth.handler(toWebRequest(req, opts.baseURL));
      reply.status(res.status);
      for (const [key, value] of res.headers) {
        if (key.toLowerCase() !== "set-cookie") reply.header(key, value);
      }
      reply.header("cache-control", "no-store");
      const cookies = res.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      return reply.send(res.body ? Buffer.from(await res.arrayBuffer()) : null);
    },
  });
}
