import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import * as schema from "./schema/index.ts";

/** One sheet of the CA workbook. Money cells are in rupees (paise ÷ 100) for the accountant's eyes. */
export interface Sheet {
  name: string;
  header: string[];
  rows: (string | number | null)[][];
}

const rupees = (paise: number) => paise / 100;
const num = (v: unknown) => Number(v ?? 0);

export interface CaScope {
  accountId: string;
  plantIds: string[];
  from: string;
  to: string;
}

/**
 * FR-D5 CA export: invoices and their lines, non-GST bills, payments out, expenses, payables and
 * balances, one sheet each (docs/spec/calc-posting.md §20). Cancelled invoices stay in, marked
 * cancelled, because their numbers are never reused. Read-only; the worker writes the file.
 */
export async function caSheets(tx: Tx, s: CaScope): Promise<Sheet[]> {
  const inv = schema.invoices;
  const party = schema.parties;
  const invoices = await tx
    .select({ i: inv, name: party.name, gstin: party.gstin })
    .from(inv)
    .innerJoin(party, eq(party.id, inv.partyId))
    .where(
      and(
        eq(inv.accountId, s.accountId),
        inArray(inv.plantId, s.plantIds),
        isNull(inv.deletedAt),
        gte(inv.invoiceDate, s.from),
        lte(inv.invoiceDate, s.to),
      ),
    )
    .orderBy(asc(inv.invoiceDate), asc(inv.invoiceNo));
  const invoiceRow = ({ i, name, gstin }: (typeof invoices)[number]) => [
    i.invoiceNo,
    i.invoiceDate,
    i.status,
    name,
    gstin,
    i.placeOfSupply,
    rupees(i.taxablePaise),
    rupees(i.cgstPaise),
    rupees(i.sgstPaise),
    rupees(i.igstPaise),
    rupees(i.totalPaise),
  ];
  const invoiceHeader = [
    "Invoice no",
    "Date",
    "Status",
    "Customer",
    "GSTIN",
    "Place of supply",
    "Taxable",
    "CGST",
    "SGST",
    "IGST",
    "Total",
  ];

  const il = schema.invoiceLines;
  const lines = await tx
    .select({ l: il, no: inv.invoiceNo, status: inv.status, challan: schema.trips.challanNo })
    .from(il)
    .innerJoin(inv, eq(inv.id, il.invoiceId))
    .innerJoin(schema.trips, eq(schema.trips.id, il.tripId))
    .where(
      and(
        eq(il.accountId, s.accountId),
        inArray(inv.plantId, s.plantIds),
        gte(inv.invoiceDate, s.from),
        lte(inv.invoiceDate, s.to),
        eq(inv.kind, "tax_invoice"),
      ),
    )
    .orderBy(asc(inv.invoiceNo), asc(il.createdAt), asc(il.id));

  const p = schema.payments;
  const paymentsOut = await tx
    .select({ p, name: party.name })
    .from(p)
    .innerJoin(party, eq(party.id, p.partyId))
    .where(
      and(
        eq(p.accountId, s.accountId),
        inArray(p.plantId, s.plantIds),
        isNull(p.deletedAt),
        eq(p.direction, "out"),
        gte(p.businessDate, s.from),
        lte(p.businessDate, s.to),
      ),
    )
    .orderBy(asc(p.businessDate), asc(p.id));

  const b = schema.boulderEntries;
  const purchases = await tx
    .select({ b, supplier: party.name, plant: schema.plants.name })
    .from(b)
    .innerJoin(party, and(eq(party.accountId, b.accountId), eq(party.id, b.supplierId)))
    .innerJoin(schema.plants, and(eq(schema.plants.accountId, b.accountId), eq(schema.plants.id, b.plantId)))
    .where(
      and(
        eq(b.accountId, s.accountId),
        inArray(b.plantId, s.plantIds),
        isNull(b.deletedAt),
        gte(b.businessDate, s.from),
        lte(b.businessDate, s.to),
      ),
    )
    .orderBy(asc(b.businessDate), asc(b.id));

  const e = schema.expenses;
  const expenses = await tx
    .select()
    .from(e)
    .where(
      and(
        eq(e.accountId, s.accountId),
        inArray(e.plantId, s.plantIds),
        isNull(e.deletedAt),
        gte(e.businessDate, s.from),
        lte(e.businessDate, s.to),
      ),
    )
    .orderBy(asc(e.businessDate), asc(e.id));

  // Balances as at the end of the range: debit − credit per party. Customers owe us (receivable);
  // suppliers and transporters are owed (payable = credit − debit).
  const pp = schema.partyPostings;
  const balances = await tx
    .select({
      id: party.id,
      name: party.name,
      type: party.type,
      balance: sql<string>`coalesce(sum(${pp.debitPaise} - ${pp.creditPaise}), 0)`,
    })
    .from(pp)
    .innerJoin(party, eq(party.id, pp.partyId))
    .where(
      and(
        eq(pp.accountId, s.accountId),
        sql`(${pp.plantId} is null or ${inArray(pp.plantId, s.plantIds)})`,
        isNull(pp.deletedAt),
        lte(pp.businessDate, s.to),
      ),
    )
    .groupBy(party.id, party.name, party.type)
    .orderBy(asc(party.type), asc(party.name), asc(party.id));

  return [
    {
      name: "Tax invoices",
      header: invoiceHeader,
      rows: invoices.filter((r) => r.i.kind === "tax_invoice").map(invoiceRow),
    },
    {
      name: "Invoice lines",
      header: [
        "Invoice no",
        "Invoice status",
        "Challan",
        "Line",
        "Description",
        "HSN",
        "Qty (milli)",
        "Unit",
        "Rate",
        "Taxable",
        "GST %",
        "CGST",
        "SGST",
        "IGST",
      ],
      rows: lines.map(({ l, no, status, challan }) => [
        no,
        status,
        challan,
        l.lineKind,
        l.description,
        l.hsn,
        l.qtyMilli,
        l.unit,
        l.ratePaise === null ? null : rupees(l.ratePaise),
        rupees(l.taxablePaise),
        l.gstBp / 100,
        rupees(l.cgstPaise),
        rupees(l.sgstPaise),
        rupees(l.igstPaise),
      ]),
    },
    {
      name: "Non-GST bills",
      header: invoiceHeader,
      rows: invoices.filter((r) => r.i.kind === "non_gst_bill").map(invoiceRow),
    },
    {
      name: "Purchases",
      header: ["Date", "Plant", "Supplier", "Reference", "Quantity", "Unit", "Rate", "Amount"],
      rows: purchases.map(({ b: row, plant, supplier }) => [
        row.businessDate,
        plant,
        supplier,
        row.slipNo,
        row.billing === "per_trip" ? 1 : row.tonsMilli === null ? null : row.tonsMilli / 1000,
        row.billing === "per_trip" ? "Trip" : "Ton",
        rupees(row.ratePaise),
        rupees(row.amountPaise),
      ]),
    },
    {
      name: "Payments out",
      header: ["Date", "Party", "Method", "Reference", "Amount"],
      rows: paymentsOut.map(({ p: x, name }) => [
        x.businessDate,
        name,
        x.method,
        x.reference,
        rupees(x.amountPaise),
      ]),
    },
    {
      name: "Expenses",
      header: ["Date", "Category", "Method", "Amount"],
      rows: expenses.map((x) => [x.businessDate, x.category, x.method, rupees(x.amountPaise)]),
    },
    {
      name: "Payables",
      header: ["Party", "Type", "Payable"],
      rows: balances
        .filter((b) => b.type !== "customer" && num(b.balance) !== 0)
        .map((b) => [b.name, b.type, rupees(-num(b.balance))]),
    },
    {
      name: "Balances",
      header: ["Customer", "Balance (negative = advance)"],
      rows: balances
        .filter((b) => b.type === "customer" && num(b.balance) !== 0)
        .map((b) => [b.name, rupees(num(b.balance))]),
    },
  ];
}
