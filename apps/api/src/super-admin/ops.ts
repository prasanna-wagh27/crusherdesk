import { type Db, schema, type Tx } from "@crusherdesk/db";
import { AppError, newId } from "@crusherdesk/shared";
import { hashPassword } from "better-auth/crypto";
import { and, asc, desc, eq, gte, ilike, lt, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { OtpProvider } from "../otp/whatsapp-cloud.ts";
import { newTotpSecret, otpauthUri, readablePassword, seal } from "./crypto.ts";
import { failedLast24h, type QueueMonitor, queueCounts } from "./ops-jobs.ts";
import {
  ApkVersion,
  compareVersions,
  MIN_SUPPORTED_KEY,
  parseVersion,
  RECOMMENDED_KEY,
  readVersionPolicy,
  writeSetting,
} from "./platform-settings.ts";
import { type AdminCtx, superAdminTx } from "./tx.ts";

// Slice 4 ops: executive overview, DR drill log, fleet and APK policy, super-admin team, audit log.
// Cross-tenant reads are definer functions (migration 0011) that return counts and codes only.

const DAY_MS = 24 * 60 * 60 * 1000;
/** A scratch restore is due monthly; a little slack before the card turns red. */
const DRILL_OVERDUE_DAYS = 35;

const num = (v: unknown) => Number(v ?? 0);

// ------------------------------------------------------------------ overview

async function ping(fn: () => Promise<unknown>): Promise<{ ok: boolean; ms: number }> {
  const t0 = performance.now();
  try {
    await fn();
    return { ok: true, ms: Math.round(performance.now() - t0) };
  } catch {
    return { ok: false, ms: Math.round(performance.now() - t0) };
  }
}

export const DrDrillBody = z
  .object({
    restore_duration_sec: z.number().int().min(1).max(86_400),
    notes: z.string().trim().max(1000).optional(),
    verified_at: z.iso.datetime().optional(),
  })
  .strict()
  .refine((b) => !b.verified_at || Date.parse(b.verified_at) <= Date.now() + 60_000, {
    message: "future",
    path: ["verified_at"],
  });

const presentDrill = (d: {
  id: string;
  verifiedAt: Date;
  verifiedBy: string;
  restoreDurationSec: number;
  notes: string | null;
  verifiedByName?: string | null;
}) => ({
  id: d.id,
  verified_at: d.verifiedAt.toISOString(),
  verified_by: d.verifiedBy,
  verified_by_name: d.verifiedByName ?? null,
  restore_duration_sec: d.restoreDurationSec,
  notes: d.notes,
});

async function backupHealth(db: Db) {
  const rows = await db
    .select({
      id: schema.backupDrDrills.id,
      verifiedAt: schema.backupDrDrills.verifiedAt,
      verifiedBy: schema.backupDrDrills.verifiedBy,
      restoreDurationSec: schema.backupDrDrills.restoreDurationSec,
      notes: schema.backupDrDrills.notes,
      verifiedByName: schema.superAdmins.name,
    })
    .from(schema.backupDrDrills)
    .leftJoin(schema.superAdmins, eq(schema.superAdmins.id, schema.backupDrDrills.verifiedBy))
    .orderBy(desc(schema.backupDrDrills.verifiedAt))
    .limit(5);
  const latest = rows[0];
  const daysSince = latest ? Math.floor((Date.now() - latest.verifiedAt.getTime()) / DAY_MS) : null;
  return {
    last_drill: latest ? presentDrill(latest) : null,
    recent: rows.map(presentDrill),
    days_since_drill: daysSince,
    overdue: daysSince === null || daysSince > DRILL_OVERDUE_DAYS,
  };
}

export interface OpsDeps {
  db: Db;
  redis: { ping(): Promise<string> };
  otp: OtpProvider;
  queues: QueueMonitor;
}

type OverviewRow = {
  active_accounts: string;
  trial_accounts: string;
  renewals_overdue: string;
  renewals_7d: string;
  renewals_14d: string;
  cases_low: string;
  cases_normal: string;
  cases_blocking: string;
  devices_offline_24h: string;
};

export async function overview(deps: OpsDeps) {
  const { db } = deps;
  const [counts, due, otp, queues, failed24h, backup, pg, valkey] = await Promise.all([
    db.execute<OverviewRow>(sql`select * from sa_overview()`),
    db.execute<{ company_code: string; name: string; status: string; due_on: string; days_left: number }>(
      sql`select company_code, name, status, due_on::text as due_on, days_left from sa_renewals_due(14)`,
    ),
    deps.otp.health(),
    queueCounts(deps.queues),
    failedLast24h(deps.queues),
    backupHealth(db),
    ping(() => db.execute(sql`select 1`)),
    ping(() => deps.redis.ping()),
  ]);
  const c = counts.rows[0]!;
  const byPriority = { low: num(c.cases_low), normal: num(c.cases_normal), blocking: num(c.cases_blocking) };
  return {
    accounts: { active: num(c.active_accounts), trial: num(c.trial_accounts) },
    renewals: {
      overdue: num(c.renewals_overdue),
      due_7d: num(c.renewals_7d),
      due_14d: num(c.renewals_14d),
      upcoming: due.rows,
    },
    support_cases: {
      open: byPriority.low + byPriority.normal + byPriority.blocking,
      by_priority: byPriority,
    },
    devices_offline_24h: num(c.devices_offline_24h),
    jobs: { failed_24h: failed24h },
    otp: {
      provider: otp.provider,
      configured: otp.configured,
      unique_today: otp.daily.unique,
      limit: otp.daily.limit,
      pct: otp.daily.pct,
      alert_80_pct: otp.daily.alert_80_pct,
    },
    infra: {
      postgres: pg,
      valkey,
      queues: queues.map((q) => ({
        queue: q.queue,
        depth: q.waiting + q.active + q.delayed,
        failed: q.failed,
      })),
      backup,
    },
  };
}

/** Quick jump: a company by code, name or phone, or a support case by number. */
export async function quickSearch(db: Db, q: string, withCases: boolean) {
  const accounts = await db.execute<{ id: string; company_code: string; name: string; status: string }>(
    sql`select id, company_code, name, status from sa_account_directory(${q}, null, null::uuid) limit 8`,
  );
  const caseNo = /^cd-?(\d{4,})$/i.exec(q.trim());
  const cases =
    withCases && caseNo
      ? await db.execute<{ id: string; case_no: string; company_code: string; status: string }>(
          sql`select id, case_no, company_code, status from sa_case_by_no(${`CD-${caseNo[1]}`})`,
        )
      : { rows: [] };
  return { accounts: accounts.rows, cases: cases.rows };
}

export async function recordDrDrill(db: Db, ctx: AdminCtx, b: z.infer<typeof DrDrillBody>) {
  return superAdminTx(db, ctx, null, { action: "backup.dr_drill" }, async (tx, audit) => {
    const [d] = await tx
      .insert(schema.backupDrDrills)
      .values({
        id: newId(),
        verifiedAt: b.verified_at ? new Date(b.verified_at) : new Date(),
        verifiedBy: ctx.admin.id,
        restoreDurationSec: b.restore_duration_sec,
        notes: b.notes ?? null,
      })
      .returning();
    audit.set({ metadata: { drill_id: d!.id, restore_duration_sec: d!.restoreDurationSec } });
    return presentDrill({ ...d!, verifiedByName: ctx.admin.name });
  });
}

// ------------------------------------------------------------------ fleet

export const FleetQuery = z.object({ printer_days: z.coerce.number().int().min(1).max(14).default(7) });

export const VersionPolicyBody = z
  .object({
    recommended_apk_version: ApkVersion.nullable().optional(),
    min_supported_apk_version: ApkVersion.nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "empty" });

type PrinterRow = {
  app_version: string;
  code: string;
  results: string;
  ok: string;
  failed: string;
  avg_ms: string | null;
  p95_ms: string | null;
  companies: string;
};

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

export async function fleet(db: Db, q: z.infer<typeof FleetQuery>) {
  const to = new Date();
  const from = new Date(to.getTime() - q.printer_days * DAY_MS);
  const [versions, offline, printer, policy] = await Promise.all([
    db.execute<{ app_version: string; platform: string; devices: string; companies: string }>(
      sql`select * from sa_fleet_versions()`,
    ),
    db.execute<{
      device_id: string;
      account_id: string;
      company_code: string;
      company_name: string;
      device_code: string | null;
      platform: string;
      app_version: string | null;
      last_seen_at: string;
    }>(sql`select * from sa_fleet_offline(24, 200)`),
    db.execute<PrinterRow>(
      sql`select * from sa_printer_stats(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`,
    ),
    readVersionPolicy(db),
  ]);
  const dist = versions.rows.map((v) => ({
    app_version: v.app_version,
    platform: v.platform,
    devices: num(v.devices),
    companies: num(v.companies),
  }));
  const min = parseVersion(policy.minSupported);
  const rec = parseVersion(policy.recommended);
  const count = (pred: (v: [number, number, number]) => boolean) =>
    dist.reduce((n, d) => {
      const v = parseVersion(d.app_version);
      return v && pred(v) ? n + d.devices : n;
    }, 0);

  const rows = printer.rows;
  const total = rows.reduce((n, r) => n + num(r.results), 0);
  const ok = rows.reduce((n, r) => n + num(r.ok), 0);
  const weighted = (key: "avg_ms" | "p95_ms") => {
    const timed = rows.filter((r) => r[key] !== null);
    const n = timed.reduce((s, r) => s + num(r.results), 0);
    return n === 0 ? null : Math.round(timed.reduce((s, r) => s + num(r[key]) * num(r.results), 0) / n);
  };
  const failureCodes = new Map<string, number>();
  const byVersion = new Map<string, { results: number; failed: number }>();
  for (const r of rows) {
    if (num(r.failed) > 0) failureCodes.set(r.code, (failureCodes.get(r.code) ?? 0) + num(r.failed));
    const v = byVersion.get(r.app_version) ?? { results: 0, failed: 0 };
    v.results += num(r.results);
    v.failed += num(r.failed);
    byVersion.set(r.app_version, v);
  }
  return {
    versions: dist,
    total_devices: dist.reduce((n, d) => n + d.devices, 0),
    below_min_supported: min ? count((v) => compareVersions(v, min) < 0) : 0,
    below_recommended: rec ? count((v) => compareVersions(v, rec) < 0) : 0,
    offline_24h: offline.rows.map((d) => ({ ...d, last_seen_at: new Date(d.last_seen_at).toISOString() })),
    policy: {
      recommended_apk_version: policy.recommended,
      min_supported_apk_version: policy.minSupported,
      updated_at: policy.updatedAt,
    },
    printers: {
      window_days: q.printer_days,
      results: total,
      ok,
      failed: total - ok,
      success_pct: pct(ok, total),
      avg_ms: weighted("avg_ms"),
      p95_ms: weighted("p95_ms"),
      companies: rows.reduce((n, r) => Math.max(n, num(r.companies)), 0),
      failure_codes: [...failureCodes]
        .map(([code, n]) => ({ code, count: n }))
        .sort((a, b) => b.count - a.count),
      by_version: [...byVersion]
        .map(([app_version, v]) => ({ app_version, results: v.results, failed: v.failed }))
        .sort((a, b) => b.results - a.results),
    },
  };
}

export async function updateVersionPolicy(db: Db, ctx: AdminCtx, b: z.infer<typeof VersionPolicyBody>) {
  const current = await readVersionPolicy(db);
  const recommended =
    b.recommended_apk_version === undefined ? current.recommended : b.recommended_apk_version;
  const min = b.min_supported_apk_version === undefined ? current.minSupported : b.min_supported_apk_version;
  const r = parseVersion(recommended);
  const m = parseVersion(min);
  if (r && m && compareVersions(m, r) > 0)
    throw new AppError("validation", { fields: ["body/min_supported_apk_version"] });
  await superAdminTx(
    db,
    ctx,
    null,
    { action: "fleet.version_policy", metadata: { recommended, min_supported: min } },
    async (tx) => {
      if (b.recommended_apk_version !== undefined)
        await writeSetting(tx, RECOMMENDED_KEY, b.recommended_apk_version, ctx.admin.id);
      if (b.min_supported_apk_version !== undefined)
        await writeSetting(tx, MIN_SUPPORTED_KEY, b.min_supported_apk_version, ctx.admin.id);
    },
  );
  return {
    recommended_apk_version: recommended,
    min_supported_apk_version: min,
  };
}

// ------------------------------------------------------------------ jobs (OCR part)

export async function ocrStats(db: Db, days: number) {
  const r = await db.execute<{
    day: string;
    total: string;
    done: string;
    low_confidence: string;
    failed: string;
    avg_latency_ms: string | null;
  }>(
    sql`select day::text as day, total, done, low_confidence, failed, avg_latency_ms from sa_ocr_stats(${days}::int)`,
  );
  const daily = r.rows.map((d) => ({
    day: d.day,
    total: num(d.total),
    done: num(d.done),
    low_confidence: num(d.low_confidence),
    failed: num(d.failed),
    avg_latency_ms: d.avg_latency_ms === null ? null : num(d.avg_latency_ms),
  }));
  const total = daily.reduce((n, d) => n + d.total, 0);
  const failed = daily.reduce((n, d) => n + d.failed, 0);
  return { days, daily, total, failed, failure_pct: pct(failed, total) };
}

// ------------------------------------------------------------------ team

export const TeamQuery = z.object({ include_inactive: z.enum(["true", "false"]).default("false") });

export const CreateAdminBody = z
  .object({
    email: z.email().max(200),
    name: z.string().trim().min(1).max(80),
    role: z.enum(schema.SUPER_ADMIN_ROLES),
    password: z.string().min(12).max(128).optional(),
  })
  .strict();

export const UpdateAdminBody = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    role: z.enum(schema.SUPER_ADMIN_ROLES).optional(),
    is_active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "empty" });

