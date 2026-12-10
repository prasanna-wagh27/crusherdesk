import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { assertOnlineWrites, loadMember } from "../member.ts";
import { CreateTripBody, createTrip } from "../trips/create-trip.ts";
import {
  cancelTrip,
  ListTripsQuery,
  listTrips,
  lookupTrip,
  markPrinted,
  ReasonBody,
  RejectBody,
  rejectTrip,
  SignBody,
  signTrip,
} from "../trips/lifecycle.ts";

/** Online trip entry (WEB series), search, lookup and the lifecycle exits: sign, cancel, reject. */
export async function tripRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const id = z.object({ id: z.uuid() });

  app.post("/v1/trips", { schema: { body: CreateTripBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    const created = await createTrip(opts, member, req.body, req.traceId);
    return reply.status(201).send(created);
  });

  app.get("/v1/trips", { schema: { querystring: ListTripsQuery } }, async (req) =>
    listTrips(opts.db, await loadMember(opts, req), req.query),
  );

  app.get(
    "/v1/trips/lookup",
    { schema: { querystring: z.object({ challan_no: z.string().trim().min(1).max(30) }) } },
    async (req) => lookupTrip(opts.db, await loadMember(opts, req), req.query.challan_no),
  );

  app.post("/v1/trips/:id/sign", { schema: { params: id, body: SignBody } }, async (req) =>
    signTrip(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );

  app.post("/v1/trips/:id/mark-printed", { schema: { params: id } }, async (req) =>
    markPrinted(opts.db, await loadMember(opts, req), req.params.id, req.traceId),
  );

  app.post("/v1/trips/:id/cancel", { schema: { params: id, body: ReasonBody } }, async (req) =>
    cancelTrip(opts.db, await loadMember(opts, req), req.params.id, req.body.reason, req.traceId),
  );

  app.post("/v1/trips/:id/reject", { schema: { params: id, body: RejectBody } }, async (req) =>
    rejectTrip(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );
}
