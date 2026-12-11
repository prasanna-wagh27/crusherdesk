import { type ApiClient, createApiClient, type Me } from "@crusherdesk/api-client";
import { newId } from "@crusherdesk/shared";
import { pendingCount, readLocalRow, recordDiagnostics, storeNumberBlocks } from "@crusherdesk/sync";
import { gunzipSync, strFromU8 } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { addMedia, queueCase, sendCases, supportWhen, syncMedia } from "../src/core/background.ts";
import { catalog, installCabinTables } from "../src/core/catalog.ts";
import { cabinEngine } from "../src/core/engine.ts";
import {
  boulderTare,
  canEndTrip,
  editCabinTrip,
  endTrip,
  findUnsigned,
  lookupUnsigned,
  resetOperator,
  saveBoulder,
  saveCash,
  savePass,
  todayTrips,
} from "../src/core/operations.ts";
import type { CabinSession } from "../src/core/session.ts";
import { emptyDraft, type Plant, receiptOf, recordPrint } from "../src/core/trip.ts";

let fixture: ReturnType<typeof openMemory>;
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(fixture.db);
});
afterEach(() => fixture.raw.close());
const db = () => fixture.db;
const now = new Date("2026-12-05T08:00:00Z");
const plantId = "plant";
const tripId = "trip";
const plant: Plant = {
  id: plantId,
  name: "Crusher",
  address: null,
  code: "P1",
  mode: "weighbridge",
  state: "MH",
  gst: false,
  royaltyMode: "per_trip",
  billRoyalty: false,
  printAmounts: true,
  language: "mr",
  paper: "58mm",
  copies: 1,
};
const session = (role: Me["membership"]["role"] = "operator", hideMoney = false): CabinSession => ({
  db: db(),
  close: vi.fn(),
  device: { id: "phone", userId: "driver", code: "001", origin: "https://cabin.example" },
  vault: { get: vi.fn(async () => null), set: vi.fn(), remove: vi.fn(), salt: () => "salt", hash: vi.fn() },
  me: {
    user: { id: "driver", name: "Driver", phone: null, language: "mr", mustChangePassword: false },
    twoFactorEnabled: false,
    appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
    plants: [
      {
        id: plantId,
        name: "P1",
        code: "P1",
        address: null,
        mode: "brass_only",
        stateCode: "27",
        settings: null,
        handoverRecipients: [{ id: "receiver", name: "Receiver" }],
      },
    ],
    membership: { plantIds: [plantId], role, hideMoney, historyDays: 2, permissions: {} },
  },
  api: createApiClient({ baseUrl: "https://cabin.example", cacheScope: "mobile-test", fetch: vi.fn() }),
});
const operations = () =>
  db()
    .all<{ entity: string; payload: string }>("SELECT entity, payload FROM outbox ORDER BY sequence")
    .map((row) => ({ entity: row.entity, body: JSON.parse(row.payload) }));

it("looks up and signs an older challan absent from the operator's replica, after its optional photo uploads", async () => {
  const lookupTrip = vi.fn<ApiClient["lookupTrip"]>().mockResolvedValue({
    id: tripId,
    challan_no: "P1N--001-000001",
    plant_id: plantId,
    business_date: "2026-11-20",
    status: "printed",
    vehicle_reg: "MH12AB1234",
    party_name: "Customer",
    site_name: null,
    items: [],
  });
  const hit = await lookupUnsigned({ lookupTrip }, " p1n--001-000001 ");
  expect(lookupTrip).toHaveBeenCalledWith(hit.challan_no, { traceId: expect.any(String) });
  expect(db().row("trips", tripId)).toBeUndefined();
  const job = addMedia(db(), "sign", hit.id, "photo", "trace");
  db().run(
    `INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id)
    VALUES ('photo', 'slip', ?, ?, 'signed_slip', 'path', 1, 0, 'trace')`,
    hit.id,
    plantId,
  );
  const api = { signTrip: vi.fn(), requestOcr: vi.fn(), ocrStatus: vi.fn() };
  await syncMedia(db(), api, now.getTime());
  expect(api.signTrip).not.toHaveBeenCalled();
  db().run("DELETE FROM photo_queue WHERE id = 'photo'");
  await syncMedia(db(), api, now.getTime());
  expect(api.signTrip).toHaveBeenCalledOnce();
  expect(api.signTrip).toHaveBeenCalledWith(hit.id, { photo_attachment_id: "photo" }, { traceId: "trace" });
  await syncMedia(db(), api, now.getTime());
  expect(api.signTrip).toHaveBeenCalledOnce();
  expect(db().one("SELECT state FROM cabin_media WHERE id = ?", job)).toEqual({ state: "done" });
});

