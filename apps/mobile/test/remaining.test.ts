import { type ApiClient, createApiClient, type Me } from "@crusherdesk/api-client";
import { newId } from "@crusherdesk/shared";
import { pendingCount, readLocalRow, recordDiagnostics, storeNumberBlocks } from "@crusherdesk/sync";
import { gunzipSync, strFromU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { addMedia, queueCase, sendCases, supportWhen, syncMedia } from "../src/core/background.ts";
import { catalog, installCabinTables } from "../src/core/catalog.ts";
import { cabinEngine } from "../src/core/engine.ts";
import {
  binCabinTrip,
  boulderTare,
  canBinTrip,
  canCancelFuel,
  cancelFuel,
  canEndTrip,
  canReadBalances,
  canRemoveCash,
  cashKinds,
  cashLog,
  customerPdf,
  dieselPrefill,
  editCabinTrip,
  endTrip,
  findUnsigned,
  fuelMachinery,
  isDieselCategory,
  lookupUnsigned,
  matchesLedgerTab,
  numberKeyboard,
  ownerDashboard,
  ownerSections,
  plantOperators,
  recentIntake,
  removeCash,
  resetOperator,
  saveBoulder,
  saveCash,
  saveFuel,
  savePass,
  todayFuel,
  todayTrips,
  tripList,
  tripStatus,
  tripsInRange,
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
    company: { name: "Shree Stone", code: "SHREE" },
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
  expect(canEndTrip(session(), entry!.row, now)).toBe(true);
  db().replace("day_closings", { id: "close", plantId, businessDate: "2026-12-05" });
  expect(canEndTrip(session(), entry!.row, now)).toBe(true); // a counted day never locks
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
  // Offline: the case stays queued with a backoff instead of failing the whole background sync.
  await expect(sendCases(db(), api, now.getTime())).resolves.toBeUndefined();
  expect(db().state(`cabin.case:${id}`)).toBeUndefined();
  expect(db().all("SELECT attempts FROM cabin_cases")).toEqual([{ attempts: 1 }]);
  await sendCases(db(), api, now.getTime() + 59_000);
  expect(api.openSupportCase).toHaveBeenCalledTimes(1);
  await sendCases(db(), api, now.getTime() + 60_000);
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
  saveCash(session(), plantId, { kind: "expense", amount: "100.25", category: "Tea" }, now);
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
    { entity: "expenses", body: { amount_paise: 10025, method: "cash" } },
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
  db().replace("trip_items", {
    id: "line",
    tripId,
    materialId: "stone",
    qtyMilli: 1000,
    unit: "brass",
    materialName: "Stone",
  });
  await expect(findUnsigned(cabin, "p1nr-001-000001")).resolves.toMatchObject({
    id: tripId,
    items: [{ qty_milli: 1000, material_name: "Stone" }],
  });
  expect(cabin.api.lookupTrip).not.toHaveBeenCalled();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  editCabinTrip(cabin, tripId, {
    lines: [{ id: "line", materialId: "stone", quantity: "2.5" }],
    reason: { code: "wrong_quantity" },
  });
  await endTrip(cabin, tripId, "reject", "Wrong site");
  vi.useRealTimers();
  expect(operations()).toEqual([
    {
      entity: "trips",
      body: {
        cabin_edit: {
          items: [{ id: "line", material_id: "stone", qty_milli: 2500 }],
          reason: { code: "wrong_quantity" },
        },
      },
    },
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

it("boulder: weighed entry, transport, bulk batch on credit, never a payment from the phone, numbered slips", () => {
  const sess = session("operator");
  const sent = () => operations().filter((o) => o.entity === "boulder_entries" || o.entity === "payments");
  db().replace("vehicles", { id: "v-tare", regNo: "MH12TT0002", tareKg: 12_000 });
  expect(boulderTare(db(), "mh 12 tt 0002")).toBe(12_000);
  expect(boulderTare(db(), "  ")).toBeNull();
  expect(boulderTare(db(), "MH12XX0000")).toBeNull();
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
      transporter: "tr",
      transport: "500",
    },
    now,
  );
  expect(recentIntake(sess, plantId)).toEqual([]);
  const configured = session("owner");
  configured.me.plants[0]!.settings = { boulderIntake: true } as NonNullable<
    (typeof configured.me.plants)[number]["settings"]
  >;
  expect(recentIntake(configured, plantId)).toMatchObject([
    { reg: "MH12TT0002", tons: 19250, status: "pending" },
  ]);
  const [entry, ...rest] = sent();
  expect(rest).toEqual([]); // the industry runs on credit: no payment is created on the phone
  expect(entry!.body).toMatchObject({
    gross_kg: 31_250,
    tare_kg: 12_000, // pre-filled from the vehicle
    rate_paise: 85_000,
    transport_paise: 50_000,
    transporter_id: "tr",
    billing: "per_ton",
  });
  expect(entry!.body).not.toHaveProperty("paid_now_paise");
  expect(entry!.body).not.toHaveProperty("tons_milli", expect.any(Number));
  // a stale draft that still carries a paid-now amount (older build state) posts nothing extra
  db().run("DELETE FROM outbox");
  saveBoulder(
    sess,
    plantId,
    {
      reg: "MH12AB1",
      supplier: "sup",
      mode: "bulk",
      trips: "4",
      tons: "",
      rate: "4000",
      paid: "5000",
      paidMethod: "upi",
    } as never,
    now,
  );
  const bulk = sent();
  expect(bulk.filter((o) => o.entity === "payments")).toHaveLength(0);
  const rows = bulk.filter((o) => o.entity === "boulder_entries");
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map((o) => o.body.batch_id)).size).toBe(1);
  expect(rows.every((o) => !("paid_now_paise" in o.body))).toBe(true);
  // own quarry with a stale amount still saves, with no payment
  db().run("DELETE FROM outbox");
  saveBoulder(
    sess,
    plantId,
    { reg: "MH12OQ1", supplier: "", mode: "per_trip", trips: "", tons: "", rate: "", paid: "10" } as never,
    now,
  );
  expect(sent().map((o) => o.entity)).toEqual(["boulder_entries"]);
  // refused: weights in bulk, gross not above tare, no tare known, bad numbers, too many trips, no plate
  const bad = (draft: object) =>
    expect(() =>
      saveBoulder(
        sess,
        plantId,
        { reg: "MH12ZZ9", supplier: "", mode: "per_ton", trips: "", tons: "1", rate: "", ...draft } as never,
        now,
      ),
    );
  bad({ supplier: "sup", mode: "bulk", trips: "2", gross: "5000", tare: "100" }).toThrow("cabin.incomplete");
  bad({ gross: "5000", tare: "5000" }).toThrow("cabin.incomplete");
  bad({ gross: "5000" }).toThrow("cabin.incomplete");
  bad({ tons: "" }).toThrow("cabin.positiveAmount");
  bad({ tons: "abc" }).toThrow("cabin.positiveAmount");
  bad({ tons: "-2" }).toThrow("cabin.positiveAmount");
  bad({ mode: "bulk", trips: "201", tons: "" }).toThrow("cabin.batchLimit");
  bad({ mode: "bulk", trips: "0", tons: "" }).toThrow("cabin.positiveAmount");
  bad({ reg: "" }).toThrow("cabin.incomplete");
  // Hide Money devices send quantity only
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
    },
    now,
  );
  const [hm, ...hmRest] = sent();
  expect(hmRest).toEqual([]);
  expect(hm!.body).not.toHaveProperty("rate_paise");
  expect(hm!.body).not.toHaveProperty("transport_paise");
  expect(hm!.body).not.toHaveProperty("paid_now_paise");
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

