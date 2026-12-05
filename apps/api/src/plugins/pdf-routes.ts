import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { fileTokenKey } from "../files/tokens.ts";
import type { Jobs } from "../jobs.ts";
import { loadMember } from "../member.ts";
import { challanPdf, invoicePdf, requestStatement, StatementBody } from "../pdf/service.ts";

/** PDFs the worker renders (Marathi-capable, Noto fonts): invoice, A4 challan, customer statement. */
export async function pdfRoutes(
  base: FastifyInstance,
  opts: { db: Db; auth: Auth; redis: Redis; jobs: Jobs; root: string; secret: string },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const deps = {
    db: opts.db,
    jobs: opts.jobs,
    redis: opts.redis,
    files: { db: opts.db, root: opts.root, tokenKey: fileTokenKey(opts.secret) },
  };
  const id = z.object({ id: z.uuid() });

  app.get("/v1/invoices/:id/pdf", { schema: { params: id } }, async (req, reply) => {
    const r = await invoicePdf(deps, await loadMember(opts, req), req.params.id, req.traceId);
    return reply.status(r.code).send(r.body);
  });

  app.get("/v1/trips/:id/pdf", { schema: { params: id } }, async (req, reply) => {
    const r = await challanPdf(deps, await loadMember(opts, req), req.params.id, req.traceId);
    return reply.status(r.code).send(r.body);
  });

  app.post("/v1/parties/:id/statement", { schema: { params: id, body: StatementBody } }, async (req, reply) =>
    reply
      .status(202)
      .send(await requestStatement(deps, await loadMember(opts, req), req.params.id, req.body, req.traceId)),
  );
}
