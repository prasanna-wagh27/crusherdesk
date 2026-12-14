import type { Db } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import type { OtpProvider } from "../otp/whatsapp-cloud.ts";
import {
  CreateCompanyBody,
  CreateDealerBody,
  createCompany,
  createDealer,
  DirectoryQuery,
  getCompany,
  listCompanies,
  listDealers,
  suggestCompanyCode,
  UpdateSubscriptionBody,
  updateSubscription,
} from "./accounts.ts";
import { OnboardMemberBody, OnboardPlantBody, onboardMember, onboardPlant } from "./onboarding.ts";
import { createQueueMonitor } from "./ops-jobs.ts";
import { opsRoutes } from "./ops-routes.ts";
import {
  finishLogin,
  loadSuperAdmin,
  logout,
  rejectTenantCredentials,
  requireFresh2FA,
  requireRole,
  type SuperAdmin,
  startLogin,
} from "./session.ts";
import { supportRoutes } from "./support-routes.ts";
import { adminCtx } from "./tx.ts";
import { assertTargetHeader, loadWorkspaceAccount } from "./workspace.ts";
import { type WorkspaceDeps, workspaceRoutes } from "./workspace-routes.ts";

/**
 * /v1/super-admin/* (docs/spec/admin-panel.md §7). Isolated from tenant auth: tenant bearer tokens
 * and Better Auth cookies are refused (403) on every route, sessions live in Valkey behind an
 * HttpOnly cookie scoped to this path, and every mutation runs in superAdminTx.
 */
export async function superAdminRoutes(
  base: FastifyInstance,
  opts: WorkspaceDeps & { auth: Auth; db: Db; otp: OtpProvider; support: string; hosts?: string[] },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const p = "/v1/super-admin";
  const id = z.object({ id: z.uuid() });

  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith(`${p}/`) && req.url !== p) return;
    // Only on the console's own host(s) when SUPER_ADMIN_HOSTS is set; elsewhere it doesn't exist.
    if (
      opts.hosts?.length &&
      !opts.hosts.map((x) => x.toLowerCase()).includes(req.hostname.toLowerCase().replace(/:\d+$/, ""))
    )
      throw new AppError("not_found");
    reply.header("cache-control", "no-store");
    rejectTenantCredentials(req);
    // Cross-tenant context lock: /accounts/:id/* needs X-Target-Account-Id = :id, checked first.
    assertTargetHeader(req);
  });

  const session = (req: FastifyRequest) => loadSuperAdmin(opts, req);
  /** Onboarding edits stop at go-live; after that only the owner role (and the workspace rules) apply. */
  const notLive = async (admin: SuperAdmin, accountId: string) => {
    if (admin.role !== "onboarding") return;
    if ((await loadWorkspaceAccount(opts.db, accountId)).stage === "live")
      throw new AppError("forbidden", { reason: "account_live" });
  };
  const stepUp = (admin: SuperAdmin, req: FastifyRequest) => () => requireFresh2FA(opts, admin, req);

  app.post(
    `${p}/auth/login`,
    {
      schema: {
        body: z.object({ email: z.email().max(200), password: z.string().min(1).max(128) }).strict(),
      },
    },
    async (req) => ({
      challenge: await startLogin(opts, req.body.email, req.body.password),
      totp_required: true,
    }),
  );
  app.post(
    `${p}/auth/verify-totp`,
    {
      schema: {
        body: z
          .object({ challenge: z.string().min(20).max(200), code: z.string().regex(/^\d{6}$/) })
          .strict(),
      },
    },
    async (req, reply) => ({ admin: await finishLogin(opts, req.body.challenge, req.body.code, reply) }),
  );
  app.post(`${p}/auth/logout`, async (req, reply) => {
    await logout(opts, req, reply);
    return { ok: true };
  });
  app.get(`${p}/auth/me`, async (req) => ({ admin: await session(req) }));

  // --- companies ---
  app.get(`${p}/accounts`, { schema: { querystring: DirectoryQuery } }, async (req) => {
    requireRole(await session(req), "onboarding", "billing", "support");
    return listCompanies(opts.db, req.query);
  });
  app.get(
    `${p}/accounts/suggest-code`,
    { schema: { querystring: z.object({ name: z.string().trim().min(1).max(120) }) } },
    async (req) => {
      requireRole(await session(req), "onboarding", "billing");
      return { company_code: await suggestCompanyCode(opts.db, req.query.name) };
    },
  );
  app.post(`${p}/accounts`, { schema: { body: CreateCompanyBody } }, async (req, reply) => {
    const admin = await session(req);
    requireRole(admin, "onboarding", "billing");
    return reply.status(201).send(await createCompany(opts.db, adminCtx(admin, req), req.body));
  });
  app.get(`${p}/accounts/:id`, { schema: { params: id } }, async (req) => {
    requireRole(await session(req), "onboarding", "billing", "support");
    return getCompany(opts.db, req.params.id);
  });
  app.patch(
    `${p}/accounts/:id/subscription`,
    { schema: { params: id, body: UpdateSubscriptionBody } },
    async (req) => {
      const admin = await session(req);
      requireRole(admin, "billing");
      return updateSubscription(opts.db, adminCtx(admin, req), req.params.id, req.body, stepUp(admin, req));
    },
  );

  // --- onboarding steps 2 and 3 ---
  app.post(
    `${p}/accounts/:id/plants`,
    { schema: { params: id, body: OnboardPlantBody } },
    async (req, reply) => {
      const admin = await session(req);
      requireRole(admin, "onboarding");
      await notLive(admin, req.params.id);
      return reply
        .status(201)
        .send(await onboardPlant(opts.db, adminCtx(admin, req), req.params.id, req.body));
    },
  );
  app.post(
    `${p}/accounts/:id/members`,
    { schema: { params: id, body: OnboardMemberBody } },
    async (req, reply) => {
      const admin = await session(req);
      requireRole(admin, "onboarding");
      await notLive(admin, req.params.id);
      reply.header("cache-control", "no-store");
      return reply.status(201).send(await onboardMember(opts, adminCtx(admin, req), req.params.id, req.body));
    },
  );

  // --- dealers ---
  app.get(`${p}/dealers`, async (req) => {
    requireRole(await session(req), "onboarding", "billing");
    return listDealers(opts.db);
  });
  app.post(`${p}/dealers`, { schema: { body: CreateDealerBody } }, async (req, reply) => {
    const admin = await session(req);
    requireRole(admin, "billing");
    return reply.status(201).send(await createDealer(opts.db, adminCtx(admin, req), req.body));
  });

  // --- workspace, onboarding steps 4 and 6 ---
  await app.register(workspaceRoutes, opts);
  // --- recovery, support cases, diagnostics, WhatsApp OTP ops ---
  await app.register(supportRoutes, opts);

  // --- slice 4: overview, fleet, jobs, team, audit ---
  const queues = createQueueMonitor(opts.redis);
  app.addHook("onClose", () => queues.close());
  await app.register(opsRoutes, { ...opts, queues });

  // Unknown console paths still refuse tenant tokens (onRequest) and then 404.
  app.all(`${p}/*`, async () => {
    throw new AppError("not_found");
  });
}