it("diesel log: truck chip or typed plate, optional amount, credit needs a pump, meter fields, saved offline", () => {
  const sess = session("operator");
  const fuel = () => operations().filter((o) => o.entity === "fuel_entries");
  db().replace("vehicles", { id: "v-1", regNo: "MH12FU0001" });
  db().replace("machinery", { id: "m-all", name: "JCB", category: "loader", plantId: null, active: true });
  db().replace("machinery", { id: "m-here", name: "DG", category: "dg_set", plantId, active: true });
  db().replace("machinery", {
    id: "m-other",
    name: "Elsewhere",
    category: "loader",
    plantId: "other",
    active: true,
  });
  db().replace("machinery", {
    id: "m-old",
    name: "Archived",
    category: "loader",
    plantId: null,
    active: false,
  });
  expect(fuelMachinery(db(), plantId).map((m) => m.name)).toEqual(["DG", "JCB"]);

  // truck chip, own diesel: no amount, no pay method
  const a = saveFuel(
    sess,
    plantId,
    { target: "truck", vehicle: "v-1", litres: "50.5", odometer: "10450" },
    now,
  );
  expect(fuel()[0]!.body).toMatchObject({
    vehicle_id: "v-1",
    litres_milli: 50_500,
    odometer_km: 10_450,
    meter_changed: false,
    device_at: now.toISOString(),
  });
  expect(fuel()[0]!.body).not.toHaveProperty("amount_paise", expect.any(Number));
  expect(fuel()[0]!.body.pay_method).toBeUndefined();
  expect(readLocalRow(db(), "fuel_entries", a)).toMatchObject({
    litresMilli: 50_500,
    status: "active",
    businessDate: "2026-12-05",
  });
  // a typed plate that is not known yet goes up as vehicle_reg (the server makes the hired vehicle); a known one resolves
  saveFuel(sess, plantId, { target: "truck", reg: "mh 12 zz 9999", litres: "10" }, now);
  saveFuel(sess, plantId, { target: "truck", reg: "MH 12-FU 0001", litres: "5" }, now);
  expect(fuel()[1]!.body).toMatchObject({ vehicle_reg: "MH12ZZ9999" });
  expect(fuel()[1]!.body.vehicle_id).toBeUndefined();
  expect(fuel()[2]!.body).toMatchObject({ vehicle_id: "v-1" });
  expect(fuel()[2]!.body.vehicle_reg).toBeUndefined();
  // a machine with the hour meter in tenths; amount, UPI, pump and slip
  saveFuel(
    sess,
    plantId,
    {
      target: "machine",
      machinery: "m-all",
      litres: "60",
      hours: "125.5",
      amount: "5400",
      payMethod: "upi",
      slip: " S-9 ",
      driver: "Ram",
      meterChanged: true,
    },
    now,
  );
  expect(fuel()[3]!.body).toMatchObject({
    machinery_id: "m-all",
    hour_meter_tenth: 1255,
    amount_paise: 540_000,
    pay_method: "upi",
    pump_slip_no: "S-9",
    driver_name: "Ram",
    meter_changed: true,
  });
  // credit pays through the pump's account; the amount defaults to cash
  saveFuel(
    sess,
    plantId,
    { target: "truck", vehicle: "v-1", litres: "20", amount: "1800", payMethod: "credit", pump: "pump" },
    now,
  );
  expect(fuel()[4]!.body).toMatchObject({ pay_method: "credit", supplier_id: "pump", amount_paise: 180_000 });
  saveFuel(sess, plantId, { target: "truck", vehicle: "v-1", litres: "20", amount: "100" }, now);
  expect(fuel()[5]!.body).toMatchObject({ pay_method: "cash", amount_paise: 10_000 });
  // "meter changed" means nothing without a reading
  saveFuel(sess, plantId, { target: "truck", vehicle: "v-1", litres: "1", meterChanged: true }, now);
  expect(fuel()[6]!.body.meter_changed).toBe(false);

  const bad = (draft: object) =>
    expect(() => saveFuel(sess, plantId, { target: "truck", litres: "5", ...draft } as never, now));
  bad({}).toThrow("cabin.fuelTarget"); // no truck
  bad({ vehicle: "ghost" }).toThrow("cabin.fuelTarget");
  bad({ vehicle: "v-1", hours: "5" }).toThrow("cabin.fuelTarget"); // hour meter on a truck
  bad({ target: "machine", machinery: "m-other" }).toThrow("cabin.fuelTarget"); // another plant's machine
  bad({ target: "machine", machinery: "m-old" }).toThrow("cabin.fuelTarget"); // archived
  bad({ target: "machine", machinery: "m-all", odometer: "5" }).toThrow("cabin.fuelTarget");
  bad({ vehicle: "v-1", litres: "0" }).toThrow("cabin.positiveAmount");
  bad({ vehicle: "v-1", litres: "1.2345" }).toThrow("cabin.positiveAmount");
  bad({ vehicle: "v-1", odometer: "12.5" }).toThrow("cabin.positiveAmount");
  bad({ vehicle: "v-1", amount: "100", payMethod: "credit" }).toThrow("cabin.fuelPump");
  expect(() => saveFuel(sess, "elsewhere", { target: "truck", vehicle: "v-1", litres: "5" }, now)).toThrow(
    "cabin.forbidden",
  );
  expect(fuel()).toHaveLength(7); // nothing from the refused ones
});

