import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Auth } from "../auth.ts";
import { loadMember } from "../member.ts";
import { CreateTripBody, createTrip } from "../trips/create-trip.ts";

/** POST /v1/trips: online entry from web devices, WEB series. */
export async function tripRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.post("/v1/trips", { schema: { body: CreateTripBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    const created = await createTrip(opts, member, req.body, req.traceId);
    return reply.status(201).send(created);
  });
}
