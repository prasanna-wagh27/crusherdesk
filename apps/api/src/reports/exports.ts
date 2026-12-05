import { type Db, schema, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, can, newId, QUEUES } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Jobs } from "../jobs.ts";
import type { Member } from "../member.ts";
import { audit } from "../sync/common.ts";
import { plantScope } from "./reports.ts";

/** The CA workbook is XLSX (export queue); every other report is a PDF (pdf queue). */
export const EXPORT_REPORTS = ["ca_export", "daily_sales", "dues_ageing", "customer_statement"] as const;

export const ExportBody = z
  .object({
    report: z.enum(EXPORT_REPORTS),
    plant: z.uuid().optional(),
    from: z.iso.date(),
    to: z.iso.date(),
    party_id: z.uuid().optional(),
  })
  .refine((b) => b.from <= b.to, { path: ["to"], message: "before_from" })
  .refine((b) => b.report !== "customer_statement" || b.party_id, {
    path: ["party_id"],
    message: "required",
  });

function assertExporter(member: Member) {
  if (!can(member, "exports") || member.hideMoney) throw new AppError("forbidden");
}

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
        from: b.from,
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

/** GET /v1/exports/:id: the requester (or the owner) of an export in this account; anyone else gets 404. */
export async function getExport(db: Db, member: Member, id: string) {
  assertExporter(member);
  return withTenant(db, member.accountId, async (tx) => {
    const [job] = await tx
      .select()
      .from(schema.exportJobs)
      .where(and(eq(schema.exportJobs.accountId, member.accountId), eq(schema.exportJobs.id, id)));
    if (!job || (job.requestedBy !== member.userId && member.role !== "owner"))
      throw new AppError("not_found", { entity: "export" });
    const params = job.params as { format?: string; from?: string; to?: string };
    return {
      id: job.id,
      report: job.report,
      format: params.format ?? null,
      from: params.from ?? null,
      to: params.to ?? null,
      status: job.status,
      attachment_id: job.attachmentId,
      created_at: job.createdAt,
    };
  });
}
