import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ageingPostings, type Db, fuelReport, schema, type Tx, withTenantWrite } from "@crusherdesk/db";
import {
  AGEING_BUCKET_LABELS,
  type AgeingPosting,
  fifoAgeing,
  newId,
  PDF_REPORT_MAX_ROWS,
  pdfReportRangeFits,
} from "@crusherdesk/shared";
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { PdfRenderer } from "../pdf/renderer.ts";
import {
  type ChallanDoc,
  challanHtml,
  customerTripsHtml,
  dailySalesHtml,
  dieselReportHtml,
  duesHtml,
  type InvoiceDoc,
  invoiceHtml,
  type Lang,
  statementHtml,
} from "../pdf/templates.ts";
import { insideRoot } from "./purge-files.ts";

export const PDF_MIME = "application/pdf";

export type PdfJobName =
  | "invoice"
  | "challan"
  | "daily_sales"
  | "dues_ageing"
  | "customer_statement"
  | "customer_trips"
  | "diesel_report";
export interface PdfJobData {
  account_id: string;
  invoice_id?: string;
  trip_id?: string;
  /** Challan only: false = no rates or amounts on the page (Hide Money). */
  money?: boolean;
  job_id?: string;
  trace_id?: string | null;
}

const LANGS = new Set(["mr", "hi", "en"]);
const num = (v: unknown) => Number(v ?? 0);

async function langOf(tx: Tx, accountId: string, plantId: string | undefined): Promise<Lang> {
  if (!plantId) return "mr";
  const [s] = await tx
    .select({ lang: schema.plantSettings.challanLang })
    .from(schema.plantSettings)
    .where(and(eq(schema.plantSettings.accountId, accountId), eq(schema.plantSettings.plantId, plantId)));
  return s && LANGS.has(s.lang) ? (s.lang as Lang) : "mr";
}

async function plantsOf(tx: Tx, accountId: string, ids: string[]) {
  return tx
    .select()
    .from(schema.plants)
    .where(and(eq(schema.plants.accountId, accountId), inArray(schema.plants.id, ids)))
    .orderBy(asc(schema.plants.code));
}

/** Writes the PDF under the files root and records it as an uploaded attachment. */
async function store(
  tx: Tx,
  filesRoot: string,
  a: {
    accountId: string;
    plantId: string | null;
    ownerType: string;
    ownerId: string;
    kind: string;
    bytes: Buffer;
  },
): Promise<string> {
  const id = newId();
  const key = `${a.accountId}/pdf/${id}.pdf`;
  const path = insideRoot(filesRoot, key);
  if (path === null) throw new Error("storage_key_outside_root");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, a.bytes);
  await tx.insert(schema.attachments).values({
    id,
    accountId: a.accountId,
    plantId: a.plantId,
    ownerType: a.ownerType,
    ownerId: a.ownerId,
    kind: a.kind,
    storageKey: key,
    bytes: a.bytes.length,
    mime: PDF_MIME,
    status: "uploaded",
    uploadedAt: new Date(),
  });
  return id;
}

const retire = (tx: Tx, accountId: string, id: string | null) =>
  id
    ? tx
        .update(schema.attachments)
        .set({ deletedAt: new Date() })
        .where(and(eq(schema.attachments.accountId, accountId), eq(schema.attachments.id, id)))
    : Promise.resolve();

// ---------------------------------------------------------------- invoice / bill