it("lists a synced slip with its current lines and queues a reprint without sending any pricing fields", () => {
  db().replace("trips", {
    id: tripId,
    plantId,
    status: "signed",
    businessDate: "2026-12-05",
    challanNo: "P1N--001-000001",
    deviceAt: now.toISOString(),
    reprintCount: 2,
    createdBy: "driver",
    totalPaise: 170000,
  });
  db().replace("trip_items", {
    id: "line",
    tripId,
    materialName: "खडी",
    qtyMilli: 1000,
    unit: "brass",
    totalPaise: 170000,
  });
  const [entry] = todayTrips(db(), plantId, now);
  const receipt = entry!.receipt!;
  expect(receipt).toMatchObject({
    status: "printed",
    reprints: 2,
    slip: { items: [{ materialName: "खडी" }] },
  });
  recordPrint(db(), receipt, "trace", now);
  expect(receiptOf(db(), tripId)).toMatchObject({ reprints: 3, status: "printed" });
  expect(operations()).toEqual([{ entity: "trips", body: { print_only: true } }]);
  expect(canEndTrip(session(), entry!.row)).toBe(true);
  db().replace("day_closings", { id: "close", plantId, businessDate: "2026-12-05" });
  expect(canEndTrip(session(), entry!.row)).toBe(false);
});

it("persists QR contents offline and exposes the new pass to the trip picker before sync", () => {
  const raw = "vendor:opaque/data?unique=ABC";
  const id = savePass(session(), plantId, raw, "PASS-42", "1.5", now);
  expect(operations()).toMatchObject([
    {
      entity: "royalty_passes",
      body: { raw_qr: raw, capture_method: "qr", pass_no: "PASS-42", brass_milli: 1500 },
    },
  ]);
  expect(catalog(db(), plant, "mr").passes).toEqual([{ id, no: "PASS-42" }]);
});

it("processes Slip OCR in the background and flags differences without changing the typed weights", async () => {
  const time = now.getTime();
  db().replace("trips", {
    id: tripId,
    plantId,
    status: "entered",
    businessDate: "2026-12-05",
    deviceAt: now.toISOString(),
    grossKg: 15000,
    tareKg: 6000,
    netKg: 9000,
  });
  const key = addMedia(db(), "ocr", tripId, "photo", "trace");
  expect(pendingCount(db())).toBe(0);
  const api = {
    signTrip: vi.fn(),
    requestOcr: vi.fn().mockResolvedValue({ id: "ocr" }),
    ocrStatus: vi.fn().mockResolvedValue({ status: "done", differences: ["gross_kg"] }),
  };
  await syncMedia(db(), api, time);
  expect(api.requestOcr).toHaveBeenCalledWith(
    { attachment_id: "photo", kind: "slip", trip_id: tripId },
    { traceId: "trace" },
  );
  expect(api.ocrStatus).not.toHaveBeenCalled();
  expect(db().one("SELECT state FROM cabin_media WHERE id = ?", key)).toEqual({ state: "reading" });
  await syncMedia(db(), api, time + 15_000);
  expect(todayTrips(db(), plantId, now)[0]?.mismatch).toBe(true);
  expect(db().row("trips", tripId)).toMatchObject({ grossKg: 15000, tareKg: 6000, netKg: 9000 });
});

