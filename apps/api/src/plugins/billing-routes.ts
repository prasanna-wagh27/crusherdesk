import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import {
  CancelBody,
  cancelInvoice,
  getInvoice,
  IssueBody,
  issueInvoice,
  ListInvoicesQuery,
  listInvoices,
  PreviewBody,
  previewInvoices,
} from "../billing/invoices.ts";
import { assertOnlineWrites, loadMember } from "../member.ts";

/** Invoices: preview, issue, cancel (docs/spec/calc-posting.md §18). */
export async function billingRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const id = z.object({ id: z.uuid() });

  app.post("/v1/invoices/preview", { schema: { body: PreviewBody } }, async (req) =>
    previewInvoices(opts.db, await loadMember(opts, req), req.body),
  );
  app.post("/v1/invoices", { schema: { body: IssueBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return reply.status(201).send(await issueInvoice(opts.db, member, req.body, req.traceId));
  });
  app.get("/v1/invoices", { schema: { querystring: ListInvoicesQuery } }, async (req) =>
    listInvoices(opts.db, await loadMember(opts, req), req.query),
  );
  app.get("/v1/invoices/:id", { schema: { params: id } }, async (req) =>
    getInvoice(opts.db, await loadMember(opts, req), req.params.id),
  );
  app.post("/v1/invoices/:id/cancel", { schema: { params: id, body: CancelBody } }, async (req) =>
    cancelInvoice(opts.db, await loadMember(opts, req), req.params.id, req.body.reason, req.traceId),
  );
}
