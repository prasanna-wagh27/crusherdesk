import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Auth } from "../auth.ts";
import { MasterParams, MasterQuery, searchMasters } from "../masters/search.ts";
import { loadMember } from "../member.ts";

/** GET /v1/masters/:entity: online master search. */
export async function mastersRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  app.get(
    "/v1/masters/:entity",
    { schema: { params: MasterParams, querystring: MasterQuery } },
    async (req) => searchMasters(opts.db, await loadMember(opts, req), req.params.entity, req.query),
  );
}
