import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, can, QUEUES } from "@crusherdesk/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Redis } from "ioredis";
import { z } from "zod";
import { attachmentLink, type FilesDeps } from "../files/attachments.ts";
import type { Jobs } from "../jobs.ts";
import type { Member } from "../member.ts";
import { createExport } from "../reports/exports.ts";

export interface PdfDeps {
  db: Db;
  jobs: Jobs;
  redis: Redis;
  files: FilesDeps;
}

export const StatementBody = z
  .object({ from: z.iso.date(), to: z.iso.date(), plant: z.uuid().optional() })
  .refine((b) => b.from <= b.to, { path: ["to"], message: "before_from" });

/** Asking twice while the first render is still waiting queues one job, not two. */
async function enqueueOnce(
  deps: PdfDeps,
  member: Member,
  name: "invoice" | "challan",
  subjectId: string,
  extra: Record<string, unknown>,
  traceId: string,
) {
  const gate = `crusherdesk:pdf:pending:${name}:${subjectId}:${extra.money ?? ""}`;
  if ((await deps.redis.set(gate, "1", "EX", 60, "NX")) === null) return;
  await deps.jobs.enqueue(
    QUEUES.pdf,
    name,
    { account_id: member.accountId, trace_id: traceId, ...extra },
    { attempts: 3 },
  );
}

const ready = async (deps: PdfDeps, member: Member, attachmentId: string) => ({
  status: "ready" as const,
  attachment_id: attachmentId,
  ...(await attachmentLink(deps.files, member, attachmentId)),
});

/**
 * GET /v1/invoices/:id/pdf: the Tax Invoice or Non-GST Bill. 200 with a 10-minute link when the
 * file exists, otherwise 202 and the worker renders it (poll the same URL). Billers only, never
 * Hide Money. A cancelled invoice has no stored file; its next render carries the CANCELLED stamp.
 */
export async function invoicePdf(deps: PdfDeps, member: Member, id: string, traceId: string) {
  if (!member.plantIds.some((plant) => can(member, "invoice.create", plant)) || member.hideMoney)
    throw new AppError("forbidden");
  const inv = await withTenant(deps.db, member.accountId, async (tx) => {
    const [row] = await tx
      .select({
        plantId: schema.invoices.plantId,
        pdf: schema.invoices.pdfAttachmentId,
        invoiceNo: schema.invoices.invoiceNo,
      })
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.accountId, member.accountId),
          eq(schema.invoices.id, id),
          isNull(schema.invoices.deletedAt),
        ),
      );
    return row;
  });
  if (!inv || !member.plantIds.includes(inv.plantId)) throw new AppError("not_found", { entity: "invoice" });
  if (!can(member, "invoice.create", inv.plantId)) throw new AppError("forbidden");
  if (inv.pdf) return { code: 200 as const, body: await ready(deps, member, inv.pdf) };
  await enqueueOnce(deps, member, "invoice", id, { invoice_id: id }, traceId);
  return { code: 202 as const, body: { status: "queued" as const } };
}

/**
 * GET /v1/trips/:id/pdf: the A4 challan. Rates and amounts are on the page only for a member who
 * may see money and only if the plant prints amounts; a Hide Money member gets the amount-less
 * file (a different attachment kind), never a page with money on it (65).
 */
export async function challanPdf(deps: PdfDeps, member: Member, tripId: string, traceId: string) {
  const found = await withTenant(deps.db, member.accountId, async (tx) => {
    const [trip] = await tx
      .select({
        plantId: schema.trips.plantId,
        updatedAt: schema.trips.updatedAt,
        challanNo: schema.trips.challanNo,
      })
      .from(schema.trips)
      .where(
        and(
          eq(schema.trips.accountId, member.accountId),
          eq(schema.trips.id, tripId),
          isNull(schema.trips.deletedAt),
        ),
      );
    if (!trip || !member.plantIds.includes(trip.plantId)) return null;
    const [s] = await tx
      .select({ printAmounts: schema.plantSettings.printAmounts })
      .from(schema.plantSettings)
      .where(
        and(
          eq(schema.plantSettings.accountId, member.accountId),
          eq(schema.plantSettings.plantId, trip.plantId),
        ),
      );
    const money = !member.hideMoney && (s?.printAmounts ?? true);
    const kind = money ? "challan_pdf_money" : "challan_pdf";
    const [att] = await tx
      .select({ id: schema.attachments.id, createdAt: schema.attachments.createdAt })
      .from(schema.attachments)
      .where(
        and(
          eq(schema.attachments.accountId, member.accountId),
          eq(schema.attachments.ownerType, "trip"),
          eq(schema.attachments.ownerId, tripId),
          eq(schema.attachments.kind, kind),
          eq(schema.attachments.status, "uploaded"),
          isNull(schema.attachments.deletedAt),
        ),
      )
      .orderBy(desc(schema.attachments.createdAt))
      .limit(1);
    return { trip, money, att };
  });
  if (!found) throw new AppError("not_found", { entity: "trip" });
  if (found.trip.challanNo === null) throw new AppError("locked", { reason: "number_pending" }); // print blocked until numbered
  // A file older than the last edit of the trip is stale: render again.
  if (found.att && found.att.createdAt >= found.trip.updatedAt)
    return { code: 200 as const, body: await ready(deps, member, found.att.id) };
  await enqueueOnce(deps, member, "challan", tripId, { trip_id: tripId, money: found.money }, traceId);
  return { code: 202 as const, body: { status: "queued" as const } };
}

/** POST /v1/parties/:id/statement: queues the Customer Statement PDF; poll GET /v1/exports/:job_id. */
export async function requestStatement(
  deps: PdfDeps,
  member: Member,
  partyId: string,
  b: z.infer<typeof StatementBody>,
  traceId: string,
) {
  const [party] = await withTenant(deps.db, member.accountId, (tx) =>
    tx
      .select({ id: schema.parties.id })
      .from(schema.parties)
      .where(
        and(
          eq(schema.parties.accountId, member.accountId),
          eq(schema.parties.id, partyId),
          isNull(schema.parties.deletedAt),
        ),
      ),
  );
  if (!party) throw new AppError("not_found", { entity: "party" });
  return createExport(
    deps.db,
    deps.jobs,
    member,
    {
      report: "customer_statement",
      party_id: partyId,
      from: b.from,
      to: b.to,
      ...(b.plant ? { plant: b.plant } : {}),
    },
    traceId,
  );
}
