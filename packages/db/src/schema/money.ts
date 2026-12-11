import { sql } from "drizzle-orm";
import {
  char,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { payDirection, payMethod, unitCode } from "./enums.ts";

// Tech Doc §8: money. Users create source records; the server derives postings.

/** The ONLY source of payment postings. */
export const payments = pgTable(
  "payments",
  {
    ...std(),
    plantId: uuid().notNull(),
    partyId: uuid().notNull(),
    direction: payDirection().notNull(),
    method: payMethod().notNull(),
    amountPaise: big().notNull(),
    tripId: uuid(), // gate payment created with the trip (same outbox batch)
    boulderEntryId: uuid(), // paid at the gate with a boulder entry (first row of a bulk batch)
    reference: text(),
    proofAttachmentId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
    note: text(),
  },
  (t) => [
    check("payments_amount_chk", sql`amount_paise > 0`),
    index("payments_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("payments_trip").on(t.tripId).where(sql`trip_id is not null`),
    index("payments_boulder_entry").on(t.boulderEntryId).where(sql`boulder_entry_id is not null`),
    index("payments_seq").on(t.accountId, t.serverSeq),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    ...std(),
    plantId: uuid().notNull(),
    category: text().notNull(),
    method: payMethod().notNull(),
    amountPaise: big().notNull(),
    vehicleId: uuid(),
    note: text(),
    billAttachmentId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
  },
  (t) => [
    check("expenses_amount_chk", sql`amount_paise > 0`),
    index("expenses_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("expenses_seq").on(t.accountId, t.serverSeq),
  ],
);

export const cashTransfers = pgTable(
  "cash_transfers",
  {
    ...std(),
    plantId: uuid().notNull(),
    kind: text().notNull(), // handover | deposit | float_in
    amountPaise: big().notNull(),
    toUserId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
    note: text(),
  },
  (t) => [
    check("cash_transfers_amount_chk", sql`amount_paise > 0`),
    index("cash_transfers_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("cash_transfers_seq").on(t.accountId, t.serverSeq),
  ],
);

/** Never soft-deleted; reopen sets reopened_at. */
export const dayClosings = pgTable(
  "day_closings",
  {
    ...std(),
    plantId: uuid().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
    expectedCashPaise: big().notNull(),
    countedCashPaise: big().notNull(),
    differencePaise: big().notNull(),
    differenceReason: text(),
    closedBy: uuid().notNull(),
    closedServerAt: tstz().notNull(),
    reopenedAt: tstz(),
    reopenedBy: uuid(),
  },
  (t) => [
    unique("day_closings_plant_date").on(t.plantId, t.businessDate),
    index("day_closings_seq").on(t.accountId, t.serverSeq),
  ],
);

/**
 * Derived, server-written: who owes whom. Postings are never updated in place: a change of the
 * source soft-deletes its live rows (deleted_at, new server_seq) and inserts new ones, so an
 * incremental pull removes exactly what a fresh pull no longer has. Every reader filters
 * `deleted_at IS NULL`.
 */
export const partyPostings = pgTable(
  "party_postings",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    plantId: uuid(),
    partyId: uuid().notNull(),
    sourceType: text().notNull(), // opening | trip | payment | freight_payable | boulder | fuel
    sourceId: uuid().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
    debitPaise: big().notNull().default(0),
    creditPaise: big().notNull().default(0),
    serverSeq: big().notNull().default(0),
    /** Set when re-derivation or a cancel/delete removes the posting; pull delivers it so devices drop it. */
    deletedAt: tstz(),
  },
  (t) => [
    index("party_postings_party_date").on(t.accountId, t.partyId, t.businessDate),
    index("party_postings_source").on(t.sourceType, t.sourceId),
    index("party_postings_seq").on(t.accountId, t.serverSeq),
  ],
);

/** Derived, server-written: what is in the drawer. */
export const cashPostings = pgTable(
  "cash_postings",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    plantId: uuid().notNull(),
    sourceType: text().notNull(), // payment | expense | transfer | fuel
    sourceId: uuid().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
    amountPaise: big().notNull(),
    serverSeq: big().notNull().default(0),
    /** See party_postings.deleted_at. */
    deletedAt: tstz(),
  },
  (t) => [
    index("cash_postings_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("cash_postings_source").on(t.sourceType, t.sourceId),
    index("cash_postings_seq").on(t.accountId, t.serverSeq),
  ],
);

export const invoiceSeries = pgTable(
  "invoice_series",
  {
    ...std(),
    plantId: uuid().notNull(),
    fy: text().notNull(), // '2627' = FY 2026-27
    kind: text().notNull(), // gst | non_gst
    prefix: text().notNull(), // 'A1/' (gst) or 'A1-N/' (non_gst; older series keep 'A1N/'); number = prefix || fy || '/' || seq
    nextNo: integer().notNull().default(1),
  },
  (t) => [
    unique("invoice_series_kind").on(t.plantId, t.fy, t.kind),
    index("invoice_series_seq").on(t.accountId, t.serverSeq),
  ],
);

export const invoices = pgTable(
  "invoices",
  {
    ...std(),
    plantId: uuid().notNull(),
    partyId: uuid().notNull(),
    kind: text().notNull(), // tax_invoice | non_gst_bill (printed 'not a tax invoice')
    invoiceNo: text(),
    invoiceDate: date({ mode: "string" }).notNull(),
    periodFrom: date({ mode: "string" }),
    periodTo: date({ mode: "string" }),
    placeOfSupply: char({ length: 2 }),
    taxablePaise: big().notNull(),
    cgstPaise: big().notNull(),
    sgstPaise: big().notNull(),
    igstPaise: big().notNull(),
    totalPaise: big().notNull(),
    status: text().notNull().default("issued"), // issued | cancelled
    cancelledAt: tstz(),
    cancelledReason: text(),
    pdfAttachmentId: uuid(),
  },
  (t) => [
    uniqueIndex("invoices_no").on(t.accountId, t.invoiceNo), // full: never reused
    index("invoices_party_date").on(t.accountId, t.partyId, t.invoiceDate),
    index("invoices_seq").on(t.accountId, t.serverSeq),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    ...std(),
    invoiceId: uuid()
      .notNull()
      .references(() => invoices.id),
    tripId: uuid().notNull(),
    tripItemId: uuid(), // null for freight and royalty lines
    lineKind: text().notNull().default("material"), // material | freight | royalty
    description: text().notNull(),
    hsn: text(),
    qtyMilli: big(),
    unit: unitCode(),
    ratePaise: big(),
    taxablePaise: big().notNull(),
    gstBp: integer().notNull(),
    cgstPaise: big().notNull(),
    sgstPaise: big().notNull(),
    igstPaise: big().notNull(),
  },
  (t) => [
    check("invoice_lines_kind_chk", sql`(line_kind = 'material') = (trip_item_id is not null)`),
    index("invoice_lines_invoice").on(t.invoiceId),
    // billing lock at the database level
    uniqueIndex("il_item").on(t.tripItemId).where(sql`line_kind = 'material' and deleted_at is null`),
    uniqueIndex("il_freight").on(t.tripId).where(sql`line_kind = 'freight' and deleted_at is null`),
    uniqueIndex("il_royalty").on(t.tripId).where(sql`line_kind = 'royalty' and deleted_at is null`),
    index("invoice_lines_seq").on(t.accountId, t.serverSeq),
  ],
);
