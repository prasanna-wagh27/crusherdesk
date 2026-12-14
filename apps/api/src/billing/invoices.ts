import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import {
  AppError,
  businessDateIST,
  can,
  financialYearCode,
  formatInvoiceNo,
  invoicePrefix,
  newId,
  safeSum,
  UnsafeIntegerError,
} from "@crusherdesk/shared";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { historyStart, type Member } from "../member.ts";
import { validGstin } from "../plants/supplier.ts";
import { audit as auditRow } from "../sync/common.ts";

// Billing lifecycle (docs/spec/calc-posting.md §18). Invoice lines copy the trips' own figures;
// nothing is recomputed, so Σ trip totals = Σ invoice line totals by construction.

type TripRow = typeof schema.trips.$inferSelect;
type ItemRow = typeof schema.tripItems.$inferSelect;
type LineValues = Omit<typeof schema.invoiceLines.$inferInsert, "id" | "accountId" | "invoiceId">;

export const PreviewBody = z.object({
  party_id: z.uuid(),
  plant_id: z.uuid(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  trip_ids: z.array(z.uuid()).min(1).max(500).optional(),
});

export const IssueBody = z.object({
  party_id: z.uuid(),
  plant_id: z.uuid(),
  trip_ids: z.array(z.uuid()).min(1).max(500),
  invoice_date: z.iso.date(),
  /** Σ trip totals the user saw in the preview; a different figure now means `stale_preview`. */
  expected_total_paise: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  period_from: z.iso.date().optional(),
  period_to: z.iso.date().optional(),
});

export const ListInvoicesQuery = z.object({
  plant: z.uuid().optional(),
  party_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export async function listInvoices(db: Db, member: Member, q: z.infer<typeof ListInvoicesQuery>) {
  assertBiller(member, "invoice.create", q.plant);
  const i = schema.invoices;
  const start = historyStart(member); // the member's history window (logging-security.md)
  const rows = await withTenant(db, member.accountId, (tx) =>
    tx
      .select({
        id: i.id,
        plant_id: i.plantId,
        party_id: i.partyId,
        party_name: schema.parties.name,
        kind: i.kind,
        invoice_no: i.invoiceNo,
        invoice_date: i.invoiceDate,
        total_paise: i.totalPaise,
        status: i.status,
      })
      .from(i)
      .innerJoin(
        schema.parties,
        and(eq(schema.parties.id, i.partyId), eq(schema.parties.accountId, member.accountId)),
      )
      .where(
        and(
          eq(i.accountId, member.accountId),
          isNull(i.deletedAt),
          inArray(
            i.plantId,
            q.plant ? [q.plant] : member.plantIds.filter((id) => can(member, "invoice.create", id)),
          ),
          q.party_id ? eq(i.partyId, q.party_id) : undefined,
          start ? gte(i.invoiceDate, start) : undefined,
        ),
      )
      .orderBy(desc(i.invoiceDate), desc(i.createdAt), desc(i.id))
      .limit(q.limit + 1)
      .offset(q.offset),
  );
  return { invoices: rows.slice(0, q.limit), has_more: rows.length > q.limit };
}

export const CancelBody = z.object({ reason: z.string().trim().min(1).max(200) });

/** Invoices are money: owner/partner/accountant with the permission, never Hide Money, own plants only. */
function assertBiller(member: Member, action: "invoice.create" | "invoice.cancel", plantId?: string) {
  if (
    member.hideMoney ||
    !(plantId ? can(member, action, plantId) : member.plantIds.some((id) => can(member, action, id)))
  )
    throw new AppError("forbidden");
  if (plantId && !member.plantIds.includes(plantId)) throw new AppError("forbidden");
}

const pgError = (err: unknown) => {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  return { code: e?.cause?.code ?? e?.code, constraint: e?.cause?.constraint ?? e?.constraint };
};

/** One line per material item, plus one freight and one royalty line where the trip has them. */
export function linesOfTrip(trip: TripRow, items: ItemRow[]): LineValues[] {
  const lines: LineValues[] = items
    .filter((i) => !i.deletedAt)
    .map((i) => ({
      tripId: trip.id,
      tripItemId: i.id,
      lineKind: "material",
      description: i.materialName,
      hsn: i.hsn,
      qtyMilli: i.qtyMilli,
      unit: i.unit,
      ratePaise: i.ratePaise,
      taxablePaise: i.taxablePaise,
      gstBp: i.gstBp,
      cgstPaise: i.cgstPaise,
      sgstPaise: i.sgstPaise,
      igstPaise: i.igstPaise,
    }));
  if (trip.freightBilled && trip.freightAmountPaise > 0) {
    lines.push({
      tripId: trip.id,
      tripItemId: null,
      lineKind: "freight",
      description: "Freight",
      hsn: null,
      taxablePaise: trip.freightAmountPaise,
      gstBp: trip.freightGstBp,
      cgstPaise: trip.freightCgstPaise,
      sgstPaise: trip.freightSgstPaise,
      igstPaise: trip.freightIgstPaise,
    });
  }
  if (trip.royaltyLinePaise > 0) {
    // Royalty is on the trip total and in the ledger already; no GST on it (confirm with CA).
    lines.push({
      tripId: trip.id,
      tripItemId: null,
      lineKind: "royalty",
      description: "Royalty",
      hsn: null,
      taxablePaise: trip.royaltyLinePaise,
      gstBp: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
    });
  }
  return lines;
}

const lineTotal = (l: LineValues) => safeSum([l.taxablePaise, l.cgstPaise, l.sgstPaise, l.igstPaise]);

function totals(lines: LineValues[]) {
  const sum = (f: (l: LineValues) => number) => safeSum(lines.map(f), "invoice_total");
  return {
    taxable_paise: sum((l) => l.taxablePaise),
    cgst_paise: sum((l) => l.cgstPaise),
    sgst_paise: sum((l) => l.sgstPaise),
    igst_paise: sum((l) => l.igstPaise),
    total_paise: sum(lineTotal),
  };
}

interface Candidate {
  trip: TripRow;
  gst: boolean;
  items: ItemRow[];
}

/** Billable trips of one customer and plant: printed or signed, not billed, live (§18 step 1). */
async function candidates(
  tx: Tx,
  member: Member,
  b: { party_id: string; plant_id: string; from?: string | undefined; to?: string | undefined },
  tripIds?: string[],
  lock = false,
): Promise<Candidate[]> {
  const t = schema.trips;
  const q = tx
    .select({ trip: t, gst: schema.challanSeries.gst })
    .from(t)
    .innerJoin(schema.challanSeries, eq(schema.challanSeries.id, t.seriesId))
    .where(
      and(
        eq(t.accountId, member.accountId),
        eq(t.plantId, b.plant_id),
        eq(t.partyId, b.party_id),
        isNull(t.deletedAt),
        tripIds ? inArray(t.id, tripIds) : inArray(t.status, ["printed", "signed"]),
        tripIds ? undefined : isNull(t.invoiceId),
        b.from ? sql`${t.businessDate} >= ${b.from}` : undefined,
        b.to ? sql`${t.businessDate} <= ${b.to}` : undefined,
      ),
    )
    .orderBy(asc(t.businessDate), asc(t.challanNo), asc(t.id));
  const rows = await (lock ? q.for("update", { of: t }) : q);
  const items = rows.length
    ? await tx
        .select()
        .from(schema.tripItems)
        .where(
          and(
            eq(schema.tripItems.accountId, member.accountId),
            inArray(
              schema.tripItems.tripId,
              rows.map((r) => r.trip.id),
            ),
            isNull(schema.tripItems.deletedAt),
          ),
        )
        .orderBy(asc(schema.tripItems.createdAt), asc(schema.tripItems.id))
    : [];
  return rows.map((r) => ({
    trip: r.trip,
    gst: r.gst,
    items: items.filter((i) => i.tripId === r.trip.id),
  }));
}

async function customer(tx: Tx, member: Member, partyId: string) {
  const [party] = await tx
    .select()
    .from(schema.parties)
    .where(
      and(
        eq(schema.parties.accountId, member.accountId),
        eq(schema.parties.id, partyId),
        eq(schema.parties.type, "customer"),
        isNull(schema.parties.deletedAt),
      ),
    );
  if (!party) throw new AppError("not_found", { entity: "party" });
  return party;
}

const tripView = (c: Candidate) => ({
  id: c.trip.id,
  challan_no: c.trip.challanNo,
  business_date: c.trip.businessDate,
  status: c.trip.status,
  total_paise: c.trip.totalPaise,
  version: c.trip.version,
});

const kindOf = (gst: boolean) => (gst ? ("tax_invoice" as const) : ("non_gst_bill" as const));

/**
 * POST /v1/invoices/preview: what an invoice would hold, per kind. GST trips and non-GST trips
 * cannot share a document (tax invoice vs "not a tax invoice" bill), so they come back as two groups.
 */
export async function previewInvoices(db: Db, member: Member, b: z.infer<typeof PreviewBody>) {
  assertBiller(member, "invoice.create", b.plant_id);
  return withTenant(db, member.accountId, async (tx) => {
    const party = await customer(tx, member, b.party_id);
    const found = await candidates(tx, member, b, b.trip_ids);
    const billable = found.filter((c) => ["printed", "signed"].includes(c.trip.status) && !c.trip.invoiceId);
    const groups = [true, false]
      .map((gst) => {
        const list = billable.filter((c) => c.gst === gst);
        const lines = list.flatMap((c) => linesOfTrip(c.trip, c.items));
        return {
          kind: kindOf(gst),
          trips: list.map(tripView),
          lines: lines.map(lineView),
          ...totals(lines),
          warnings: gst && !party.gstin && list.length > 0 ? ["recipient_gstin_missing"] : [],
        };
      })
      .filter((g) => g.trips.length > 0);
    return { party_id: party.id, plant_id: b.plant_id, groups };
  });
}

function lineView(l: LineValues) {
  return {
    trip_id: l.tripId,
    line_kind: l.lineKind,
    description: l.description,
    hsn: l.hsn ?? null,
    qty_milli: l.qtyMilli ?? null,
    unit: l.unit ?? null,
    rate_paise: l.ratePaise ?? null,
    taxable_paise: l.taxablePaise,
    gst_bp: l.gstBp,
    cgst_paise: l.cgstPaise,
    sgst_paise: l.sgstPaise,
    igst_paise: l.igstPaise,
    total_paise: lineTotal(l),
  };
}

function invoiceView(
  i: typeof schema.invoices.$inferSelect,
  lines: (typeof schema.invoiceLines.$inferSelect)[],
) {
  return {
    id: i.id,
    plant_id: i.plantId,
    party_id: i.partyId,
    kind: i.kind,
    invoice_no: i.invoiceNo,
    invoice_date: i.invoiceDate,
    period_from: i.periodFrom,
    period_to: i.periodTo,
    place_of_supply: i.placeOfSupply,
    taxable_paise: i.taxablePaise,
    cgst_paise: i.cgstPaise,
    sgst_paise: i.sgstPaise,
    igst_paise: i.igstPaise,
    total_paise: i.totalPaise,
    status: i.status,
    cancelled_at: i.cancelledAt,
    cancelled_reason: i.cancelledReason,
    lines: lines.map((l) => ({
      id: l.id,
      trip_id: l.tripId,
      trip_item_id: l.tripItemId,
      line_kind: l.lineKind,
      description: l.description,
      hsn: l.hsn,
      qty_milli: l.qtyMilli,
      unit: l.unit,
      rate_paise: l.ratePaise,
      taxable_paise: l.taxablePaise,
      gst_bp: l.gstBp,
      cgst_paise: l.cgstPaise,
      sgst_paise: l.sgstPaise,
      igst_paise: l.igstPaise,
    })),
  };
}

/** Takes the next number of the plant's series for this FY and kind, under a row lock (§13). */
/**
 * The plant's invoice series for one FY and kind (`{plant}/{fy}/{seq}` GST, `{plant}-N/{fy}/{seq}`
 * non-GST); created on first use, or up front by onboarding. Never renumbers an existing series.
 */
export async function ensureInvoiceSeries(
  tx: Tx,
  accountId: string,
  plant: { id: string; code: string },
  kind: "gst" | "non_gst",
  fy: string,
  userId: string | null,
) {
  await tx
    .insert(schema.invoiceSeries)
    .values({
      id: newId(),
      accountId,
      plantId: plant.id,
      fy,
      kind,
      prefix: invoicePrefix(plant.code, kind),
      createdBy: userId,
    })
    .onConflictDoNothing();
}

async function nextInvoiceNo(
  tx: Tx,
  member: Member,
  plant: { id: string; code: string },
  kind: "gst" | "non_gst",
  invoiceDate: string,
) {
  const fy = financialYearCode(invoiceDate);
  const s = schema.invoiceSeries;
  await ensureInvoiceSeries(tx, member.accountId, plant, kind, fy, member.userId);
  const [series] = await tx
    .select()
    .from(s)
    .where(and(eq(s.accountId, member.accountId), eq(s.plantId, plant.id), eq(s.fy, fy), eq(s.kind, kind)))
    .for("update");
  await tx
    .update(s)
    .set({ nextNo: series!.nextNo + 1, updatedBy: member.userId })
    .where(and(eq(s.accountId, member.accountId), eq(s.id, series!.id)));
  let no: string;
  try {
    no = formatInvoiceNo(series!.prefix, fy, series!.nextNo);
  } catch {
    // past the 16-character limit (or 999,999): this series is full for the year
    throw new AppError("validation", { keys: ["series_exhausted"] });
  }
  // A series created under the old non-GST prefix (`R1N/`) can meet plant R1N's GST series. The
  // number is never reused or changed: refuse with a distinct error rather than "already billed".
  const [taken] = await tx
    .select({ id: schema.invoices.id })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.accountId, member.accountId), eq(schema.invoices.invoiceNo, no)));
  if (taken) throw invoiceNoTaken();
  return no;
}

