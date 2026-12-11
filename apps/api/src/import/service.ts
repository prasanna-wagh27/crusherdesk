import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, newId } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";
import { applyOp } from "../sync/handlers.ts";
import { refreshCreditState } from "../trips/trip-core.ts";
import { IMPORT_ENTITIES, type ImportEntity, type ImportRow, validateSheet } from "./entities.ts";
import { readXlsx, XlsxError } from "./xlsx-read.ts";

// Master-data Excel import (docs/spec/calc-posting.md §20; QA 49): a dry run reports every row
// error, and commit applies the whole file in one transaction or nothing.

export const ImportParams = z.object({ entity: z.enum(IMPORT_ENTITIES) });
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** A dry run can be committed for this long; after that the file is read again. */
const JOB_TTL_MS = 24 * 3_600_000;
/** Most errors returned in one response (the count is always complete). */
const MAX_ERRORS_SHOWN = 200;

function assertOwner(member: Member) {
  if (member.role !== "owner") throw new AppError("forbidden");
}

/** POST /v1/import/:entity: reads the workbook, validates every row, stores the result for commit. */
export async function dryRun(
  db: Db,
  member: Member,
  entity: ImportEntity,
  file: Uint8Array,
  traceId: string,
) {
  assertOwner(member);
  let sheet: ReturnType<typeof readXlsx>;
  try {
    sheet = readXlsx(file);
  } catch (err) {
    if (err instanceof XlsxError) throw new AppError("validation", { fields: ["body"], keys: [err.reason] });
    throw err;
  }
  return withTenantWrite(db, member.accountId, async (tx) => {
    const result = await validateSheet(tx, member, entity, sheet);
    const id = newId();
    await tx.insert(schema.importJobs).values({
      id,
      accountId: member.accountId,
      requestedBy: member.userId,
      entity,
      status: "dry_run",
      totalRows: result.totalRows,
      errorCount: result.errors.length,
      errors: result.errors,
      rows: result.rows,
    });
    await tx.insert(schema.auditLog).values({
      id: newId(),
      accountId: member.accountId,
      entity: "import_jobs",
      entityId: id,
      action: "dry_run",
      actorUserId: member.userId,
      deviceId: member.deviceId,
      traceId,
      new: { entity, rows: result.totalRows, errors: result.errors.length },
    });
    return {
      id,
      entity,
      status: "dry_run",
      total_rows: result.totalRows,
      valid_rows: result.errors.length === 0 ? result.rows.length : 0,
      error_count: result.errors.length,
      errors: result.errors.slice(0, MAX_ERRORS_SHOWN),
      can_commit: result.errors.length === 0,
    };
  });
}

/** An opening due: a dated row plus its posting (debit if the party owes, credit if it is an advance). */
export async function applyOpeningDue(tx: Tx, member: Member, row: ImportRow) {
  const id = newId();
  const partyId = row.party_id as string;
  const amount = row.amount_paise as number;
  const [party] = await tx
    .select({ id: schema.parties.id })
    .from(schema.parties)
    .where(
      and(
        eq(schema.parties.accountId, member.accountId),
        eq(schema.parties.id, partyId),
        isNull(schema.parties.deletedAt),
      ),
    );
  if (!party) throw new AppError("not_found", { entity: "party" });
  await tx.insert(schema.partyOpeningDues).values({
    id,
    accountId: member.accountId,
    partyId,
    plantId: (row.plant_id as string | null) ?? null,
    dueDate: row.due_date as string,
    amountPaise: amount,
    note: (row.note as string | null) ?? null,
    createdBy: member.userId,
    updatedBy: member.userId,
  });
  await tx.insert(schema.partyPostings).values({
    id: newId(),
    accountId: member.accountId,
    plantId: (row.plant_id as string | null) ?? null,
    partyId,
    sourceType: "opening",
    sourceId: id,
    businessDate: row.due_date as string,
    debitPaise: Math.max(amount, 0),
    creditPaise: Math.max(-amount, 0),
  });
  await refreshCreditState(tx, member.accountId, partyId, member.userId);
  return id;
}

const compact = (row: ImportRow) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));

