import type { Db } from "@crusherdesk/db";
import { AppError, can, PURGE_DRAIN_JOB, QUEUES } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import type { Logger } from "pino";
import type { Auth } from "../auth.ts";
import { type Jobs, PURGE_FILES_OPTS } from "../jobs.ts";
import { logEvent } from "../logger.ts";
import { loadMember } from "../member.ts";
import {
  BinQuery,
  IdsBody,
  listBin,
  purgeFromBin,
  RestoreBody,
  restoreFromBin,
} from "../recycle/recycle-bin.ts";
import { requireFresh2FA } from "../security/fresh-2fa.ts";

/** Recycle Bin: list, restore, and the owner's purge behind a fresh authenticator code (§19). */
export async function binRoutes(
  base: FastifyInstance,
  opts: { db: Db; auth: Auth; redis: Redis; jobs: Jobs; log: Logger },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get("/v1/recycle-bin", { schema: { querystring: BinQuery } }, async (req) =>
    listBin(opts.db, await loadMember(opts, req), req.query),
  );

  app.post("/v1/recycle-bin/restore", { schema: { body: RestoreBody } }, async (req) =>
    restoreFromBin(opts.db, await loadMember(opts, req), req.body.ids, req.traceId, req.body.reason),
  );

  app.post("/v1/recycle-bin/purge", { schema: { body: IdsBody } }, async (req) => {
    const member = await loadMember(opts, req);
    if (!can(member, "record.purge")) throw new AppError("forbidden");
    await requireFresh2FA({ auth: opts.auth, redis: opts.redis }, member, req);
    const res = await purgeFromBin(opts.db, member, req.body.ids);
    // "pending": the clean-up is in the purge_cleanup outbox (committed with the purge) but the
    // queue could not be told; the worker's periodic drain picks it up all the same.
    let files: "queued" | "none" | "pending" = "none";
    if (res.pendingCleanup > 0) {
      try {
        // After the commit: a nudge so the worker drains the outbox now rather than at its next tick.
        await opts.jobs.enqueue(
          QUEUES.purgeFiles,
          PURGE_DRAIN_JOB,
          { account_id: member.accountId },
          PURGE_FILES_OPTS,
        );
        files = "queued";
      } catch (err) {
        files = "pending";
        logEvent(
          opts.log,
          "error",
          "job.failed",
          { queue: QUEUES.purgeFiles, job_id: "enqueue", attempt: 0, error_class: (err as Error).name },
          { trace_id: req.traceId, account_id: member.accountId },
        );
      }
    }
    return { purged: res.purged, by_entity: res.byEntity, files };
  });
}