it("diesel log: the photo rule holds the entry's op behind its photo; a counted day still takes it; accountants cannot", () => {
  const sess = session("operator");
  sess.me.plants[0]!.settings = { photoRequired: { fuel: true } } as never;
  db().replace("vehicles", { id: "v-1", regNo: "MH12FU0001" });
  expect(() => saveFuel(sess, plantId, { target: "truck", vehicle: "v-1", litres: "5" }, now)).toThrow(
    "cabin.photoRequired",
  );
  const id = saveFuel(sess, plantId, { target: "truck", vehicle: "v-1", litres: "5" }, now, {
    id: "fuel-1",
    attachment: "photo-1",
  });
  expect(id).toBe("fuel-1");
  expect(operations().at(-1)!.body.proof_ids).toEqual(["photo-1"]);
  db().replace("day_closings", { id: "dc", plantId, businessDate: "2026-12-05" });
  expect(
    saveFuel(sess, plantId, { target: "truck", vehicle: "v-1", litres: "5" }, now, {
      id: "fuel-2",
      attachment: "photo-2",
    }),
  ).toBe("fuel-2");
  db().run("DELETE FROM day_closings");
  expect(() =>
    saveFuel(session("accountant"), plantId, { target: "truck", vehicle: "v-1", litres: "5" }, now),
  ).toThrow("cabin.forbidden");
});

