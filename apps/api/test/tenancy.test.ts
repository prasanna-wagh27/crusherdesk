import { gzipSync } from "node:zlib";
import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  addMember,
  as,
  call,
  client,
  createTenant,
  enrollTotp,
  type Harness,
  type Json,
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
} from "./support.ts";

let h: Harness;
let accounts: [Fixtures, Fixtures];
const date = businessDateIST(new Date());
const reason = "Tenancy fixture";
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xd9]);

type Fixtures = Awaited<ReturnType<typeof fixtures>>;

async function fixtures(code: string, ownerPhone: string, operatorPhone: string) {
  const t = await createTenant(h, `Isolation fixture ${code}`, ownerPhone, code);
  const web = await client(h, t.ownerPhone);
  const phone = await client(h, t.ownerPhone, "android");
  const operator = await addMember(h, t, { phone: operatorPhone, role: "operator", plantIds: [t.plantId] });
  const party = await seedParty(h, t, `Customer ${code}`);
  const material = await seedMaterial(h, t, `Material ${code}`);
  const addTrip = async () => {
    const created = await call(h, web, "POST", "/v1/trips", {
      plant_id: t.plantId,
      party_id: party,
      vehicle_reg: "MH12AB1234",
      pay_mode: "credit",
      items: [{ material_id: material, qty_milli: 1000 }],
    });
    expect(created.statusCode).toBe(201);
    return created.json().trip;
  };
  const trip = await addTrip();
  const billed = await addTrip();
  const removed = await addTrip();
  expect((await call(h, web, "POST", `/v1/trips/${billed.id}/mark-printed`)).statusCode).toBe(200);
  const issued = await call(h, web, "POST", "/v1/invoices", {
    party_id: party,
    plant_id: t.plantId,
    trip_ids: [billed.id],
    invoice_date: date,
    expected_total_paise: billed.totalPaise,
  });
  expect(issued.statusCode).toBe(201);
  const invoice = issued.json().id as string;

  const [deleted] = await push(h, phone, [op("trips", {}, { entity_id: removed.id, action: "delete" })]);
  expect(deleted).toMatchObject({ status: "applied" });
  const closed = await call(h, web, "POST", "/v1/day-closings", {
    plant_id: t.plantId,
    counted_cash_paise: 0,
  });
  expect(closed.statusCode).toBe(201);

  const exported = await call(h, web, "POST", "/v1/exports", { report: "ca_export", from: date, to: date });
  expect(exported.statusCode).toBe(202);
  const imported = newId();
  await as(h, t, (tx) =>
    tx.insert(schema.importJobs).values({
      id: imported,
      accountId: t.accountId,
      requestedBy: t.ownerUserId,
      entity: "customers",
      totalRows: 0,
      errorCount: 0,
      errors: [],
      rows: [],
    }),
  );

  const uploaded = await call(h, web, "POST", "/v1/uploads", {
    plant_id: t.plantId,
    owner_type: "trip",
    owner_id: trip.id,
    kind: "slip",
    mime: "image/jpeg",
    bytes: jpeg.length,
  });
  expect(uploaded.statusCode).toBe(201);
  const { id: attachment, upload_url: uploadUrl } = uploaded.json();
  const put = await h.app.inject({
    method: "PUT",
    url: uploadUrl,
    headers: { ...web.headers, "content-type": "image/jpeg" },
    payload: jpeg,
  });
  expect(put.statusCode).toBe(200);
  expect((await call(h, web, "POST", `/v1/uploads/${attachment}/confirm`)).statusCode).toBe(200);
  const scanned = await call(h, web, "POST", "/v1/ocr", { attachment_id: attachment, kind: "slip" });
  expect(scanned.statusCode).toBe(202);

  const caseId = newId();
  expect(
    (await call(h, web, "POST", "/v1/support/cases", { id: caseId, category: "print" })).statusCode,
  ).toBe(201);
  return {
    t,
    web,
    phone,
    operator,
    party,
    trip: trip.id as string,
    challan: trip.challanNo as string,
    series: trip.seriesId as string,
    invoice,
    bin: removed.id as string,
    closing: closed.json().id as string,
    exported: exported.json().job_id as string,
    imported,
    attachment: attachment as string,
    ocr: scanned.json().id as string,
    caseId,
    totp: await enrollTotp(h, web, t.ownerUserId),
  };
}

beforeAll(async () => {
  h = await startHarness();
  accounts = await Promise.all([
    fixtures("TA", "+919800091220", "+919800091221"),
    fixtures("TB", "+919800091222", "+919800091223"),
  ]);
}, 45_000);
afterAll(async () => h?.close());