async function invoiceDoc(tx: Tx, accountId: string, invoiceId: string) {
  const [inv] = await tx
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.id, invoiceId)));
  if (!inv) throw new Error("invoice_missing");
  const [plant] = await plantsOf(tx, accountId, [inv.plantId]);
  const [party] = await tx
    .select()
    .from(schema.parties)
    .where(and(eq(schema.parties.accountId, accountId), eq(schema.parties.id, inv.partyId)));
  const lines = await tx
    .select()
    .from(schema.invoiceLines)
    .where(
      and(
        eq(schema.invoiceLines.accountId, accountId),
        eq(schema.invoiceLines.invoiceId, invoiceId),
        // a cancelled invoice keeps its lines on the page, under the CANCELLED stamp
        inv.status === "cancelled" ? undefined : isNull(schema.invoiceLines.deletedAt),
      ),
    )
    .orderBy(asc(schema.invoiceLines.createdAt), asc(schema.invoiceLines.id));
  if (!plant || !party) throw new Error("invoice_refs_missing");
  const doc: InvoiceDoc = {
    lang: await langOf(tx, accountId, inv.plantId),
    plant: { name: plant.name, address: plant.address, gstin: plant.gstin, stateCode: plant.stateCode },
    party: { name: party.name, address: party.address, gstin: party.gstin, stateCode: party.stateCode },
    kind: inv.kind === "tax_invoice" ? "tax_invoice" : "non_gst_bill",
    invoiceNo: inv.invoiceNo,
    invoiceDate: inv.invoiceDate,
    periodFrom: inv.periodFrom,
    periodTo: inv.periodTo,
    placeOfSupply: inv.placeOfSupply,
    cancelled: inv.status === "cancelled",
    taxablePaise: inv.taxablePaise,
    cgstPaise: inv.cgstPaise,
    sgstPaise: inv.sgstPaise,
    igstPaise: inv.igstPaise,
    totalPaise: inv.totalPaise,
    lines: lines.map((l) => ({
      description: l.description,
      hsn: l.hsn,
      qtyMilli: l.qtyMilli,
      unit: l.unit,
      ratePaise: l.ratePaise,
      taxablePaise: l.taxablePaise,
      gstBp: l.gstBp,
      cgstPaise: l.cgstPaise,
      sgstPaise: l.sgstPaise,
      igstPaise: l.igstPaise,
    })),
  };
  return { inv, doc };
}

// ---------------------------------------------------------------- challan

async function challanDoc(tx: Tx, accountId: string, tripId: string, money: boolean) {
  const [trip] = await tx
    .select()
    .from(schema.trips)
    .where(and(eq(schema.trips.accountId, accountId), eq(schema.trips.id, tripId)));
  if (!trip) throw new Error("trip_missing");
  const [plant] = await plantsOf(tx, accountId, [trip.plantId]);
  if (!plant) throw new Error("trip_refs_missing");
  const items = await tx
    .select()
    .from(schema.tripItems)
    .where(
      and(
        eq(schema.tripItems.accountId, accountId),
        eq(schema.tripItems.tripId, tripId),
        isNull(schema.tripItems.deletedAt),
      ),
    )
    .orderBy(asc(schema.tripItems.createdAt), asc(schema.tripItems.id));
  const doc: ChallanDoc = {
    lang: await langOf(tx, accountId, trip.plantId),
    plant: { name: plant.name, address: plant.address },
    challanNo: trip.challanNo,
    businessDate: trip.businessDate,
    vehicleReg: trip.vehicleReg,
    partyName: trip.partyName,
    siteName: trip.siteName,
    reprint: trip.reprintCount > 0,
    payMode: trip.payMode,
    grossKg: trip.grossKg,
    tareKg: trip.tareKg,
    netKg: trip.netKg,
    money,
    items: items.map((i) => ({
      name: i.materialName,
      qtyMilli: i.qtyMilli,
      unit: i.unit,
      // without money the amounts never leave the database row
      ratePaise: money ? i.ratePaise : 0,
      grossPaise: money ? i.grossPaise : 0,
    })),
    freightPaise: money ? trip.freightAmountPaise : 0,
    discountPaise: money ? trip.discountPaise : 0,
    totalPaise: money ? trip.totalPaise : 0,
  };
  return { trip, doc };
}

// ---------------------------------------------------------------- report exports

interface ExportParams {
  plant_ids: string[];
  from: string;
  to: string;
  party_id?: string | null;
}

