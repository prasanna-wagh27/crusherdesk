import { fontCss } from "./fonts.ts";
import { dmy, esc, inr, qty } from "./format.ts";

export type Lang = "mr" | "hi" | "en";

const T = {
  taxInvoice: { mr: "कर बीजक (Tax Invoice)", hi: "कर चालान (Tax Invoice)", en: "Tax Invoice" },
  nonGst: {
    mr: "बिल (कर बीजक नाही)",
    hi: "बिल (कर चालान नहीं)",
    en: "Bill - not a tax invoice",
  },
  challan: { mr: "चलन", hi: "चालान", en: "Challan" },
  statement: { mr: "ग्राहक खाते विवरण", hi: "ग्राहक खाता विवरण", en: "Customer Statement" },
  customerTrips: { mr: "ग्राहकाच्या फेऱ्या", hi: "ग्राहक की ट्रिप", en: "Customer Trips" },
  dailySales: { mr: "दैनिक विक्री नोंदवही", hi: "दैनिक बिक्री रजिस्टर", en: "Daily Sales Register" },
  dues: { mr: "थकबाकी आणि वयोमान", hi: "बकाया और आयु", en: "Customer Dues & Ageing" },
  cancelled: { mr: "रद्द", hi: "रद्द", en: "CANCELLED" },
  no: { mr: "क्र.", hi: "क्र.", en: "No." },
  date: { mr: "दिनांक", hi: "दिनांक", en: "Date" },
  customer: { mr: "ग्राहक", hi: "ग्राहक", en: "Customer" },
  site: { mr: "साइट", hi: "साइट", en: "Site" },
  vehicle: { mr: "वाहन", hi: "वाहन", en: "Vehicle" },
  customerVehicle: { mr: "ग्राहकाची गाडी", hi: "ग्राहक की गाड़ी", en: "Customer's vehicle" },
  item: { mr: "माल", hi: "माल", en: "Item" },
  qty: { mr: "प्रमाण", hi: "मात्रा", en: "Qty" },
  rate: { mr: "दर", hi: "दर", en: "Rate" },
  amount: { mr: "रक्कम", hi: "राशि", en: "Amount" },
  taxable: { mr: "करपात्र", hi: "कर योग्य", en: "Taxable" },
  total: { mr: "एकूण", hi: "कुल", en: "Total" },
  freight: { mr: "भाडे", hi: "भाड़ा", en: "Freight" },
  discount: { mr: "सवलत", hi: "छूट", en: "Discount" },
  gross: { mr: "ग्रॉस", hi: "ग्रॉस", en: "Gross" },
  tare: { mr: "टेअर", hi: "टेयर", en: "Tare" },
  net: { mr: "नेट", hi: "नेट", en: "Net" },
  original: { mr: "मूळ प्रत", hi: "मूल प्रति", en: "ORIGINAL" },
  duplicate: { mr: "डुप्लिकेट", hi: "डुप्लिकेट", en: "DUPLICATE" },
  debit: { mr: "नावे", hi: "नाम", en: "Debit" },
  credit: { mr: "जमा", hi: "जमा", en: "Credit" },
  balance: { mr: "शिल्लक", hi: "शेष", en: "Balance" },
  opening: { mr: "सुरुवातीची शिल्लक", hi: "प्रारंभिक शेष", en: "Opening balance" },
  closing: { mr: "अंतिम शिल्लक", hi: "अंतिम शेष", en: "Closing balance" },
  period: { mr: "कालावधी", hi: "अवधि", en: "Period" },
  asOf: { mr: "दिनांकापर्यंत", hi: "तिथि तक", en: "As of" },
  trips: { mr: "फेऱ्या", hi: "फेरे", en: "Trips" },
  payMode: { mr: "पेमेंट", hi: "भुगतान", en: "Payment" },
  gstin: { mr: "जीएसटीआयएन", hi: "जीएसटीआईएन", en: "GSTIN" },
  place: { mr: "पुरवठा ठिकाण", hi: "आपूर्ति स्थान", en: "Place of supply" },
  hsn: { mr: "एचएसएन", hi: "एचएसएन", en: "HSN" },
  signature: { mr: "सही", hi: "हस्ताक्षर", en: "Signature" },
  ref: { mr: "तपशील", hi: "विवरण", en: "Particulars" },
  party: { mr: "पार्टी", hi: "पार्टी", en: "Party" },
  status: { mr: "स्थिती", hi: "स्थिति", en: "Status" },
  advance: { mr: "आगाऊ", hi: "अग्रिम", en: "Advance" },
  dieselReport: { mr: "डिझेल अहवाल", hi: "डीज़ल रिपोर्ट", en: "Diesel Report" },
  truckOrMachine: { mr: "ट्रक / मशीन", hi: "ट्रक / मशीन", en: "Truck / machine" },
  litres: { mr: "लिटर", hi: "लीटर", en: "Litres" },
  km: { mr: "किमी", hi: "किमी", en: "km" },
  hours: { mr: "तास", hi: "घंटे", en: "Hours" },
  kmPerL: { mr: "किमी/लि", hi: "किमी/ली", en: "km/L" },
  lPerHr: { mr: "लि/तास", hi: "ली/घंटा", en: "L/hr" },
  lPerTrip: { mr: "लि/फेरी", hi: "ली/फेरा", en: "L/trip" },
  costPerTrip: { mr: "खर्च/फेरी", hi: "खर्च/फेरा", en: "Cost/trip" },
} as const;
type Key = keyof typeof T;
const t = (lang: Lang, k: Key) => T[k][lang];

