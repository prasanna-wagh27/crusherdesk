import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import type { Jobs } from "../jobs.ts";
import { loadMember } from "../member.ts";
import { getOcr, OcrBody, requestOcr } from "../ocr/service.ts";

/** Slip and pass photo reading: queued, polled, never blocking the gate. */
export async function ocrRoutes(
  base: FastifyInstance,
  opts: { db: Db; auth: Auth; redis: Redis; jobs: Jobs },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.post("/v1/ocr", { schema: { body: OcrBody } }, async (req, reply) =>
    reply.status(202).send(await requestOcr(opts, await loadMember(opts, req), req.body, req.traceId)),
  );

  app.get("/v1/ocr/:id", { schema: { params: z.object({ id: z.uuid() }) } }, async (req) =>
    getOcr(opts, await loadMember(opts, req), req.params.id, req.traceId),
  );
}
