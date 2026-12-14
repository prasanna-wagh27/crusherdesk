import { type Db, schema, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, newId, pdfReportRangeFits, QUEUES } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { attachmentLink, type FilesDeps } from "../files/attachments.ts";
import type { Jobs } from "../jobs.ts";
import { historyStart, type Member } from "../member.ts";
import { audit } from "../sync/common.ts";
import { assertExporter, assertExportReadable } from "./export-access.ts";
import { plantScope } from "./reports.ts";

/** The CA workbook is XLSX (export queue); every other report is a PDF (pdf queue). */
export const EXPORT_REPORTS = [
  "ca_export",
  "daily_sales",
  "dues_ageing",
  "customer_statement",
  "customer_trips",
  "diesel_report",
] as const;

export const ExportBody = z
  .object({
    report: z.enum(EXPORT_REPORTS),
    plant: z.uuid().optional(),
    from: z.iso.date(),
    to: z.iso.date(),
    party_id: z.uuid().optional(),
  })
  .refine((b) => b.from <= b.to, { path: ["to"], message: "before_from" })
  .refine((b) => b.report === "ca_export" || pdfReportRangeFits(b.from, b.to), {
    path: ["to"],
    message: "pdf_date_range_too_long",
  })
  .refine((b) => !["customer_statement", "customer_trips"].includes(b.report) || b.party_id, {
    path: ["party_id"],
    message: "required",
  });

/**
 * POST /v1/exports → {job_id}. Records the job, then hands it to the worker after commit; the
 * worker writes the file and the status flips to done (GET /v1/exports/:id). Files live 7 days.
 */
export async function createExport(
  db: Db,
  jobs: Jobs,
  member: Member,
  b: z.infer<typeof ExportBody>,
  traceId: string,
) {
  assertExporter(member);
  const plantIds = plantScope(member, b.plant);
  // Every export keeps to the member's history window; one wholly before it is refused.
  const earliest = historyStart(member);
  if (earliest && b.to < earliest) throw new AppError("forbidden", { reason: "history_window" });
  const id = newId();
  const format = b.report === "ca_export" ? "xlsx" : "pdf";
  await withTenantWrite(db, member.accountId, async (tx) => {
    await tx.insert(schema.exportJobs).values({
      id,
      accountId: member.accountId,
      requestedBy: member.userId,
      report: b.report,
      params: {
        format,
        plant_ids: plantIds,
        from: earliest && earliest > b.from ? earliest : b.from,
        to: b.to,
        party_id: b.party_id ?? null,
        trace_id: traceId,
      },
      status: "queued",
    });
    await audit(
      tx,
      { member, traceId, serverAt: new Date() },
      { entity: "export_jobs", entityId: id, action: "create" },
    );
  });
  await jobs.enqueue(
    format === "xlsx" ? QUEUES.export : QUEUES.pdf,
    b.report,
    { job_id: id, account_id: member.accountId, trace_id: traceId },
    {
      attempts: format === "xlsx" ? 2 : 3,
      jobId: id,
    },
  );
  return { job_id: id, status: "queued", format };
}

/** The export job if this member may see it: its requester or the owner; anyone else gets 404. */
async function exportJobOf(db: Db, member: Member, id: string) {
  assertExporter(member);
  return withTenant(db, member.accountId, async (tx) => {
    const [job] = await tx
      .select()
      .from(schema.exportJobs)
      .where(and(eq(schema.exportJobs.accountId, member.accountId), eq(schema.exportJobs.id, id)));
    assertExportReadable(member, job);
    return job;
  });
}

/**
 * GET /v1/exports/:id/download: a completed export (CA workbook or report PDF) as a 10-minute
 * signed link, re-checked against today's role and plants when it is opened. Not finished yet →
 * `locked` (poll GET /v1/exports/:id); failed → `locked` with reason `export_failed`.
 */
export async function exportDownload(files: FilesDeps, member: Member, id: string) {
  const job = await exportJobOf(files.db, member, id);
  if (job.status === "failed") throw new AppError("locked", { reason: "export_failed" });
  if (job.status !== "done" || !job.attachmentId)
    throw new AppError("locked", { reason: "export_not_ready" });
  return {
    ...(await attachmentLink(files, member, job.attachmentId)),
    export_id: job.id,
    report: job.report,
  };
}

/** GET /v1/exports/:id: status of an export the member may see (exportJobOf). */
export async function getExport(db: Db, member: Member, id: string) {
  const job = await exportJobOf(db, member, id);
  const params = job.params as { format?: string; from?: string; to?: string };
  return {
    id: job.id,
    report: job.report,
    format: params.format ?? null,
    from: params.from ?? null,
    to: params.to ?? null,
    status: job.status,
    attachment_id: job.attachmentId,
    download_url: job.status === "done" && job.attachmentId ? `/v1/exports/${job.id}/download` : null,
    created_at: job.createdAt,
  };
}