const PAY: Record<string, Record<Lang, string>> = {
  cash: { mr: "रोख", hi: "नकद", en: "Cash" },
  credit: { mr: "उधार", hi: "उधार", en: "Credit" },
  upi: { mr: "यूपीआय", hi: "यूपीआई", en: "UPI" },
  bank: { mr: "बँक", hi: "बैंक", en: "Bank" },
  cheque: { mr: "धनादेश", hi: "चेक", en: "Cheque" },
};

const CSS = `
*{box-sizing:border-box}
body{font-family:'CD Latin','CD Devanagari',sans-serif;font-size:11pt;color:#111;margin:0;line-height:1.35}
h1{font-size:17pt;margin:0 0 2mm}
h2{font-size:12pt;margin:0 0 1mm}
.muted{color:#444;font-size:9.5pt}
.head{display:flex;justify-content:space-between;gap:8mm;border-bottom:1.5px solid #111;padding-bottom:3mm;margin-bottom:4mm}
.head .r{text-align:right}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:1mm 8mm;margin-bottom:4mm}
.meta b{font-weight:700}
table{width:100%;border-collapse:collapse;margin:2mm 0}
th,td{border:1px solid #555;padding:1.6mm 2mm;vertical-align:top}
th{background:#eee;font-weight:700;text-align:left}
td.n,th.n{text-align:right;white-space:nowrap}
tr.sum td{font-weight:700;background:#f6f6f6}
.stamp{position:fixed;top:42%;left:12%;font-size:64pt;font-weight:700;color:rgba(200,0,0,.22);transform:rotate(-24deg);border:6px solid rgba(200,0,0,.22);padding:2mm 8mm}
.tag{display:inline-block;border:1.5px solid #111;padding:.5mm 3mm;font-weight:700;font-size:10pt}
.sign{margin-top:18mm;display:flex;justify-content:space-between}
.sign div{border-top:1px solid #111;width:60mm;text-align:center;padding-top:1mm;font-size:9.5pt}
.big{font-size:14pt;font-weight:700}
`;