type AdminRow = typeof schema.superAdmins.$inferSelect;
const presentAdmin = (a: AdminRow) => ({
  id: a.id,
  email: a.email,
  name: a.name,
  role: a.role,
  is_active: a.isActive,
  last_login_at: a.lastLoginAt?.toISOString() ?? null,
  created_at: a.createdAt.toISOString(),
});

export async function listTeam(db: Db, includeInactive: boolean) {
  const rows = await db
    .select()
    .from(schema.superAdmins)
    .where(includeInactive ? undefined : eq(schema.superAdmins.isActive, true))
    .orderBy(asc(schema.superAdmins.name), asc(schema.superAdmins.id));
  return { team: rows.map(presentAdmin) };
}

export async function createAdmin(
  db: Db,
  ctx: AdminCtx,
  totpKey: Buffer,
  b: z.infer<typeof CreateAdminBody>,
) {
  const email = b.email.toLowerCase();
  const [taken] = await db
    .select({ id: schema.superAdmins.id })
    .from(schema.superAdmins)
    .where(sql`lower(${schema.superAdmins.email}) = ${email}`);
  if (taken) throw new AppError("duplicate_key", { fields: ["body/email"] });
  const password = b.password ?? readablePassword(16);
  const secret = newTotpSecret();
  const id = newId();
  const passwordHash = await hashPassword(password);
  return superAdminTx(
    db,
    ctx,
    null,
    { action: "team.create", metadata: { role: b.role } },
    async (tx, audit) => {
      const [a] = await tx
        .insert(schema.superAdmins)
        .values({ id, email, name: b.name, passwordHash, role: b.role, totpSecretEnc: seal(totpKey, secret) })
        .returning();
      audit.set({ metadata: { admin_id: id, role: b.role } });
      // Shown once: the generated password (if any) and the authenticator enrolment link.
      return {
        admin: presentAdmin(a!),
        otpauth: otpauthUri(email, secret),
        password: b.password ? null : password,
      };
    },
  );
}

