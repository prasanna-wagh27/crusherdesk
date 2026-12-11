import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import {
  CreateBoulderBody,
  CreateRateBody,
  cancelEntry,
  createBoulderEntries,
  createBoulderRate,
  ListBoulderQuery,
  ListRatesQuery,
  listBoulderEntries,
  listBoulderRates,
  PatchBoulderBody,
  PatchRateBody,
  patchBoulderEntry,
  patchBoulderRate,
} from "../boulder/rest.ts";
import { assertOnlineWrites, loadMember } from "../member.ts";
import { ReasonBody } from "../trips/lifecycle.ts";

/** Boulder intake and supplier boulder rates, online (Fuel & Boulder spec §7). Devices use sync push. */
export async function boulderRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const id = z.object({ id: z.uuid() });

  app.get("/v1/boulder-entries", { schema: { querystring: ListBoulderQuery } }, async (req) =>
    listBoulderEntries(opts.db, await loadMember(opts, req), req.query),
  );

  app.post("/v1/boulder-entries", { schema: { body: CreateBoulderBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return reply.status(201).send(await createBoulderEntries(opts, member, req.body, req.traceId));
  });

  app.patch("/v1/boulder-entries/:id", { schema: { params: id, body: PatchBoulderBody } }, async (req) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return patchBoulderEntry(opts, member, req.params.id, req.body, req.traceId);
  });

  app.post("/v1/boulder-entries/:id/cancel", { schema: { params: id, body: ReasonBody } }, async (req) =>
    cancelEntry(opts, await loadMember(opts, req), req.params.id, req.body.reason, req.traceId),
  );

  app.get("/v1/boulder-rates", { schema: { querystring: ListRatesQuery } }, async (req) =>
    listBoulderRates(opts.db, await loadMember(opts, req), req.query),
  );

  app.post("/v1/boulder-rates", { schema: { body: CreateRateBody } }, async (req, reply) =>
    reply.status(201).send(await createBoulderRate(opts, await loadMember(opts, req), req.body, req.traceId)),
  );

  app.patch("/v1/boulder-rates/:id", { schema: { params: id, body: PatchRateBody } }, async (req) =>
    patchBoulderRate(opts, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );
}
