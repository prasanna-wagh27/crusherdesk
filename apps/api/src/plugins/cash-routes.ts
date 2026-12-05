import type { Db } from "@crusherdesk/db";
import { AppError, can } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { CashbookQuery, cashbook } from "../cash/cashbook.ts";
import { CloseDayBody, closeDay, closingPreview, reopenDay } from "../cash/day-closing.ts";
import { LedgerQuery, partyLedger } from "../cash/ledger.ts";
import { loadMember } from "../member.ts";
import { requireFresh2FA } from "../security/fresh-2fa.ts";

/** Party ledger, cash book and day closing (docs/spec/calc-posting.md "Endpoints"). */
export async function cashRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth; redis: Redis }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const deps = { db: opts.db, auth: opts.auth };
  const id = z.object({ id: z.uuid() });

  app.get("/v1/parties/:id/ledger", { schema: { params: id, querystring: LedgerQuery } }, async (req) =>
    partyLedger(opts.db, await loadMember(deps, req), req.params.id, req.query),
  );

  app.get("/v1/cashbook", { schema: { querystring: CashbookQuery } }, async (req) =>
    cashbook(opts.db, await loadMember(deps, req), req.query),
  );

  app.get("/v1/day-closings", { schema: { querystring: CashbookQuery } }, async (req) =>
    closingPreview(opts.db, await loadMember(deps, req), req.query),
  );

  app.post("/v1/day-closings", { schema: { body: CloseDayBody } }, async (req, reply) =>
    reply.status(201).send(await closeDay(opts.db, await loadMember(deps, req), req.body, req.traceId)),
  );

  app.post("/v1/day-closings/:id/reopen", { schema: { params: id } }, async (req) => {
    const member = await loadMember(deps, req);
    if (!can(member, "day.reopen")) throw new AppError("forbidden");
    await requireFresh2FA({ auth: opts.auth, redis: opts.redis }, member, req);
    return reopenDay(opts.db, member, req.params.id, req.traceId);
  });
}
