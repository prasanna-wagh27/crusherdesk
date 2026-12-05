import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, type RoleCode } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Auth } from "./auth.ts";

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
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function webHeaders(req: FastifyRequest): Headers {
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
  const session = await deps.auth.api.getSession({ headers: webHeaders(req) });
  if (!session) throw new AppError("unauthorized");

  const found = await deps.db.execute<{ account_id: string; user_id: string }>(
    sql`select account_id, user_id from member_accounts(${session.user.id})`,
  );
  // A login belongs to one client account in Phase 1.
  if (found.rows.length !== 1) throw new AppError("forbidden");
  const { account_id: accountId, user_id: userId } = found.rows[0]!;

  const header = req.headers["x-device-id"];
  const deviceId = typeof header === "string" && UUID_RE.test(header) ? header : null;
  if (opts.requireDevice && !deviceId) throw new AppError("unauthorized", { reason: "device_required" });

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
        .select({ revokedAt: schema.devices.revokedAt })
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
    };
  });
}