it("diesel log: Hide Money devices send the amount but keep none locally, and today's list shows no money", () => {
  const sess = session("operator", true);
  db().replace("vehicles", { id: "v-1", regNo: "MH12FU0001" });
  const id = saveFuel(
    sess,
    plantId,
    { target: "truck", vehicle: "v-1", litres: "40", amount: "3600", payMethod: "cash" },
    now,
  );
  expect(operations().at(-1)!.body).toMatchObject({ amount_paise: 360_000, pay_method: "cash" });
  const optimistic = JSON.parse(
    db().one<{ optimistic_row: string }>("SELECT optimistic_row FROM outbox ORDER BY sequence DESC LIMIT 1")!
      .optimistic_row,
  );
  expect(optimistic).toMatchObject({ id, litresMilli: 40_000, amountPaise: null, payMethod: null });
  // the same row as the server would pull it for a money viewer, shown to the Hide Money member: still no money
  db().replace("fuel_entries", {
    id,
    plantId,
    vehicleId: "v-1",
    litresMilli: 40_000,
    amountPaise: 360_000,
    payMethod: "cash",
    status: "active",
    businessDate: "2026-12-05",
    deviceAt: now.toISOString(),
  });
  expect(todayFuel(sess, plantId, now)).toEqual([
    {
      id,
      date: "2026-12-05",
      at: now.toISOString(),
      name: "MH12FU0001",
      machine: false,
      litresMilli: 40_000,
      amountPaise: null,
      payMethod: null,
      cancelled: false,
      odometer: null,
      hoursTenth: null,
    },
  ]);
  expect(todayFuel(session("operator"), plantId, now)[0]).toMatchObject({
    amountPaise: 360_000,
    payMethod: "cash",
  });
});

it("expense 'Diesel' routes to the Diesel Log: no new plain diesel expense, other categories and old rows unaffected", () => {
  const sess = session("operator");
  expect(["Diesel", " diesel ", "डिझेल", "डीजल"].every(isDieselCategory)).toBe(true);
  expect(isDieselCategory("diesel pump repair")).toBe(false);
  expect(() =>
    saveCash(sess, plantId, { kind: "expense", amount: "100", method: "cash", category: "Diesel" }, now),
  ).toThrow("cabin.useDieselLog");
  expect(operations()).toHaveLength(0);
  saveCash(sess, plantId, { kind: "expense", amount: "100", method: "cash", category: "tea" }, now);
  expect(operations().at(-1)).toMatchObject({ entity: "expenses", body: { category: "tea" } });
  // an old diesel expense that already synced stays in the local database and keeps being shown
  db().replace("expenses", {
    id: "old",
    plantId,
    category: "diesel",
    amountPaise: 123_400,
    businessDate: "2026-12-05",
  });
  expect(db().row("expenses", "old")).toMatchObject({ category: "diesel", amountPaise: 123_400 });
});

it("numeric fields get the keyboard that matches what the save accepts", () => {
  const sess = session("operator");
  // whole numbers (trips, kg, km) get digits only; litres, tons, hours, rupees, brass get a point
  expect(numberKeyboard(0)).toBe("number-pad");
  expect([1, 2, 3].map((scale) => numberKeyboard(scale as 1 | 2 | 3))).toEqual([
    "decimal-pad",
    "decimal-pad",
    "decimal-pad",
  ]);
  db().replace("vehicles", { id: "v-kb", regNo: "MH12KB0001", tareKg: 10_000 });
  const boulder = (draft: object) =>
    saveBoulder(
      sess,
      plantId,
      { reg: "MH12KB0001", supplier: "", mode: "per_ton", trips: "", tons: "", rate: "", ...draft } as never,
      now,
    );
  expect(boulder({ tons: "12.345", rate: "850.50" })).toBe(1);
  expect(() => boulder({ gross: "31250.5" })).toThrow("cabin.positiveAmount"); // kg are whole: number-pad
  expect(() => boulder({ mode: "bulk", trips: "2.5" })).toThrow("cabin.positiveAmount");
  const fuel = (draft: object) =>
    saveFuel(sess, plantId, { target: "truck", reg: "MH12KB0001", litres: "", ...draft } as never, now);
  expect(fuel({ litres: "45.125", amount: "4012.50" })).toEqual(expect.any(String));
  expect(() => fuel({ litres: "45", odometer: "1200.5" })).toThrow("cabin.positiveAmount"); // km are whole
  expect(() => fuel({ litres: "45.1234" })).toThrow("cabin.positiveAmount");
});