async function reportHtml(tx: Tx, accountId: string, name: PdfJobName, p: ExportParams): Promise<string> {
  if (!pdfReportRangeFits(p.from, p.to)) throw new Error("pdf_date_range_too_long");
  const plants = await plantsOf(tx, accountId, p.plant_ids);
  const plantNames = plants.map((x) => x.name);
  const lang = await langOf(tx, accountId, p.plant_ids[0]);

  if (name === "customer_trips") {
    if (!p.party_id) throw new Error("party_missing");
    const t = schema.trips;
    const i = schema.tripItems;
    const [party] = await tx
      .select({ name: schema.parties.name })
      .from(schema.parties)
      .where(
        and(
          eq(schema.parties.accountId, accountId),
          eq(schema.parties.id, p.party_id),
          eq(schema.parties.type, "customer"),
        ),
      );
    if (!party) throw new Error("party_missing");
    const rows = await tx
      .select({
        date: t.businessDate,
        challan: t.challanNo,
        vehicle: t.vehicleReg,
        material: i.materialName,
        quantity: i.qtyMilli,
        unit: i.unit,
        rate: i.ratePaise,
      })
      .from(t)
      .innerJoin(i, and(eq(i.accountId, t.accountId), eq(i.tripId, t.id), isNull(i.deletedAt)))
      .where(
        and(
          eq(t.accountId, accountId),
          eq(t.partyId, p.party_id),
          inArray(t.plantId, p.plant_ids),
          isNull(t.deletedAt),
          // as in daily sales: a cancelled or rejected load was never sold to the customer
          notInArray(t.status, ["cancelled", "rejected"]),
          gte(t.businessDate, p.from),
          lte(t.businessDate, p.to),
        ),
      )
      .orderBy(asc(t.businessDate), asc(t.id), asc(i.id))
      .limit(PDF_REPORT_MAX_ROWS + 1);
    if (rows.length > PDF_REPORT_MAX_ROWS) throw new Error("pdf_row_limit");
    return customerTripsHtml({ lang, name: party.name, from: p.from, to: p.to, rows });
  }
  if (name === "diesel_report") {
    // The same figures as GET /v1/reports/fuel (one loader), so the PDF and the screen agree.
    const r = await fuelReport(tx, { accountId, plantIds: p.plant_ids, from: p.from, to: p.to });
    if (r.rows.length > PDF_REPORT_MAX_ROWS) throw new Error("pdf_row_limit");
    return dieselReportHtml({ lang, plantNames, from: p.from, to: p.to, rows: r.rows });
  }
  if (name === "daily_sales") {
    const t = schema.trips;
    const rows = await tx
      .select({
        date: t.businessDate,
        challanNo: t.challanNo,
        party: t.partyName,
        vehicle: t.vehicleReg,
        status: t.status,
        totalPaise: t.totalPaise,
      })
      .from(t)
      .where(
        and(
          eq(t.accountId, accountId),
          inArray(t.plantId, p.plant_ids),
          isNull(t.deletedAt),
          notInArray(t.status, ["cancelled", "rejected"]),
          gte(t.businessDate, p.from),
          lte(t.businessDate, p.to),
        ),
      )
      .orderBy(asc(t.businessDate), asc(t.challanNo), asc(t.id))
      .limit(PDF_REPORT_MAX_ROWS + 1);
    if (rows.length > PDF_REPORT_MAX_ROWS) throw new Error("pdf_row_limit");
    return dailySalesHtml({ lang, plantNames, from: p.from, to: p.to, rows });
  }

  const pp = schema.partyPostings;
  const scope = (partyCond: ReturnType<typeof eq> | undefined) =>
    and(
      eq(pp.accountId, accountId),
      or(isNull(pp.plantId), inArray(pp.plantId, p.plant_ids)),
      isNull(pp.deletedAt),
      partyCond,
    );

  if (name === "dues_ageing") {
    const posts = await ageingPostings(tx, {
      accountId,
      plants: p.plant_ids,
      asOf: p.to,
      partyId: p.party_id ?? undefined,
      limit: PDF_REPORT_MAX_ROWS + 1,
    });
    if (posts.length > PDF_REPORT_MAX_ROWS) throw new Error("pdf_row_limit");
    const rows = [...Map.groupBy(posts, (x) => x.partyId).values()]
      .map((list) => {
        const a = fifoAgeing(list as AgeingPosting[], p.to);
        return { party: list[0]!.name, balancePaise: a.balancePaise, bucketsPaise: a.bucketsPaise };
      })
      .filter((r) => r.balancePaise !== 0)
      .sort((x, y) => y.balancePaise - x.balancePaise || x.party.localeCompare(y.party));
    return duesHtml({ lang, plantNames, asOf: p.to, bucketLabels: AGEING_BUCKET_LABELS, rows });
  }

  // customer_statement
  if (!p.party_id) throw new Error("party_missing");
  const [party] = await tx
    .select()
    .from(schema.parties)
    .where(and(eq(schema.parties.accountId, accountId), eq(schema.parties.id, p.party_id)));
  if (!party) throw new Error("party_missing");
  const only = scope(eq(pp.partyId, p.party_id));
  const [o] = await tx
    .select({ n: sql<string>`coalesce(sum(${pp.debitPaise} - ${pp.creditPaise}), 0)` })
    .from(pp)
    .where(and(only, sql`${pp.businessDate} < ${p.from}`));
  const opening = num(o?.n);
  const posts = await tx
    .select({
      date: pp.businessDate,
      sourceType: pp.sourceType,
      debitPaise: pp.debitPaise,
      creditPaise: pp.creditPaise,
      challanNo: schema.trips.challanNo,
      method: schema.payments.method,
    })
    .from(pp)
    .leftJoin(
      schema.trips,
      and(inArray(pp.sourceType, ["trip", "freight_payable"]), eq(schema.trips.id, pp.sourceId)),
    )
    .leftJoin(schema.payments, and(eq(pp.sourceType, "payment"), eq(schema.payments.id, pp.sourceId)))
    .where(and(only, gte(pp.businessDate, p.from), lte(pp.businessDate, p.to)))
    .orderBy(asc(pp.businessDate), asc(pp.serverSeq), asc(pp.id))
    .limit(PDF_REPORT_MAX_ROWS + 1);
  if (posts.length > PDF_REPORT_MAX_ROWS) throw new Error("pdf_row_limit");
  let running = opening;
  const rows = posts.map((r) => {
    running += r.debitPaise - r.creditPaise;
    return {
      date: r.date,
      ref: r.challanNo ?? (r.method ? `${r.sourceType} (${r.method})` : r.sourceType),
      debitPaise: r.debitPaise,
      creditPaise: r.creditPaise,
      balancePaise: running,
    };
  });
  return statementHtml({
    lang,
    plantNames,
    party: { name: party.name, address: party.address, gstin: party.gstin },
    from: p.from,
    to: p.to,
    openingPaise: opening,
    closingPaise: running,
    rows,
  });
}

