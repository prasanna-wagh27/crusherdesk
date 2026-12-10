import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { WhatsAppOtp } from "../otp/whatsapp-cloud.ts";
import {
  AuditQuery,
  CreateAdminBody,
  createAdmin,
  DrDrillBody,
  exportAuditCsv,
  FleetQuery,
  fleet,
  listAudit,
  listTeam,
  ocrStats,
  overview,
  quickSearch,
  recordDrDrill,
  TeamQuery,
  UpdateAdminBody,
  updateAdmin,
  updateVersionPolicy,
  VersionPolicyBody,
} from "./ops.ts";
import type { QueueMonitor } from "./ops-jobs.ts";
import { failedJobs, MONITORED_QUEUES, QueueParam, queueCounts, retryJob } from "./ops-jobs.ts";
import { loadSuperAdmin, requireFresh2FA, requireRole, type SuperAdminDeps } from "./session.ts";
import { adminCtx, superAdminTx } from "./tx.ts";

export interface OpsRouteDeps extends SuperAdminDeps {
  db: Db;
  otp: WhatsAppOtp;
  queues: QueueMonitor;
}

/**
 * Slice 4 ops console: overview, DR drill log, fleet + APK policy, BullMQ monitor, super-admin
 * team, immutable audit explorer. RBAC per docs/spec/admin-panel.md §7; the owner role passes
 * every `requireRole`, and `requireRole(admin)` with no roles means owner only.
 */
export async function opsRoutes(base: FastifyInstance, opts: OpsRouteDeps) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const p = "/v1/super-admin";
  const db = opts.db;
  const me = (req: Parameters<typeof loadSuperAdmin>[1]) => loadSuperAdmin(opts, req);

  app.get(`${p}/overview`, async (req) => {
    await me(req);
    return overview(opts);
  });

  app.get(
    `${p}/search`,
    { schema: { querystring: z.object({ q: z.string().trim().min(2).max(40) }) } },
    async (req) => {
      const admin = await me(req);
      return quickSearch(db, req.query.q, admin.role === "owner" || admin.role === "support");
    },
  );

  app.post(`${p}/backups/dr-drill`, { schema: { body: DrDrillBody } }, async (req, reply) => {
    const admin = await me(req);
    requireRole(admin); // owner only
    return reply.status(201).send(await recordDrDrill(db, adminCtx(admin, req), req.body));
  });

  // ---- fleet and APK policy
  app.get(`${p}/fleet`, { schema: { querystring: FleetQuery } }, async (req) => {
    requireRole(await me(req), "support");
    return fleet(db, req.query);
  });
  app.patch(`${p}/fleet/version-policy`, { schema: { body: VersionPolicyBody } }, async (req) => {
    const admin = await me(req);
    requireRole(admin, "support");
    await requireFresh2FA(opts, admin, req);
    return updateVersionPolicy(db, adminCtx(admin, req), req.body);
  });

  // ---- BullMQ and OCR
  app.get(
    `${p}/jobs`,
    {
      schema: {
        querystring: z.object({
          queue: QueueParam.optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
    },
    async (req) => {
      requireRole(await me(req), "support");
      return {
        queues: await queueCounts(opts.queues),
        failed: await failedJobs(
          opts.queues,
          req.query.queue ? [req.query.queue] : MONITORED_QUEUES,
          req.query.limit,
        ),
        ocr: await ocrStats(db, 7),
      };
    },
  );
  app.post(
    `${p}/jobs/:queue/:jobId/retry`,
    { schema: { params: z.object({ queue: QueueParam, jobId: z.string().min(1).max(200) }) } },
    async (req) => {
      const admin = await me(req);
      requireRole(admin, "support");
      const { queue, jobId } = req.params;
      return superAdminTx(
        db,
        adminCtx(admin, req),
        null,
        { action: "job.retry", metadata: { queue, job_id: jobId } },
        async () => {
          const job = await retryJob(opts.queues, queue, jobId);
          return { retried: true, job };
        },
      );
    },
  );

  // ---- super-admin team
  app.get(`${p}/team`, { schema: { querystring: TeamQuery } }, async (req) => {
    const admin = await me(req);
    requireRole(admin, "support");
    // Only the owner role may see deactivated admins; everyone else gets the active roster.
    return listTeam(db, req.query.include_inactive === "true" && admin.role === "owner");
  });
  app.post(`${p}/team`, { schema: { body: CreateAdminBody } }, async (req, reply) => {
    const admin = await me(req);
    requireRole(admin);
    await requireFresh2FA(opts, admin, req);
    reply.header("cache-control", "no-store");
    return reply.status(201).send(await createAdmin(db, adminCtx(admin, req), opts.totpKey, req.body));
  });
  app.patch(
    `${p}/team/:id`,
    { schema: { params: z.object({ id: z.uuid() }), body: UpdateAdminBody } },
    async (req) => {
      const admin = await me(req);
      requireRole(admin);
      await requireFresh2FA(opts, admin, req);
      return updateAdmin(db, adminCtx(admin, req), req.params.id, req.body);
    },
  );

  // ---- immutable audit log
  app.get(`${p}/audit-logs`, { schema: { querystring: AuditQuery } }, async (req) => {
    requireRole(await me(req));
    return listAudit(db, req.query);
  });
  app.get(`${p}/audit-logs/export.csv`, { schema: { querystring: AuditQuery } }, async (req, reply) => {
    const admin = await me(req);
    requireRole(admin);
    const csv = await exportAuditCsv(db, adminCtx(admin, req), req.query);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      )
      .send(csv);
  });
}
