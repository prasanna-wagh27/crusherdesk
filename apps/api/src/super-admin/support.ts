import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type Db, schema } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type AdminCtx, superAdminTx } from "./tx.ts";

// Support console: case triage, the diag_logs explorer and scoped support bundles
// (docs/spec/admin-panel.md §7, logging-security.md "Support bundle"). Cross-tenant reads go
// through definer functions (migration 0010); writes run in superAdminTx for the case's account.

export const CASE_STATUSES = ["open", "investigating", "resolved", "closed"] as const;
export const SEVERITIES = ["low", "normal", "blocking"] as const;
const HOLD_DAYS = 30;
export const BUNDLE_HOURS = 24;
export const BUNDLE_FILES = ["manifest.json", "case.json", "logs.ndjson"] as const;
const CODE_RE = /^[A-Z0-9]{3,6}$/;
const CASE_NO_RE = /^CD-\d{4,}$/;
const company = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{3,6}$/);

export const CasesQuery = z.object({
  status: z.enum(CASE_STATUSES).optional(),
  company_code: company.optional(),
  /** The case's severity (low | normal | blocking). */
  priority: z.enum(SEVERITIES).optional(),
  assigned_super_admin_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const UpdateCaseBody = z
  .object({
    status: z.enum(CASE_STATUSES).optional(),
    assigned_super_admin_id: z.uuid().nullable().optional(),
    resolution_notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "empty" });

export type CaseRow = {
  id: string;
  case_no: string;
  account_id: string;
  company_code: string;
  company_name: string;
  plant_id: string | null;
  device_id: string | null;
  category: string | null;
  note: string | null;
  screen: string | null;
  severity: string;
  status: string;
  findings: string | null;
  resolution_notes: string | null;
  data_consent: string;
  assigned_super_admin_id: string | null;
  assigned_name: string | null;
  opened_at: Date;
  closed_at: Date | null;
  hold_until: Date | null;
  bundle_expires_at: Date | null;
  bundle_deleted_at: Date | null;
  frozen_lines: number;
};

async function queryCases(
  db: Db,
  f: { id?: string; status?: string; company?: string; severity?: string; assignee?: string; limit: number },
) {
  const r = await db.execute<CaseRow>(sql`select * from sa_support_cases(
    ${f.id ?? null}::uuid, ${f.status ?? null}::text, ${f.company ?? null}::text,
    ${f.severity ?? null}::text, ${f.assignee ?? null}::uuid, ${f.limit}::int)`);
  // The driver hands timestamps back as strings from raw queries.
  const date = (v: Date | string | null) => (v === null ? null : new Date(v));
  return r.rows.map((c) => ({
    ...c,
    frozen_lines: Number(c.frozen_lines),
    opened_at: new Date(c.opened_at),
    closed_at: date(c.closed_at),
    hold_until: date(c.hold_until),
    bundle_expires_at: date(c.bundle_expires_at),
    bundle_deleted_at: date(c.bundle_deleted_at),
  }));
}

export const listCases = (db: Db, q: z.infer<typeof CasesQuery>) =>
  queryCases(db, {
    status: q.status,
    company: q.company_code,
    severity: q.priority,
    assignee: q.assigned_super_admin_id,
    limit: q.limit,
  });

export async function getCase(db: Db, id: string) {
  const [row] = await queryCases(db, { id, limit: 1 });
  if (!row) throw new AppError("not_found", { entity: "support_case" });
  return row;
}

/** Status, assignee and resolution notes. Closing starts the 30-day hold and expires any bundle. */
export async function updateCase(db: Db, ctx: AdminCtx, id: string, b: z.infer<typeof UpdateCaseBody>) {
  const row = await getCase(db, id);
  if (b.assigned_super_admin_id) {
    const [a] = await db
      .select({ id: schema.superAdmins.id, active: schema.superAdmins.isActive })
      .from(schema.superAdmins)
      .where(eq(schema.superAdmins.id, b.assigned_super_admin_id));
    if (!a?.active) throw new AppError("validation", { fields: ["body/assigned_super_admin_id"] });
  }
  await superAdminTx(
    db,
    ctx,
    row.account_id,
    {
      action: "support_case.update",
      targetCompanyCode: row.company_code,
      metadata: { case_no: row.case_no, fields: Object.keys(b), status: b.status ?? null },
    },
    async (tx, audit) => {
      const now = new Date();
      const set: Partial<typeof schema.supportCases.$inferInsert> = {};
      if (b.assigned_super_admin_id !== undefined) set.assignedSuperAdminId = b.assigned_super_admin_id;
      if (b.resolution_notes !== undefined) set.resolutionNotes = b.resolution_notes;
      if (b.status !== undefined) {
        set.status = b.status;
        if (b.status === "closed") {
          set.closedAt = row.closed_at ?? now;
          set.holdUntil = row.hold_until ?? new Date(now.getTime() + HOLD_DAYS * 86_400_000);
          set.note = null; // the user's own words go when the case closes
          if (row.bundle_expires_at && !row.bundle_deleted_at) set.bundleExpiresAt = now;
        } else if (row.closed_at) {
          set.closedAt = null;
          set.holdUntil = null;
        }
      }
      await tx
        .update(schema.supportCases)
        .set(set)
        .where(and(eq(schema.supportCases.id, id), eq(schema.supportCases.accountId, row.account_id)));
      audit.tenant({
        entity: "support_cases",
        entityId: id,
        action: "update",
        new: { status: b.status ?? null, assigned: b.assigned_super_admin_id !== undefined },
      });
    },
  );
  return getCase(db, id);
}

// ---------------------------------------------------------------- diag_logs explorer

const WINDOW_MS = 7 * 86_400_000;
export const DiagQuery = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  company_code: company.optional(),
  account_id: z.uuid().optional(),
  device_id: z.uuid().optional(),
  trace_id: z.uuid().optional(),
  event_type: z
    .string()
    .regex(/^[a-z0-9_.]{1,64}$/)
    .optional(),
  level: z.enum(["debug", "info", "warn", "error"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export type DiagLine = {
  id: string;
  received_at: Date;
  device_at: Date | null;
  account_id: string;
  company_code: string;
  plant_id: string | null;
  device_id: string | null;
  src: string;
  lvl: string;
  evt: string;
  trace_id: string | null;
  entity: string | null;
  app_version: string | null;
  data: Record<string, unknown>;
};

/**
 * Technical lines only (the ingest allow-list already dropped names and amounts). The received_at
 * range is required and capped at 7 days: the database then scans only those day partitions.
 */
export async function queryDiag(db: Db, q: z.infer<typeof DiagQuery>) {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - 86_400_000);
  if (!(from < to) || to.getTime() - from.getTime() > WINDOW_MS)
    throw new AppError("validation", { fields: ["query/from", "query/to"], keys: ["diag_window"] });
  const r = await db.execute<DiagLine>(sql`select * from sa_diag_logs(
    ${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz, ${q.company_code ?? null}::text,
    ${q.account_id ?? null}::uuid, ${q.device_id ?? null}::uuid, ${q.trace_id ?? null}::uuid,
    ${q.event_type ?? null}::text, ${q.level ?? null}::text, ${q.limit}::int)`);
  return { from, to, lines: r.rows.map((l) => ({ ...l, id: String(l.id) })) };
}

// ---------------------------------------------------------------- support bundle

/** `/srv/support/{company_code}/{case_no}`; refuses anything that is not a plain code and case number. */
export function bundleDir(root: string, code: string, caseNo: string): string {
  if (!CODE_RE.test(code) || !CASE_NO_RE.test(caseNo)) throw new AppError("internal");
  return resolve(root, code, caseNo);
}

const sign = (secret: string, caseId: string, exp: number) =>
  createHmac("sha256", `support-bundle:${secret}`).update(`${caseId}.${exp}`).digest("hex");

export function bundleLink(secret: string, caseId: string, expires: Date) {
  const exp = Math.floor(expires.getTime() / 1000);
  const base = `/v1/super-admin/support-cases/${caseId}/bundle/download?exp=${exp}&sig=${sign(secret, caseId, exp)}`;
  return BUNDLE_FILES.map((file) => ({ file, url: `${base}&file=${file}` }));
}

export function checkBundleLink(
  secret: string,
  caseId: string,
  exp: number,
  sig: string,
  nowMs = Date.now(),
) {
  const want = Buffer.from(sign(secret, caseId, exp));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got) || exp * 1000 <= nowMs)
    throw new AppError("forbidden", { reason: "bundle_link_invalid" });
}

const ndjson = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");

/**
 * Builds the case bundle: manifest, the case summary and the diagnostic lines frozen when it was
 * opened. No `entities/` (that needs the owner's data consent, which this build never reads).
 * Expiry (24 h) is stored with the case; the diag-retention worker removes the folder. If the
 * transaction fails after files were written, the folder goes with it.
 */
export async function buildBundle(deps: { db: Db; root: string; secret: string }, ctx: AdminCtx, id: string) {
  const row = await getCase(deps.db, id);
  const dir = bundleDir(deps.root, row.company_code, row.case_no);
  const expires = new Date(Date.now() + BUNDLE_HOURS * 3_600_000);
  try {
    const lines = await superAdminTx(
      deps.db,
      ctx,
      row.account_id,
      {
        action: "support_case.bundle",
        targetCompanyCode: row.company_code,
        metadata: { case_no: row.case_no, expires_at: expires.toISOString() },
      },
      async (tx, audit) => {
        const frozen = await tx.execute(sql`select * from sa_case_log_lines(${id}::uuid, 20000)`);
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        const summary = {
          case_no: row.case_no,
          company_code: row.company_code,
          category: row.category,
          severity: row.severity,
          status: row.status,
          screen: row.screen,
          device_id: row.device_id,
          opened_at: row.opened_at,
          findings: row.findings,
          resolution_notes: row.resolution_notes,
        };
        await writeFile(resolve(dir, "case.json"), `${JSON.stringify(summary, null, 2)}\n`);
        await writeFile(resolve(dir, "logs.ndjson"), ndjson(frozen.rows));
        await writeFile(
          resolve(dir, "manifest.json"),
          `${JSON.stringify(
            {
              case_no: row.case_no,
              company_code: row.company_code,
              built_at: new Date().toISOString(),
              expires_at: expires.toISOString(),
              lines: frozen.rows.length,
              entities_included: false,
            },
            null,
            2,
          )}\n`,
        );
        await tx
          .update(schema.supportCases)
          .set({ bundleExpiresAt: expires, bundleDeletedAt: null })
          .where(and(eq(schema.supportCases.id, id), eq(schema.supportCases.accountId, row.account_id)));
        await tx.execute(
          sql`select sa_log_support_access(${id}::uuid, ${`super_admin:${ctx.admin.id}`}, 'bundle_build',
            ${JSON.stringify({ lines: frozen.rows.length, files: BUNDLE_FILES.length })}::jsonb)`,
        );
        audit.tenant({ entity: "support_cases", entityId: id, action: "bundle_build" });
        return frozen.rows.length;
      },
    );
    return {
      case_no: row.case_no,
      path: `${row.company_code}/${row.case_no}`,
      lines,
      expires_at: expires,
      files: bundleLink(deps.secret, id, expires),
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/** The file path for a signed download; the case must still hold a live bundle. */
export async function bundleFile(
  deps: { db: Db; root: string; secret: string },
  ctx: AdminCtx,
  id: string,
  q: { exp: number; sig: string; file: string },
) {
  checkBundleLink(deps.secret, id, q.exp, q.sig);
  if (!(BUNDLE_FILES as readonly string[]).includes(q.file)) throw new AppError("not_found");
  const row = await getCase(deps.db, id);
  if (!row.bundle_expires_at || row.bundle_deleted_at || row.bundle_expires_at.getTime() <= Date.now())
    throw new AppError("not_found", { entity: "bundle" });
  await deps.db.execute(
    sql`select sa_log_support_access(${id}::uuid, ${`super_admin:${ctx.admin.id}`}, 'export', ${JSON.stringify({ file: q.file })}::jsonb)`,
  );
  return {
    path: resolve(bundleDir(deps.root, row.company_code, row.case_no), q.file),
    name: `${row.company_code}_${row.case_no}_${q.file}`,
  };
}