/** One self-contained HTML page: fonts inline, no scripts, no external requests (CSP says so too). */
export function page(lang: Lang, title: string, body: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<title>${esc(title)}</title><style>${fontCss()}${CSS}</style></head><body>${body}</body></html>`;
}

interface Party {
  name: string;
  address?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
}
const partyBlock = (lang: Lang, p: Party) =>
  `<b>${esc(p.name)}</b>${p.address ? `<br>${esc(p.address)}` : ""}${p.gstin ? `<br>${t(lang, "gstin")}: ${esc(p.gstin)}` : ""}`;

// ---------------------------------------------------------------- invoice / bill

export interface InvoiceDoc {
  lang: Lang;
  plant: Party;
  party: Party;
  kind: "tax_invoice" | "non_gst_bill";
  invoiceNo: string | null;
  invoiceDate: string;
  periodFrom: string | null;
  periodTo: string | null;
  placeOfSupply: string | null;
  cancelled: boolean;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  lines: {
    description: string;
    hsn: string | null;
    qtyMilli: number | null;
    unit: string | null;
    ratePaise: number | null;
    taxablePaise: number;
    gstBp: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
  }[];
}

export function invoiceHtml(d: InvoiceDoc): string {
  const gst = d.kind === "tax_invoice";
  const l = d.lang;
  const rows = d.lines
    .map(
      (x, i) => `<tr><td>${i + 1}</td><td>${esc(x.description)}</td>${gst ? `<td>${esc(x.hsn)}</td>` : ""}
<td class="n">${x.qtyMilli === null ? "" : `${qty(x.qtyMilli)} ${esc(x.unit)}`}</td>
<td class="n">${x.ratePaise === null ? "" : inr(x.ratePaise)}</td>
<td class="n">${inr(x.taxablePaise)}</td>${
        gst
          ? `<td class="n">${x.gstBp / 100}%</td><td class="n">${inr(x.cgstPaise + x.sgstPaise + x.igstPaise)}</td>`
          : ""
      }
<td class="n">${inr(x.taxablePaise + x.cgstPaise + x.sgstPaise + x.igstPaise)}</td></tr>`,
    )
    .join("");
  // A bill can mix intra-state (CGST + SGST) and inter-state (IGST) trips after the party's state
  // changed: print every tax that is charged, so the lines add up to the total.
  const intra = d.cgstPaise + d.sgstPaise > 0 || d.igstPaise === 0;
  const taxRows = gst
    ? `${intra ? `<tr><td>CGST</td><td class="n">${inr(d.cgstPaise)}</td></tr><tr><td>SGST</td><td class="n">${inr(d.sgstPaise)}</td></tr>` : ""}${
        d.igstPaise > 0 ? `<tr><td>IGST</td><td class="n">${inr(d.igstPaise)}</td></tr>` : ""
      }`
    : "";
  return page(
    l,
    d.invoiceNo ?? "invoice",
    `${d.cancelled ? `<div class="stamp">${t(l, "cancelled")}</div>` : ""}
<div class="head"><div><h1>${esc(d.plant.name)}</h1><div class="muted">${esc(d.plant.address)}${
      d.plant.gstin ? `<br>${t(l, "gstin")}: ${esc(d.plant.gstin)}` : ""
    }</div></div>
<div class="r"><h2>${gst ? t(l, "taxInvoice") : t(l, "nonGst")}</h2>
<div>${t(l, "no")}: <b>${esc(d.invoiceNo)}</b></div><div>${t(l, "date")}: ${dmy(d.invoiceDate)}</div></div></div>
<div class="meta"><div>${t(l, "customer")}:<br>${partyBlock(l, d.party)}</div>
<div>${d.periodFrom ? `${t(l, "period")}: ${dmy(d.periodFrom)} - ${dmy(d.periodTo)}<br>` : ""}${
      gst && d.placeOfSupply ? `${t(l, "place")}: ${esc(d.placeOfSupply)}` : ""
    }</div></div>
<table><thead><tr><th>#</th><th>${t(l, "item")}</th>${gst ? `<th>${t(l, "hsn")}</th>` : ""}<th class="n">${t(l, "qty")}</th>
<th class="n">${t(l, "rate")}</th><th class="n">${t(l, "taxable")}</th>${gst ? '<th class="n">GST %</th><th class="n">GST</th>' : ""}
<th class="n">${t(l, "amount")}</th></tr></thead><tbody>${rows}</tbody></table>
<table style="width:70mm;margin-left:auto"><tr><td>${t(l, "taxable")}</td><td class="n">${inr(d.taxablePaise)}</td></tr>${taxRows}
<tr class="sum"><td>${t(l, "total")}</td><td class="n">${inr(d.totalPaise)}</td></tr></table>
<div class="sign"><div></div><div>${esc(d.plant.name)}</div></div>`,
  );
}

// ---------------------------------------------------------------- A4 challan

export interface ChallanDoc {
  lang: Lang;
  plant: Party;
  challanNo: string | null;
  businessDate: string;
  vehicleReg: string | null;
  partyName: string;
  siteName: string | null;
  reprint: boolean;
  payMode: string;
  grossKg: number | null;
  tareKg: number | null;
  netKg: number | null;
  /** false = no rates or amounts anywhere on the page (Hide Money). */
  money: boolean;
  items: { name: string; qtyMilli: number; unit: string; ratePaise: number; grossPaise: number }[];
  freightPaise: number;
  discountPaise: number;
  totalPaise: number;
}

export function challanHtml(d: ChallanDoc): string {
  const l = d.lang;
  const rows = d.items
    .map(
      (x) =>
        `<tr><td>${esc(x.name)}</td><td class="n">${qty(x.qtyMilli)} ${esc(x.unit)}</td>${
          d.money ? `<td class="n">${inr(x.ratePaise)}</td><td class="n">${inr(x.grossPaise)}</td>` : ""
        }</tr>`,
    )
    .join("");
  const weights =
    d.netKg === null && d.grossKg === null
      ? ""
      : `<div class="meta"><div>${t(l, "gross")}: <b>${d.grossKg ?? "-"} kg</b></div><div>${t(l, "tare")}: <b>${d.tareKg ?? "-"} kg</b></div><div>${t(l, "net")}: <b>${d.netKg ?? "-"} kg</b></div></div>`;
  const money = d.money
    ? `<table style="width:80mm;margin-left:auto">${
        d.freightPaise > 0
          ? `<tr><td>${t(l, "freight")}</td><td class="n">${inr(d.freightPaise)}</td></tr>`
          : ""
      }${d.discountPaise > 0 ? `<tr><td>${t(l, "discount")}</td><td class="n">-${inr(d.discountPaise)}</td></tr>` : ""}
<tr class="sum"><td>${t(l, "total")}</td><td class="n big">${inr(d.totalPaise)}</td></tr></table>`
    : "";
  return page(
    l,
    d.challanNo ?? "challan",
    `<div class="head"><div><h1>${esc(d.plant.name)}</h1><div class="muted">${esc(d.plant.address)}</div></div>
<div class="r"><h2>${t(l, "challan")} ${esc(d.challanNo)}</h2><div>${t(l, "date")}: ${dmy(d.businessDate)}</div>
<span class="tag">${d.reprint ? t(l, "duplicate") : t(l, "original")}</span></div></div>
<div class="meta"><div>${t(l, "customer")}: <b>${esc(d.partyName)}</b></div><div>${t(l, "vehicle")}: <b>${esc(d.vehicleReg ?? t(l, "customerVehicle"))}</b></div>
<div>${d.siteName ? `${t(l, "site")}: ${esc(d.siteName)}` : ""}</div><div>${t(l, "payMode")}: ${esc(PAY[d.payMode]?.[l] ?? d.payMode)}</div></div>
${weights}
<table><thead><tr><th>${t(l, "item")}</th><th class="n">${t(l, "qty")}</th>${
      d.money ? `<th class="n">${t(l, "rate")}</th><th class="n">${t(l, "amount")}</th>` : ""
    }</tr></thead><tbody>${rows}</tbody></table>${money}
<div class="sign"><div>${t(l, "signature")} (${t(l, "vehicle")})</div><div>${esc(d.plant.name)}</div></div>`,
  );
}

// ---------------------------------------------------------------- statement

export interface StatementDoc {
  lang: Lang;
  plantNames: string[];
  party: Party;
  from: string;
  to: string;
  openingPaise: number;
  closingPaise: number;
  rows: { date: string; ref: string; debitPaise: number; creditPaise: number; balancePaise: number }[];
}

const bal = (lang: Lang, p: number) => (p < 0 ? `${inr(-p)} ${t(lang, "advance")}` : inr(p));

export function statementHtml(d: StatementDoc): string {
  const l = d.lang;
  const rows = d.rows
    .map(
      (r) =>
        `<tr><td>${dmy(r.date)}</td><td>${esc(r.ref)}</td><td class="n">${r.debitPaise ? inr(r.debitPaise) : ""}</td><td class="n">${
          r.creditPaise ? inr(r.creditPaise) : ""
        }</td><td class="n">${bal(l, r.balancePaise)}</td></tr>`,
    )
    .join("");
  return page(
    l,
    "statement",
    `<div class="head"><div><h1>${esc(d.plantNames.join(", "))}</h1></div><div class="r"><h2>${t(l, "statement")}</h2>
<div>${t(l, "period")}: ${dmy(d.from)} - ${dmy(d.to)}</div></div></div>
<div class="meta"><div>${t(l, "customer")}:<br>${partyBlock(l, d.party)}</div><div></div></div>
<table><thead><tr><th>${t(l, "date")}</th><th>${t(l, "ref")}</th><th class="n">${t(l, "debit")}</th><th class="n">${t(l, "credit")}</th><th class="n">${t(l, "balance")}</th></tr></thead>
<tbody><tr class="sum"><td colspan="4">${t(l, "opening")}</td><td class="n">${bal(l, d.openingPaise)}</td></tr>${rows}
<tr class="sum"><td colspan="4">${t(l, "closing")}</td><td class="n">${bal(l, d.closingPaise)}</td></tr></tbody></table>`,
  );
}

// ---------------------------------------------------------------- report exports

export interface DailySalesDoc {
  lang: Lang;
  plantNames: string[];
  from: string;
  to: string;
  rows: {
    date: string;
    challanNo: string | null;
    party: string;
    vehicle: string | null;
    status: string;
    totalPaise: number;
  }[];
}

export function dailySalesHtml(d: DailySalesDoc): string {
  const l = d.lang;
  const total = d.rows.reduce((x, r) => x + r.totalPaise, 0);
  const rows = d.rows
    .map(
      (r) =>
        `<tr><td>${dmy(r.date)}</td><td>${esc(r.challanNo)}</td><td>${esc(r.party)}</td><td>${esc(r.vehicle ?? "—")}</td><td>${esc(r.status)}</td><td class="n">${inr(r.totalPaise)}</td></tr>`,
    )
    .join("");
  return page(
    l,
    "daily-sales",
    `<div class="head"><div><h1>${esc(d.plantNames.join(", "))}</h1></div><div class="r"><h2>${t(l, "dailySales")}</h2>
<div>${t(l, "period")}: ${dmy(d.from)} - ${dmy(d.to)}</div></div></div>
<table><thead><tr><th>${t(l, "date")}</th><th>${t(l, "challan")}</th><th>${t(l, "party")}</th><th>${t(l, "vehicle")}</th><th>${t(l, "status")}</th><th class="n">${t(l, "amount")}</th></tr></thead>
<tbody>${rows}<tr class="sum"><td colspan="5">${t(l, "total")} (${d.rows.length} ${t(l, "trips")})</td><td class="n">${inr(total)}</td></tr></tbody></table>`,
  );
}

export interface DuesDoc {
  lang: Lang;
  plantNames: string[];
  asOf: string;
  bucketLabels: readonly string[];
  rows: { party: string; balancePaise: number; bucketsPaise: number[] }[];
}

export function duesHtml(d: DuesDoc): string {
  const l = d.lang;
  const due = d.rows.reduce((x, r) => x + Math.max(0, r.balancePaise), 0);
  const rows = d.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.party)}</td><td class="n">${bal(l, r.balancePaise)}</td>${r.bucketsPaise
          .map((b) => `<td class="n">${b ? inr(b) : ""}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return page(
    l,
    "dues",
    `<div class="head"><div><h1>${esc(d.plantNames.join(", "))}</h1></div><div class="r"><h2>${t(l, "dues")}</h2>
<div>${t(l, "asOf")}: ${dmy(d.asOf)}</div></div></div>
<table style="font-size:9pt"><thead><tr><th>${t(l, "customer")}</th><th class="n">${t(l, "balance")}</th>${d.bucketLabels
      .map((b) => `<th class="n">${esc(b)}</th>`)
      .join("")}</tr></thead>
<tbody>${rows}<tr class="sum"><td>${t(l, "total")}</td><td class="n">${inr(due)}</td><td colspan="${d.bucketLabels.length}"></td></tr></tbody></table>`,
  );
}

