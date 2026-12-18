import { type Db, schema, withTenant, withTenantWrite } from "@crusherdesk/db";
import {
  AppError,
  addDays,
  businessDateIST,
  can,
  PDF_REPORT_MAX_DAYS,
  pdfReportRangeFits,
  type RoleCode,
} from "@crusherdesk/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Auth } from "./auth.ts";
import { readVersionPolicy } from "./super-admin/platform-settings.ts";

/** Who is calling, resolved server-side from the session. account_id never comes from the body. */
export interface Member {
  accountId: string;
  userId: string;
  role: RoleCode;
  plantIds: string[];
  hideMoney: boolean;
  historyDays: number | null;
  permissions: Record<string, unknown>;
  /** From x-device-id, checked against the user's non-revoked devices. */
  deviceId: string | null;
  /** 3-char challan code of that device; null for web (no device or web device). */
  deviceCode: string | null;
  /** The login passed TOTP (Better Auth only creates a session after the second factor). */
  twoFactor: boolean;
  /** accounts.status: `read_only` blocks new online trips and invoices (offline sync still lands). */
  accountStatus: string;
  /** The session came from Login with OTP (auth_session.login_method = 'otp'). */
  otpLogin?: boolean;
}

/**
 * New online trips and invoices are refused while the subscription is read_only; offline Android
 * trips already taken at the gate still arrive through POST /v1/sync/push, which does not call this.
 */
export function assertOnlineWrites(member: Pick<Member, "accountStatus">): void {
  if (member.accountStatus === "read_only") throw new AppError("read_only_account");
}

/**
 * Actor id the Outgrid console's workspace uses when it runs Phase 1 services on a company's behalf
 * (created_by / actor_user_id on tenant rows). It is not a user; the real super admin is in
 * super_admin_audit_log under the same trace_id.
 */
export const OUTGRID_ACTOR = "00000000-0000-4000-8000-00000000a111";

/** Header that picks the company when one login belongs to several (accounts.company_code). */
export const COMPANY_HEADER = "x-company-code";

/**
 * First business date a member may read or edit when history_days = N: today_IST − (N−1)
 * (logging-security.md "History window"). Null = unlimited.
 */
export function historyStart(member: Pick<Member, "historyDays">, now = new Date()): string | null {
  return member.historyDays === null ? null : addDays(businessDateIST(now), -(member.historyDays - 1));
}

/** A read of one business day outside the member's history window is refused (cash book, closing). */
export function assertInHistory(member: Pick<Member, "historyDays">, date: string, now = new Date()): void {
  const start = historyStart(member, now);
  if (start && date < start) throw new AppError("forbidden", { reason: "history_window" });
}

/** A live report or ledger without dates covers the last 30 days up to today. */
export const REPORT_DEFAULT_DAYS = 30;
/** Longest range a live report or ledger may ask for: the same as a PDF export of it. */
export const REPORT_MAX_DAYS = PDF_REPORT_MAX_DAYS;

/**
 * The date range a money read covers: missing dates default to the last 30 days, a range longer
 * than a year is refused (no unbounded scans), and the start is moved up to the member's history
 * window (logging-security.md "History window"). A range wholly before the window reads nothing.
 */
export function reportRange(
  member: Pick<Member, "historyDays">,
  q: { from?: string | undefined; to?: string | undefined },
  now = new Date(),
): { from: string; to: string } {
  const to = q.to ?? businessDateIST(now);
  const asked = q.from ?? addDays(to, -(REPORT_DEFAULT_DAYS - 1));
  const start = historyStart(member, now);
  const from = start && start > asked ? start : asked;
  if (from <= to && !pdfReportRangeFits(from, to))
    throw new AppError("validation", { fields: ["query/from"], keys: ["range_too_long"] });
  return { from, to };
}

const WEB_SESSION_MS = 12 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function webHeaders(req: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  return headers;
}