it("owner dashboard loads the chosen plant or all plants, and refuses locked, Hide Money and non-owners", async () => {
  const owner = session("owner");
  owner.me.membership.plantIds = [plantId, "plant-b"];
  const dashboard = vi.fn(async ({ plant }: { plant: string }) => ({
    trips: plant === "all" ? 3 : 1,
    top_overdue: [],
    alerts: [],
  }));
  const cashbook = vi.fn(async ({ plant }: { plant: string }) => ({
    cash_in_hand_paise: plant === plantId ? 100 : 50,
  }));
  owner.api = {
    ...owner.api,
    dashboard,
    cashbook,
    attention: vi.fn(async () => ({
      items: [
        { plant_id: plantId, entity: "trips", entity_id: "a" },
        { plant_id: "plant-b", entity: "trips", entity_id: "b" },
        { plant_id: null, entity: "devices", entity_id: "c" },
      ],
    })),
    members: vi.fn(async () => ({
      members: [
        { id: "op-a", role: "operator", active: true, plant_ids: [plantId] },
        { id: "op-b", role: "operator", active: true, plant_ids: ["plant-b"] },
        { id: "gone", role: "operator", active: false, plant_ids: [plantId] },
      ],
    })),
  } as never;
  const one = await ownerDashboard(owner, plantId, () => true);
  expect(dashboard).toHaveBeenLastCalledWith(expect.objectContaining({ plant: plantId }));
  expect(one.cash?.cash_in_hand_paise).toBe(100);
  expect(one.items.map((i) => i.entity_id)).toEqual(["a", "c"]);
  // choosing another plant reloads with that plant's data
  const other = await ownerDashboard(owner, "plant-b", () => true);
  expect(dashboard).toHaveBeenLastCalledWith(expect.objectContaining({ plant: "plant-b" }));
  expect(other.items.map((i) => i.entity_id)).toEqual(["b", "c"]);
  // Operator passwords moved to Settings: active operators on any of the owner's plants, owners only.
  owner.me.membership.plantIds = [plantId];
  expect((await plantOperators(owner, () => true)).map((o) => o.id)).toEqual(["op-a"]);
  await expect(plantOperators(owner, () => false)).rejects.toThrow("cabin.forbidden");
  owner.me.membership.plantIds = [plantId, "plant-b"];
  const all = await ownerDashboard(owner, "all", () => true);
  expect(all.cash?.cash_in_hand_paise).toBe(150);
  expect(all.items).toHaveLength(3);
  expect(ownerSections(all)).toEqual({ overdue: false, attention: true });
  // refusals: a plant outside the login, a locked PIN, Hide Money, an operator
  await expect(ownerDashboard(owner, "plant-z", () => true)).rejects.toThrow("cabin.forbidden");
  await expect(ownerDashboard(owner, plantId, () => false)).rejects.toThrow("cabin.forbidden");
  await expect(ownerDashboard(session("owner", true), plantId, () => true)).rejects.toThrow(
    "cabin.forbidden",
  );
  await expect(ownerDashboard(session("operator"), plantId, () => true)).rejects.toThrow("cabin.forbidden");
  // locked while the request was out: the data is not shown
  let open = true;
  dashboard.mockImplementationOnce(async () => {
    open = false;
    return { trips: 0, top_overdue: [], alerts: [] };
  });
  await expect(ownerDashboard(owner, plantId, () => open)).rejects.toThrow("cabin.forbidden");
});

it("customer PDF refuses a bad date range before asking the server", async () => {
  const owner = session("owner");
  owner.me.membership.permissions = { exports: true } as never;
  const requestStatement = vi.fn();
  owner.api = { ...owner.api, requestStatement } as never;
  const pdf = (from: string, to: string) =>
    customerPdf(
      owner,
      "cust",
      from,
      to,
      "statement",
      () => true,
      async () => undefined,
    );
  await expect(pdf("2026-12-06", "2026-12-05")).rejects.toThrow("cabin.dateOrder");
  await expect(pdf("2026-02-30", "2026-03-05")).rejects.toThrow("cabin.dateInvalid");
  await expect(pdf("", "2026-03-05")).rejects.toThrow("cabin.dateInvalid");
  expect(requestStatement).not.toHaveBeenCalled();
});

it("a Cash expense typed as Diesel opens the Diesel Log with its amount and method, and saves there", () => {
  const sess = session("operator");
  const prefill = dieselPrefill("1250.50", "upi");
  const id = saveFuel(sess, plantId, { target: "truck", reg: "MH12DP0001", litres: "12", ...prefill }, now);
  expect(operations().find((o) => o.entity === "fuel_entries")).toMatchObject({
    body: { amount_paise: 125_050, pay_method: "upi" },
  });
  expect(id).toEqual(expect.any(String));
  // a bank or cheque expense keeps its amount and falls back to the Diesel Log's default (cash)
  db().run("DELETE FROM outbox");
  saveFuel(
    sess,
    plantId,
    { target: "truck", reg: "MH12DP0001", litres: "12", ...dieselPrefill("90", "bank") },
    now,
  );
  expect(operations().at(-1)).toMatchObject({ body: { amount_paise: 9_000, pay_method: "cash" } });
  // nothing typed: still no amount posts
  expect(() =>
    saveFuel(
      sess,
      plantId,
      { target: "truck", reg: "MH12DP0001", litres: "", ...dieselPrefill("", "cash") },
      now,
    ),
  ).toThrow("cabin.positiveAmount");
});

