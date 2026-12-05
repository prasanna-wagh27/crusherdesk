import type { Db } from "@crusherdesk/db";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";

async function check(fn: () => Promise<unknown>, timeoutMs = 2000): Promise<"ok" | "fail"> {
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs).unref()),
    ]);
    return "ok";
  } catch {
    return "fail";
  }
}

/** /healthz = process is up; /readyz = Postgres and Valkey answer (Tech Doc §22 monitoring). */
export async function healthRoutes(app: FastifyInstance, opts: { db: Db; redis: Redis }) {
  app.get("/healthz", { schema: { hide: true } }, async () => ({ status: "ok" }));

  app.get("/readyz", { schema: { hide: true } }, async (_req, reply) => {
    const [db, valkey] = await Promise.all([
      check(() => opts.db.execute(sql`select 1`)),
      check(() => opts.redis.ping()),
    ]);
    const ok = db === "ok" && valkey === "ok";
    return reply.status(ok ? 200 : 503).send({ status: ok ? "ok" : "fail", checks: { db, valkey } });
  });
}