export async function loadMember(
  deps: { db: Db; auth: Auth },
  req: FastifyRequest,
  opts: { requireDevice: boolean } = { requireDevice: true },
): Promise<Member> {
  const headers = webHeaders(req);
  const session = await deps.auth.api.getSession({ headers });
  if (!session) throw new AppError("unauthorized");
  // Browsers (cookie sessions; the app sends a bearer token) sign in again after 12 h, so a shared office
  // PC doesn't stay signed in for weeks. The session is ended, so the web's next check shows sign-in.
  const bearer = /^Bearer\s/i.test(req.headers.authorization ?? "");
  if (!bearer && Date.now() - new Date(session.session.createdAt).getTime() > WEB_SESSION_MS) {
    await deps.auth.api.signOut({ headers }).catch(() => undefined);
    throw new AppError("unauthorized", { reason: "session_expired" });
  }

  const found = await deps.db.execute<{
    account_id: string;
    user_id: string;
    active: boolean;
    company_code: string;
    account_status: string;
  }>(
    sql`select account_id, user_id, active, company_code, account_status from member_accounts(${session.user.id})`,
  );
  // A removed member's devices are revoked with them (52): the app wipes its local data.
  let live = found.rows.filter((r) => r.active);
  if (live.length === 0 && found.rows.length > 0) throw new AppError("device_revoked");
  // One phone in several companies: x-company-code picks one; without it the client is told the codes.
  const picked = req.headers[COMPANY_HEADER];
  if (typeof picked === "string" && picked.trim()) {
    live = live.filter((r) => r.company_code.toLowerCase() === picked.trim().toLowerCase());
  } else if (live.length > 1) {
    throw new AppError("forbidden", {
      reason: "company_code_required",
      company_codes: live.map((r) => r.company_code).sort(),
    });
  }
  if (live.length !== 1) throw new AppError("forbidden");
  const { account_id: accountId, user_id: userId, account_status: accountStatus } = live[0]!;
  // A closed company is shut like a suspended one: no reads, writes or logins.
  if (accountStatus === "suspended" || accountStatus === "closed")
    throw new AppError("forbidden", { reason: "account_suspended" });

  const header = req.headers["x-device-id"];
  const deviceId = typeof header === "string" && UUID_RE.test(header) ? header : null;
  if (opts.requireDevice && !deviceId) throw new AppError("unauthorized", { reason: "device_required" });

  let deviceCode: string | null = null;
  return withTenant(deps.db, accountId, async (tx) => {
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.accountId, accountId),
          eq(schema.memberships.userId, userId),
          eq(schema.memberships.active, true),
        ),
      );
    if (!m) throw new AppError("forbidden");
    if (deviceId) {
      const [d] = await tx
        .select({ revokedAt: schema.devices.revokedAt, code: schema.devices.code })
        .from(schema.devices)
        .where(
          and(
            eq(schema.devices.id, deviceId),
            eq(schema.devices.accountId, accountId),
            eq(schema.devices.userId, userId),
            isNull(schema.devices.deletedAt),
          ),
        );
      if (!d) throw new AppError("unauthorized", { reason: "unknown_device" });
      if (d.revokedAt) throw new AppError("device_revoked");
      deviceCode = d.code;
    }
    return {
      accountId,
      userId,
      role: m.role,
      plantIds: m.plantIds,
      hideMoney: m.hideMoney,
      historyDays: m.historyDays,
      permissions: (m.permissions ?? {}) as Record<string, unknown>,
      deviceId,
      deviceCode,
      twoFactor: (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true,
      accountStatus,
      otpLogin: (session.session as { loginMethod?: string | null }).loginMethod === "otp",
    };
  });
}

