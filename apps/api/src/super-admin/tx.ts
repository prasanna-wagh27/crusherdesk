import { type Db, schema, type Tx, withTenantWrite } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import type { FastifyRequest } from "fastify";
import type {} from "../plugins/request-context.ts";
import type { SuperAdmin } from "./session.ts";

/** Who did it and from where; copied into super_admin_audit_log. */
export interface AdminCtx {
  admin: SuperAdmin;
  traceId: string;
  ip: string | null;
  userAgent: string | null;
}

export function adminCtx(admin: SuperAdmin, req: FastifyRequest): AdminCtx {
  const ua = req.headers["user-agent"];
  return {
    admin,
    traceId: req.traceId,
    ip: req.ip ?? null,
    userAgent: typeof ua === "string" ? ua.slice(0, 300) : null,
  };
}

export interface AuditEntry {
  action: string;
  targetCompanyCode?: string | null;
  targetUserId?: string | null;
  reasonCode?: string | null;
  reasonNote?: string | null;
  /** Codes, ids and flags only: never names, phones, passwords or amounts. */
  metadata?: Record<string, unknown>;
}

/** Collects what the mutation did; written in the same transaction once it succeeds. */
export interface AuditSink {
  set(entry: Partial<AuditEntry>): void;
  /** One tenant audit_log row, attributed to Outgrid Admin (flag `outgrid_admin`, no member actor). */
  tenant(e: { entity: string; entityId: string; action: string; old?: unknown; new?: unknown }): void;
}

/**
 * super_admin_tx: every console mutation runs here. With an account id it is a tenant write
 * transaction (RLS scope + the account's sync lock, so server_seq stays in commit order);
 * without one (dealers, global rows) a plain transaction. The super_admin_audit_log row and the
 * tenant audit_log rows are inserted in that same transaction: both commit or neither does.
 */
export async function superAdminTx<T>(
  db: Db,
  ctx: AdminCtx,
  accountId: string | null,
  entry: AuditEntry,
  fn: (tx: Tx, audit: AuditSink) => Promise<T>,
): Promise<T> {
  const run = async (tx: Tx) => {
    const log: AuditEntry = { ...entry };
    const tenantRows: Parameters<AuditSink["tenant"]>[0][] = [];
    const result = await fn(tx, {
      set: (e) => Object.assign(log, e),
      tenant: (e) => tenantRows.push(e),
    });
    await tx.insert(schema.superAdminAuditLog).values({
      id: newId(),
      superAdminId: ctx.admin.id,
      action: log.action,
      targetAccountId: accountId,
      targetCompanyCode: log.targetCompanyCode ?? null,
      targetUserId: log.targetUserId ?? null,
      reasonCode: log.reasonCode ?? null,
      reasonNote: log.reasonNote ?? null,
      metadataJson: log.metadata ?? null,
      ipAddress: ctx.ip,
      userAgent: ctx.userAgent,
      traceId: ctx.traceId,
    });
    if (accountId && tenantRows.length > 0) {
      await tx.insert(schema.auditLog).values(
        tenantRows.map((r) => ({
          id: newId(),
          accountId,
          entity: r.entity,
          entityId: r.entityId,
          action: r.action,
          actorUserId: null,
          traceId: ctx.traceId,
          old: r.old ?? null,
          new: r.new ?? null,
          flags: ["outgrid_admin"],
        })),
      );
    }
    return result;
  };
  return accountId ? withTenantWrite(db, accountId, run) : db.transaction(run);
}
