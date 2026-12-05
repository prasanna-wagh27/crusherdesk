import type { Db } from "@crusherdesk/db";
import { AppError, can, DevicePlatform } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import type { Logger } from "pino";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { listDevices, registerDevice, revokeDevice, topUpBlock } from "../devices/devices.ts";
import { logEvent } from "../logger.ts";
import { loadMember } from "../member.ts";
import { requireFresh2FA } from "../security/fresh-2fa.ts";
import { PullQuery, pullRows } from "../sync/pull.ts";
import { PushBody, pushOps } from "../sync/push.ts";

interface SyncRouteOpts {
  db: Db;
  auth: Auth;
  log: Logger;
  redis: Redis;
  pushPerSec: number;
}

/** Devices, number blocks, push and pull (docs/spec/sync-numbering.md "Endpoints"). */
export async function syncRoutes(base: FastifyInstance, opts: SyncRouteOpts) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const deps = { db: opts.db, auth: opts.auth };

  app.post(
    "/v1/devices/register",
    { schema: { body: z.object({ platform: DevicePlatform, app_version: z.string().max(40).optional() }) } },
    async (req, reply) => {
      const member = await loadMember(deps, req, { requireDevice: false });
      const device = await registerDevice(opts.db, member, req.body);
      logEvent(
        opts.log,
        "info",
        "sync.device.register",
        { platform: req.body.platform, blocks: device.blocks.length },
        { trace_id: req.traceId, account_id: member.accountId, device_id: device.id },
      );
      return reply.status(201).send(device);
    },
  );

  app.get("/v1/devices", async (req) => ({
    devices: await listDevices(opts.db, await loadMember(deps, req)),
  }));

  app.post("/v1/devices/:id/revoke", { schema: { params: z.object({ id: z.uuid() }) } }, async (req) => {
    const member = await loadMember(deps, req);
    if (!can(member, "devices")) throw new AppError("forbidden");
    await requireFresh2FA({ auth: opts.auth, redis: opts.redis }, member, req);
    return revokeDevice(opts.db, member, req.params.id, req.traceId);
  });

  app.post(
    "/v1/numbering/blocks",
    { schema: { body: z.object({ series_id: z.uuid() }) } },
    async (req, reply) => {
      const member = await loadMember(deps, req);
      const { block, issued } = await topUpBlock(opts.db, member, req.body.series_id);
      if (issued) {
        logEvent(
          opts.log,
          "info",
          "sync.block.issued",
          { series_id: block.series_id, start_no: block.start_no, end_no: block.end_no },
          { trace_id: req.traceId, account_id: member.accountId, device_id: member.deviceId ?? undefined },
        );
      }
      return reply.status(issued ? 201 : 200).send({ block });
    },
  );

  app.post(
    "/v1/sync/push",
    {
      schema: { body: PushBody },
      config: { rateLimit: { max: opts.pushPerSec, timeWindow: "1 second" } },
    },
    async (req) =>
      pushOps({ db: opts.db, log: opts.log }, await loadMember(deps, req), req.body, req.traceId),
  );

  app.get("/v1/sync/pull", { schema: { querystring: PullQuery } }, async (req) =>
    pullRows({ db: opts.db, log: opts.log }, await loadMember(deps, req), req.query),
  );
}