export function customerTripsHtml(d: {
  lang: Lang;
  name: string;
  from: string;
  to: string;
  rows: {
    date: string;
    challan: string | null;
    vehicle: string | null;
    material: string;
    quantity: number;
    unit: string;
    rate: number;
  }[];
}) {
  const l = d.lang;
  const headers = (["date", "challan", "vehicle", "item", "qty", "rate"] as const)
    .map((label) => `<th>${t(l, label)}</th>`)
    .join("");
  const rows = d.rows
    .map(
      (r) =>
        `<tr><td>${dmy(r.date)}</td><td>${esc(r.challan)}</td><td>${esc(r.vehicle ?? "—")}</td><td>${esc(r.material)}</td><td class="n">${qty(r.quantity)} ${esc(r.unit)}</td><td class="n">${inr(r.rate)}</td></tr>`,
    )
    .join("");
  return page(
    l,
    t(l, "customerTrips"),
    `<h1>${t(l, "customerTrips")}</h1><h2>${esc(d.name)}</h2>
    <p>${dmy(d.from)} – ${dmy(d.to)}</p><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`,
  );
}

export interface DieselReportDoc {
  lang: Lang;
  plantNames: string[];
  from: string;
  to: string;
  rows: {
    name: string;
    kind: "truck" | "machine";
    litresMilli: number;
    amountPaise: number;
    km: number;
    hoursTenth: number;
    kmPerLitreMilli: number | null;
    litresPerHourMilli: number | null;
    litresPerTripMilli: number | null;
    costPerTripPaise: number | null;
  }[];
}