it("retries an offline समस्या कळवा case and uploads only eligible diagnostics under its stable ID", async () => {
  const id = newId();
  const happened = supportWhen("now", now);
  recordDiagnostics(
    db(),
    [{ lvl: "info", evt: "action.tap", data: { action: "trip.save" } }],
    now.getTime() - 90_000_000,
  );
  recordDiagnostics(
    db(),
    [{ lvl: "info", evt: "action.tap", data: { action: "trip.save", note: "private" } }],
    now.getTime() - 1_000,
  );
  queueCase(db(), { id, category: "print", happened_at: happened, note: "Does not print" });
  queueCase(db(), { id, category: "print", happened_at: happened });
  const diagnostics = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  const api = { openSupportCase: vi.fn().mockResolvedValue({ case_no: "CD-0123" }), diagnostics };
  await expect(sendCases(db(), api, now.getTime())).rejects.toThrow("offline");
  expect(db().state(`cabin.case:${id}`)).toBeUndefined();
  expect(db().all("SELECT id FROM cabin_cases")).toHaveLength(1);
  await sendCases(db(), api, now.getTime());
  expect(db().all("SELECT id FROM cabin_cases")).toHaveLength(0);
  expect(db().state(`cabin.case:${id}`)).toBe("CD-0123");
  const [bytes, target, options] = diagnostics.mock.calls[1]!;
  const unpacked = strFromU8(gunzipSync(new Uint8Array(bytes)));
  expect(unpacked.trim().split("\n")).toHaveLength(1);
  expect(unpacked).not.toContain("private");
  expect(target).toBe(id);
  expect(options).toEqual({ traceId: id });
  expect(api.openSupportCase).toHaveBeenCalledTimes(2);
  expect(api.openSupportCase.mock.calls[1]?.[0]).toMatchObject({ id, note: "Does not print" });
});

it("queues integer paise for expenses, handover and payments, and saves bulk entries under one batch ID", () => {
  saveCash(
    session(),
    plantId,
    { kind: "expense", amount: "100.25", method: "cash", category: "Diesel" },
    now,
  );
  saveCash(
    session(),
    plantId,
    { kind: "handover", amount: "10", note: "Drawer", recipient: "receiver" },
    now,
  );
  expect(() =>
    saveCash(session(), plantId, { kind: "out", amount: "15", method: "cash", party: "buyer" }, now),
  ).toThrow("cabin.forbidden");
  saveCash(session("partner"), plantId, { kind: "out", amount: "15", method: "cash", party: "buyer" }, now);
  expect(
    saveBoulder(
      session("operator", true),
      plantId,
      { reg: "MH12 AB 4567", mode: "bulk", supplier: "", trips: "3", tons: "", rate: "12" },
      now,
    ),
  ).toBe(3);
  const sent = operations();
  expect(sent.slice(0, 3)).toMatchObject([
    { entity: "expenses", body: { amount_paise: 10025 } },
    { entity: "cash_transfers", body: { amount_paise: 1000, kind: "handover", to_user_id: "receiver" } },
    { entity: "payments", body: { amount_paise: 1500, direction: "out" } },
  ]);
  expect(new Set(sent.slice(3).map(({ body }) => body.batch_id)).size).toBe(1);
  expect(sent[3]?.body).not.toHaveProperty("rate_paise");
});

it("only an unlocked owner can reset an active operator and the password stays out of storage", async () => {
  const user = { id: "op", role: "operator", active: true };
  const owner = session("owner");
  owner.api.resetOperatorPassword = vi.fn().mockResolvedValue({ id: "op", temporary_password: "123456" });
  await expect(resetOperator(owner, user, () => false)).rejects.toThrow("cabin.forbidden");
  await expect(resetOperator(owner, user, () => true)).resolves.toBe("123456");
  expect(owner.api.resetOperatorPassword).toHaveBeenCalledOnce();
  expect(db().all("SELECT * FROM sync_state")).toEqual([]);
});