/** Signed-in user, active membership, and live plants assigned to that membership. */
export async function getMe(deps: { db: Db; auth: Auth }, req: FastifyRequest) {
  const member = await loadMember(deps, req, { requireDevice: false });
  const { accountId, userId, role, hideMoney, historyDays, permissions } = member;
  const p = schema.plants;
  const settings = schema.plantSettings;
  const policy = await readVersionPolicy(deps.db);
  return withTenant(deps.db, accountId, async (tx) => {
    const [user] = await tx
      .select({
        id: schema.users.id,
        name: schema.users.name,
        phone: schema.users.phone,
        language: schema.users.language,
        mustChangePassword: schema.users.mustChangePassword,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    if (!user) throw new AppError("forbidden");
    const [company] = await tx
      .select({ name: schema.accounts.name, code: schema.accounts.companyCode })
      .from(schema.accounts)
      .where(eq(schema.accounts.id, accountId));
    const plants = await tx
      .select({
        id: p.id,
        name: p.name,
        code: p.code,
        address: p.address,
        mode: p.mode,
        stateCode: p.stateCode,
        settings: {
          challanLang: settings.challanLang,
          paper: settings.paper,
          copies: settings.copies,
          printAmounts: settings.printAmounts,
          signedSlipTracking: settings.signedSlipTracking,
          royaltyMode: settings.royaltyMode,
          royaltyAsBillLine: settings.royaltyAsBillLine,
          gstEnabled: settings.gstEnabled,
          dayCloseRoles: settings.dayCloseRoles,
          defaultUnit: settings.defaultUnit,
          defaultGstBp: settings.defaultGstBp,
          photoRequired: settings.photoRequired,
          rejectedLoadTracking: settings.rejectedLoadTracking,
          boulderIntake: settings.boulderIntake,
          boulderSlipPrint: settings.boulderSlipPrint,
          boulderTonsPerBrassMilli: settings.boulderTonsPerBrassMilli,
        },
      })
      .from(p)
      .leftJoin(settings, and(eq(settings.plantId, p.id), eq(settings.accountId, accountId)))
      .where(and(eq(p.accountId, accountId), inArray(p.id, member.plantIds), isNull(p.deletedAt)))
      .orderBy(asc(p.code));
    const m = schema.memberships;
    const handoverPlants = plants.filter(({ id }) => !hideMoney && can(member, "transfer.handover", id));
    const recipients = handoverPlants.length
      ? await tx
          .select({ id: schema.users.id, name: schema.users.name, plantIds: m.plantIds })
          .from(m)
          .innerJoin(schema.users, eq(schema.users.id, m.userId))
          .where(
            and(
              eq(m.accountId, accountId),
              eq(m.active, true),
              sql`${m.plantIds} && array[${sql.join(
                handoverPlants.map(({ id }) => sql`${id}::uuid`),
                sql`, `,
              )}]`,
            ),
          )
          .orderBy(asc(schema.users.name), asc(schema.users.id))
      : [];
    return {
      // The handed-over password must be replaced before a password login goes on; a login by
      // OTP proved the phone and is not held up by it (the flag stays for the next password login).
      user: { ...user, mustChangePassword: user.mustChangePassword && !member.otpLogin },
      twoFactorEnabled: member.twoFactor,
      /** The company this session is in: shown beside the plant after sign-in. */
      company: { name: company?.name ?? "", code: company?.code ?? "" },
      // Advisory APK policy: old apps show a non-blocking update prompt after a sync.
      appPolicy: { recommendedApkVersion: policy.recommended, minSupportedApkVersion: policy.minSupported },
      membership: { role, hideMoney, historyDays, permissions, plantIds: plants.map((plant) => plant.id) },
      plants: plants.map((plant) => ({
        ...plant,
        handoverRecipients: recipients
          .filter((r) => r.plantIds.includes(plant.id))
          .map(({ id, name }) => ({ id, name })),
      })),
    };
  });
}

export async function changeLanguage(
  deps: { db: Db; auth: Auth },
  req: FastifyRequest,
  language: "mr" | "hi" | "en",
) {
  const member = await loadMember(deps, req);
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    await tx.update(schema.users).set({ language }).where(eq(schema.users.id, member.userId));
    return { language };
  });
}