// ---------------------------------------------------------------- entry point

/** Renders of one invoice job before it gives up on an invoice that keeps changing (the queue retries). */
const INVOICE_RENDER_ATTEMPTS = 3;

/**
 * `pdf` queue: one job renders one document with the shared Chromium and stores it as an
 * attachment. Invoices and challans point back at their attachment; report exports flip their
 * `export_jobs` row (queued → running → done | failed). A failed render never leaves a half file
 * in the row; the retry starts clean.
 */
export async function runPdf(
  db: Db,
  deps: { filesRoot: string; renderer: PdfRenderer },
  name: PdfJobName,
  data: PdfJobData,
) {
  const accountId = data.account_id;

  if (name === "invoice") {
    if (!data.invoice_id) throw new Error("invoice_id_required");
    // The invoice may change while it renders (cancel stamps it CANCELLED): the PDF is stored only
    // if the row is still the version that was rendered, else it is rendered again.
    for (let attempt = 1; ; attempt++) {
      const { inv, doc } = await withTenantWrite(db, accountId, (tx) =>
        invoiceDoc(tx, accountId, data.invoice_id!),
      );
      const bytes = await deps.renderer.render(invoiceHtml(doc));
      const attachmentId = await withTenantWrite(db, accountId, async (tx) => {
        const [cur] = await tx
          .select({ pdf: schema.invoices.pdfAttachmentId, version: schema.invoices.version })
          .from(schema.invoices)
          .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.id, inv.id)))
          .for("update");
        if (!cur || cur.version !== inv.version) return null;
        const id = await store(tx, deps.filesRoot, {
          accountId,
          plantId: inv.plantId,
          ownerType: "invoice",
          ownerId: inv.id,
          kind: "invoice_pdf",
          bytes,
        });
        await retire(tx, accountId, cur.pdf);
        await tx
          .update(schema.invoices)
          .set({ pdfAttachmentId: id })
          .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.id, inv.id)));
        return id;
      });
      if (attachmentId) return { attachmentId, bytes: bytes.length };
      if (attempt >= INVOICE_RENDER_ATTEMPTS) throw new Error("invoice_changed");
    }
  }

  if (name === "challan") {
    if (!data.trip_id) throw new Error("trip_id_required");
    const money = data.money === true;
    const { trip, doc } = await withTenantWrite(db, accountId, (tx) =>
      challanDoc(tx, accountId, data.trip_id!, money),
    );
    const bytes = await deps.renderer.render(challanHtml(doc));
    const attachmentId = await withTenantWrite(db, accountId, async (tx) => {
      const kind = money ? "challan_pdf_money" : "challan_pdf";
      // an older copy of the same kind is replaced, so a link always opens the latest one
      const old = await tx
        .select({ id: schema.attachments.id })
        .from(schema.attachments)
        .where(
          and(
            eq(schema.attachments.accountId, accountId),
            eq(schema.attachments.ownerType, "trip"),
            eq(schema.attachments.ownerId, trip.id),
            eq(schema.attachments.kind, kind),
            isNull(schema.attachments.deletedAt),
          ),
        );
      const id = await store(tx, deps.filesRoot, {
        accountId,
        plantId: trip.plantId,
        ownerType: "trip",
        ownerId: trip.id,
        kind,
        bytes,
      });
      for (const o of old) await retire(tx, accountId, o.id);
      return id;
    });
    return { attachmentId, bytes: bytes.length };
  }

  // report exports
  if (!data.job_id) throw new Error("job_id_required");
  const jobId = data.job_id;
  const job = await withTenantWrite(db, accountId, async (tx) => {
    const [j] = await tx
      .select()
      .from(schema.exportJobs)
      .where(and(eq(schema.exportJobs.accountId, accountId), eq(schema.exportJobs.id, jobId)));
    if (j)
      await tx.update(schema.exportJobs).set({ status: "running" }).where(eq(schema.exportJobs.id, j.id));
    return j;
  });
  if (!job) throw new Error("export_job_missing");
  try {
    const params = job.params as unknown as ExportParams;
    const html = await withTenantWrite(db, accountId, (tx) => reportHtml(tx, accountId, name, params));
    const bytes = await deps.renderer.render(html);
    const attachmentId = await withTenantWrite(db, accountId, async (tx) => {
      const id = await store(tx, deps.filesRoot, {
        accountId,
        plantId: null,
        ownerType: "export",
        ownerId: job.id,
        kind: "pdf",
        bytes,
      });
      await tx
        .update(schema.exportJobs)
        .set({ status: "done", attachmentId: id })
        .where(eq(schema.exportJobs.id, job.id));
      return id;
    });
    return { attachmentId, bytes: bytes.length };
  } catch (err) {
    await withTenantWrite(db, accountId, (tx) =>
      tx.update(schema.exportJobs).set({ status: "failed" }).where(eq(schema.exportJobs.id, job.id)),
    );
    throw err;
  }
}
