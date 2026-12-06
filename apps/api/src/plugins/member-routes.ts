import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { loadMember } from "../member.ts";
import {
  CreateMemberBody,
  createMember,
  listMembers,
  resetOperatorPassword,
  UpdateMemberBody,
  updateMember,
} from "../members/members.ts";
import { getSettings, putSettings, SettingsBody } from "../plants/settings.ts";
import { requireFresh2FA } from "../security/fresh-2fa.ts";

/** Plant settings and members (docs/spec/calc-posting.md §20 "settings, members"). */
export async function memberRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth; redis: Redis }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const id = z.object({ id: z.uuid() });

  app.get("/v1/plants/:id/settings", { schema: { params: id } }, async (req) =>
    getSettings(opts.db, await loadMember(opts, req), req.params.id),
  );
  app.put("/v1/plants/:id/settings", { schema: { params: id, body: SettingsBody } }, async (req) =>
    putSettings(opts.db, await loadMember(opts, req), req.params.id, req.body, req.traceId),
  );

  app.get("/v1/members", async (req) => listMembers(opts.db, await loadMember(opts, req)));
  app.post("/v1/members", { schema: { body: CreateMemberBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    const created = await createMember(opts, member, req.body, req.traceId, () =>
      requireFresh2FA(opts, member, req),
    );
    return reply.status(201).send(created);
  });
  app.put("/v1/members/:id", { schema: { params: id, body: UpdateMemberBody } }, async (req) => {
    const member = await loadMember(opts, req);
    return updateMember(opts.db, member, req.params.id, req.body, req.traceId, () =>
      requireFresh2FA(opts, member, req),
    );
  });

  app.post("/v1/members/:id/reset-password", { schema: { params: id } }, async (req, reply) => {
    const res = await resetOperatorPassword(opts, await loadMember(opts, req), req.params.id, req.traceId);
    // Shown once: never cached.
    return reply.header("cache-control", "no-store").send(res);
  });
}
