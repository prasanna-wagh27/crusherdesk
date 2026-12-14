import type { ApiClient, SyncOperation, SyncResult } from "@crusherdesk/api-client";
import type { ClientRow, Entity, LocalDatabase } from "@crusherdesk/local-db";
import { isEntity } from "@crusherdesk/local-db";
import { newId } from "@crusherdesk/shared";
import { applyAlias, canonicalId, rewritePayload } from "./references.ts";

const PUSH_LIMIT = 200;

export type SyncTransport = Pick<ApiClient, "push" | "pull">;

interface OutboxRow {
  sequence: number;
  op_id: string;
  entity: Entity;
  entity_id: string;
  action: SyncOperation["action"];
  payload: string;
  optimistic_row: string | null;
  base_version: number | null;
  device_at: string | null;
  trace_id: string;
}

export interface StageOperation {
  id?: string;
  entity: Entity;
  entityId: string;
  action: SyncOperation["action"];
  payload?: ClientRow;
  optimisticRow?: ClientRow;
  baseVersion?: number | null;
  deviceAt?: string;
  traceId?: string;
}

/** Call within the same transaction as other parts of one save. */
export function stageOperation(db: LocalDatabase, op: StageOperation, now = new Date()) {
  const id = op.id ?? newId();
  const target = canonicalId(db, op.entity, op.entityId);
  let payload = op.payload ?? {};
  let row = op.optimisticRow;
  for (const alias of db.all<{ entity: string; from_id: string; to_id: string }>(
    "SELECT * FROM entity_aliases",
  )) {
    if (!isEntity(alias.entity)) continue;
    const ref = { entity: alias.entity, from: alias.from_id, to: alias.to_id };
    payload = rewritePayload(payload, ref);
    if (row) row = rewritePayload(row, ref);
  }
  db.run(
    `INSERT INTO outbox (op_id, entity, entity_id, action, payload, optimistic_row, base_version, device_at, trace_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    op.entity,
    target,
    op.action,
    JSON.stringify(payload),
    row ? JSON.stringify({ ...row, id: target }) : null,
    op.baseVersion ?? null,
    op.deviceAt ?? null,
    op.traceId ?? newId(),
    now.getTime(),
  );
  return id;
}

export function readLocalRow(db: LocalDatabase, entity: Entity, id: string): ClientRow | undefined {
  const canonical = canonicalId(db, entity, id);
  let row = db.row(entity, canonical);
  const ops = db.all<OutboxRow>(
    "SELECT * FROM outbox WHERE entity = ? AND entity_id = ? ORDER BY sequence",
    entity,
    canonical,
  );
  for (const op of ops) {
    if (op.action === "delete") row = undefined;
    else if (op.optimistic_row) row = { ...row, ...(JSON.parse(op.optimistic_row) as ClientRow) };
  }
  return row;
}

export const pendingCount = (db: LocalDatabase) =>
  db.one<{ count: number }>("SELECT count(*) AS count FROM outbox WHERE state = 'pending'")!.count;

export interface RejectedOp {
  opId: string;
  entity: Entity;
  entityId: string;
  action: SyncOperation["action"];
  payload: ClientRow;
  deviceAt: string | null;
  code: string;
  createdAt: number;
  rejectedAt: number;
}

/** Entries the server turned down, oldest first. They stay on the phone until retried or discarded. */
export function rejectedOps(db: LocalDatabase): RejectedOp[] {
  return db
    .all<{
      op_id: string;
      entity: Entity;
      entity_id: string;
      action: SyncOperation["action"];
      payload: string;
      device_at: string | null;
      code: string;
      created_at: number;
      rejected_at: number;
    }>("SELECT * FROM rejected_ops ORDER BY created_at, op_id")
    .map((r) => ({
      opId: r.op_id,
      entity: r.entity,
      entityId: r.entity_id,
      action: r.action,
      payload: JSON.parse(r.payload) as ClientRow,
      deviceAt: r.device_at,
      code: r.code,
      createdAt: r.created_at,
      rejectedAt: r.rejected_at,
    }));
}

export const rejectedCount = (db: LocalDatabase) =>
  db.one<{ count: number }>("SELECT count(*) AS count FROM rejected_ops")!.count;

/**
 * Everything that exists only on this phone: entries waiting to upload, entries the server turned down,
 * and photos not yet sent. Signing out erases the phone, so it is allowed only when this is zero.
 */
export const unsentCount = (db: LocalDatabase) =>
  db.one<{ count: number }>(
    `SELECT (SELECT count(*) FROM outbox WHERE state = 'pending')
      + (SELECT count(*) FROM rejected_ops)
      + (SELECT count(*) FROM photo_queue) AS count`,
  )!.count;

/**
 * Queues a turned-down entry again, as a new operation: the server remembers the old op_id and
 * would answer with the same rejection. The original device time stays, so it keeps its day.
 */
export function retryRejected(db: LocalDatabase, opId: string, now = new Date()) {
  return db.transaction(() => {
    const r = db.one<OutboxRow & { code: string }>("SELECT * FROM rejected_ops WHERE op_id = ?", opId);
    if (!r) return undefined;
    db.run("DELETE FROM rejected_ops WHERE op_id = ?", opId);
    return stageOperation(
      db,
      {
        entity: r.entity,
        entityId: r.entity_id,
        action: r.action,
        payload: JSON.parse(r.payload) as ClientRow,
        optimisticRow: r.optimistic_row ? (JSON.parse(r.optimistic_row) as ClientRow) : undefined,
        baseVersion: r.base_version,
        deviceAt: r.device_at ?? undefined,
        traceId: r.trace_id,
      },
      now,
    );
  });
}

/** Drops a turned-down entry for good, after the operator says so. */
export function discardRejected(db: LocalDatabase, opId: string) {
  db.run("DELETE FROM rejected_ops WHERE op_id = ?", opId);
}

function applyResult(db: LocalDatabase, op: OutboxRow, result: SyncResult, now: Date) {
  if (result.code || result.status === "rejected") {
    const resolved = result.code === "duplicate_key" && result.canonical_id;
    if (resolved) applyAlias(db, { entity: op.entity, from: op.entity_id, to: result.canonical_id! });
    // Keep what the operator typed (finding 1 of the third pass). Two answers need nothing kept:
    // a duplicate the server merged into its own row, and an edit of a row someone deleted (QA 21),
    // where the phone takes the server's copy.
    else if (result.status === "rejected" && result.code !== "deleted")
      db.run(
        `INSERT OR REPLACE INTO rejected_ops (op_id, entity, entity_id, action, payload, optimistic_row,
           base_version, device_at, trace_id, created_at, code, rejected_at)
         SELECT op_id, entity, entity_id, action, payload, optimistic_row, base_version, device_at,
           trace_id, created_at, ?, ? FROM outbox WHERE sequence = ?`,
        result.code ?? "rejected",
        now.getTime(),
        op.sequence,
      );
    db.run("DELETE FROM outbox WHERE sequence = ?", op.sequence);
    return;
  }
  // Keep accepted optimistic rows visible across restarts until a complete pull. In particular,
  // a new server challan must be printable even if the network drops before the next GET.
  const current = db.one<OutboxRow>("SELECT * FROM outbox WHERE sequence = ?", op.sequence)!;
  const row: ClientRow = current.optimistic_row ? JSON.parse(current.optimistic_row) : {};
  if (op.entity === "trips" && result.assigned) row.challanNo = result.assigned.challan_no;
  if (op.entity === "boulder_entries" && result.assigned?.entry_no) row.entryNo = result.assigned.entry_no;
  db.run(
    "UPDATE outbox SET state = 'sent', optimistic_row = ? WHERE sequence = ?",
    Object.keys(row).length ? JSON.stringify(row) : null,
    op.sequence,
  );
}

export async function pushBatch(db: LocalDatabase, api: Pick<SyncTransport, "push">, now = new Date()) {
  const batch = db.all<OutboxRow>(
    `SELECT o.* FROM outbox o WHERE o.state = 'pending'
      AND NOT EXISTS (
        SELECT 1 FROM outbox pending, json_each(pending.payload, '$.proof_ids') proof
        JOIN photo_queue photos ON photos.id = proof.value
        WHERE pending.state = 'pending' AND pending.sequence <= o.sequence
          AND ((pending.entity = o.entity AND pending.entity_id = o.entity_id)
            OR (pending.entity = 'trips' AND pending.entity_id = json_extract(o.payload, '$.trip_id'))
            OR (pending.entity = 'boulder_entries'
              AND pending.entity_id = json_extract(o.payload, '$.boulder_entry_id')))
      ) ORDER BY o.sequence LIMIT ?`,
    PUSH_LIMIT,
  );
  if (batch.length === 0) return 0;
  db.transaction(() => {
    for (const op of batch)
      db.run("UPDATE outbox SET attempts = attempts + 1 WHERE sequence = ?", op.sequence);
  });
  const response = await api.push(
    batch.map((op) => ({
      op_id: op.op_id,
      entity: op.entity,
      entity_id: op.entity_id,
      action: op.action,
      payload: JSON.parse(op.payload),
      base_version: op.base_version,
      device_at: op.device_at ?? undefined,
      trace_id: op.trace_id,
    })),
    { traceId: batch[0]!.trace_id },
  );

  if (
    response.results.length !== batch.length ||
    response.results.some(
      (result, i) =>
        result.op_id !== batch[i]!.op_id || !["applied", "duplicate", "rejected"].includes(result.status),
    )
  )
    throw new Error("Malformed sync push result");
  db.transaction(() => {
    response.results.forEach((result, i) => {
      // Earlier operations may have mapped this operation's entity ID to its canonical ID.
      const op = db.one<OutboxRow>("SELECT * FROM outbox WHERE sequence = ?", batch[i]!.sequence)!;
      applyResult(db, op, result, now);
    });
  });
  return batch.length;
}