it("makes the offline challan available before its optional Slip Scan finishes compression", async () => {
  storeNumberBlocks(db(), [
    {
      id: "block",
      series_id: "series",
      plant_id: plantId,
      prefix: "P1NR",
      start_no: 1,
      end_no: 1,
      next_no: 1,
    },
  ]);
  const compression = Promise.withResolvers<{
    localPath: string;
    bytes: number;
    width: number;
    height: number;
    mime: "image/jpeg";
  }>();
  const worker = cabinEngine({
    session: session("operator", true),
    now: () => now.getTime(),
    onChange: vi.fn(),
    onIdentity: vi.fn(),
    onExit: vi.fn(),
    files: {
      capacity: () => ({ totalBytes: 100, usedBytes: 0 }),
      compress: () => compression.promise,
      read: vi.fn(),
      remove: vi.fn(),
    },
  });
  try {
    const trip = await worker.create(
      {
        ...emptyDraft(),
        reg: "MH12AB1234",
        gross: "15000",
        tare: "6000",
        party: { id: "buyer", name: "Buyer", gst: 0, state: "MH", credit: "ok" },
        material: {
          id: "stone",
          name: "Stone",
          unit: "ton",
          factor: 4500,
          rate: null,
          gst: null,
          royalty: null,
        },
      },
      plant,
      "camera-file",
    );
    expect(pendingCount(db())).toBe(1);
    expect(receiptOf(db(), trip.id)?.slip).toMatchObject({ netKg: 9000, challanNo: "P1NR-001-000001" });
    expect(db().all("SELECT id FROM cabin_media")).toEqual([]);
    await expect(findUnsigned(session("operator", true), trip.slip.challanNo!)).resolves.toMatchObject({
      id: trip.id,
    });
    compression.resolve({ localPath: "small.jpg", bytes: 200, width: 1280, height: 640, mime: "image/jpeg" });
    await vi.waitFor(() =>
      expect(db().one("SELECT kind, trip_id FROM cabin_media")).toEqual({ kind: "ocr", trip_id: trip.id }),
    );
  } finally {
    compression.resolve({ localPath: "small.jpg", bytes: 200, width: 1280, height: 640, mime: "image/jpeg" });
    await worker.stop();
  }
});

it("looks up a cached unsigned challan offline and queues trip changes with their original version", async () => {
  const cabin = session();
  cabin.api.lookupTrip = vi.fn().mockRejectedValue(new Error("offline"));
  db().replace("trips", {
    id: tripId,
    plantId,
    status: "printed",
    businessDate: "2026-12-05",
    version: 3,
    vehicleReg: "MH12AB1234",
    partyName: "Buyer",
    createdBy: "driver",
    challanNo: "P1NR-001-000001",
  });
  db().replace("trip_items", { id: "line", tripId, qtyMilli: 1000, unit: "brass", materialName: "Stone" });
  await expect(findUnsigned(cabin, "p1nr-001-000001")).resolves.toMatchObject({
    id: tripId,
    items: [{ qty_milli: 1000, material_name: "Stone" }],
  });
  expect(cabin.api.lookupTrip).not.toHaveBeenCalled();
  editCabinTrip(cabin, tripId, { line: "2.5" });
  await endTrip(cabin, tripId, "reject", "Wrong site");
  expect(operations()).toEqual([
    { entity: "trips", body: { cabin_edit: { items: [{ id: "line", qty_milli: 2500 }] } } },
    { entity: "trips", body: { trip_end: { kind: "reject", reason: "Wrong site" } } },
  ]);
  expect(readLocalRow(db(), "trips", tripId)?.status).toBe("rejected");
  await expect(findUnsigned(cabin, "P1NR-001-000001")).rejects.toThrow("cabin.foundNothing");
});

it("keeps DigiTP OCR fields for confirmation and permits a typed ZRTP without a QR", async () => {
  savePass(session(), plantId, "", "ZRTP-009", "1.25", now, { type: "zrtp" });
  expect(operations()[0]?.body).toMatchObject({
    capture_method: "typed",
    pass_type: "zrtp",
    brass_milli: 1250,
  });
  const job = addMedia(db(), "digitp", "pass", "photo", "trace");
  const fields = { pass_no: "D-98", brass: 1.25, pass_type: "tp" };
  const api = {
    signTrip: vi.fn(),
    requestOcr: vi.fn().mockResolvedValue({ id: "ocr" }),
    ocrStatus: vi.fn().mockResolvedValue({ status: "done", fields }),
  };
  await syncMedia(db(), api, now.getTime());
  expect(api.requestOcr).toHaveBeenCalledWith(
    { attachment_id: "photo", kind: "digitp" },
    { traceId: "trace" },
  );
  await syncMedia(db(), api, now.getTime() + 15_000);
  expect(db().one("SELECT state, fields FROM cabin_media WHERE id = ?", job)).toEqual({
    state: "done",
    fields: JSON.stringify(fields),
  });
  expect(operations()).toHaveLength(1);
});

