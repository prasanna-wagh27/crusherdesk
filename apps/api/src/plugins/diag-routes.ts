import { gunzipSync } from "node:zlib";
import type { Db } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { ingestBatch, MAX_BATCH_BYTES, ndjson } from "../diag/ingest.ts";
import { loadMember } from "../member.ts";
import { CaseBody, openCase } from "../support/cases.ts";

/** Device diagnostics upload and the "Report a problem" intake (logging-security.md §26). */
export async function diagRoutes(
  base: FastifyInstance,
  opts: { db: Db; diagDb: Db | null; auth: Auth; redis: Redis },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  // Gzipped or plain NDJSON, at most 256 KB on the wire and as much once unpacked.
  app.addContentTypeParser(
    "application/x-ndjson",
    { parseAs: "buffer", bodyLimit: MAX_BATCH_BYTES },
    (req, body, done) => {
      try {
        const buf =
          req.headers["content-encoding"] === "gzip"
            ? gunzipSync(body as Buffer, { maxOutputLength: MAX_BATCH_BYTES * 4 })
            : (body as Buffer);
        done(null, buf.toString("utf8"));
      } catch {
        done(new AppError("validation", { fields: ["body"], keys: ["bad_encoding"] }));
      }
    },
  );

  app.post(
    "/v1/diag/batch",
    { bodyLimit: MAX_BATCH_BYTES, schema: { querystring: z.object({ case: z.uuid().optional() }) } },
    async (req) => {
      const member = await loadMember(opts, req);
      if (!opts.diagDb) throw new AppError("internal", { reason: "diag_not_configured" });
      const body = req.body as unknown;
      const raw =
        typeof body === "string" ? ndjson(body) : ((body as { lines?: unknown[] } | null)?.lines ?? null);
      if (!Array.isArray(raw))
        throw new AppError("validation", { fields: ["body"], keys: ["lines_required"] });
      const bytes = Number(req.headers["content-length"] ?? JSON.stringify(raw).length);
      return ingestBatch(
        { diagDb: opts.diagDb, db: opts.db, redis: opts.redis },
        member,
        raw,
        bytes,
        req.query.case,
      );
    },
  );

  app.post("/v1/support/cases", { schema: { body: CaseBody } }, async (req, reply) =>
    reply.status(201).send(await openCase(opts.db, await loadMember(opts, req), req.body)),
  );
}
