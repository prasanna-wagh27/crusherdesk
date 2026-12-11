import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import {
  CreateFuelBody,
  CreateMachineryBody,
  cancelFuel,
  createFuelEntry,
  createMachinery,
  ListFuelQuery,
  ListMachineryQuery,
  listFuelEntries,
  listMachinery,
  PatchFuelBody,
  PatchMachineryBody,
  patchFuelEntry,
  patchMachinery,
} from "../fuel/rest.ts";
import { assertOnlineWrites, loadMember } from "../member.ts";
import { ReasonBody } from "../trips/lifecycle.ts";

/** The diesel log and the machinery list, online (Fuel & Boulder spec §7). Devices use sync push. */
export async function fuelRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const id = z.object({ id: z.uuid() });

  app.get("/v1/fuel/entries", { schema: { querystring: ListFuelQuery } }, async (req) =>
    listFuelEntries(opts.db, await loadMember(opts, req), req.query),
  );

  app.post("/v1/fuel/entries", { schema: { body: CreateFuelBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return reply.status(201).send(await createFuelEntry(opts, member, req.body, req.traceId));
  });

  app.patch("/v1/fuel/entries/:id", { schema: { params: id, body: PatchFuelBody } }, async (req) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return patchFuelEntry(opts, member, req.params.id, req.body, req.traceId);
  });

  app.post("/v1/fuel/entries/:id/cancel", { schema: { params: id, body: ReasonBody } }, async (req) =>
    cancelFuel(opts, await loadMember(opts, req), req.params.id, req.body.reason, req.traceId),
  );

  app.get("/v1/machinery", { schema: { querystring: ListMachineryQuery } }, async (req) =>
    listMachinery(opts.db, await loadMember(opts, req), req.query),
  );

  app.post("/v1/machinery", { schema: { body: CreateMachineryBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return reply.status(201).send(await createMachinery(opts, member, req.body, req.traceId));
  });

  app.patch("/v1/machinery/:id", { schema: { params: id, body: PatchMachineryBody } }, async (req) => {
    const member = await loadMember(opts, req);
    assertOnlineWrites(member);
    return patchMachinery(opts, member, req.params.id, req.body, req.traceId);
  });
}