it("keeps inclusive trip history scoped to one plant across a month boundary", () => {
  for (const [id, businessDate] of Object.entries({
    old: "2026-11-28",
    first: "2026-11-29",
    yesterday: "2026-12-04",
    today: "2026-12-05",
    future: "2026-12-06",
    other: "2026-12-05",
    removed: "2026-12-03",
  })) {
    db().replace("trips", {
      id,
      businessDate,
      plantId: id === "other" ? "other" : plantId,
      status: "entered",
      deviceAt: `${businessDate}T08:00:00Z`,
      deletedAt: id === "removed" ? now.toISOString() : null,
    });
  }
  expect(tripsInRange(db(), plantId, "2026-11-29", "2026-12-05").map((e) => e.id)).toEqual([
    "today",
    "yesterday",
    "first",
  ]);
  expect(tripsInRange(db(), plantId, "2026-12-04", "2026-12-04").map((e) => e.id)).toEqual(["yesterday"]);
  expect(todayTrips(db(), plantId, now).map((e) => e.id)).toEqual(["today"]);
});
it("combines search and filters, excludes cancelled sales, and hides payment choices", () => {
  for (const status of ["entered", "cancelled"])
    db().replace("trips", {
      id: status,
      plantId,
      businessDate: "2026-12-05",
      deviceAt: now.toISOString(),
      status,
      partyId: "abc",
      partyName: "Test Stone",
      vehicleReg: "MH 12 AB 1234",
      challanNo: `${status}-42`,
      payMode: "upi",
      totalPaise: 170045,
    });
  db().replace("trip_items", {
    id: "line",
    tripId: "entered",
    materialName: "Sand",
    qtyMilli: 1250,
    unit: "brass",
  });
  for (const tripId of ["entered", "cancelled"]) {
    for (const unit of ["ton", "cft"]) {
      db().replace("trip_items", {
        id: `${tripId}-${unit}`,
        tripId,
        materialName: "Stone",
        qtyMilli: unit === "ton" ? 3500 : 750,
        unit,
      });
    }
  }
  const entries = todayTrips(db(), plantId, now);
  const list = (query: string, filters: Record<string, string> = {}, money = true) =>
    tripList(entries, query, filters, false, money, (k) => k);
  expect(list("").totals).toEqual({ brass: 1250, ton: 3500, cft: 750, sales: 170045, complete: true });
  expect(
    list("mh12ab", {
      material: "Sand",
      customer: "abc",
      payment: "upi",
      status: "challan.savedTitle",
    }).entries.map((e) => e.id),
  ).toEqual(["entered"]);
  expect(list("Stone", { payment: "cash" }).entries).toHaveLength(0);
  expect(list("ENTERED-42").entries).toHaveLength(1);
  // Dashes and spaces are ignored on both sides, so a challan typed without its dashes still matches.
  expect(list("entered42").entries).toHaveLength(1);
  expect(list("ente red 4-2").entries).toHaveLength(1);
  expect(list("", {}, false).options.payment).toBeUndefined();
});
it("shows a saved trip without a printer and preserves cancellations and returns", () => {
  expect(tripStatus("entered", false)).toEqual({ key: "challan.savedTitle", tone: "success" });
  expect(tripStatus("entered", true).key).toBe("cabin.notPrinted");
  expect(tripStatus("printed", true).key).toBe("cabin.printed");
  expect(tripStatus("cancelled", false).key).toBe("cabin.cancelledTrip");
  expect(tripStatus("rejected", false).key).toBe("cabin.loadReturned");
});
it("only requests customer balances for permitted money viewers", () => {
  expect(canReadBalances(session("owner").me.membership)).toBe(true);
  expect(canReadBalances(session("owner", true).me.membership)).toBe(false);
  expect(canReadBalances(session("operator").me.membership)).toBe(false);
});
it("keeps credits separate from payment debits and shows all statement postings", () => {
  const postings = [
    { source_type: "trip", credit_paise: 0 },
    { source_type: "payment", credit_paise: 10 },
    { source_type: "payment", credit_paise: 0 },
    { source_type: "opening", credit_paise: 20 },
  ];
  const tab = (key: string) => postings.filter((r) => matchesLedgerTab(key, r));
  expect(tab("Statement")).toEqual(postings);
  expect(tab("nav.trips")).toEqual(postings.slice(0, 1));
  expect(tab("web.entity.payments")).toEqual(postings.slice(1, 3));
  expect(tab("cabin.credits")).toEqual([postings[1], postings[3]]);
});

