import { schema, type Tx } from "@crusherdesk/db";
import { AppError, newId, type SyncAction } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";

// Shared by the entity handlers (handlers.ts, ops.ts).

export interface Op {
  op_id: string;
  entity: string;
  entity_id: string;
  action: z.infer<typeof SyncAction>;
  payload: Record<string, unknown>;
  base_version: number | null;
  device_at?: string | undefined;
}

export interface OpCtx {
  member: Member;
  traceId: string;
  serverAt: Date;
}

export type Outcome =
  | {
      status: "applied";
      version: number;
      assigned?: { challan_no?: string; entry_no?: string };
      flags?: string[];
    }
  | { status: "rejected"; code: "duplicate_key"; canonicalId: string };

export const date = z.iso.date();
export const text = (n: number) => z.string().trim().min(1).max(n);

export function parse<T extends z.ZodType>(schemaOf: T, payload: unknown): z.infer<T> {
  const r = schemaOf.safeParse(payload);
  if (!r.success) {
    throw new AppError("validation", {
      fields: r.error.issues.map((i) => `payload/${i.path.join("/")}`),
      keys: r.error.issues.map((i) => i.code),
    });
  }
  return r.data;
}

export async function audit(
  tx: Tx,
  ctx: OpCtx,
  e: { entity: string; entityId: string; action: string; old?: unknown; new?: unknown; flags?: string[] },
) {
  await tx.insert(schema.auditLog).values({
    id: newId(),
    accountId: ctx.member.accountId,
    entity: e.entity,
    entityId: e.entityId,
    action: e.action,
    actorUserId: ctx.member.userId,
    deviceId: ctx.member.deviceId,
    traceId: ctx.traceId,
    old: e.old ?? null,
    new: e.new ?? null,
    flags: e.flags && e.flags.length > 0 ? [...new Set(e.flags)] : null,
  });
}

/** Stale base_version on an editable record: applied, last received wins, audit flag (20). */
export const concurrent = (op: Op, version: number) =>
  op.base_version !== version ? ["concurrent_edit"] : [];

/** Every synced table has the same std() columns. */
export type StdTable = typeof schema.vehicles;

export async function findRow(tx: Tx, table: StdTable, accountId: string, id: string) {
  const [row] = await tx
    .select()
    .from(table)
    .where(and(eq(table.accountId, accountId), eq(table.id, id)));
  return row as
    | (Record<string, unknown> & { version: number; deletedAt: Date | null; createdBy: string | null })
    | undefined;
}

/**
 * A referenced master must be a live row of this account. Foreign keys do not see tenants and
 * ids are client-chosen, so every reference is checked here (RLS + the account filter).
 */
export async function assertLive(tx: Tx, table: unknown, accountId: string, id: string, entity: string) {
  const t = table as StdTable;
  const [row] = await tx
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.accountId, accountId), eq(t.id, id), isNull(t.deletedAt)));
  if (!row) throw new AppError("not_found", { entity });
}
