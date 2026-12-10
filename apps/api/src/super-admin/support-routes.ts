import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { Db } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { revokeDevice } from "../devices/devices.ts";
import type { Jobs } from "../jobs.ts";
import type { WhatsAppOtp } from "../otp/whatsapp-cloud.ts";
import {
  Reset2faBody,
  ResetPasswordBody,
  RevokeDeviceBody,
  resetMemberPassword,
  resetOwner2fa,
  resetTarget,
} from "./recovery.ts";
import { loadSuperAdmin, requireFresh2FA, requireRole, type SuperAdminDeps } from "./session.ts";
import {
  BUNDLE_FILES,
  buildBundle,
  bundleFile,
  CasesQuery,
  DiagQuery,
  getCase,
  listCases,
  queryDiag,
  UpdateCaseBody,
  updateCase,
} from "./support.ts";
import { adminCtx, superAdminTx } from "./tx.ts";
import { loadWorkspaceAccount, workspaceWrite } from "./workspace.ts";

export interface SupportDeps extends SuperAdminDeps {
  db: Db;
  auth: Auth;
  jobs: Jobs;
  otp: WhatsAppOtp;
  /** `/srv/support` */
  support: string;
  secret: string;
}

const MIME: Record<string, string> = {
  "manifest.json": "application/json",
  "case.json": "application/json",
  "logs.ndjson": "application/x-ndjson",
};

/**
 * Slice 3: emergency recovery (/accounts/:id/*, so the X-Target-Account-Id lock already ran),
 * support cases, the diag_logs explorer, support bundles and the WhatsApp OTP health panel.
 */
export async function supportRoutes(base: FastifyInstance, opts: SupportDeps) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const p = "/v1/super-admin";
  const acct = `${p}/accounts/:id`;
  const db = opts.db;
  const id = z.object({ id: z.uuid() });

  // ------------------------------------------------------------ recovery
  app.post(`${acct}/owner/reset-2fa`, { schema: { params: id, body: Reset2faBody } }, async (req) => {
    const admin = await loadSuperAdmin(opts, req);
    requireRole(admin); // owner role only
    await requireFresh2FA(opts, admin, req);
    return resetOwner2fa(db, adminCtx(admin, req), req.params.id, req.body);
  });

  app.post(
    `${acct}/members/:uid/reset-password`,
    { schema: { params: z.object({ id: z.uuid(), uid: z.uuid() }), body: ResetPasswordBody } },
    async (req, reply) => {
      const admin = await loadSuperAdmin(opts, req);
      requireRole(admin, "onboarding", "support");
      const account = await loadWorkspaceAccount(db, req.params.id);
      if (admin.role === "onboarding" && account.stage === "live")
        throw new AppError("forbidden", { reason: "account_live" });
      const target = await resetTarget(db, req.params.id, req.params.uid);
      if (target.role === "owner") {
        // The Company Admin's password is the company's key: support may not, and a fresh code is needed.
        if (admin.role === "support") throw new AppError("forbidden", { reason: "owner_target" });
        await requireFresh2FA(opts, admin, req);
      }
      reply.header("cache-control", "no-store");
      return resetMemberPassword(
        opts,
        adminCtx(admin, req),
        req.params.id,
        req.params.uid,
        req.body,
        target.role,
      );
    },
  );

  app.post(
    `${acct}/devices/:did/revoke`,
    { schema: { params: z.object({ id: z.uuid(), did: z.uuid() }), body: RevokeDeviceBody } },
    async (req) => {
      const admin = await loadSuperAdmin(opts, req);
      requireRole(admin, "support");
      await requireFresh2FA(opts, admin, req);
      const account = await loadWorkspaceAccount(db, req.params.id);
      return workspaceWrite(
        opts,
        adminCtx(admin, req),
        account,
        { code: null, note: req.body.reason_note },
        "device.revoke",
        (w) => revokeDevice(w.db, w.member, req.params.did, req.traceId),
        { device_id: req.params.did },
      );
    },
  );

  // ------------------------------------------------------------ support cases and bundles
  const caseId = z.object({ id: z.uuid() });
  app.get(`${p}/support-cases`, { schema: { querystring: CasesQuery } }, async (req) => {
    requireRole(await loadSuperAdmin(opts, req), "support");
    return { cases: await listCases(db, req.query) };
  });
  app.get(`${p}/support-cases/:id`, { schema: { params: caseId } }, async (req) => {
    requireRole(await loadSuperAdmin(opts, req), "support");
    return getCase(db, req.params.id);
  });
  app.patch(`${p}/support-cases/:id`, { schema: { params: caseId, body: UpdateCaseBody } }, async (req) => {
    const admin = await loadSuperAdmin(opts, req);
    requireRole(admin, "support");
    return updateCase(db, adminCtx(admin, req), req.params.id, req.body);
  });
  app.post(`${p}/support-cases/:id/bundle`, { schema: { params: caseId } }, async (req, reply) => {
    const admin = await loadSuperAdmin(opts, req);
    requireRole(admin, "support");
    await requireFresh2FA(opts, admin, req);
    return reply
      .status(201)
      .send(
        await buildBundle(
          { db, root: opts.support, secret: opts.secret },
          adminCtx(admin, req),
          req.params.id,
        ),
      );
  });
  app.get(
    `${p}/support-cases/:id/bundle/download`,
    {
      schema: {
        params: caseId,
        querystring: z.object({
          exp: z.coerce.number().int().positive(),
          sig: z.string().regex(/^[0-9a-f]{64}$/),
          file: z.enum(BUNDLE_FILES),
        }),
      },
    },
    async (req, reply) => {
      const admin = await loadSuperAdmin(opts, req);
      requireRole(admin, "support");
      const f = await bundleFile(
        { db, root: opts.support, secret: opts.secret },
        adminCtx(admin, req),
        req.params.id,
        req.query,
      );
      const info = await stat(f.path).catch(() => null);
      if (!info?.isFile()) throw new AppError("not_found", { entity: "bundle" });
      return reply
        .header("content-type", MIME[req.query.file] ?? "application/octet-stream")
        .header("content-disposition", `attachment; filename="${f.name}"`)
        .header("content-length", info.size)
        .send(createReadStream(f.path));
    },
  );

  // ------------------------------------------------------------ diagnostics
  app.get(`${p}/diag-logs`, { schema: { querystring: DiagQuery } }, async (req) => {
    requireRole(await loadSuperAdmin(opts, req), "support");
    return queryDiag(db, req.query);
  });

  // ------------------------------------------------------------ WhatsApp OTP ops
  app.get(`${p}/otp/health`, async (req) => {
    requireRole(await loadSuperAdmin(opts, req), "support");
    return opts.otp.health();
  });
  app.post(
    `${p}/otp/test-send`,
    { schema: { body: z.object({ phone: z.string().trim().min(10).max(20) }).strict() } },
    async (req) => {
      const admin = await loadSuperAdmin(opts, req);
      requireRole(admin, "support");
      // The audit row never holds the number; the send itself counts against the daily quota.
      return superAdminTx(db, adminCtx(admin, req), null, { action: "otp.test_send" }, () =>
        opts.otp.send(req.body.phone),
      );
    },
  );
}