const invoiceNoTaken = () => new AppError("duplicate_key", { reason: "invoice_number_taken" });

/**
 * POST /v1/invoices: one transaction under the account lock. Takes the number, copies the lines,
 * sets trips.invoice_id and status billed. A trip already billed is `locked` (36); the il_* unique
 * indexes are the backstop if two issues ever race past the lock. Totals that moved since the
 * preview are `stale_preview` and nothing is written.
 */
export async function issueInvoice(db: Db, member: Member, b: z.infer<typeof IssueBody>, traceId: string) {
  assertBiller(member, "invoice.create", b.plant_id);
  const today = businessDateIST(new Date());
  if (b.invoice_date > today)
    throw new AppError("validation", { fields: ["body/invoice_date"], keys: ["future_date"] });
  // A closed financial year's series is never written to again (and such a bill could never be cancelled).
  if (financialYearCode(b.invoice_date) !== financialYearCode(today))
    throw new AppError("validation", { fields: ["body/invoice_date"], keys: ["previous_financial_year"] });
  const tripIds = [...new Set(b.trip_ids)];
  try {
    return await withTenantWrite(db, member.accountId, async (tx) => {
      const party = await customer(tx, member, b.party_id);
      const [plant] = await tx
        .select({
          id: schema.plants.id,
          code: schema.plants.code,
          stateCode: schema.plants.stateCode,
          address: schema.plants.address,
          gstin: schema.plants.gstin,
        })
        .from(schema.plants)
        .where(and(eq(schema.plants.accountId, member.accountId), eq(schema.plants.id, b.plant_id)));
      if (!plant) throw new AppError("not_found", { entity: "plant" });

      const found = await candidates(tx, member, b, tripIds, true);
      if (found.length !== tripIds.length) throw new AppError("not_found", { entity: "trip" });
      const billed = found
        .filter((c) => c.trip.invoiceId || c.trip.status === "billed")
        .map((c) => c.trip.id);
      if (billed.length > 0) throw new AppError("locked", { reason: "already_billed", trip_ids: billed });
      if (found.some((c) => !["printed", "signed"].includes(c.trip.status)))
        throw new AppError("validation", { fields: ["body/trip_ids"], keys: ["not_billable"] });
      // A bill cannot be dated before a load it bills was delivered.
      if (found.some((c) => c.trip.businessDate > b.invoice_date))
        throw new AppError("validation", { fields: ["body/invoice_date"], keys: ["before_trip_date"] });
      if (new Set(found.map((c) => c.gst)).size > 1)
        throw new AppError("validation", { fields: ["body/trip_ids"], keys: ["mixed_gst"] });
      const gst = found[0]!.gst;
      if (
        gst &&
        (!plant.address?.trim() ||
          !plant.gstin ||
          !validGstin(plant.gstin) ||
          !plant.gstin.startsWith(plant.stateCode))
      ) {
        throw new AppError("validation", { keys: ["supplier_tax_details_required"] });
      }

      const lines = found.flatMap((c) => linesOfTrip(c.trip, c.items));
      const sum = totals(lines);
      const tripSum = safeSum(
        found.map((c) => c.trip.totalPaise),
        "invoice_total",
      );
      // Nothing is recomputed, so a gap here is data damage, never a user error.
      if (sum.total_paise !== tripSum) throw new AppError("internal", { reason: "lines_differ_from_trips" });
      if (tripSum !== b.expected_total_paise) throw new AppError("stale_preview");

      const invoiceNo = await nextInvoiceNo(tx, member, plant, gst ? "gst" : "non_gst", b.invoice_date);
      const id = newId();
      const [invoice] = await tx
        .insert(schema.invoices)
        .values({
          id,
          accountId: member.accountId,
          plantId: plant.id,
          partyId: party.id,
          kind: kindOf(gst),
          invoiceNo,
          invoiceDate: b.invoice_date,
          periodFrom: b.period_from ?? null,
          periodTo: b.period_to ?? null,
          placeOfSupply: gst ? (party.stateCode ?? plant.stateCode) : null,
          taxablePaise: sum.taxable_paise,
          cgstPaise: sum.cgst_paise,
          sgstPaise: sum.sgst_paise,
          igstPaise: sum.igst_paise,
          totalPaise: sum.total_paise,
          createdBy: member.userId,
          updatedBy: member.userId,
        })
        .returning();
      const rows = await tx
        .insert(schema.invoiceLines)
        .values(
          lines.map((l) => ({
            ...l,
            id: newId(),
            accountId: member.accountId,
            invoiceId: id,
            createdBy: member.userId,
          })),
        )
        .returning();
      await tx
        .update(schema.trips)
        .set({ invoiceId: id, status: "billed", updatedBy: member.userId })
        .where(and(eq(schema.trips.accountId, member.accountId), inArray(schema.trips.id, tripIds)));

      const ctx = { member, traceId, serverAt: new Date() };
      await auditRow(tx, ctx, { entity: "invoices", entityId: id, action: "create" });
      for (const c of found)
        await auditRow(tx, ctx, {
          entity: "trips",
          entityId: c.trip.id,
          action: "bill",
          old: { status: c.trip.status },
          new: { status: "billed", invoice_id: id },
        });
      const warnings = gst && !party.gstin ? ["recipient_gstin_missing"] : [];
      return { ...invoiceView(invoice!, rows), warnings };
    });
  } catch (err) {
    // invoices_no: the number exists (see nextInvoiceNo). The il_item / il_freight / il_royalty
    // unique indexes: the second of two racing bills (36).
    // a bill whose total would pass 2^53 paise is refused, never stored rounded
    if (err instanceof UnsafeIntegerError) throw new AppError("validation", { keys: ["total_out_of_range"] });
    const pg = pgError(err);
    if (pg.code === "23505" && !(err instanceof AppError))
      throw pg.constraint === "invoices_no"
        ? invoiceNoTaken()
        : new AppError("locked", { reason: "already_billed" });
    throw err;
  }
}

