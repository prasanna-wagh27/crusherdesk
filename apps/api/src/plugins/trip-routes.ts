import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, DevicePlatform, newId } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { loadMember } from "../member.ts";
import { CreateTripBody, createTrip } from "../trips/create-trip.ts";

/** POST /v1/devices/register (web for now) and POST /v1/trips (online entry, WEB series). */
export async function tripRoutes(base: FastifyInstance, opts: { db: Db; auth: Auth }) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/v1/devices/register",
    { schema: { body: z.object({ platform: DevicePlatform, app_version: z.string().max(40).optional() }) } },
    async (req, reply) => {
      // Mobile/desktop registration hands out a device code + number blocks (sync slice).
      if (req.body.platform !== "web") throw new AppError("validation", { keys: ["platform_not_supported"] });
      const member = await loadMember(opts, req, { requireDevice: false });
      const id = newId();
      await withTenant(opts.db, member.accountId, (tx) =>
        tx.insert(schema.devices).values({
          id,
          accountId: member.accountId,
          userId: member.userId,
          platform: "web",
          appVersion: req.body.app_version ?? null,
          lastSeenAt: new Date(),
          createdBy: member.userId,
        }),
      );
      return reply.status(201).send({ id, code: null });
    },
  );

  app.post("/v1/trips", { schema: { body: CreateTripBody } }, async (req, reply) => {
    const member = await loadMember(opts, req);
    const created = await createTrip(opts, member, req.body, req.traceId);
    return reply.status(201).send(created);
  });
}