it("separates payments, daily expenses and handovers across sync and IST midnight", () => {
  const owner = session("owner");
  const day = "2026-12-05";
  const log = (kind: Parameters<typeof cashLog>[2]) => cashLog(owner, plantId, kind, day, day);
  db().replace("parties", { id: "buyer", name: "Patil" });
  const { id } = saveCash(
    owner,
    plantId,
    { kind: "in", party: "buyer", method: "upi", amount: "17.15" },
    now,
  );
  saveCash(owner, plantId, { kind: "out", party: "buyer", method: "cash", amount: "5" }, now);
  saveCash(owner, plantId, { kind: "expense", category: "Tea", method: "cash", amount: "3" }, now);
  saveCash(
    owner,
    plantId,
    { kind: "expense", category: "Tomorrow", method: "cash", amount: "9" },
    new Date("2026-12-05T18:30:00Z"),
  );
  saveCash(owner, plantId, { kind: "handover", recipient: "receiver", amount: "12", note: "Office" }, now);
  expect(log("in")).toMatchObject([{ name: "Patil", method: "upi", amount: 1715 }]);
  expect(log("out")).toMatchObject([{ amount: 500 }]);
  expect(log("expense")).toMatchObject([{ name: "Tea", amount: 300 }]);
  expect(log("handover")).toMatchObject([{ name: "Receiver", amount: 1200 }]);
  db().replace("payments", {
    id,
    plantId,
    partyId: "buyer",
    direction: "in",
    method: "upi",
    amountPaise: 1715,
    businessDate: day,
  });
  expect(log("in")).toHaveLength(1);
  db().run("UPDATE payments SET deleted_at=? WHERE id=?", now.toISOString(), id);
  expect(log("in")).toEqual([]);
  expect(cashKinds(session(), plantId)).not.toContain("out");
  expect(cashLog(session(), plantId, "out", day, day)).toEqual([]);
  expect(cashLog(session("operator", true), plantId, "expense", day, day)).toEqual([]);
  expect(() => cashLog(owner, "other", "expense", day, day)).toThrow("cabin.forbidden");
});

describe("trip edit and Move to Bin on the phone", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    db().replace("trips", {
      id: tripId,
      plantId,
      status: "printed",
      businessDate: "2026-12-05",
      version: 3,
      vehicleReg: "MH12AB1234",
      partyId: "c1",
      partyName: "Buyer",
      payMode: "credit",
      createdBy: "another-phone",
      challanNo: "P1N--001-000009",
      deviceAt: now.toISOString(),
    });
    db().replace("trip_items", {
      id: "line",
      tripId,
      materialId: "stone",
      qtyMilli: 1000,
      unit: "brass",
      materialName: "Stone",
    });
  });
  afterEach(() => vi.useRealTimers());

  it("lets an operator fully edit a trip another phone entered, with a reason", () => {
    const row = readLocalRow(db(), "trips", tripId)!;
    expect(canEndTrip(session(), row, now)).toBe(true);
    expect(() =>
      editCabinTrip(session(), tripId, {
        lines: [{ id: "line", materialId: "stone", quantity: "2" }],
        reason: { code: "other" },
      }),
    ).toThrow("tripChange.pickReason");
    editCabinTrip(session(), tripId, {
      vehicleReg: "mh 12 zz 9999",
      party: { id: "c2", name: "Other buyer" },
      lines: [
        { id: "line", materialId: "dust", quantity: "2" },
        { materialId: "stone", quantity: "0.5" },
      ],
      payMode: "partial",
      gate: "500",
      reason: { code: "wrong_party", note: "typed wrong" },
    });
    expect(operations()).toEqual([
      {
        entity: "trips",
        body: {
          cabin_edit: {
            items: [
              { id: "line", material_id: "dust", qty_milli: 2000 },
              { material_id: "stone", qty_milli: 500 },
            ],
            vehicle_id: null,
            vehicle_reg: "MH12ZZ9999",
            party_id: "c2",
            site_id: null,
            pay_mode: "partial",
            gate_payment: { amount_paise: 50000 },
            reason: { code: "wrong_party", note: "typed wrong" },
          },
        },
      },
    ]);
    expect(readLocalRow(db(), "trips", tripId)).toMatchObject({
      partyName: "Other buyer",
      payMode: "partial",
    });
    // One edit waits at a time.
    expect(() =>
      editCabinTrip(session(), tripId, {
        lines: [{ id: "line", materialId: "stone", quantity: "1" }],
        reason: { code: "wrong_quantity" },
      }),
    ).toThrow("cabin.cannotChange");
  });

  it("edits a customer's-own-truck trip without a plate, and never blanks a saved plate", () => {
    const lines = [{ id: "line", materialId: "stone", quantity: "1.5" }];
    expect(() =>
      editCabinTrip(session(), tripId, { vehicleReg: " ", lines, reason: { code: "wrong_quantity" } }),
    ).toThrow("trip.needVehicle");
    expect(() =>
      editCabinTrip(session(), tripId, {
        lines: [{ materialId: "", quantity: "1" }],
        reason: { code: "wrong_material" },
      }),
    ).toThrow("trip.pickMaterial");
    expect(() =>
      editCabinTrip(session(), tripId, {
        lines,
        payMode: "partial",
        reason: { code: "payment_mode_change" },
      }),
    ).toThrow("cabin.positiveAmount");
    db().replace("trips", { ...readLocalRow(db(), "trips", tripId)!, vehicleId: null, vehicleReg: null });
    editCabinTrip(session(), tripId, { vehicleReg: "", lines, reason: { code: "wrong_quantity" } });
    expect(operations()).toEqual([
      {
        entity: "trips",
        body: {
          cabin_edit: {
            items: [{ id: "line", material_id: "stone", qty_milli: 1500 }],
            reason: { code: "wrong_quantity" },
          },
        },
      },
    ]);
  });

  it("refuses trips outside the history window, invoiced trips and accountants", () => {
    const row = readLocalRow(db(), "trips", tripId)!;
    expect(canEndTrip(session(), row, new Date("2026-12-09T08:00:00Z"))).toBe(false);
    expect(canBinTrip(session(), row, new Date("2026-12-09T08:00:00Z"))).toBe(false);
    expect(canEndTrip(session(), { ...row, invoiceId: "inv" }, now)).toBe(false);
    expect(canBinTrip(session(), { ...row, invoiceId: "inv" }, now)).toBe(false);
    expect(canBinTrip(session("accountant"), row, now)).toBe(false);
    expect(canEndTrip(session("accountant"), row, now)).toBe(false);
    // Cancelled trips cannot be edited but can still go to the Bin.
    expect(canEndTrip(session(), { ...row, status: "cancelled" }, now)).toBe(false);
    expect(canBinTrip(session(), { ...row, status: "cancelled" }, now)).toBe(true);
  });

  it("moves a trip to the Bin with a reason (Hide Money too) and drops it from today's list", () => {
    expect(() => binCabinTrip(session(), tripId, { code: "" })).toThrow("tripChange.pickReason");
    expect(todayTrips(db(), plantId, now)).toHaveLength(1);
    binCabinTrip(session("operator", true), tripId, { code: "duplicate_entry" });
    expect(
      db().all<{ action: string; payload: string; base_version: number }>(
        "SELECT action, payload, base_version FROM outbox",
      ),
    ).toEqual([
      { action: "delete", payload: JSON.stringify({ reason: { code: "duplicate_entry" } }), base_version: 3 },
    ]);
    expect(todayTrips(db(), plantId, now)).toHaveLength(0);
  });
});