const ENTITY_OP: Record<Exclude<ImportEntity, "opening_dues">, string> = {
  customers: "parties",
  suppliers: "parties",
  sites: "party_sites",
  materials: "materials",
  vehicles: "vehicles",
  rates: "rates",
  boulder_rates: "boulder_rates",
  machinery: "machinery",
};

/** The sync handler's payload for one validated row (same rules as a device pushing the record). */
function payloadOf(entity: ImportEntity, row: ImportRow): Record<string, unknown> {
  const r = compact(row);
  if (entity === "rates" || entity === "boulder_rates" || entity === "materials" || entity === "machinery") {
    const { plant_id, ...rest } = r;
    return plant_id ? { ...rest, plant_id } : rest;
  }
  return r;
}

/**
 * POST /v1/import/:id/commit: applies every row of the validated file through the same handlers
 * a device push uses, inside one transaction. Any failure (a row that now clashes, a master that
 * was deleted since the dry run) rolls everything back and names the row; nothing is half imported.
 */
export async function commitImport(db: Db, member: Member, id: string, traceId: string) {
  assertOwner(member);
  const job = await withTenant(db, member.accountId, async (tx) => {
    const [j] = await tx
      .select()
      .from(schema.importJobs)
      .where(and(eq(schema.importJobs.accountId, member.accountId), eq(schema.importJobs.id, id)));
    return j;
  });
  if (!job) throw new AppError("not_found", { entity: "import" });
  if (job.status === "committed") throw new AppError("locked", { reason: "already_committed" });
  if (job.errorCount > 0)
    throw new AppError("validation", { keys: ["fix_errors_first"], errors: job.errorCount });
  if (Date.now() - job.createdAt.getTime() > JOB_TTL_MS) throw new AppError("stale_preview");

  const entity = job.entity as ImportEntity;
  const rows = job.rows as ImportRow[];
  let rowNo = 0;
  try {
    return await withTenantWrite(db, member.accountId, async (tx) => {
      // The job row is re-read under the lock: two commits at once cannot both pass the status check.
      const [fresh] = await tx
        .select({ status: schema.importJobs.status })
        .from(schema.importJobs)
        .where(and(eq(schema.importJobs.accountId, member.accountId), eq(schema.importJobs.id, id)))
        .for("update");
      if (fresh?.status !== "dry_run") throw new AppError("locked", { reason: "already_committed" });

      const serverAt = new Date();
      for (const row of rows) {
        rowNo += 1;
        if (entity === "opening_dues") {
          await applyOpeningDue(tx, member, row);
          continue;
        }
        const out = await applyOp(
          tx,
          { member, traceId, serverAt },
          {
            op_id: newId(),
            entity: ENTITY_OP[entity],
            entity_id: newId(),
            action: "upsert",
            payload: payloadOf(entity, row),
            base_version: null,
          },
        );
        // a natural key taken since the dry run (a phone, a registration)
        if (out.status === "rejected") throw new AppError("duplicate_key", {});
      }
      await tx
        .update(schema.importJobs)
        // the rows hold names and phones: no reason to keep them once applied
        .set({ status: "committed", committedAt: serverAt, result: { created: rows.length }, rows: [] })
        .where(and(eq(schema.importJobs.accountId, member.accountId), eq(schema.importJobs.id, id)));
      await tx.insert(schema.auditLog).values({
        id: newId(),
        accountId: member.accountId,
        entity: "import_jobs",
        entityId: id,
        action: "import",
        actorUserId: member.userId,
        deviceId: member.deviceId,
        traceId,
        new: { entity, created: rows.length },
      });
      return { id, entity, status: "committed", created: rows.length };
    });
  } catch (err) {
    // The sheet row number (header = 1) of the record that failed; its content is never echoed.
    const row = rowNo + 1;
    if (err instanceof AppError) throw new AppError(err.code, { ...err.details, row });
    const code =
      (err as { cause?: { code?: string }; code?: string })?.cause?.code ?? (err as { code?: string })?.code;
    if (code === "23505") throw new AppError("duplicate_key", { row });
    throw err;
  }
}
