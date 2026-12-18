import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, type ErrorCode, SyncAction, UnsafeIntegerError } from "@crusherdesk/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Logger } from "pino";
import { z } from "zod";
import { logEvent } from "../logger.ts";
import type { Member } from "../member.ts";
import { applyOp, currentState, type Op, type OpCtx, REF_FIELDS } from "./handlers.ts";

export const PushBody = z.object({
  ops: z
    .array(
      z.object({
        op_id: z.uuid(),
        entity: z.string().min(1).max(40),
        entity_id: z.uuid(),
        action: SyncAction,
        payload: z.record(z.string(), z.unknown()).default({}),
        base_version: z.number().int().positive().nullable().default(null),
        device_at: z.iso.datetime({ offset: true }).optional(),
        trace_id: z.uuid().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type PushBody = z.infer<typeof PushBody>;

export interface OpResult {
  op_id: string;
  status: "applied" | "duplicate" | "rejected";
  version?: number;
  code?: ErrorCode;
  canonical_id?: string;
  assigned?: { challan_no?: string; entry_no?: string };
  flags?: string[];
}

const aliasKey = (entity: string, id: string) => `${entity}:${id}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Match the top-level operation fields and the two nested reference shapes in trip payloads. */
function referenceRows(payload: Record<string, unknown>) {
  const rows = [payload];
  if (isRecord(payload.freight)) rows.push(payload.freight);
  if (Array.isArray(payload.items)) rows.push(...payload.items.filter(isRecord));
  return rows;
}

function rewrite(payload: Record<string, unknown>, aliases: Map<string, string>) {
  const out = { ...payload };
  if (isRecord(out.freight)) out.freight = { ...out.freight };
  if (Array.isArray(out.items)) out.items = out.items.map((item) => (isRecord(item) ? { ...item } : item));
  const refs: string[] = [];
  for (const row of referenceRows(out)) {
    for (const [field, entity] of Object.entries(REF_FIELDS)) {
      const value = row[field];
      if (typeof value !== "string") continue;
      refs.push(value);
      const canonical = aliases.get(aliasKey(entity, value));
      if (canonical) {
        row[field] = canonical;
        refs.push(canonical);
      }
    }
  }
  return { payload: out, refs };
}

/**
 * Errors that will fail the same way on every retry reject just that op, so one bad entry cannot hold
 * the device's queue (it lands on the owner's Needs Attention): AppErrors, unique/foreign-key
 * violations, other data errors (Postgres class 22 and 23: checks, lengths, overflow), math range
 * errors and handler bugs (`internal`). Anything else (connection, timeout, deadlock) may pass on a
 * retry, so it fails the whole push and the device sends the op again.
 */
function rejectCode(err: unknown): ErrorCode | null {
  if (err instanceof AppError) return err.code;
  if (err instanceof RangeError || err instanceof UnsafeIntegerError) return "validation";
  const pg = (err as { cause?: { code?: string }; code?: string }) ?? {};
  const code = pg.cause?.code ?? pg.code;
  if (code === "23505") return "duplicate_key";
  if (code === "23503") return "not_found";
  if (typeof code === "string" && /^2[23][0-9A-Z]{3}$/.test(code)) return "validation";
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError)
    return "internal";
  return null;
}

async function storedResult(tx: Tx, accountId: string, opId: string): Promise<OpResult | null> {
  const [s] = await tx
    .select()
    .from(schema.syncOps)
    .where(and(eq(schema.syncOps.accountId, accountId), eq(schema.syncOps.opId, opId)));
  if (!s) return null;
  const base: OpResult = { op_id: opId, status: "duplicate" };
  if (s.result === "rejected") {
    return {
      ...base,
      code: (s.rejectCode ?? "validation") as ErrorCode,
      ...(s.canonicalId ? { canonical_id: s.canonicalId } : {}),
    };
  }
  return { ...base, ...(await currentState(tx, accountId, s.entity, s.entityId)) };
}

/**
 * POST /v1/sync/push (docs/spec/sync-numbering.md "Push"). Ops apply in order, each in its
 * own transaction under the account lock: sync_ops idempotency check, alias rewrite,
 * validate + can(), apply, re-derive postings + credit_state, audit, record sync_ops.
 */
export async function pushOps(
  deps: { db: Db; log: Logger },
  member: Member,
  body: PushBody,
  traceId: string,
): Promise<{ results: OpResult[] }> {
  const started = Date.now();
  const { db } = deps;
  const { accountId } = member;
  const deviceId = member.deviceId!;

  // Aliases written by earlier pushes for anything this batch mentions.
  const mentioned = new Set<string>();
  for (const op of body.ops) {
    mentioned.add(op.entity_id);
    for (const row of referenceRows(op.payload)) {
      for (const field of Object.keys(REF_FIELDS)) {
        const value = row[field];
        if (typeof value === "string") mentioned.add(value);
      }
    }
  }
  const aliases = new Map<string, string>();
  const known = await withTenant(db, accountId, (tx) =>
    tx
      .select()
      .from(schema.entityAliases)
      .where(
        and(
          eq(schema.entityAliases.accountId, accountId),
          inArray(schema.entityAliases.fromId, [...mentioned]),
        ),
      ),
  );
  for (const a of known) aliases.set(aliasKey(a.entity, a.fromId), a.toId);

  /** Entity ids rejected in this push: later ops on or pointing at them are dependency_rejected. */
  const rejected = new Set<string>();
  const results: OpResult[] = [];

  for (const raw of body.ops) {
    const entityId = aliases.get(aliasKey(raw.entity, raw.entity_id)) ?? raw.entity_id;
    const { payload, refs } = rewrite(raw.payload, aliases);
    const op: Op = { ...raw, entity_id: entityId, payload };
    const depIds = [raw.entity_id, entityId, ...refs];
    const opTraceId = raw.trace_id ?? traceId;
    const ctx: OpCtx = { member, traceId: opTraceId, serverAt: new Date() };
    let result: OpResult;
    try {
      result = await withTenantWrite(db, accountId, async (tx) => {
        const stored = await storedResult(tx, accountId, raw.op_id);
        if (stored) return stored;
        if (depIds.some((id) => rejected.has(id))) throw new AppError("dependency_rejected");
        const outcome = await applyOp(tx, ctx, op);
        const record = {
          opId: raw.op_id,
          accountId,
          deviceId,
          entity: raw.entity,
          entityId,
          traceId: opTraceId,
        };
        if (outcome.status === "rejected") {
          await tx.insert(schema.syncOps).values({
            ...record,
            result: "rejected",
            rejectCode: outcome.code,
            canonicalId: outcome.canonicalId,
          });
          return {
            op_id: raw.op_id,
            status: "rejected",
            code: outcome.code,
            canonical_id: outcome.canonicalId,
          };
        }
        await tx.insert(schema.syncOps).values({ ...record, result: "applied" });
        return {
          op_id: raw.op_id,
          status: "applied",
          version: outcome.version,
          ...(outcome.flags?.length ? { flags: outcome.flags } : {}),
          ...(outcome.assigned ? { assigned: outcome.assigned } : {}),
        };
      });
    } catch (err) {
      let code = rejectCode(err);
      if (!code) throw err;
      result = await withTenantWrite(db, accountId, async (tx) => {
        const stored = await storedResult(tx, accountId, raw.op_id);
        if (stored) return stored;
        if (code === "not_found") {
          // Pointing at something a previous push rejected (e.g. a trip whose create failed).
          const [prior] = await tx
            .select({ opId: schema.syncOps.opId })
            .from(schema.syncOps)
            .where(
              and(
                eq(schema.syncOps.accountId, accountId),
                inArray(schema.syncOps.entityId, depIds),
                eq(schema.syncOps.result, "rejected"),
              ),
            )
            .limit(1);
          if (prior) code = "dependency_rejected";
        }
        await tx
          .insert(schema.syncOps)
          .values({
            opId: raw.op_id,
            accountId,
            deviceId,
            entity: raw.entity,
            entityId,
            result: "rejected",
            rejectCode: code,
            traceId: opTraceId,
          })
          .onConflictDoNothing();
        return { op_id: raw.op_id, status: "rejected" as const, code: code! };
      });
    }

    if (result.status === "rejected" && result.code === "duplicate_key" && result.canonical_id) {
      aliases.set(aliasKey(raw.entity, raw.entity_id), result.canonical_id);
    } else if (result.status === "rejected" || (result.status === "duplicate" && result.code)) {
      if (result.code !== "duplicate_key") for (const id of [raw.entity_id, entityId]) rejected.add(id);
    }
    logEvent(
      deps.log,
      result.code === "internal" ? "error" : result.status === "rejected" ? "warn" : "debug",
      "sync.push.op",
      {
        entity: raw.entity,
        action: raw.action,
        result: result.status,
        ...(result.code ? { code: result.code } : {}),
      },
      { trace_id: opTraceId, account_id: accountId, device_id: deviceId, op_id: raw.op_id },
    );
    results.push(result);
  }

  await withTenantWrite(db, accountId, (tx) =>
    tx
      .update(schema.devices)
      .set({ lastSyncAt: new Date(), lastSeenAt: new Date() })
      .where(and(eq(schema.devices.accountId, accountId), eq(schema.devices.id, deviceId))),
  );
  const count = (s: OpResult["status"]) => results.filter((r) => r.status === s).length;
  logEvent(
    deps.log,
    "info",
    "sync.push",
    {
      ops: results.length,
      applied: count("applied"),
      duplicate: count("duplicate"),
      rejected: count("rejected"),
      dur_ms: Date.now() - started,
    },
    { trace_id: traceId, account_id: accountId, device_id: deviceId },
  );
  return { results };
}