export async function updateAdmin(db: Db, ctx: AdminCtx, id: string, b: z.infer<typeof UpdateAdminBody>) {
  return superAdminTx(db, ctx, null, { action: "team.update" }, async (tx, audit) => {
    const [before] = await tx.select().from(schema.superAdmins).where(eq(schema.superAdmins.id, id));
    if (!before) throw new AppError("not_found", { entity: "super_admin" });
    const losesOwner =
      before.role === "owner" && before.isActive && (b.role !== undefined || b.is_active === false)
        ? (b.role ?? "owner") !== "owner" || b.is_active === false
        : false;
    if (losesOwner) {
      if (id === ctx.admin.id) throw new AppError("locked", { reason: "self_change" });
      const owners = await tx
        .select({ id: schema.superAdmins.id })
        .from(schema.superAdmins)
        .where(and(eq(schema.superAdmins.role, "owner"), eq(schema.superAdmins.isActive, true)));
      if (owners.length <= 1) throw new AppError("locked", { reason: "last_owner" });
    }
    if (id === ctx.admin.id && b.is_active === false) throw new AppError("locked", { reason: "self_change" });
    const [after] = await tx
      .update(schema.superAdmins)
      .set({
        ...(b.name !== undefined && { name: b.name }),
        ...(b.role !== undefined && { role: b.role }),
        ...(b.is_active !== undefined && { isActive: b.is_active }),
      })
      .where(eq(schema.superAdmins.id, id))
      .returning();
    audit.set({
      metadata: {
        admin_id: id,
        changed: Object.keys(b),
        from_role: before.role,
        to_role: after!.role,
        to_active: after!.isActive,
      },
    });
    return presentAdmin(after!);
  });
}

