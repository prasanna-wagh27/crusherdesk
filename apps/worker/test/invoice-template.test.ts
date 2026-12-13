import { describe, expect, it } from "vitest";
import { type InvoiceDoc, invoiceHtml } from "../src/pdf/templates.ts";

// The invoice's tax summary prints each tax that is charged, so its lines add up to the total.

const doc = (tax: { cgst: number; sgst: number; igst: number }, kind: InvoiceDoc["kind"] = "tax_invoice") =>
  invoiceHtml({
    lang: "en",
    plant: { name: "Plant", address: "Pune", gstin: "27AAPFU0939F1ZV", stateCode: "27" },
    party: { name: "Customer", address: null, gstin: null, stateCode: "27" },
    kind,
    invoiceNo: "INV-1",
    invoiceDate: "2026-12-13",
    periodFrom: null,
    periodTo: null,
    placeOfSupply: "27",
    cancelled: false,
    taxablePaise: 100_000,
    cgstPaise: tax.cgst,
    sgstPaise: tax.sgst,
    igstPaise: tax.igst,
    totalPaise: 100_000 + tax.cgst + tax.sgst + tax.igst,
    lines: [],
  });
const has = (html: string, label: string, paise?: string) =>
  new RegExp(`<td>${label}</td><td class="n">${paise ?? "[^<]*"}</td>`).test(html);

describe("invoice tax summary", () => {
  it("prints CGST and SGST for an intra-state bill", () => {
    const html = doc({ cgst: 2_500, sgst: 2_500, igst: 0 });
    expect(has(html, "CGST", "₹25.00")).toBe(true);
    expect(has(html, "SGST", "₹25.00")).toBe(true);
    expect(has(html, "IGST")).toBe(false);
  });

  it("prints only IGST for an inter-state bill", () => {
    const html = doc({ cgst: 0, sgst: 0, igst: 5_000 });
    expect(has(html, "IGST", "₹50.00")).toBe(true);
    expect(has(html, "CGST")).toBe(false);
    expect(has(html, "SGST")).toBe(false);
  });

  it("prints all three when the bill mixes intra- and inter-state trips", () => {
    const html = doc({ cgst: 1_250, sgst: 1_250, igst: 2_500 });
    expect(has(html, "CGST", "₹12.50")).toBe(true);
    expect(has(html, "SGST", "₹12.50")).toBe(true);
    expect(has(html, "IGST", "₹25.00")).toBe(true);
  });

  it("keeps the zero CGST/SGST lines of a 0 % bill, and no tax lines on a non-GST bill", () => {
    const zero = doc({ cgst: 0, sgst: 0, igst: 0 });
    expect(has(zero, "CGST", "₹0.00")).toBe(true);
    expect(has(zero, "IGST")).toBe(false);
    const plain = doc({ cgst: 0, sgst: 0, igst: 0 }, "non_gst_bill");
    expect(has(plain, "CGST") || has(plain, "SGST") || has(plain, "IGST")).toBe(false);
  });
});