describe("cash and diesel entries opened from their lists", () => {
  const day = "2026-12-05";
  it("sends a cash entry to the Bin for an owner, never gate cash, and drops it from the list at once", () => {
    const owner = session("owner");
    db().replace("parties", { id: "buyer", name: "Patil" });
    const base = {
      plantId,
      partyId: "buyer",
      direction: "in",
      method: "cash",
      businessDate: day,
      version: 2,
    };
    db().replace("payments", { ...base, id: "pay", amountPaise: 500 });
    db().replace("payments", { ...base, id: "gate", amountPaise: 900, tripId: "t1" });
    expect(canRemoveCash(owner, "in", "pay", now)).toBe(true);
    expect(canRemoveCash(owner, "in", "gate", now)).toBe(false);
    expect(canRemoveCash(session(), "in", "pay", now)).toBe(false);
    expect(canRemoveCash(owner, "in", "pay", new Date("2026-12-09T08:00:00Z"))).toBe(false);
    removeCash(owner, "in", "pay", now);
    expect(
      db().all<{ entity: string; action: string; base_version: number }>(
        "SELECT entity, action, base_version FROM outbox",
      ),
    ).toEqual([{ entity: "payments", action: "delete", base_version: 2 }]);
    expect(cashLog(owner, plantId, "in", day, day).map((r) => r.id)).toEqual(["gate"]);
    expect(() => removeCash(owner, "in", "gate", now)).toThrow("cabin.cannotChange");
  });

  it("cancels a diesel entry with a reason, resending the whole entry, for its typist only", () => {
    const entry = {
      id: "fuel",
      plantId,
      businessDate: day,
      deviceAt: now.toISOString(),
      version: 1,
      createdBy: "driver",
      vehicleId: "v-1",
      litresMilli: 20000,
      amountPaise: 180000,
      payMethod: "credit",
      supplierId: "pump",
      pumpSlipNo: "77",
      meterChanged: false,
      status: "active",
    };
    db().replace("fuel_entries", entry);
    db().replace("fuel_entries", { ...entry, id: "other", createdBy: "someone" });
    expect(canCancelFuel(session(), "fuel", now)).toBe(true);
    expect(canCancelFuel(session(), "other", now)).toBe(false);
    expect(canCancelFuel(session("owner"), "other", now)).toBe(true);
    expect(canCancelFuel(session("operator", true), "fuel", now)).toBe(false);
    expect(() => cancelFuel(session(), "fuel", " ", now)).toThrow("cabin.reason");
    cancelFuel(session(), "fuel", "  wrong truck ", now);
    expect(operations()).toEqual([
      {
        entity: "fuel_entries",
        body: expect.objectContaining({
          vehicle_id: "v-1",
          litres_milli: 20000,
          amount_paise: 180000,
          pay_method: "credit",
          supplier_id: "pump",
          pump_slip_no: "77",
          status: "cancelled",
          cancelled_reason: "wrong truck",
        }),
      },
    ]);
    expect(readLocalRow(db(), "fuel_entries", "fuel")?.status).toBe("cancelled");
    expect(canCancelFuel(session(), "fuel", now)).toBe(false);
  });
});
