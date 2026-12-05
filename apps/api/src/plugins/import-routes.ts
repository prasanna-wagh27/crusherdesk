import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { commitImport, dryRun, ImportParams, MAX_IMPORT_BYTES } from "../import/service.ts";
import { loadMember } from "../member.ts";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Excel master import: the workbook is the raw request body (no multipart). Owner only. */
export async function importRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.addContentTypeParser(
    [XLSX, "application/octet-stream"],
    { parseAs: "buffer", bodyLimit: MAX_IMPORT_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post(
    "/v1/import/:entity",
    { bodyLimit: MAX_IMPORT_BYTES, schema: { params: ImportParams } },
    async (req, reply) => {
      const member = await loadMember(opts, req);
      return reply
        .status(201)
        .send(await dryRun(opts.db, member, req.params.entity, req.body as Buffer, req.traceId));
    },
  );

  app.post("/v1/import/:id/commit", { schema: { params: z.object({ id: z.uuid() }) } }, async (req) =>
    commitImport(opts.db, await loadMember(opts, req), req.params.id, req.traceId),
  );
}
