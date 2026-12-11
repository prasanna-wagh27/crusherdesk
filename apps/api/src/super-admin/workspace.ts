import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import { AppError, financialYearCode, newId, SyncAction } from "@crusherdesk/shared";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { Jobs } from "../jobs.ts";
import { type Member, OUTGRID_ACTOR } from "../member.ts";
import { applyOp } from "../sync/handlers.ts";
import type { SuperAdmin } from "./session.ts";
import { type AdminCtx, type AuditEntry, type AuditSink, superAdminTx } from "./tx.ts";

// Full-access company workspace (docs/spec/admin-panel.md §4). The console never writes tenant
// tables itself: it runs Phase 1's own domain services (the same functions the web and Android
// routes call) as a synthetic owner of the target company, inside one super_admin_tx. The
// services open their own tenant write transactions; on the console's transaction those become
// savepoints, so the account sync lock, the stamp_row trigger (server_seq), postings and the
// tenant audit rows all commit together with the super_admin_audit_log row, or not at all.

export const TARGET_HEADER = "x-target-account-id";
export const REASON_NOTE_HEADER = "x-reason-note";
export const CASE_ID_HEADER = "x-case-id";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT_PATH = /^\/v1\/super-admin\/accounts\/([^/?]+)\//;

/**
 * Cross-tenant context lock: every route under /accounts/:id/ (company detail, subscription,
 * onboarding steps, workspace) must carry X-Target-Account-Id equal to :id. Pure header and URL
 * check, run from an onRequest hook, so a missing or wrong target is refused before the session,
 * Valkey or Postgres is touched.
 */
export function assertTargetHeader(req: Pick<FastifyRequest, "url" | "headers">): void {
  const path = req.url.split("?")[0] ?? "";
  const m = ACCOUNT_PATH.exec(`${path}/`);
  if (!m) return;
  const id = decodeURIComponent(m[1]!);
  if (id === "suggest-code") return;
  const header = req.headers[TARGET_HEADER];
  const target = typeof header === "string" ? header.trim() : "";
  if (!target) throw new AppError("validation", { fields: [`header/${TARGET_HEADER}`], keys: ["required"] });
  if (!UUID_RE.test(target) || target.toLowerCase() !== id.toLowerCase())
    throw new AppError("forbidden", { reason: "target_mismatch" });
}

export interface WorkspaceAccount {
  id: string;
  code: string;
  name: string;
  stage: string;
  status: string;
}

export async function loadWorkspaceAccount(db: Db, id: string): Promise<WorkspaceAccount> {
  return withTenant(db, id, async (tx) => {
    const [a] = await tx.select().from(schema.accounts).where(eq(schema.accounts.id, id));
    if (!a) throw new AppError("not_found", { entity: "account" });
    return { id: a.id, code: a.companyCode, name: a.name, stage: a.onboardingStage, status: a.status };
  });
}

export interface Reason {
  code: string | null;
  note: string | null;
}

function header(req: Pick<FastifyRequest, "headers">, name: string): string | null {
  const v = req.headers[name];
  const s = typeof v === "string" ? v.trim().slice(0, 300) : "";
  return s || null;
}

/**
 * Workspace RBAC. owner: everything. onboarding: only companies that are not live yet.
 * support: reads, and edits whose financial ones need a reason note or a case id. billing: none.
 */
export function authorizeWorkspace(
  admin: SuperAdmin,
  account: WorkspaceAccount,
  access: { write: boolean; financial: boolean },
  req: Pick<FastifyRequest, "headers">,
): Reason {
  const reason: Reason = { code: header(req, CASE_ID_HEADER), note: header(req, REASON_NOTE_HEADER) };
  switch (admin.role) {
    case "owner":
      break;
    case "onboarding":
      if (account.stage === "live") throw new AppError("forbidden", { reason: "account_live" });
      break;
    case "support":
      if (access.write && access.financial && !reason.code && !reason.note)
        throw new AppError("validation", {
          fields: [`header/${REASON_NOTE_HEADER}`],
          keys: ["reason_required"],
        });
      break;
    default:
      throw new AppError("forbidden", { reason: "no_workspace_access" });
  }
  return reason;
}

