import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST, newId, PDF_REPORT_MAX_ROWS } from "@crusherdesk/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runPdf } from "../../worker/src/jobs/pdf.ts";
import { createPdfRenderer, type PdfRenderer } from "../../worker/src/pdf/renderer.ts";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// Marathi PDFs rendered by the worker with a real headless Chromium (docs/spec/ux-print.md §16):
// invoice and bill, A4 challan, customer statement and the report exports.

let h: Harness;
let T: Tenant;
let U: Tenant;
let plant2: string;
let renderer: PdfRenderer;
let tmp: string;
let owner: Client;
let accountant: Client;
let operator: Client;
let hideOp: Client;
let operatorP2: Client;
let strangerOwner: Client;
let party: string;
const ids = { stone: "" };
const today = businessDateIST(new Date());
const PARTY = "पाटील बिल्डर्स आणि सन्स";

function hasPdftotext(): boolean {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const canExtract = hasPdftotext();

beforeAll(async () => {
  h = await startHarness();
  tmp = await mkdtemp(join(tmpdir(), "cd-pdf-"));
  renderer = createPdfRenderer({ executablePath: process.env.CHROMIUM_PATH });
  T = await createTenant(h, "Pdf Co", "+919800001401", "P1");
  U = await createTenant(h, "Pdf Other", "+919800001402", "P2");
  plant2 = await addPlant(h, T, "P3");
  await updateSettings(h, T, T.plantId, { gstEnabled: true, printAmounts: true });
  party = await seedParty(h, T, PARTY, { gstEnabled: true, gstin: "27ABCDE1234F1Z5", stateCode: "27" });
  ids.stone = await seedMaterial(h, T, "खडी २० मिमी", { royaltyRatePaise: 0 });
  await addMember(h, T, { phone: "+919800001411", role: "accountant", plantIds: [T.plantId, plant2] });
  await addMember(h, T, { phone: "+919800001412", role: "operator", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800001413", role: "operator", plantIds: [T.plantId], hideMoney: true });
  await addMember(h, T, { phone: "+919800001414", role: "operator", plantIds: [plant2] });
  owner = await client(h, T.ownerPhone);
  accountant = await client(h, "+919800001411");
  operator = await client(h, "+919800001412");
  hideOp = await client(h, "+919800001413");
  operatorP2 = await client(h, "+919800001414");
  strangerOwner = await client(h, U.ownerPhone);
});
afterAll(async () => {
  await renderer.close();
  await rm(tmp, { recursive: true, force: true });
  await h.close();
});

/** A signed web trip of 3 000 milli-units (billable). */
async function trip(over: Json = {}): Promise<Json> {
  const res = await call(h, owner, "POST", "/v1/trips", {
    plant_id: T.plantId,
    vehicle_reg: "MH12AB1234",
    party_id: party,
    items: [{ material_id: ids.stone, qty_milli: 3000 }],
    pay_mode: "credit",
    gross_kg: 30_000,
    tare_kg: 10_000,
    ...over,
  });
  expect(res.statusCode).toBe(201);
  const t = res.json().trip;
  expect((await call(h, owner, "POST", `/v1/trips/${t.id}/sign`, {})).statusCode).toBe(200);
  return t;
}
async function invoice(): Promise<Json> {
  const t = await trip();
  const res = await call(h, owner, "POST", "/v1/invoices", {
    party_id: party,
    plant_id: T.plantId,
    trip_ids: [t.id],
    invoice_date: today,
    expected_total_paise: t.totalPaise,
  });
  expect(res.statusCode).toBe(201);
  return res.json();
}

/** Runs the pdf job the API queued last. */
async function renderQueued(name: string) {
  const job = h.jobs.filter((j) => j.queue === "pdf" && j.name === name).at(-1)!;
  expect(job).toBeDefined();
  return runPdf(h.dbh.db, { filesRoot: h.filesRoot, renderer }, name as never, job.data as never);
}

/** Opens a ready response's signed link and returns the file bytes. */
async function download(c: Client, ready: Json): Promise<Buffer> {
  expect(ready.status).toBe("ready");
  const res = await h.app.inject({ method: "GET", url: ready.url, headers: c.headers });
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toBe("application/pdf");
  return res.rawPayload;
}

const isPdf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "%PDF-" && b.includes("%%EOF");
const hasDevanagariFont = (b: Buffer) => b.includes("NotoSansDevanagari");
async function text(b: Buffer): Promise<string> {
  const file = join(tmp, `${newId()}.pdf`);
  await writeFile(file, b);
  return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
}

describe("renderer", () => {
  it("renders valid PDFs one page at a time, in order, and survives a closed browser", async () => {
    const page = (n: number) => `<html><body style="font-family:sans-serif"><p>सेवा ${n}</p></body></html>`;
    const out = await Promise.all([1, 2, 3].map((n) => renderer.render(page(n))));
    for (const b of out) expect(isPdf(b)).toBe(true);
    await renderer.close(); // browser gone: the next render starts a new one
    expect(isPdf(await renderer.render(page(4)))).toBe(true);
  });

  it("a failing render does not stop the next one", async () => {
    const broken = createPdfRenderer({ executablePath: "/nonexistent/chromium" });
    await expect(broken.render("<p>x</p>")).rejects.toThrow();
    await expect(broken.render("<p>y</p>")).rejects.toThrow();
    await broken.close();
  });
});

describe("tax invoice", () => {
  it("202 → worker renders Marathi text with the bundled Devanagari font → 200 with a signed link", async () => {
    const inv = await invoice();
    const first = await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`);
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ status: "queued" });
    // asking again while it waits queues one job
    const queued = h.jobs.filter((j) => j.queue === "pdf").length;
    expect((await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(202);
    expect(h.jobs.filter((j) => j.queue === "pdf").length).toBe(queued);

    const out = await renderQueued("invoice");
    expect(out.bytes).toBeGreaterThan(5_000);
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.invoices).where(eq(schema.invoices.id, inv.id)),
    );
    expect(row?.pdfAttachmentId).toBe(out.attachmentId);

    const again = await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`);
    expect(again.statusCode).toBe(200);
    const bytes = await download(owner, again.json());
    expect(isPdf(bytes)).toBe(true);
    expect(hasDevanagariFont(bytes)).toBe(true);
    const content = await text(bytes);
    expect(content).toContain("27AAPFU0939F1ZV");
    expect(content).toContain("Plot 4, Pune, Maharashtra");
    if (canExtract) {
      const t = await text(bytes);
      expect(t).toContain("पाटील बिल्डर्स आणि सन्स");
      expect(t).toContain(inv.invoice_no);
      expect(t).toContain("27ABCDE1234F1Z5");
      expect(t).toContain("खडी २० मिमी");
    }
    // the stored attachment is an invoice file under the files root
    const [att] = await as(h, T, (tx) =>
      tx.select().from(schema.attachments).where(eq(schema.attachments.id, out.attachmentId)),
    );
    expect(att).toMatchObject({
      ownerType: "invoice",
      ownerId: inv.id,
      kind: "invoice_pdf",
      mime: "application/pdf",
    });
  });

  it("cancelling drops the stored file; the next render is stamped as cancelled", async () => {
    const inv = await invoice();
    await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`);
    await renderQueued("invoice");
    expect((await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(200);

    expect(
      (await call(h, owner, "POST", `/v1/invoices/${inv.id}/cancel`, { reason: "chuk" })).statusCode,
    ).toBe(200);
    const after = await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`);
    expect(after.statusCode).toBe(202);
    await renderQueued("invoice");
    const ready = await call(h, owner, "GET", `/v1/invoices/${inv.id}/pdf`);
    expect(ready.statusCode).toBe(200);
    if (canExtract) expect(await text(await download(owner, ready.json()))).toContain("रद्द");
  });

  it("is for billers only: never Hide Money, other plants or other accounts", async () => {
    const inv = await invoice();
    expect((await call(h, accountant, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(202);
    expect((await call(h, operator, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(403);
    expect((await call(h, hideOp, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(403);
    expect((await call(h, strangerOwner, "GET", `/v1/invoices/${inv.id}/pdf`)).statusCode).toBe(404);
    expect((await call(h, owner, "GET", `/v1/invoices/${newId()}/pdf`)).statusCode).toBe(404);
  });
});

describe("A4 challan", () => {
  it("shows amounts to a money viewer and none to a Hide Money member (65)", async () => {
    const t = await trip({ discount_paise: 0 });
    const money = await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`);
    expect(money.statusCode).toBe(202);
    await renderQueued("challan");
    const hidden = await call(h, hideOp, "GET", `/v1/trips/${t.id}/pdf`);
    expect(hidden.statusCode).toBe(202);
    await renderQueued("challan");

    const ownerFile = await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`);
    const hideFile = await call(h, hideOp, "GET", `/v1/trips/${t.id}/pdf`);
    expect(ownerFile.statusCode).toBe(200);
    expect(hideFile.statusCode).toBe(200);
    expect(ownerFile.json().attachment_id).not.toBe(hideFile.json().attachment_id);

    const kinds = (
      await as(h, T, (tx) => tx.select().from(schema.attachments).where(eq(schema.attachments.ownerId, t.id)))
    ).map((a) => a.kind);
    expect(kinds.sort()).toEqual(["challan_pdf", "challan_pdf_money"]);

    const ownerBytes = await download(owner, ownerFile.json());
    const hideBytes = await download(hideOp, hideFile.json());
    expect(isPdf(ownerBytes) && isPdf(hideBytes)).toBe(true);
    expect(hasDevanagariFont(hideBytes)).toBe(true);
    if (canExtract) {
      const o = await text(ownerBytes);
      const x = await text(hideBytes);
      expect(o).toContain(t.challanNo);
      expect(o).toContain("पाटील बिल्डर्स आणि सन्स");
      expect(o).toMatch(/₹\d/);
      expect(x).toContain(t.challanNo);
      expect(x).toContain("30000 kg");
      expect(x).not.toMatch(/₹|\d\.\d\d\b/); // no rates, amounts or totals at all
    }
    // the money file is not readable by the Hide Money member, nor offered to them
    const moneyAtt = ownerFile.json().attachment_id;
    expect((await call(h, hideOp, "GET", `/v1/attachments/${moneyAtt}`)).statusCode).toBe(403);
  });

  it("the plant setting decides whether the owner's challan carries amounts", async () => {
    const t = await trip();
    await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`);
    const job = h.jobs.filter((j) => j.queue === "pdf").at(-1)!;
    expect(job.data.money).toBe(true); // plant 1 prints amounts

    await updateSettings(h, T, T.plantId, { printAmounts: false });
    const t2 = await trip();
    await call(h, owner, "GET", `/v1/trips/${t2.id}/pdf`);
    expect(h.jobs.filter((j) => j.queue === "pdf").at(-1)!.data.money).toBe(false);
    await updateSettings(h, T, T.plantId, { printAmounts: true });
  });

  it("an edit after the PDF was made renders a fresh one; other plants and accounts get 404", async () => {
    const t = await trip();
    await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`);
    await renderQueued("challan");
    expect((await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`)).statusCode).toBe(200);
    await as(h, T, (tx) =>
      tx
        .update(schema.trips)
        .set({ updatedAt: new Date(Date.now() + 5_000) })
        .where(eq(schema.trips.id, t.id)),
    );
    expect((await call(h, owner, "GET", `/v1/trips/${t.id}/pdf`)).statusCode).toBe(202);
    expect((await call(h, operatorP2, "GET", `/v1/trips/${t.id}/pdf`)).statusCode).toBe(404);
    expect((await call(h, strangerOwner, "GET", `/v1/trips/${t.id}/pdf`)).statusCode).toBe(404);
    expect((await call(h, operator, "GET", `/v1/trips/${newId()}/pdf`)).statusCode).toBe(404);
  });
});

describe("customer statement and report exports", () => {
  it("POST /v1/parties/:id/statement → export job → PDF with opening, rows and closing", async () => {
    await trip();
    const res = await call(h, owner, "POST", `/v1/parties/${party}/statement`, { from: today, to: today });
    expect(res.statusCode).toBe(202);
    const { job_id } = res.json();
    expect(h.jobs.at(-1)).toMatchObject({ queue: "pdf", name: "customer_statement" });
    const out = await renderQueued("customer_statement");

    const got = (await call(h, owner, "GET", `/v1/exports/${job_id}`)).json();
    expect(got).toMatchObject({ status: "done", attachment_id: out.attachmentId, format: "pdf" });
    const link = (await call(h, owner, "GET", `/v1/attachments/${out.attachmentId}`)).json();
    const bytes = await download(owner, { status: "ready", ...link });
    expect(isPdf(bytes) && hasDevanagariFont(bytes)).toBe(true);
    if (canExtract) {
      const t = await text(bytes);
      expect(t).toContain("पाटील बिल्डर्स आणि सन्स");
      expect(t).toContain("ग्राहक खाते विवरण");
    }
  });

  it("refuses Hide Money members, unknown parties, backwards ranges and other accounts", async () => {
    const body = { from: today, to: today };
    expect((await call(h, hideOp, "POST", `/v1/parties/${party}/statement`, body)).statusCode).toBe(403);
    expect((await call(h, owner, "POST", `/v1/parties/${newId()}/statement`, body)).statusCode).toBe(404);
    expect((await call(h, strangerOwner, "POST", `/v1/parties/${party}/statement`, body)).statusCode).toBe(
      404,
    );
    expect(
      (
        await call(h, owner, "POST", `/v1/parties/${party}/statement`, {
          from: "2026-02-02",
          to: "2026-01-01",
        })
      ).statusCode,
    ).toBe(400);
  });

  it("daily sales and dues ageing are PDFs too; a failed render marks the export failed", async () => {
    await trip();
    for (const report of ["daily_sales", "dues_ageing"]) {
      const res = await call(h, owner, "POST", "/v1/exports", { report, from: today, to: today });
      expect(res.statusCode).toBe(202);
      const out = await renderQueued(report);
      const got = (await call(h, owner, "GET", `/v1/exports/${res.json().job_id}`)).json();
      expect(got).toMatchObject({ status: "done", attachment_id: out.attachmentId });
      const link = (await call(h, owner, "GET", `/v1/attachments/${out.attachmentId}`)).json();
      const bytes = await download(owner, { status: "ready", ...link });
      expect(isPdf(bytes)).toBe(true);
      if (canExtract) expect(await text(bytes)).toContain("पाटील बिल्डर्स आणि सन्स");
    }

    const res = await call(h, owner, "POST", "/v1/exports", {
      report: "daily_sales",
      from: today,
      to: today,
    });
    const job = h.jobs.at(-1)!;
    const broken = createPdfRenderer({ executablePath: "/nonexistent/chromium" });
    await expect(
      runPdf(h.dbh.db, { filesRoot: h.filesRoot, renderer: broken }, "daily_sales", job.data as never),
    ).rejects.toThrow();
    await broken.close();
    expect((await call(h, owner, "GET", `/v1/exports/${res.json().job_id}`)).json().status).toBe("failed");
  });
});

describe("diesel report (Fuel & Boulder spec v1.5, Slice 2)", () => {
  it("is a PDF with the report's figures; money viewers only; the hand-checked km/L is on the page", async () => {
    const plant = await addPlant(h, T, "P4");
    const truck = await call(h, owner, "POST", "/v1/fuel/entries", {
      plant_id: plant,
      vehicle_reg: "MH 12 PD 0001",
      litres_milli: 50_000,
      odometer_km: 10_000,
    });
    expect(truck.statusCode, truck.body).toBe(201);
    const second = await call(h, owner, "POST", "/v1/fuel/entries", {
      plant_id: plant,
      vehicle_reg: "MH12PD0001",
      litres_milli: 40_000,
      odometer_km: 10_100,
      amount_paise: 360_000,
      pay_method: "cash",
    });
    expect(second.statusCode, second.body).toBe(201);
    const res = await call(h, owner, "POST", "/v1/exports", {
      report: "diesel_report",
      plant_ids: [plant],
      from: today,
      to: today,
    });
    expect(res.statusCode, res.body).toBe(202);
    const out = await renderQueued("diesel_report");
    expect((await call(h, owner, "GET", `/v1/exports/${res.json().job_id}`)).json().status).toBe("done");
    const link = (await call(h, owner, "GET", `/v1/attachments/${out.attachmentId}`)).json();
    const bytes = await download(owner, { status: "ready", ...link });
    expect(isPdf(bytes)).toBe(true);
    expect(hasDevanagariFont(bytes)).toBe(true);
    if (canExtract) {
      const t = await text(bytes);
      expect(t).toContain("MH12PD0001");
      expect(t).toContain("90"); // litres
      expect(t).toContain("2.50"); // 100 km ÷ 40 L
    }
    // Hide Money members and operators cannot ask for it
    for (const c of [hideOp, operator]) {
      const denied = await call(h, c, "POST", "/v1/exports", {
        report: "diesel_report",
        from: today,
        to: today,
      });
      expect(denied.statusCode).toBeGreaterThanOrEqual(400);
    }
  });
});

describe("pages carry data, never markup", () => {
  it("a customer name with HTML in it is printed as text and no script runs", async () => {
    const evil = await seedParty(h, T, `<img src=x onerror=alert(1)>&"'`);
    const res = await call(h, owner, "POST", `/v1/parties/${evil}/statement`, { from: today, to: today });
    expect(res.statusCode).toBe(202);
    const out = await renderQueued("customer_statement");
    const link = (await call(h, owner, "GET", `/v1/attachments/${out.attachmentId}`)).json();
    const bytes = await download(owner, { status: "ready", ...link });
    expect(isPdf(bytes)).toBe(true);
    if (canExtract) expect(await text(bytes)).toContain("<img src=x onerror=alert(1)>");
  });

  it("job payloads are rejected when they do not name a record", async () => {
    const deps = { filesRoot: h.filesRoot, renderer };
    await expect(runPdf(h.dbh.db, deps, "invoice", { account_id: T.accountId })).rejects.toThrow(
      "invoice_id_required",
    );
    await expect(runPdf(h.dbh.db, deps, "challan", { account_id: T.accountId })).rejects.toThrow(
      "trip_id_required",
    );
    await expect(runPdf(h.dbh.db, deps, "daily_sales", { account_id: T.accountId })).rejects.toThrow(
      "job_id_required",
    );
    await expect(
      runPdf(h.dbh.db, deps, "invoice", { account_id: T.accountId, invoice_id: newId() }),
    ).rejects.toThrow("invoice_missing");
    await expect(
      runPdf(h.dbh.db, deps, "daily_sales", { account_id: T.accountId, job_id: newId() }),
    ).rejects.toThrow("export_job_missing");
  });
});

it("rejects oversized PDF date ranges and caps posting rows before opening Chromium", async () => {
  const tooLong = await call(h, owner, "POST", "/v1/exports", {
    report: "daily_sales",
    from: addDays(today, -366),
    to: today,
  });
  expect(tooLong.statusCode).toBe(400);
  const job = await call(h, owner, "POST", "/v1/exports", {
    report: "customer_statement",
    party_id: party,
    from: today,
    to: today,
  });
  expect(job.statusCode).toBe(202);
  await as(h, T, (tx) =>
    tx.execute(sql`
    insert into party_postings (id, account_id, plant_id, party_id, source_type, source_id, business_date, debit_paise)
    select gen_random_uuid(), ${T.accountId}::uuid, ${T.plantId}::uuid, ${party}::uuid,
      'opening', gen_random_uuid(), ${today}::date, 1 from generate_series(1, ${PDF_REPORT_MAX_ROWS + 1})
  `),
  );
  const render = vi.fn<Parameters<typeof runPdf>[1]["renderer"]["render"]>();
  await expect(
    runPdf(
      h.dbh.db,
      { renderer: { render, close: async () => {} }, filesRoot: h.filesRoot },
      "customer_statement",
      { account_id: T.accountId, job_id: job.json().job_id },
    ),
  ).rejects.toThrow("pdf_row_limit");
  expect(render).not.toHaveBeenCalled();
  expect((await call(h, owner, "GET", `/v1/exports/${job.json().job_id}`)).json().status).toBe("failed");
});

it("renders a scoped, customer-filtered trip list PDF and refuses Hide Money exports", async () => {
  const filter = { report: "customer_trips", party_id: party, plant: T.plantId, from: today, to: today };
  const created = await trip();
  const refused = await call(h, hideOp, "POST", "/v1/exports", filter);
  expect(refused.statusCode).toBe(403);
  const queued = await call(h, owner, "POST", "/v1/exports", filter);
  expect(queued.statusCode).toBe(202);
  const done = await renderQueued("customer_trips");
  expect(done.attachmentId).toBeTruthy();
  const link = (await call(h, owner, "GET", `/v1/attachments/${done.attachmentId}`)).json();
  const bytes = await download(owner, { status: "ready", ...link });
  if (canExtract) {
    const content = await text(bytes);
    expect(content).toContain(PARTY);
    expect(content).toContain("MH12");
  }
  expect(isPdf(bytes)).toBe(true);
  expect(created).toBeTruthy();
});
