import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { superAdmins } from "./admin.ts";

// Tech Doc §10: photos, auditing, purge, sync and background work.

export const attachments = pgTable(
  "attachments",
  {
    ...std(),
    plantId: uuid(),
    ownerType: text().notNull(), // trip | expense | payment | boulder | fuel | pass | slip | invoice | export
    ownerId: uuid().notNull(),
    kind: text().notNull(),
    storageKey: text().notNull(), // '<account>/<yyyy>/<mm>/<id>.jpg' under the files root
    bytes: integer(),
    mime: text(),
    status: text().notNull().default("pending"), // pending | uploaded | failed
    uploadedAt: tstz(),
  },
  (t) => [
    index("attachments_owner").on(t.ownerType, t.ownerId),
    index("attachments_seq").on(t.accountId, t.serverSeq),
  ],
);

/** App role: INSERT + SELECT only (enforced by grants in the SQL migration). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    entity: text().notNull(),
    entityId: uuid().notNull(),
    action: text().notNull(),
    actorUserId: uuid(),
    deviceId: uuid(),
    traceId: uuid(), // same id as diag_logs and sync_ops (Tech Doc §26.3)
    at: tstz().notNull().defaultNow(),
    old: jsonb(),
    new: jsonb(),
    flags: text().array(),
  },
  (t) => [
    index("audit_log_entity").on(t.accountId, t.entity, t.entityId),
    index("audit_log_at").on(t.accountId, t.at.desc()),
    index("audit_log_trace").on(t.traceId).where(sql`trace_id is not null`),
  ],
);

export const purgeEvents = pgTable("purge_events", {
  id: uuid().primaryKey(),
  accountId: uuid().notNull(),
  purgedBy: uuid().notNull(),
  purgedAt: tstz().notNull().defaultNow(),
  recordCount: integer().notNull(),
  entityCounts: jsonb().notNull(),
});

/**
 * Purge outbox (§19 step 6): one row per stored file or /srv/support/<case_no>/ folder a purge
 * left behind, written in the purge transaction itself so the clean-up survives a Valkey outage
 * or a restart. The worker drains it (idempotent: a missing file counts as removed) and sets done_at.
 */
export const purgeCleanup = pgTable(
  "purge_cleanup",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    kind: text().notNull(), // file | support_case
    target: text().notNull(), // storage key | case_no
    createdAt: tstz().notNull().defaultNow(),
    attempts: integer().notNull().default(0),
    lastError: text(), // error class only
    doneAt: tstz(),
  },
  (t) => [index("purge_cleanup_pending").on(t.accountId, t.createdAt).where(sql`done_at is null`)],
);

export const syncOps = pgTable(
  "sync_ops",
  {
    opId: uuid().primaryKey(),
    accountId: uuid().notNull(),
    deviceId: uuid().notNull(),
    entity: text().notNull(),
    entityId: uuid().notNull(),
    result: text().notNull(), // applied | duplicate | rejected
    rejectCode: text(),
    traceId: uuid(), // x-trace-id of the push that wrote it
    canonicalId: uuid(), // for duplicate_key: the existing row's id
    receivedAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("sync_ops_trace").on(t.traceId).where(sql`trace_id is not null`),
    index("sync_ops_entity").on(t.accountId, t.entityId), // dependency_rejected across pushes
  ],
);

/** Duplicate masters created offline: from_id now means to_id. */
export const entityAliases = pgTable(
  "entity_aliases",
  {
    accountId: uuid().notNull(),
    entity: text().notNull(),
    fromId: uuid().notNull(),
    toId: uuid().notNull(),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.entity, t.fromId] })],
);

/** Account-wide purges only. */
export const tombstones = pgTable(
  "tombstones",
  {
    accountId: uuid().notNull(),
    entity: text().notNull(),
    entityId: uuid().notNull(),
    serverSeq: big().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.entity, t.entityId] }),
    index("tombstones_seq").on(t.accountId, t.serverSeq),
  ],
);

export const ocrResults = pgTable(
  "ocr_results",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    attachmentId: uuid().notNull(),
    kind: text().notNull(),
    status: text().notNull(), // queued | done | low_confidence | failed
    fields: jsonb(),
    /** The trip the photo belongs to, when known: its typed weights are compared, never overwritten. */
    tripId: uuid(),
    reasons: text().array(), // why a result is low_confidence (codes only)
    differences: jsonb(), // [{field, typed, scanned}] against weights a person typed first (60)
    model: text(),
    costMicroUsd: integer(),
    latencyMs: integer(),
    serverSeq: big().notNull().default(0),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("ocr_results_seq").on(t.accountId, t.serverSeq),
    index("ocr_results_attachment").on(t.attachmentId),
  ],
);

/**
 * Master-data Excel import (49): the dry run validates the whole file and keeps the normalized
 * rows here; commit applies them in one transaction or not at all.
 */
export const importJobs = pgTable(
  "import_jobs",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    requestedBy: uuid().notNull(),
    entity: text().notNull(), // customers | sites | materials | vehicles | rates | opening_dues
    status: text().notNull().default("dry_run"), // dry_run | committed
    totalRows: integer().notNull(),
    errorCount: integer().notNull(),
    errors: jsonb().notNull(), // [{row, column, code}]; no cell values
    rows: jsonb().notNull(), // normalized rows, only when errorCount = 0
    result: jsonb(), // {created: n} after commit
    createdAt: tstz().notNull().defaultNow(),
    committedAt: tstz(),
  },
  (t) => [index("import_jobs_account").on(t.accountId, t.createdAt.desc())],
);

