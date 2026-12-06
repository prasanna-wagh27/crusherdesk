import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCaExport } from "../../worker/src/jobs/ca-export.ts";
import { purgeFiles } from "../../worker/src/jobs/purge-files.ts";
import {
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// The worker's export and purge-files jobs against a real database (Slice 4).
// They live in apps/worker/src; the API test harness already has the database and tenants.

let h: Harness;
let T: Tenant;
let owner: Client;
let ownerApp: Client;
let root: string;
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Worker Co", "+919800000801", "W1");
  owner = await client(h, T.ownerPhone);
  ownerApp = await client(h, T.ownerPhone, "android");
  root = await mkdtemp(join(tmpdir(), "cd-jobs-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await h.close();
});

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

describe("ca-export job", () => {
  it("builds the CA workbook, stores it as an attachment and flips the job to done", async () => {
    await push(h, ownerApp, [
      op("expenses", {
        plant_id: T.plantId,
        category: "diesel",
        method: "cash",
        amount_paise: 123_400,
        device_at: new Date().toISOString(),
      }),
    ]);
    const res = await call(h, owner, "POST", "/v1/exports", { report: "ca_export", from: today, to: today });
    const jobId = res.json().job_id;
    const queued = h.jobs.at(-1)!;
    const out = await runCaExport(h.dbh.db, root, queued.data as { job_id: string; account_id: string });
    expect(out.sheets).toBe(8);

    const got = (await call(h, owner, "GET", `/v1/exports/${jobId}`)).json();
    expect(got).toMatchObject({ status: "done" });
    expect(got.attachment_id).toBe(out.attachmentId);
    const [att] = await as(h, T, (tx) =>
      tx.select().from(schema.attachments).where(eq(schema.attachments.id, out.attachmentId)),
    );
    expect(att).toMatchObject({ kind: "xlsx", ownerType: "export", ownerId: jobId, bytes: out.bytes });
    const parts = unzipSync(new Uint8Array(await readFile(join(root, att!.storageKey))));
    const wb = strFromU8(parts["xl/workbook.xml"]!);
    for (const name of [
      "Tax invoices",
      "Invoice lines",
      "Non-GST bills",
      "Purchases",
      "Payments out",
      "Expenses",
      "Payables",
      "Balances",
    ])
      expect(wb).toContain(`name="${name}"`);
    const expenses = Object.entries(parts).find(([k]) => k.endsWith("sheet6.xml"))![1];
    expect(strFromU8(expenses)).toContain("diesel");
  });

  it("a workbook with invoices, a payment out and a supplier payable carries them in the right sheets", async () => {
    await updateSettings(h, T, T.plantId, { gstEnabled: true });
    const customer = await seedParty(h, T, "Patil Builders", {
      gstEnabled: true,
      gstin: "27ABCDE1234F1Z5",
      stateCode: "27",
    });
    const supplier = await seedParty(h, T, "Boulder Supplier", { type: "supplier" });
    const stone = await seedMaterial(h, T, "Stone", { gstBp: 500 });
    const t = (
      await call(h, owner, "POST", "/v1/trips", {
        plant_id: T.plantId,
        vehicle_reg: "MH12AB1234",
        party_id: customer,
        items: [{ material_id: stone, qty_milli: 3000 }],
        pay_mode: "credit",
      })
    ).json().trip;
    await call(h, owner, "POST", `/v1/trips/${t.id}/sign`, {});
    const inv = await call(h, owner, "POST", "/v1/invoices", {
      party_id: customer,
      plant_id: T.plantId,
      trip_ids: [t.id],
      invoice_date: today,
      expected_total_paise: t.totalPaise,
    });
    expect(inv.statusCode).toBe(201);
    await push(h, ownerApp, [
      op("boulder_entries", {
        plant_id: T.plantId,
        supplier_id: supplier,
        vehicle_reg: "MH12AB1234",
        billing: "per_ton",
        tons_milli: 5000,
        rate_paise: 25000,
        slip_no: "SUP-33",
        device_at: new Date().toISOString(),
      }),
      op("payments", {
        plant_id: T.plantId,
        party_id: supplier,
        direction: "out",
        method: "upi",
        amount_paise: 50_000,
        reference: "UTR-77",
        device_at: new Date().toISOString(),
      }),
    ]);
    const res = await call(h, owner, "POST", "/v1/exports", { report: "ca_export", from: today, to: today });
    const out = await runCaExport(
      h.dbh.db,
      root,
      h.jobs.at(-1)!.data as { job_id: string; account_id: string },
    );
    const [att] = await as(h, T, (tx) =>
      tx.select().from(schema.attachments).where(eq(schema.attachments.id, out.attachmentId)),
    );
    const parts = unzipSync(new Uint8Array(await readFile(join(root, att!.storageKey))));
    const sheet = (n: number) => strFromU8(parts[`xl/worksheets/sheet${n}.xml`]!);
    expect(sheet(1)).toContain(inv.json().invoice_no);
    expect(sheet(1)).toContain("Patil Builders");
    expect(sheet(2)).toContain(inv.json().invoice_no); // invoice lines
    expect(sheet(4)).toContain("Boulder Supplier");
    expect(sheet(4)).toContain("SUP-33");
    expect(sheet(4)).toContain("<v>1250</v>");
    expect(sheet(5)).toContain("UTR-77");
    expect(sheet(7)).toContain("Boulder Supplier");
    expect(sheet(8)).toContain("Patil Builders");
    expect((await call(h, owner, "GET", `/v1/exports/${res.json().job_id}`)).json().status).toBe("done");
  });

  it("a job that cannot write its file is marked failed and the error is raised for a retry", async () => {
    const res = await call(h, owner, "POST", "/v1/exports", { report: "ca_export", from: today, to: today });
    const data = h.jobs.at(-1)!.data as { job_id: string; account_id: string };
    const blocked = join(root, "not-a-dir");
    await writeFile(blocked, "x");
    await expect(runCaExport(h.dbh.db, blocked, data)).rejects.toThrow();
    expect((await call(h, owner, "GET", `/v1/exports/${res.json().job_id}`)).json().status).toBe("failed");
  });

  it("an unknown job id is an error, not an empty file", async () => {
    await expect(runCaExport(h.dbh.db, root, { job_id: newId(), account_id: T.accountId })).rejects.toThrow(
      "export_job_missing",
    );
  });
});

describe("purge-files job", () => {
  it("removes files and bundle folders of a purge and marks the cases' bundles deleted; running twice is fine", async () => {
    const files = join(root, "files");
    const support = join(root, "support");
    await mkdir(join(files, "a"), { recursive: true });
    await writeFile(join(files, "a", "slip.jpg"), "x");
    const caseId = newId();
    const opened = (
      await call(h, owner, "POST", "/v1/support/cases", { id: caseId, category: "other" })
    ).json();
    await mkdir(join(support, opened.case_no), { recursive: true });
    await writeFile(join(support, opened.case_no, "bundle.zip"), "x");

    const data = { account_id: T.accountId, storage_keys: ["a/slip.jpg"], case_nos: [opened.case_no] };
    expect(await purgeFiles(h.dbh.db, { files, support }, data)).toEqual({ files: 1, cases: 1 });
    expect(await exists(join(files, "a/slip.jpg"))).toBe(false);
    expect(await exists(join(support, opened.case_no))).toBe(false);
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.supportCases).where(eq(schema.supportCases.id, caseId)),
    );
    expect(row!.bundleDeletedAt).not.toBeNull();
    expect(await purgeFiles(h.dbh.db, { files, support }, data)).toEqual({ files: 1, cases: 1 });
  });
});
