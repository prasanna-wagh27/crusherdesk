import { type Db, diagLogs, schema, withTenant } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  DIAG_EVENTS,
  type DiagEventName,
  sanitizeDiagData,
} from "@crusherdesk/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Member } from "../member.ts";

// POST /v1/diag/batch (docs/spec/logging-security.md §26.5). Technical lines only: the event must be
// in the catalogue, data keys are cut to its allow-list, ids and account come from the session.

export const MAX_BATCH_LINES = 500;
export const MAX_BATCH_BYTES = 256 * 1024;
/** Per device per IST day: past the soft budget only warn and error are kept, past the hard one 429. */
export const DIAG_SOFT_BYTES = 1024 * 1024;
export const DIAG_HARD_BYTES = 2 * 1024 * 1024;

const uuid = z.uuid();
const Line = z.object({
  device_at: z.iso.datetime({ offset: true }).nullish(),
  clock_offset_ms: z.number().int().min(-86_400_000).max(86_400_000).nullish(),
  lvl: z.enum(["debug", "info", "warn", "error"]),
  evt: z.string().max(64),
  trace_id: uuid.nullish(),
  session_id: uuid.nullish(),
  op_id: uuid.nullish(),
  plant_id: uuid.nullish(),
  entity: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .nullish(),
  entity_ids: z.array(uuid).max(50).default([]),
  app_version: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,40}$/)
    .nullish(),
  device_seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  data: z.record(z.string(), z.unknown()).default({}),
});

export interface IngestResult {
  accepted: number;
  dropped: { invalid: number; unknown_event: number; duplicate: number; tombstoned: number; budget: number };
  /** Names only: keys cut by the allow-list, counted across the batch (`log.dropped_key`). */
  dropped_keys: number;
  last_seq: number | null;
}

type Parsed = z.infer<typeof Line> & { data: Record<string, unknown> };

/** NDJSON text (or already-parsed objects) → lines; unparsable lines are counted, never trusted. */
export function parseLines(raw: unknown[]): {
  lines: Parsed[];
  invalid: number;
  unknown: number;
  droppedKeys: number;
} {
  const lines: Parsed[] = [];
  let invalid = 0;
  let unknown = 0;
  let droppedKeys = 0;
  for (const item of raw) {
    const r = Line.safeParse(item);
    if (!r.success) {
      invalid++;
      continue;
    }
    if (!(r.data.evt in DIAG_EVENTS)) {
      unknown++;
      continue;
    }
    const { data, dropped } = sanitizeDiagData(r.data.evt as DiagEventName, r.data.data);
    droppedKeys += dropped.length;
    lines.push({ ...r.data, data });
  }
  return { lines, invalid, unknown, droppedKeys };
}

export function ndjson(text: string): unknown[] {
  return text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => {
      try {
        return JSON.parse(l) as unknown;
      } catch {
        return null;
      }
    });
}

const budgetKey = (deviceId: string) => `crusherdesk:diag:bytes:${deviceId}:${businessDateIST(new Date())}`;

async function spend(redis: Redis, deviceId: string, bytes: number): Promise<number> {
  const key = budgetKey(deviceId);
  const total = await redis.incrby(key, bytes);
  if (total === bytes) await redis.expire(key, 3 * 86_400);
  return total;
}

interface Deps {
  /** diag_writer connection: the only role that may insert into diag_logs (app_user has no access). */
  diagDb: Db;
  /** app_user connection, only to create today's partitions when a restore left none. */
  db: Db;
  redis: Redis;
}

const isMissingPartition = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.cause?.code ?? e?.code) === "23514";
};

/**
 * One transaction: (1) drop lines naming a purged record, (2) drop lines at or below the device's
 * last_seq, (3) insert the rest into today's partition by received_at, (4) raise last_seq to the
 * highest seq in the batch, dropped lines included, so a backlog never replays. With `caseId` the
 * lines go to support_case_logs instead: no budget, no last_seq, de-duplicated by its unique index.
 */