type Check = {
  method: "GET" | "POST" | "PUT";
  url: string;
  body?: Json;
  stepUp?: boolean;
  android?: boolean;
};
function checks(f: Fixtures): Check[] {
  return [
    { method: "GET", url: `/v1/trips/lookup?challan_no=${encodeURIComponent(f.challan)}` },
    { method: "POST", url: `/v1/trips/${f.trip}/sign`, body: {} },
    { method: "POST", url: `/v1/trips/${f.trip}/mark-printed` },
    { method: "POST", url: `/v1/trips/${f.trip}/cancel`, body: { reason } },
    { method: "POST", url: `/v1/trips/${f.trip}/reject`, body: { reason } },
    { method: "GET", url: `/v1/trips/${f.trip}/pdf` },
    { method: "GET", url: `/v1/invoices/${f.invoice}` },
    { method: "POST", url: `/v1/invoices/${f.invoice}/cancel`, body: { reason } },
    { method: "GET", url: `/v1/invoices/${f.invoice}/pdf` },
    { method: "GET", url: `/v1/parties/${f.party}/ledger` },
    { method: "POST", url: `/v1/parties/${f.party}/statement`, body: { from: date, to: date } },
    { method: "GET", url: `/v1/plants/${f.t.plantId}/settings` },
    { method: "PUT", url: `/v1/plants/${f.t.plantId}/settings`, body: { copies: 2 } },
    { method: "PUT", url: `/v1/members/${f.operator}`, body: { name: "Foreign name" } },
    { method: "POST", url: `/v1/members/${f.operator}/reset-password` },
    { method: "POST", url: `/v1/devices/${f.phone.deviceId}/revoke`, stepUp: true },
    { method: "POST", url: "/v1/numbering/blocks", body: { series_id: f.series }, android: true },
    { method: "POST", url: `/v1/day-closings/${f.closing}/reopen`, stepUp: true },
    { method: "POST", url: "/v1/recycle-bin/restore", body: { ids: [f.bin] } },
    { method: "POST", url: "/v1/recycle-bin/purge", body: { ids: [f.bin] }, stepUp: true },
    { method: "GET", url: `/v1/exports/${f.exported}` },
    { method: "GET", url: `/v1/exports/${f.exported}/download` },
    { method: "POST", url: `/v1/import/${f.imported}/commit` },
    { method: "GET", url: `/v1/attachments/${f.attachment}` },
    { method: "POST", url: `/v1/uploads/${f.attachment}/confirm` },
    { method: "GET", url: `/v1/ocr/${f.ocr}` },
    { method: "POST", url: "/v1/ocr", body: { attachment_id: f.attachment, kind: "slip" } },
  ];
}

it("conceals each account's real records from the other's authenticated owner across resource routes", async () => {
  for (const [own, other] of [accounts, [...accounts].reverse()] as [Fixtures, Fixtures][]) {
    for (const check of checks(other)) {
      const auth = check.android ? own.phone : own.web;
      const headers = check.stepUp ? { "x-totp-code": await own.totp.fresh() } : {};
      const response = await call(h, auth, check.method, check.url, check.body, headers);
      const label = `${check.method} ${check.url}`;
      expect.soft(response.statusCode, label).toBe(404);
      expect.soft(response.json(), label).toMatchObject({ code: "not_found" });
    }
    const foreignSupportCase = await h.app.inject({
      method: "POST",
      url: `/v1/diag/batch?case=${other.caseId}`,
      headers: { ...own.web.headers, "content-type": "application/x-ndjson", "content-encoding": "gzip" },
      payload: gzipSync(
        JSON.stringify({ device_seq: 1, evt: "action.tap", lvl: "info", data: { action: "trip.save" } }) +
          "\n",
      ),
    });
    expect(foreignSupportCase.statusCode).toBe(404);
    expect(foreignSupportCase.json()).toMatchObject({ code: "not_found" });

    const ownTrip = await call(
      h,
      own.web,
      "GET",
      `/v1/trips/lookup?challan_no=${encodeURIComponent(own.challan)}`,
    );
    expect(ownTrip.statusCode).toBe(200);
    expect(ownTrip.json().id).toBe(own.trip);
    const ownInvoice = await call(h, own.web, "GET", `/v1/invoices/${own.invoice}`);
    expect(ownInvoice.statusCode).toBe(200);
  }
}, 45_000);