// ------------------------------------------------------------------ audit log

export const AuditQuery = z.object({
  super_admin_id: z.uuid().optional(),
  /** Exact action, or a prefix ending in `*` (`account.*`). */
  action: z.string().trim().min(1).max(80).optional(),
  target_company_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{3,6}$/)
    .optional(),
  trace_id: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

type AuditFilters = z.infer<typeof AuditQuery>;

function auditWhere(f: AuditFilters): SQL | undefined {
  const t = schema.superAdminAuditLog;
  const like = (s: string) => `${s.replace(/[\\%_]/g, "\\$&")}%`;
  const conds = [
    f.super_admin_id ? eq(t.superAdminId, f.super_admin_id) : undefined,
    f.action
      ? f.action.endsWith("*")
        ? ilike(t.action, like(f.action.slice(0, -1)))
        : eq(t.action, f.action)
      : undefined,
    f.target_company_code ? eq(t.targetCompanyCode, f.target_company_code) : undefined,
    f.trace_id ? eq(t.traceId, f.trace_id) : undefined,
    f.from ? gte(t.createdAt, new Date(f.from)) : undefined,
    f.to ? lt(t.createdAt, new Date(f.to)) : undefined,
  ].filter((c): c is SQL => c !== undefined);
  return conds.length ? and(...conds) : undefined;
}

async function auditRows(db: Db | Tx, f: AuditFilters, limit: number, offset: number) {
  const t = schema.superAdminAuditLog;
  return db
    .select({
      id: t.id,
      createdAt: t.createdAt,
      superAdminId: t.superAdminId,
      adminName: schema.superAdmins.name,
      adminEmail: schema.superAdmins.email,
      action: t.action,
      targetCompanyCode: t.targetCompanyCode,
      targetUserId: t.targetUserId,
      reasonCode: t.reasonCode,
      reasonNote: t.reasonNote,
      metadata: t.metadataJson,
      ipAddress: t.ipAddress,
      traceId: t.traceId,
    })
    .from(t)
    .leftJoin(schema.superAdmins, eq(schema.superAdmins.id, t.superAdminId))
    .where(auditWhere(f))
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(limit)
    .offset(offset);
}

export async function listAudit(db: Db, f: AuditFilters) {
  const [rows, [count]] = await Promise.all([
    auditRows(db, f, f.limit, (f.page - 1) * f.limit),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.superAdminAuditLog).where(auditWhere(f)),
  ]);
  return {
    page: f.page,
    limit: f.limit,
    total: count!.n,
    entries: rows.map((r) => ({
      id: r.id,
      created_at: r.createdAt.toISOString(),
      super_admin_id: r.superAdminId,
      admin_name: r.adminName,
      admin_email: r.adminEmail,
      action: r.action,
      target_company_code: r.targetCompanyCode,
      target_user_id: r.targetUserId,
      reason_code: r.reasonCode,
      reason_note: r.reasonNote,
      metadata: r.metadata,
      ip_address: r.ipAddress,
      trace_id: r.traceId,
    })),
  };
}

const CSV_COLUMNS = [
  "created_at",
  "admin_email",
  "action",
  "target_company_code",
  "reason_code",
  "reason_note",
  "ip_address",
  "trace_id",
  "metadata",
] as const;
const EXPORT_MAX = 10_000;

/** RFC 4180 quoting, and a leading quote on cells a spreadsheet would run as a formula. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportAuditCsv(db: Db, ctx: AdminCtx, f: AuditFilters) {
  return superAdminTx(db, ctx, null, { action: "audit.export" }, async (tx, audit) => {
    const rows = await auditRows(tx, f, EXPORT_MAX, 0);
    audit.set({
      metadata: { rows: rows.length, filters: Object.keys(f).filter((k) => !["page", "limit"].includes(k)) },
    });
    const lines = rows.map((r) =>
      [
        r.createdAt.toISOString(),
        r.adminEmail,
        r.action,
        r.targetCompanyCode,
        r.reasonCode,
        r.reasonNote,
        r.ipAddress,
        r.traceId,
        r.metadata,
      ]
        .map(csvCell)
        .join(","),
    );
    return `${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
  });
}