export async function ingestBatch(
  deps: Deps,
  member: Member,
  raw: unknown[],
  bytes: number,
  caseId?: string,
): Promise<IngestResult> {
  if (!member.deviceId) throw new AppError("unauthorized", { reason: "device_required" });
  if (raw.length > MAX_BATCH_LINES)
    throw new AppError("validation", { fields: ["body"], keys: ["too_many_lines"] });
  const deviceId = member.deviceId;
  const parsed = parseLines(raw);
  const dropped = {
    invalid: parsed.invalid,
    unknown_event: parsed.unknown,
    duplicate: 0,
    tombstoned: 0,
    budget: 0,
  };
  let lines = parsed.lines;

  if (caseId) {
    // The case must be this account's own: the log table's foreign key does not see tenants.
    const [c] = await withTenant(deps.db, member.accountId, (tx) =>
      tx
        .select({ id: schema.supportCases.id })
        .from(schema.supportCases)
        .where(and(eq(schema.supportCases.accountId, member.accountId), eq(schema.supportCases.id, caseId))),
    );
    if (!c) throw new AppError("not_found", { entity: "support_case" });
  } else {
    const total = await spend(deps.redis, deviceId, bytes);
    if (total > DIAG_HARD_BYTES) throw new AppError("rate_limited", { reason: "diag_budget" });
    if (total > DIAG_SOFT_BYTES) {
      const keep = lines.filter((l) => l.lvl === "warn" || l.lvl === "error");
      dropped.budget = lines.length - keep.length;
      lines = keep;
    }
  }

  const row = (l: Parsed) => ({
    receivedAt: new Date(),
    deviceAt: l.device_at ? new Date(l.device_at) : null,
    clockOffsetMs: l.clock_offset_ms ?? null,
    accountId: member.accountId,
    // only a plant the member really has; anything else is not trusted
    plantId: l.plant_id && member.plantIds.includes(l.plant_id) ? l.plant_id : null,
    userId: member.userId,
    deviceId,
    deviceSeq: l.device_seq,
    src: "client",
    lvl: l.lvl,
    evt: l.evt,
    traceId: l.trace_id ?? null,
    sessionId: l.session_id ?? null,
    opId: l.op_id ?? null,
    entity: l.entity ?? null,
    entityIds: l.entity_ids,
    appVersion: l.app_version ?? null,
    data: l.data,
  });

  const run = () =>
    withTenant(deps.diagDb, member.accountId, async (tx) => {
      dropped.duplicate = 0; // a retry after a missing partition starts these counts again
      dropped.tombstoned = 0;
      // Serialises concurrent uploads of one device, so last_seq decisions never interleave. The
      // row is made first (a no-op once it exists): FOR UPDATE alone locks nothing on a device's
      // very first upload, and two first batches would both see last_seq -1 and both insert.
      if (!caseId)
        await tx
          .insert(schema.diagDeviceState)
          .values({ deviceId, accountId: member.accountId, lastSeq: -1 })
          .onConflictDoNothing();
      const [state] = await tx
        .select()
        .from(schema.diagDeviceState)
        .where(eq(schema.diagDeviceState.deviceId, deviceId))
        .for("update");
      const lastSeq = caseId ? -1 : (state?.lastSeq ?? -1);
      const maxSeq = lines.reduce((m, l) => Math.max(m, l.device_seq), -1);

      const ids = [...new Set(lines.flatMap((l) => l.entity_ids))];
      const purged = new Set<string>();
      if (ids.length > 0) {
        const t = schema.tombstones;
        const found = await tx
          .select({ id: t.entityId })
          .from(t)
          .where(and(eq(t.accountId, member.accountId), inArray(t.entityId, ids)));
        for (const f of found) purged.add(f.id);
      }
      const fresh: Parsed[] = [];
      const seen = new Set<number>(); // a seq repeated inside one batch is kept once (first wins)
      for (const l of lines) {
        if (l.entity_ids.some((id) => purged.has(id))) dropped.tombstoned++;
        else if (l.device_seq <= lastSeq || seen.has(l.device_seq)) dropped.duplicate++;
        else {
          seen.add(l.device_seq);
          fresh.push(l);
        }
      }

      let accepted = fresh.length;
      if (fresh.length > 0) {
        if (caseId) {
          // A line the case already holds (same device and seq) is a duplicate, not an addition.
          const added = await tx
            .insert(schema.supportCaseLogs)
            .values(fresh.map((l) => ({ ...row(l), caseId })))
            .onConflictDoNothing();
          accepted = added.rowCount ?? fresh.length;
          dropped.duplicate += fresh.length - accepted;
        } else {
          await tx.insert(diagLogs).values(fresh.map(row));
        }
      }
      if (!caseId && maxSeq >= 0) {
        await tx
          .insert(schema.diagDeviceState)
          .values({ deviceId, accountId: member.accountId, lastSeq: maxSeq })
          .onConflictDoUpdate({
            target: schema.diagDeviceState.deviceId,
            set: {
              lastSeq: sql`greatest(${schema.diagDeviceState.lastSeq}, ${maxSeq})`,
              updatedAt: new Date(),
            },
          });
      }
      return {
        accepted,
        last_seq: caseId ? null : Math.max(lastSeq, maxSeq) < 0 ? null : Math.max(lastSeq, maxSeq),
      };
    });

  let result: Awaited<ReturnType<typeof run>>;
  try {
    result = await run();
  } catch (err) {
    if (!isMissingPartition(err)) throw err;
    // After a crash or restore UNLOGGED partitions are empty or gone: recreate and retry once.
    await deps.db.execute(sql`select diag_ensure_partitions(2)`);
    result = await run();
  }
  return { ...result, dropped, dropped_keys: parsed.droppedKeys };
}
