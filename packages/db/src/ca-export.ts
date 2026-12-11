import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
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
  const supplier = alias(schema.parties, "supplier");
  const transporter = alias(schema.parties, "transporter");
  const boulder = await tx
    .select({ b, supplier: supplier.name, transporter: transporter.name, plant: schema.plants.name })
    .from(b)
    .innerJoin(schema.plants, and(eq(schema.plants.accountId, b.accountId), eq(schema.plants.id, b.plantId)))
    .leftJoin(supplier, and(eq(supplier.accountId, b.accountId), eq(supplier.id, b.supplierId)))
    .leftJoin(transporter, and(eq(transporter.accountId, b.accountId), eq(transporter.id, b.transporterId)))
    .where(
      and(
        eq(b.accountId, s.accountId),
        inArray(b.plantId, s.plantIds),
        isNull(b.deletedAt),
        eq(b.status, "active"), // cancelled entries owe nothing
        ne(b.pricingSource, "rate_missing"), // saved at ₹0 until a rate exists: not a purchase yet
        gte(b.businessDate, s.from),
        lte(b.businessDate, s.to),
      ),
    )
    .orderBy(asc(b.businessDate), asc(b.id));
  // What each party is owed (spec §6): the supplier its material, plus the transport when no separate
  // transporter carries it; a transporter its transport as a row of its own. Own quarry with no
  // transporter owes nobody (₹0) and has no row. Money that was paid never appears here (Payments out).
  const purchases: (string | number | null)[][] = [];
  for (const { b: row, supplier: supplierName, transporter: transporterName, plant } of boulder) {
    const ref = row.slipNo ?? row.entryNo;
    const tons = row.tonsMilli === null ? null : row.tonsMilli / 1000;
    const billing = row.billing === "per_trip" ? "per trip" : "per ton";
    if (row.supplierId && supplierName) {
      const transport = row.transporterId ? 0 : row.transportPaise;
      purchases.push([
        row.businessDate,
        plant,
        supplierName,
        ref,
        row.vehicleReg,
        billing,
        tons,
        rupees(row.ratePaise),
        rupees(row.amountPaise - transport),
        rupees(transport),
        rupees(row.amountPaise),
      ]);
    }
    if (row.transporterId && transporterName && row.transportPaise > 0) {
      purchases.push([
        row.businessDate,
        plant,
        transporterName,
        ref,
        row.vehicleReg,
        billing,
        tons,
        null,
        0,
        rupees(row.transportPaise),
        rupees(row.transportPaise),
      ]);
    }
  }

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

  // Diesel (spec §6): live entries only; rows without an amount (own diesel) stay in for a litres audit.
  const f = schema.fuelEntries;
  const pump = alias(schema.parties, "pump");
  const diesel = await tx
    .select({
      f,
      plant: schema.plants.name,
      machine: schema.machinery.name,
      reg: schema.vehicles.regNo,
      pump: pump.name,
    })
    .from(f)
    .innerJoin(schema.plants, and(eq(schema.plants.accountId, f.accountId), eq(schema.plants.id, f.plantId)))
    .leftJoin(
      schema.vehicles,
      and(eq(schema.vehicles.accountId, f.accountId), eq(schema.vehicles.id, f.vehicleId)),
    )
    .leftJoin(
      schema.machinery,
      and(eq(schema.machinery.accountId, f.accountId), eq(schema.machinery.id, f.machineryId)),
    )
    .leftJoin(pump, and(eq(pump.accountId, f.accountId), eq(pump.id, f.supplierId)))
    .where(
      and(
        eq(f.accountId, s.accountId),
        inArray(f.plantId, s.plantIds),
        isNull(f.deletedAt),
        ne(f.status, "cancelled"),
        gte(f.businessDate, s.from),
        lte(f.businessDate, s.to),
      ),
    )
    .orderBy(asc(f.businessDate), asc(f.deviceAt), asc(f.id));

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
      header: [
        "Date",
        "Plant",
        "Party",
        "Slip no",
        "Vehicle",
        "Billing",
        "Tons",
        "Rate",
        "Material",
        "Transport",
        "Amount owed",
      ],
      rows: purchases,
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
      name: "Diesel",
      header: ["Date", "Plant", "Truck or machine", "Litres", "Amount ₹", "Paid how", "Pump", "Slip no."],
      rows: diesel.map(({ f: x, plant, machine, reg, pump: pumpName }) => [
        x.businessDate,
        plant,
        reg ?? x.vehicleReg ?? machine,
        x.litresMilli / 1000,
        x.amountPaise === null ? null : rupees(x.amountPaise),
        x.payMethod,
        pumpName,
        x.pumpSlipNo,
      ]),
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
