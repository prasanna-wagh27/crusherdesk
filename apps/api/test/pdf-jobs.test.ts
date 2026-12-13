import { schema } from "@crusherdesk/db";
import { businessDateIST } from "@crusherdesk/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPdf } from "../../worker/src/jobs/pdf.ts";
import {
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

// PDF jobs with a fake renderer (no Chromium needed): what is rendered, and what is stored.

let h: Harness;
let T: Tenant;
let owner: Client;
let party: string;
let stone: string;
const today = businessDateIST(new Date());

/** Records the HTML of each render; `during` runs inside a render, as a concurrent request would. */
function fakeRenderer(during?: (n: number) => Promise<void>) {
  const html: string[] = [];
  return {
    html,
    renderer: {
      render: async (page: string) => {
        html.push(page);
        await during?.(html.length);
        return Buffer.from(`%PDF-fake ${html.length}`);
      },
      close: async () => {},
    },
  };
}

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Pdf Jobs Co", "+919777200001", "PJ");
  await updateSettings(h, T, T.plantId, { gstEnabled: true, printAmounts: true });
  party = await seedParty(h, T, "Jobs Customer", {
    gstEnabled: true,
    gstin: "27ABCDE1234F1Z5",
    stateCode: "27",
  });
  stone = await seedMaterial(h, T, "Stone 20mm", { royaltyRatePaise: 0 });
  owner = await client(h, T.ownerPhone);
});
afterAll(() => h.close());

async function trip(vehicle = "MH12AB1234"): Promise<Json> {
  const res = await call(h, owner, "POST", "/v1/trips", {
    plant_id: T.plantId,
    vehicle_reg: vehicle,
    party_id: party,
    items: [{ material_id: stone, qty_milli: 3000 }],
    pay_mode: "credit",
    gross_kg: 30_000,
    tare_kg: 10_000,
  });
  expect(res.statusCode, res.body).toBe(201);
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
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
const invoiceRow = (id: string) =>
  as(h, T, (tx) => tx.select().from(schema.invoices).where(eq(schema.invoices.id, id))).then((r) => r[0]!);
const livePdfs = (id: string) =>
  as(h, T, (tx) =>
    tx
      .select({ id: schema.attachments.id })
      .from(schema.attachments)
      .where(and(eq(schema.attachments.ownerId, id), isNull(schema.attachments.deletedAt))),
  );

describe("invoice PDF while the invoice changes", () => {
  it("stores the render when nothing changed", async () => {
    const inv = await invoice();
    const fake = fakeRenderer();
    const out = await runPdf(h.dbh.db, { filesRoot: h.filesRoot, renderer: fake.renderer }, "invoice", {
      account_id: T.accountId,
      invoice_id: inv.id,
    });
    expect(fake.html).toHaveLength(1);
    expect(fake.html[0]).not.toContain('class="stamp"');
    expect((await invoiceRow(inv.id)).pdfAttachmentId).toBe(out.attachmentId);
    expect(await livePdfs(inv.id)).toEqual([{ id: out.attachmentId }]);
  });

  it("renders again, stamped, when the invoice is cancelled mid-render", async () => {
    const inv = await invoice();
    const fake = fakeRenderer(async (n) => {
      if (n === 1) {
        const res = await call(h, owner, "POST", `/v1/invoices/${inv.id}/cancel`, { reason: "wrong party" });
        expect(res.statusCode, res.body).toBe(200);
      }
    });
    const out = await runPdf(h.dbh.db, { filesRoot: h.filesRoot, renderer: fake.renderer }, "invoice", {
      account_id: T.accountId,
      invoice_id: inv.id,
    });
    expect(fake.html).toHaveLength(2);
    expect(fake.html[0]).not.toContain('class="stamp"');
    expect(fake.html[1]).toContain('class="stamp"');
    const row = await invoiceRow(inv.id);
    expect(row.status).toBe("cancelled");
    expect(row.pdfAttachmentId).toBe(out.attachmentId);
    expect(await livePdfs(inv.id)).toEqual([{ id: out.attachmentId }]); // the unstamped one never landed
  });

  it("gives up after three renders of an invoice that keeps changing, storing nothing", async () => {
    const inv = await invoice();
    const fake = fakeRenderer(() =>
      h.admin.db
        .execute(sql`update invoices set updated_by = updated_by where id = ${inv.id}`)
        .then(() => undefined),
    );
    await expect(
      runPdf(h.dbh.db, { filesRoot: h.filesRoot, renderer: fake.renderer }, "invoice", {
        account_id: T.accountId,
        invoice_id: inv.id,
      }),
    ).rejects.toThrow("invoice_changed");
    expect(fake.html).toHaveLength(3);
    expect((await invoiceRow(inv.id)).pdfAttachmentId).toBeNull();
    expect(await livePdfs(inv.id)).toEqual([]);
  });
});

/** Runs the pdf job the API queued last, with a fake renderer; returns the HTML it was given. */
async function renderQueued(name: string): Promise<string> {
  const job = h.jobs.filter((j) => j.queue === "pdf" && j.name === name).at(-1)!;
  expect(job).toBeDefined();
  const fake = fakeRenderer();
  await runPdf(
    h.dbh.db,
    { filesRoot: h.filesRoot, renderer: fake.renderer },
    name as never,
    job.data as never,
  );
  return fake.html[0]!;
}

describe("customer trip-list PDF", () => {
  it("lists the customer's live trips and leaves out cancelled and rejected ones", async () => {
    await trip("MH12KT0001");
    const cancelled = await trip("MH12KT0002");
    const rejected = await trip("MH12KT0003");
    expect(
      (await call(h, owner, "POST", `/v1/trips/${cancelled.id}/cancel`, { reason: "typo" })).statusCode,
    ).toBe(200);
    expect(
      (await call(h, owner, "POST", `/v1/trips/${rejected.id}/reject`, { reason: "returned" })).statusCode,
    ).toBe(200);
    const queued = await call(h, owner, "POST", "/v1/exports", {
      report: "customer_trips",
      party_id: party,
      plant: T.plantId,
      from: today,
      to: today,
    });
    expect(queued.statusCode, queued.body).toBe(202);
    const html = await renderQueued("customer_trips");
    expect(html).toContain("MH12KT0001");
    expect(html).not.toContain("MH12KT0002");
    expect(html).not.toContain("MH12KT0003");
  });
});