/**
 * POST /v1/invoices/:id/cancel: only on the invoice's own day (IST). The number stays used, the
 * lines are soft-deleted and the trips go back to signed/printed. Later is `locked`: a credit
 * note is needed (Phase 1.5) (37).
 */
export async function cancelInvoice(db: Db, member: Member, id: string, reason: string, traceId: string) {
  assertBiller(member, "invoice.cancel");
  return withTenantWrite(db, member.accountId, async (tx) => {
    const inv = schema.invoices;
    const [invoice] = await tx
      .select()
      .from(inv)
      .where(and(eq(inv.accountId, member.accountId), eq(inv.id, id), isNull(inv.deletedAt)))
      .for("update");
    if (!invoice || !member.plantIds.includes(invoice.plantId))
      throw new AppError("not_found", { entity: "invoice" });
    assertBiller(member, "invoice.cancel", invoice.plantId);
    if (invoice.status === "cancelled") throw new AppError("locked", { reason: "already_cancelled" });
    if (invoice.invoiceDate !== businessDateIST(new Date()))
      throw new AppError("locked", { reason: "credit_note_needed" });

    const now = new Date();
    await tx
      .update(schema.invoiceLines)
      .set({ deletedAt: now, deletedBy: member.userId, updatedBy: member.userId })
      .where(
        and(
          eq(schema.invoiceLines.accountId, member.accountId),
          eq(schema.invoiceLines.invoiceId, id),
          isNull(schema.invoiceLines.deletedAt),
        ),
      );
    const released = await tx
      .update(schema.trips)
      .set({
        invoiceId: null,
        status: sql`case when ${schema.trips.signedAt} is not null then 'signed'::trip_status else 'printed'::trip_status end`,
        updatedBy: member.userId,
      })
      .where(and(eq(schema.trips.accountId, member.accountId), eq(schema.trips.invoiceId, id)))
      .returning({ id: schema.trips.id });
    if (invoice.pdfAttachmentId)
      await tx
        .update(schema.attachments)
        .set({ deletedAt: now, deletedBy: member.userId })
        .where(
          and(
            eq(schema.attachments.accountId, member.accountId),
            eq(schema.attachments.id, invoice.pdfAttachmentId),
          ),
        );
    const [row] = await tx
      .update(inv)
      .set({
        status: "cancelled",
        cancelledAt: now,
        cancelledReason: reason,
        // the stored PDF showed a live invoice: drop it, the next one is stamped CANCELLED
        pdfAttachmentId: null,
        updatedBy: member.userId,
      })
      .where(and(eq(inv.accountId, member.accountId), eq(inv.id, id)))
      .returning();
    const ctx = { member, traceId, serverAt: now };
    await auditRow(tx, ctx, {
      entity: "invoices",
      entityId: id,
      action: "cancel",
      old: { status: "issued" },
      new: { status: "cancelled", reason },
    });
    for (const t of released)
      await auditRow(tx, ctx, {
        entity: "trips",
        entityId: t.id,
        action: "release",
        new: { invoice_id: null },
      });
    return invoiceView(row!, []);
  });
}

/** GET /v1/invoices/:id with its live lines. */
export async function getInvoice(db: Db, member: Member, id: string) {
  assertBiller(member, "invoice.create");
  return withTenant(db, member.accountId, async (tx) => {
    const [invoice] = await tx
      .select()
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.accountId, member.accountId),
          eq(schema.invoices.id, id),
          isNull(schema.invoices.deletedAt),
        ),
      );
    const start = historyStart(member);
    if (!invoice || !member.plantIds.includes(invoice.plantId) || (start && invoice.invoiceDate < start))
      throw new AppError("not_found", { entity: "invoice" });
    assertBiller(member, "invoice.create", invoice.plantId);
    const lines = await tx
      .select()
      .from(schema.invoiceLines)
      .where(
        and(
          eq(schema.invoiceLines.accountId, member.accountId),
          eq(schema.invoiceLines.invoiceId, id),
          isNull(schema.invoiceLines.deletedAt),
        ),
      )
      .orderBy(asc(schema.invoiceLines.createdAt), asc(schema.invoiceLines.id));
    return invoiceView(invoice, lines);
  });
}