/** Entities whose edits carry money, rates or stock the company is accountable for. */
const NON_FINANCIAL_ENTITIES = new Set(["vehicles", "materials", "party_sites", "machinery"]);
export const isFinancialEntity = (entity: string) => !NON_FINANCIAL_ENTITIES.has(entity);

/** The synthetic owner the Phase 1 services act as; sees every live plant of the company. */
export async function workspaceMember(tx: Tx, account: WorkspaceAccount): Promise<Member> {
  const plants = await tx
    .select({ id: schema.plants.id })
    .from(schema.plants)
    .where(and(eq(schema.plants.accountId, account.id), isNull(schema.plants.deletedAt)))
    .orderBy(asc(schema.plants.code));
  return {
    accountId: account.id,
    userId: OUTGRID_ACTOR,
    role: "owner",
    plantIds: plants.map((p) => p.id),
    hideMoney: false,
    historyDays: null,
    permissions: {},
    deviceId: null,
    deviceCode: null,
    twoFactor: true,
    // The console may fix a company in grace or read_only; the gate only stops the company's own apps.
    accountStatus: "active",
  };
}

/**
 * Trips need a device (trips.device_id): the console enters them as the company's WEB series on one
 * "outgrid-console" web device per company, owned by the Company Admin's user row.
 */
export async function consoleDeviceId(tx: Tx, account: WorkspaceAccount): Promise<string> {
  const d = schema.devices;
  const [found] = await tx
    .select({ id: d.id })
    .from(d)
    .where(
      and(
        eq(d.accountId, account.id),
        eq(d.platform, "web"),
        eq(d.appVersion, CONSOLE_APP),
        isNull(d.revokedAt),
        isNull(d.deletedAt),
      ),
    );
  if (found) return found.id;
  const [a] = await tx
    .select({ owner: schema.accounts.ownerUserId })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, account.id));
  if (!a?.owner) throw new AppError("locked", { reason: "owner_required_first" });
  const id = newId();
  await tx.insert(d).values({
    id,
    accountId: account.id,
    userId: a.owner,
    platform: "web",
    appVersion: CONSOLE_APP,
    createdBy: OUTGRID_ACTOR,
    updatedBy: OUTGRID_ACTOR,
  });
  return id;
}

export const CONSOLE_APP = "outgrid-console";

/**
 * The purge function (purge_records) only accepts an active owner membership as its actor, so a
 * purge from the console runs as the Company Admin's user id; the real actor, reason and the fresh
 * 2FA are in super_admin_audit_log under the same trace_id.
 */
export async function purgeActor(tx: Tx, account: WorkspaceAccount): Promise<string> {
  const [a] = await tx
    .select({ owner: schema.accounts.ownerUserId })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, account.id));
  if (!a?.owner) throw new AppError("locked", { reason: "owner_required_first" });
  return a.owner;
}

export async function workspaceReader(db: Db, account: WorkspaceAccount): Promise<Member> {
  return withTenant(db, account.id, (tx) => workspaceMember(tx, account));
}

export interface WorkspaceTx {
  /** The console's transaction, typed as a Db so Phase 1 services nest their own (savepoints). */
  db: Db;
  tx: Tx;
  member: Member;
  account: WorkspaceAccount;
  audit: AuditSink;
  /** Enqueues only after the console transaction has committed. */
  jobs: Jobs;
}