/**
 * Raised by the nightly job (vehicle documents, low royalty, low stock, totals mismatch) and
 * cleared when the cause is gone; the owner's Needs Attention reads the open rows. Codes only.
 */
export const nightlyFlags = pgTable(
  "nightly_flags",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    plantId: uuid(),
    code: text().notNull(), // vehicle_doc_expiry | low_royalty | low_stock | totals_mismatch
    entity: text().notNull(),
    entityId: uuid().notNull(),
    detail: text().notNull().default(""), // e.g. the document: puc | tax | insurance | fitness | gps
    raisedOn: date({ mode: "string" }).notNull(),
    clearedOn: date({ mode: "string" }),
  },
  (t) => [
    uniqueIndex("nightly_flags_open")
      .on(t.accountId, t.code, t.entityId, t.detail)
      .where(sql`cleared_on is null`),
  ],
);

export const exportJobs = pgTable("export_jobs", {
  id: uuid().primaryKey(),
  accountId: uuid().notNull(),
  requestedBy: uuid().notNull(),
  report: text().notNull(),
  params: jsonb().notNull(),
  status: text().notNull(),
  attachmentId: uuid(),
  createdAt: tstz().notNull().defaultNow(),
});

// Tech Doc §26.4: diagnostics. diag_logs itself is a partitioned UNLOGGED table that
// drizzle-kit cannot express; it lives in the SQL migration and in ./diag-logs.ts.

/** Upload high-water mark per device. */
export const diagDeviceState = pgTable("diag_device_state", {
  deviceId: uuid().primaryKey(),
  accountId: uuid().notNull(),
  lastSeq: bigint({ mode: "number" }).notNull(),
  updatedAt: tstz().notNull().defaultNow(),
});

/** Kept 90 days; counts only, no values. Unique index (with coalesce) is in the SQL migration. */
export const diagErrorSummary = pgTable("diag_error_summary", {
  day: date({ mode: "string" }).notNull(),
  accountId: uuid().notNull(),
  deviceId: uuid(),
  src: text().notNull(),
  evt: text().notNull(),
  rejectCode: text(),
  lineCount: integer().notNull(),
  firstAt: tstz(),
  lastAt: tstz(),
  sampleTraceId: uuid(),
});

export const supportCases = pgTable(
  "support_cases",
  {
    id: uuid().primaryKey(),
    caseNo: text().notNull().unique(), // CD-0123, shown to the user
    accountId: uuid().notNull(),
    plantId: uuid(),
    openedBy: uuid(), // null if opened by Outgrid
    deviceId: uuid(),
    category: text(), // print | totals | missing | stuck | other
    note: text(), // the user's own words; cleared when the case closes
    happenedAt: tstz(),
    screen: text(),
    entity: text(),
    entityId: uuid(),
    severity: text().notNull().default("normal"), // low | normal | blocking
    status: text().notNull().default("open"), // open | investigating | resolved | closed
    findings: text(), // cause and fix; no values
    dataConsent: text().notNull().default("none"), // none | requested | approved | declined
    dataConsentBy: uuid(),
    dataConsentAt: tstz(),
    dataConsentVia: text(), // app | phone | whatsapp
    touchedEntityIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    bundleDeletedAt: tstz(),
    openedAt: tstz().notNull().defaultNow(),
    closedAt: tstz(),
    holdUntil: tstz(), // closed_at + 30 days once closed
    /** Outgrid console: who triages the case, what fixed it, and when the built bundle is deleted. */
    assignedSuperAdminId: uuid().references(() => superAdmins.id),
    resolutionNotes: text(), // cause and fix; no values
    bundleExpiresAt: tstz(), // built bundle + 24 h; the diag-retention worker deletes the folder
  },
  (t) => [index("support_cases_touched").using("gin", t.touchedEntityIds)],
);

/** Lines frozen for a case (normal logged table). */
export const supportCaseLogs = pgTable(
  "support_case_logs",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    caseId: uuid()
      .notNull()
      .references(() => supportCases.id, { onDelete: "cascade" }),
    receivedAt: tstz().notNull(),
    deviceAt: tstz(),
    clockOffsetMs: integer(),
    accountId: uuid().notNull(),
    plantId: uuid(),
    userId: uuid(),
    deviceId: uuid(),
    deviceSeq: bigint({ mode: "number" }),
    src: text().notNull(),
    lvl: text().notNull(),
    evt: text().notNull(),
    traceId: uuid(),
    sessionId: uuid(),
    opId: uuid(),
    entity: text(),
    entityIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    appVersion: text(),
    data: jsonb().notNull().default({}),
  },
  (t) => [
    uniqueIndex("support_case_logs_dedupe")
      .on(t.caseId, t.deviceId, t.deviceSeq)
      .where(sql`device_seq is not null`),
    index("support_case_logs_case_time").on(t.caseId, t.deviceAt),
    index("support_case_logs_entities").using("gin", t.entityIds),
  ],
);

/** Who looked at what. */
export const supportAccessLog = pgTable("support_access_log", {
  id: uuid().primaryKey(),
  caseId: uuid().notNull(),
  actor: text().notNull(),
  action: text().notNull(), // bundle_build | query | export | owner_consent | close
  params: jsonb(),
  at: tstz().notNull().defaultNow(),
});
