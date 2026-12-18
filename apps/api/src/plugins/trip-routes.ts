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
import {
  BinTripBody,
  binTrip,
  EditTripBody,
  editTrip,
  RestoreTripBody,
  restoreTrip,
} from "../trips/trip-change-routes.ts";
import { tripHistory } from "../trips/trip-changes.ts";

/**
 * Online trip entry (WEB series), search, lookup, the lifecycle exits (sign, cancel, reject) and the
 * audited changes: edit, Bin, restore and history (each with a reason).
 */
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

  app.patch("/v1/trips/:id", { schema: { params: id, body: EditTripBody } }, async (req) =>
    editTrip(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );

  app.post("/v1/trips/:id/bin", { schema: { params: id, body: BinTripBody } }, async (req) =>
    binTrip(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );

  app.post("/v1/trips/:id/restore", { schema: { params: id, body: RestoreTripBody } }, async (req) =>
    restoreTrip(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );

  app.get("/v1/trips/:id/history", { schema: { params: id } }, async (req) =>
    tripHistory(opts.db, await loadMember(opts, req), req.params.id),
  );
}