/** super_admin_tx for the workspace: dual audit + the company's sync lock around the mutation. */
export async function workspaceWrite<T>(
  deps: { db: Db; jobs: Jobs },
  ctx: AdminCtx,
  account: WorkspaceAccount,
  reason: Reason,
  action: string,
  fn: (w: WorkspaceTx) => Promise<T>,
  metadata: Record<string, unknown> = {},
): Promise<T> {
  const pending: Parameters<Jobs["enqueue"]>[] = [];
  const jobs: Jobs = {
    enqueue: async (...args) => {
      pending.push(args);
    },
    close: async () => {},
  };
  const entry: AuditEntry = {
    action: `workspace.${action}`,
    targetCompanyCode: account.code,
    reasonCode: reason.code,
    reasonNote: reason.note,
    metadata,
  };
  const out = await superAdminTx(deps.db, ctx, account.id, entry, async (tx, audit) => {
    const member = await workspaceMember(tx, account);
    const result = await fn({ db: tx as unknown as Db, tx, member, account, audit, jobs });
    // One marker row per console action: the tenant's own audit view shows Outgrid acted, and
    // its trace_id joins the services' rows (actor = the synthetic Outgrid id) to Outgrid's log.
    audit.tenant({ entity: "outgrid_admin", entityId: account.id, action: entry.action });
    return result;
  });
  for (const args of pending) {
    // The purge/export outboxes are committed; a lost nudge is picked up by the worker's drain.
    await deps.jobs.enqueue(...args).catch(() => undefined);
  }
  return out;
}

// ---------------------------------------------------------------- generic master / record ops

export const WorkspaceOpsBody = z
  .object({
    ops: z
      .array(
        z.object({
          entity: z.string().min(1).max(40),
          entity_id: z.uuid().optional(),
          action: SyncAction.default("upsert"),
          payload: z.record(z.string(), z.unknown()).default({}),
          base_version: z.number().int().positive().nullable().default(null),
        }),
      )
      .min(1)
      .max(100),
  })
  .strict();

/**
 * Masters (customers, vehicles, materials, suppliers, sites, rates, opening dues), trip edits,
 * payments, cash and stock records: the same handlers a device push runs (applyOp), so
 * server_seq, postings and credit state follow. All ops of one request apply or none does.
 */
export async function applyWorkspaceOps(
  w: WorkspaceTx,
  traceId: string,
  body: z.infer<typeof WorkspaceOpsBody>,
) {
  const results: {
    entity: string;
    entity_id: string;
    version: number;
    assigned?: { challan_no?: string; entry_no?: string };
    flags?: string[];
  }[] = [];
  for (const raw of body.ops) {
    const entityId = raw.entity_id ?? newId();
    const out = await applyOp(
      w.tx,
      { member: w.member, traceId, serverAt: new Date() },
      {
        op_id: newId(),
        entity: raw.entity,
        entity_id: entityId,
        action: raw.action,
        payload: raw.payload,
        base_version: raw.base_version,
      },
    );
    if (out.status === "rejected") throw new AppError("duplicate_key", { canonical_id: out.canonicalId });
    results.push({
      entity: raw.entity,
      entity_id: entityId,
      version: out.version,
      ...(out.assigned ? { assigned: out.assigned } : {}),
      ...(out.flags?.length ? { flags: out.flags } : {}),
    });
  }
  return { results };
}

// ---------------------------------------------------------------- devices

/** Cabin devices with their challan number blocks (Step 5 and the Devices tab). */
export async function workspaceDevices(db: Db, account: WorkspaceAccount) {
  return withTenant(db, account.id, async (tx) => {
    const d = schema.devices;
    const devices = await tx
      .select({
        id: d.id,
        code: d.code,
        platform: d.platform,
        app_version: d.appVersion,
        user_id: d.userId,
        last_sync_at: d.lastSyncAt,
        last_seen_at: d.lastSeenAt,
        revoked_at: d.revokedAt,
        created_at: d.createdAt,
      })
      .from(d)
      .where(and(eq(d.accountId, account.id), isNull(d.deletedAt)))
      .orderBy(sql`${d.lastSyncAt} desc nulls last`, desc(d.createdAt));
    const b = schema.deviceNumberBlocks;
    const blocks = await tx
      .select({
        device_id: b.deviceId,
        start_no: b.startNo,
        end_no: b.endNo,
        next_no: b.nextNo,
        exhausted_at: b.exhaustedAt,
      })
      .from(b)
      .where(eq(b.accountId, account.id))
      .orderBy(asc(b.startNo));
    return {
      devices: devices.map((x) => {
        const own = blocks.filter((k) => k.device_id === x.id);
        const size = own.reduce((n, k) => n + (k.end_no - k.start_no + 1), 0);
        const used = own.reduce((n, k) => n + (k.next_no - k.start_no), 0);
        return { ...x, challan_blocks: own.length, challan_numbers: size, challan_used: used };
      }),
    };
  });
}