/** A ratio kept ×1000 as an integer → '3.5'; null is "—", never 0 (spec §4.3). */
const ratio = (milli: number | null) => (milli === null ? "—" : (milli / 1000).toFixed(2));

export function dieselReportHtml(d: DieselReportDoc): string {
  const l = d.lang;
  const litres = d.rows.reduce((x, r) => x + r.litresMilli, 0);
  const amount = d.rows.reduce((x, r) => x + r.amountPaise, 0);
  const rows = d.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.name)}</td><td class="n">${qty(r.litresMilli)}</td><td class="n">${inr(r.amountPaise)}</td>
<td class="n">${r.kind === "truck" ? (r.km ? r.km : "—") : r.hoursTenth ? (r.hoursTenth / 10).toFixed(1) : "—"}</td>
<td class="n">${ratio(r.kmPerLitreMilli)}</td><td class="n">${ratio(r.litresPerHourMilli)}</td>
<td class="n">${ratio(r.litresPerTripMilli)}</td>
<td class="n">${r.costPerTripPaise === null ? "—" : inr(r.costPerTripPaise)}</td></tr>`,
    )
    .join("");
  return page(
    l,
    "diesel-report",
    `<div class="head"><div><h1>${esc(d.plantNames.join(", "))}</h1></div><div class="r"><h2>${t(l, "dieselReport")}</h2>
<div>${t(l, "period")}: ${dmy(d.from)} - ${dmy(d.to)}</div></div></div>
<table style="font-size:9.5pt"><thead><tr><th>${t(l, "truckOrMachine")}</th><th class="n">${t(l, "litres")}</th><th class="n">${t(l, "amount")}</th><th class="n">${t(l, "km")} / ${t(l, "hours")}</th><th class="n">${t(l, "kmPerL")}</th><th class="n">${t(l, "lPerHr")}</th><th class="n">${t(l, "lPerTrip")}</th><th class="n">${t(l, "costPerTrip")}</th></tr></thead>
<tbody>${rows}<tr class="sum"><td>${t(l, "total")}</td><td class="n">${qty(litres)}</td><td class="n">${inr(amount)}</td><td colspan="5"></td></tr></tbody></table>`,
  );
}