it("boulder: weighed entry, transport, one payment for a bulk batch, own quarry never pays, numbered slips", () => {
  const sess = session("operator");
  const sent = () => operations().filter((o) => o.entity === "boulder_entries" || o.entity === "payments");
  const firstEntryId = () =>
    db().one<{ entity_id: string }>(
      "SELECT entity_id FROM outbox WHERE entity = 'boulder_entries' ORDER BY sequence LIMIT 1",
    )!.entity_id;
  db().replace("vehicles", { id: "v-tare", regNo: "MH12TT0002", tareKg: 12_000 });
  expect(boulderTare(db(), "mh 12 tt 0002")).toBe(12_000);
  saveBoulder(
    sess,
    plantId,
    {
      reg: "MH12TT0002",
      supplier: "sup",
      mode: "per_ton",
      trips: "",
      tons: "",
      rate: "850",
      gross: "31250",
      paid: "100",
      paidMethod: "upi",
      transporter: "tr",
      transport: "500",
    },
    now,
  );
  const [entry, payment] = sent();
  expect(entry!.body).toMatchObject({
    gross_kg: 31_250,
    tare_kg: 12_000, // pre-filled from the vehicle
    rate_paise: 85_000,
    transport_paise: 50_000,
    transporter_id: "tr",
    paid_now_paise: 10_000,
    billing: "per_ton",
  });
  expect(entry!.body).not.toHaveProperty("tons_milli", expect.any(Number));
  expect(payment).toMatchObject({
    entity: "payments",
    body: {
      direction: "out",
      method: "upi",
      amount_paise: 10_000,
      party_id: "sup",
      boulder_entry_id: firstEntryId(),
    },
  });
  // bulk of 4 with ₹5,000: one payment, the snapshot on the first row only
  db().run("DELETE FROM outbox");
  saveBoulder(
    sess,
    plantId,
    { reg: "MH12AB1", supplier: "sup", mode: "bulk", trips: "4", tons: "", rate: "4000", paid: "5000" },
    now,
  );
  const bulk = sent();
  expect(bulk.filter((o) => o.entity === "payments")).toHaveLength(1);
  const rows = bulk.filter((o) => o.entity === "boulder_entries");
  expect(rows.map((o) => o.body.paid_now_paise)).toEqual([500_000, 0, 0, 0]);
  expect(bulk.at(-1)!.body.boulder_entry_id).toBe(firstEntryId());
  // refused: paid now for own quarry, weights in bulk, gross not above tare, no tare known
  const bad = (draft: object) =>
    expect(() =>
      saveBoulder(
        sess,
        plantId,
        { reg: "MH12ZZ9", supplier: "", mode: "per_ton", trips: "", tons: "1", rate: "", ...draft } as never,
        now,
      ),
    );
  bad({ paid: "10" }).toThrow("cabin.incomplete");
  bad({ supplier: "sup", mode: "bulk", trips: "2", gross: "5000", tare: "100" }).toThrow("cabin.incomplete");
  bad({ gross: "5000", tare: "5000" }).toThrow("cabin.incomplete");
  bad({ gross: "5000" }).toThrow("cabin.incomplete");
  // Hide Money devices send quantity and paid-now only
  db().run("DELETE FROM outbox");
  saveBoulder(
    session("operator", true),
    plantId,
    {
      reg: "MH12HM1",
      supplier: "sup",
      mode: "per_trip",
      trips: "",
      tons: "",
      rate: "9",
      transport: "9",
      paid: "70",
    },
    now,
  );
  const [hm, hmPay] = sent();
  expect(hm!.body).not.toHaveProperty("rate_paise");
  expect(hm!.body).not.toHaveProperty("transport_paise");
  expect(hm!.body).toMatchObject({ paid_now_paise: 7_000 });
  expect(hmPay!.body).toMatchObject({ amount_paise: 7_000 });
  // numbered slips only while the plant prints them: the device's boulder_in block is used
  db().run("DELETE FROM outbox");
  db().replace("plant_settings", { plantId, boulderSlipPrint: true });
  db().replace("challan_series", {
    id: "bs",
    plantId,
    prefix: "P1IN",
    kind: "boulder_in",
    gst: false,
    royalty: false,
  });
  storeNumberBlocks(db(), [
    { id: "bb", series_id: "bs", plant_id: plantId, prefix: "P1IN", start_no: 1, end_no: 5, next_no: 1 },
  ]);
  saveBoulder(
    sess,
    plantId,
    { reg: "MH12SL1", supplier: "sup", mode: "bulk", trips: "2", tons: "", rate: "10" },
    now,
  );
  expect(sent().map((o) => o.body.entry_no)).toEqual([
    `P1IN-${sess.device.code}-000001`,
    `P1IN-${sess.device.code}-000002`,
  ]);
});