// ---------------------------------------------------------------- export downloads

/** `{company_code}_{plant}_{fy}_CA.xlsx` for the CA workbook; `{company_code}_{report}_{from}_{to}.pdf` otherwise. */
export function exportFilename(
  companyCode: string,
  job: { report: string; params: unknown },
  plantCodes: string[],
): string {
  const p = (job.params ?? {}) as { from?: string; to?: string; format?: string };
  const code = companyCode.toUpperCase();
  if (job.report === "ca_export") {
    const plant = plantCodes.length === 1 ? plantCodes[0] : "ALL";
    return `${code}_${plant}_${p.from ? financialYearCode(p.from) : "FY"}_CA.xlsx`;
  }
  return `${code}_${job.report}_${p.from ?? ""}_${p.to ?? ""}.pdf`;
}

export async function workspaceExportFile(db: Db, account: WorkspaceAccount, exportId: string) {
  return withTenant(db, account.id, async (tx) => {
    const [job] = await tx
      .select()
      .from(schema.exportJobs)
      .where(and(eq(schema.exportJobs.accountId, account.id), eq(schema.exportJobs.id, exportId)));
    if (!job) throw new AppError("not_found", { entity: "export" });
    if (job.status === "failed") throw new AppError("locked", { reason: "export_failed" });
    if (job.status !== "done" || !job.attachmentId)
      throw new AppError("locked", { reason: "export_not_ready" });
    const [att] = await tx
      .select()
      .from(schema.attachments)
      .where(and(eq(schema.attachments.accountId, account.id), eq(schema.attachments.id, job.attachmentId)));
    if (!att) throw new AppError("not_found", { entity: "attachment" });
    const ids = ((job.params as { plant_ids?: string[] }).plant_ids ?? []) as string[];
    const plants = ids.length
      ? await tx
          .select({ code: schema.plants.code })
          .from(schema.plants)
          .where(and(eq(schema.plants.accountId, account.id), inArray(schema.plants.id, ids)))
      : [];
    return {
      storageKey: att.storageKey,
      mime: att.mime ?? "application/octet-stream",
      filename: exportFilename(
        account.code,
        job,
        plants.map((x) => x.code),
      ),
    };
  });
}

const EXT: Record<string, string> = { "application/pdf": "pdf" };

/** A stored attachment (invoice or challan PDF the worker rendered) for the console to download. */
export async function workspaceAttachmentFile(db: Db, account: WorkspaceAccount, attachmentId: string) {
  return withTenant(db, account.id, async (tx) => {
    const [att] = await tx
      .select()
      .from(schema.attachments)
      .where(
        and(
          eq(schema.attachments.accountId, account.id),
          eq(schema.attachments.id, attachmentId),
          isNull(schema.attachments.deletedAt),
        ),
      );
    if (att?.status !== "uploaded") throw new AppError("not_found", { entity: "attachment" });
    const mime = att.mime ?? "application/octet-stream";
    return {
      storageKey: att.storageKey,
      mime,
      filename: `${account.code.toUpperCase()}_${att.ownerType}_${att.ownerId.slice(0, 8)}.${EXT[mime] ?? "bin"}`,
    };
  });
}
