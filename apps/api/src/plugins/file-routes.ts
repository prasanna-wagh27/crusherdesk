import type { Readable } from "node:stream";
import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import {
  attachmentLink,
  confirmUpload,
  createUpload,
  MAX_UPLOAD_BYTES,
  openAttachment,
  putFile,
  UPLOAD_MIMES,
  UploadBody,
} from "../files/attachments.ts";
import { readStream } from "../files/storage.ts";
import { fileTokenKey } from "../files/tokens.ts";
import { loadMember } from "../member.ts";

/** Uploads, the raw file PUT and signed downloads (logging-security.md §22). */
export async function fileRoutes(
  base: FastifyInstance,
  opts: { db: Db; auth: Auth; root: string; secret: string },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const deps = { db: opts.db, root: opts.root, tokenKey: fileTokenKey(opts.secret) };
  const id = z.object({ id: z.uuid() });
  const token = z.object({ token: z.string().min(20).max(600) });

  // The file body is the raw request stream: not parsed, not buffered (this scope only).
  app.addContentTypeParser([...UPLOAD_MIMES, "application/octet-stream"], (_req, payload, done) =>
    done(null, payload),
  );

  app.post("/v1/uploads", { schema: { body: UploadBody } }, async (req, reply) =>
    reply.status(201).send(await createUpload(deps, await loadMember(opts, req), req.body)),
  );

  app.put(
    "/v1/files/:id",
    // The 2 MB limit is enforced in putFile (declared length and while streaming); Fastify's own
    // body limit is set above it so it never answers before the token and session are checked.
    { bodyLimit: MAX_UPLOAD_BYTES * 2, schema: { params: id, querystring: token } },
    async (req) => {
      const member = await loadMember(opts, req);
      const declared = Number(req.headers["content-length"]);
      return putFile(
        deps,
        member,
        req.params.id,
        req.query.token,
        req.body as Readable,
        Number.isFinite(declared) ? declared : null,
      );
    },
  );

  app.post("/v1/uploads/:id/confirm", { schema: { params: id } }, async (req) =>
    confirmUpload(deps, await loadMember(opts, req), req.params.id),
  );

  // Without a token: access check, then a 10-minute link. With it: the file itself.
  app.get(
    "/v1/attachments/:id",
    { schema: { params: id, querystring: token.partial() } },
    async (req, reply) => {
      const member = await loadMember(opts, req);
      if (!req.query.token) return attachmentLink(deps, member, req.params.id);
      const file = await openAttachment(deps, member, req.params.id, req.query.token);
      return reply
        .header("content-type", file.mime)
        .header("content-disposition", `inline; filename="${req.params.id}"`)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .send(readStream(file.path));
    },
  );
}
