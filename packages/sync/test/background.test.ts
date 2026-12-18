import { type ApiClient, ApiError, type RequestOptions, type UploadRequest } from "@crusherdesk/api-client";
import { gunzipSync, strFromU8 } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../local-db/test/sqlite.ts";
import {
  type PhotoFiles,
  pushBatch,
  queuePhoto,
  recordDiagnostics,
  stageOperation,
  storageGuard,
  uploadDiagnostics,
  uploadPhotos,
} from "../src/index.ts";

let mem: ReturnType<typeof openMemory>;
beforeEach(() => {
  mem = openMemory();
});
afterEach(() => mem.raw.close());

const owner: Pick<UploadRequest, "owner_type" | "owner_id" | "plant_id" | "kind"> = {
  owner_type: "trip",
  owner_id: "trip",
  plant_id: "plant",
  kind: "loaded",
};
function photoFiles() {
  const photo = {
    localPath: "photos/sample.jpg",
    bytes: 4,
    width: 1280,
    height: 720,
    mime: "image/jpeg" as const,
  };
  return {
    compress: vi.fn<PhotoFiles["compress"]>().mockResolvedValue(photo),
    read: vi.fn<PhotoFiles["read"]>().mockResolvedValue(new ArrayBuffer(4)),
    remove: vi.fn<PhotoFiles["remove"]>().mockResolvedValue(undefined),
  };
}
function photoApi() {
  return {
    upload: vi.fn<ApiClient["upload"]>(async (req) => ({
      id: req.id!,
      upload_url: "/v1/files/signed?token=token",
      expires_in_s: 300,
      max_bytes: 2097152,
    })),
    putFile: vi.fn<ApiClient["putFile"]>(async () => ({ id: "photo", bytes: 4 })),
    confirmUpload: vi.fn<ApiClient["confirmUpload"]>(async () => ({
      id: "photo",
      bytes: 4,
      status: "uploaded",
    })),
  };
}

it("QA 24 warns at 85% and blocks only photos at 95%", async () => {
  expect(storageGuard({ usedBytes: 84, totalBytes: 100 })).toEqual({ warn: false, photosAllowed: true });
  expect(storageGuard({ usedBytes: 85, totalBytes: 100 })).toEqual({ warn: true, photosAllowed: true });
  expect(() => storageGuard({ usedBytes: 1, totalBytes: 0 })).toThrow("Invalid");
  const files = photoFiles();
  await expect(
    queuePhoto(mem.db, files, { usedBytes: 95, totalBytes: 100 }, "source", owner),
  ).resolves.toMatchObject({
    warn: true,
    photosAllowed: false,
    id: null,
  });
  expect(files.compress).not.toHaveBeenCalled();
  stageOperation(mem.db, { entity: "trips", entityId: "trip", action: "upsert" });
  expect(mem.db.all("SELECT entity_id FROM outbox")).toEqual([{ entity_id: "trip" }]);
  await queuePhoto(mem.db, files, { usedBytes: 90, totalBytes: 100 }, "source", owner, { id: "photo" });
  expect(files.compress).toHaveBeenCalledWith("source", {
    maxBytes: 307200,
    maxEdge: 1280,
    mime: "image/jpeg",
  });
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([{ id: "photo" }]);
});

it("disposes of a failed photo migration before it enters the queue", async () => {
  const files = photoFiles();
  files.compress.mockResolvedValue({
    localPath: "oversize.jpg",
    bytes: 307201,
    width: 2000,
    height: 10,
    mime: "image/jpeg",
  });
  await expect(
    queuePhoto(mem.db, files, { usedBytes: 0, totalBytes: 100 }, "source", owner, { id: "photo" }),
  ).rejects.toThrow("JPEG constraints");
  expect(files.remove).toHaveBeenCalledWith("photo", "oversize.jpg");
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([]);
});

it("uploads over a signed URL with a stable ID and tracks cached files for purge", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "photo",
    now: 0,
    traceId: "trace",
  });
  api.putFile.mockRejectedValueOnce(new Error("offline"));
  expect(await uploadPhotos(mem.db, api, files, 0)).toMatchObject([{ id: "photo" }]);
  expect(mem.db.one("SELECT attempts, next_attempt_at FROM photo_queue")).toEqual({
    attempts: 1,
    next_attempt_at: 5000,
  });
  expect(await uploadPhotos(mem.db, api, files, 4999)).toEqual([]);
  expect(await uploadPhotos(mem.db, api, files, 5000)).toEqual([]);
  const opts: RequestOptions = { traceId: "trace" };
  expect(api.upload).toHaveBeenNthCalledWith(
    2,
    { ...owner, id: "photo", bytes: 4, mime: "image/jpeg" },
    opts,
  );
  expect(api.putFile).toHaveBeenLastCalledWith(
    "/v1/files/signed?token=token",
    expect.any(ArrayBuffer),
    "image/jpeg",
    opts,
  );
  expect(api.confirmUpload).toHaveBeenCalledExactlyOnceWith("photo", opts);
  expect(mem.db.all("SELECT * FROM photo_queue")).toEqual([]);
  expect(mem.db.one("SELECT * FROM cached_files")).toEqual({
    attachment_id: "photo",
    local_path: "photos/sample.jpg",
  });
});

it("gives up a photo that can never upload, so the entry it holds back still syncs", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, { id: "gone", now: 0 });
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "refused",
    now: 0,
  });
  files.read.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "ENOENT" }));
  api.upload.mockRejectedValueOnce(new ApiError(422, "validation", "errors.validation", {}, "trace", null));
  const failures = await uploadPhotos(mem.db, api, files, 0);
  expect(failures.map((f) => [f.id, f.gaveUp])).toEqual([
    ["gone", true],
    ["refused", true],
  ]);
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([]);
});

it("keeps retrying a photo while the server is down", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "photo",
    now: 0,
  });
  api.upload.mockRejectedValueOnce(new ApiError(503, "http_error", "errors.http_error", {}, "trace", null));
  const [failure] = await uploadPhotos(mem.db, api, files, 0);
  expect(failure?.gaveUp).toBeUndefined();
  expect(mem.db.one("SELECT attempts FROM photo_queue")).toEqual({ attempts: 1 });
});

it("recovers a completed upload after losing the confirmation reply", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "photo",
    now: 0,
  });
  api.upload.mockRejectedValueOnce(
    new ApiError(409, "duplicate_key", "errors.duplicate_key", {}, "trace", null),
  );
  expect(await uploadPhotos(mem.db, api, files, 0)).toEqual([]);
  expect(api.putFile).not.toHaveBeenCalled();
  expect(api.confirmUpload).toHaveBeenCalledOnce();
});

it("prunes diagnostic storage to 14 days and 20 MB", () => {
  const now = Date.parse("2026-12-05T14:00:00Z");
  const day = 24 * 60 * 60 * 1000;
  recordDiagnostics(mem.db, [{ evt: "sync.push", lvl: "warn" }], now - 15 * day);
  mem.db.run(
    "INSERT INTO diag_events (captured_at, body, bytes) VALUES (?, '{}', ?)",
    now - day,
    20 * 1024 * 1024,
  );
  recordDiagnostics(mem.db, [{ evt: "sync.pull", lvl: "info" }], now);
  expect(mem.db.all("SELECT device_seq, captured_at FROM diag_events")).toEqual([
    { device_seq: 3, captured_at: now },
  ]);
  expect(() => recordDiagnostics(mem.db, [{ evt: "unknown" as never, lvl: "info" }], now)).toThrow(
    "Unknown diagnostic",
  );
});

it("uploads strictly increasing, scrubbed gzip NDJSON within the IST daily limit", async () => {
  const now = Date.parse("2026-12-05T19:00:00Z");
  const stamps = [now, now - 500, now + 500];
  for (let i = 0; i < stamps.length; i++)
    recordDiagnostics(
      mem.db,
      [{ evt: "sync.push", lvl: "warn", data: { ops: i + 1, user_note: "not logged" } }],
      stamps[i],
    );
  const send = vi.fn<ApiClient["diagnostics"]>(async (packed) => {
    expect(packed).toBeInstanceOf(ArrayBuffer);
    const plain = strFromU8(gunzipSync(new Uint8Array(packed as ArrayBuffer)))
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    expect(plain.map((row) => row.device_seq)).toEqual([1, 2, 3]);
    expect(plain.map((row) => row.data)).toEqual([{ ops: 1 }, { ops: 2 }, { ops: 3 }]);
    return {
      accepted: 3,
      last_seq: 3,
      dropped_keys: 0,
      dropped: { invalid: 0, unknown_event: 0, duplicate: 0, tombstoned: 0, budget: 0 },
    };
  });
  expect(await uploadDiagnostics(mem.db, { diagnostics: send }, now)).toBe(3);
  expect(Number(mem.db.state("diag_bytes:2026-12-06"))).toBeGreaterThan(0);
  expect(mem.db.all("SELECT * FROM diag_events")).toEqual([]);
  mem.db.setState("diag_bytes:2026-12-06", String(1024 * 1024));
  recordDiagnostics(mem.db, [{ evt: "sync.push", lvl: "warn" }], now);
  expect(await uploadDiagnostics(mem.db, { diagnostics: send }, now)).toBe(0);
  expect(send).toHaveBeenCalledTimes(1);
  expect(mem.db.all("SELECT * FROM diag_events")).toHaveLength(1);
});

const enoent = () => Object.assign(new Error("File does not exist"), { code: "ENOENT" });
function pushApi() {
  return {
    push: vi.fn<ApiClient["push"]>(async (ops) => ({
      results: ops.map((op) => ({ op_id: op.op_id, status: "applied" as const })),
    })),
  };
}

it("a mandatory photo given up marks every waiting entry photo_skipped in one step, then they sync", async () => {
  const files = photoFiles();
  const api = photoApi();
  const queue = (id: string, o = owner) =>
    queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", o, { id, now: 0 });
  await queue("slip");
  await queue("gate", { ...owner, owner_type: "payment", owner_id: "pay" });
  await queue("fuel", { ...owner, owner_type: "fuel", owner_id: "fuel" });
  // Rows as an older build queued them: plain JSON payloads with proof_ids.
  stageOperation(mem.db, {
    entity: "trips",
    entityId: "trip",
    action: "upsert",
    payload: { plant_id: "plant", proof_ids: ["slip"] },
  });
  stageOperation(mem.db, {
    entity: "payments",
    entityId: "pay",
    action: "upsert",
    payload: { trip_id: "trip", proof_ids: ["slip", "gate"] },
  });
  stageOperation(mem.db, {
    entity: "fuel_entries",
    entityId: "fuel",
    action: "upsert",
    payload: { proof_ids: ["fuel"] },
  });
  const push = pushApi();
  expect(await pushBatch(mem.db, push)).toBe(0); // all held behind their photos

  files.read.mockRejectedValueOnce(enoent()); // slip: lost from the phone
  api.upload
    .mockImplementationOnce(async (req) => ({ id: req.id!, upload_url: "u", expires_in_s: 1, max_bytes: 9 }))
    .mockRejectedValueOnce(new ApiError(422, "validation", "errors.validation", {}, "t", null)) // gate
    .mockRejectedValueOnce(new ApiError(413, "validation", "errors.validation", {}, "t", null)); // fuel
  const failures = await uploadPhotos(mem.db, api, files, 0);
  expect(failures.every((f) => f.gaveUp)).toBe(true);
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([]);
  const payloads = mem.db
    .all<{ entity: string; payload: string }>("SELECT entity, payload FROM outbox ORDER BY sequence")
    .map((r) => [r.entity, JSON.parse(r.payload)]);
  expect(payloads).toEqual([
    ["trips", { plant_id: "plant", photo_skipped: true }],
    ["payments", { trip_id: "trip", photo_skipped: true }],
    ["fuel_entries", { photo_skipped: true }],
  ]);
  expect(await pushBatch(mem.db, push)).toBe(3);
  expect(push.push.mock.calls[0]![0].every((op) => op.payload?.photo_skipped === true)).toBe(true);
  expect(files.remove).toHaveBeenCalledTimes(3);
});

it("keeps the other photo on an entry when only one of its photos is given up, and fixes turned-down rows", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, { id: "slip", now: 0 });
  stageOperation(mem.db, {
    entity: "payments",
    entityId: "pay",
    action: "upsert",
    payload: { proof_ids: ["slip", "kept"] },
  });
  mem.db.run(
    `INSERT INTO rejected_ops (op_id, entity, entity_id, action, payload, trace_id, created_at, code, rejected_at)
     VALUES ('old', 'trips', 'trip', 'upsert', '{"proof_ids":["slip"]}', 't', 0, 'validation', 0)`,
  );
  files.read.mockRejectedValueOnce(enoent());
  await uploadPhotos(mem.db, api, files, 0);
  expect(JSON.parse(mem.db.one<{ payload: string }>("SELECT payload FROM outbox")!.payload)).toEqual({
    proof_ids: ["kept"],
    photo_skipped: true,
  });
  expect(JSON.parse(mem.db.one<{ payload: string }>("SELECT payload FROM rejected_ops")!.payload)).toEqual({
    photo_skipped: true,
  });
});

it("an optional photo that fails never holds its entry back", async () => {
  const files = photoFiles();
  const api = photoApi();
  // An optional slip scan is filed as media (OCR), not as proof: the trip carries no proof_ids.
  await queuePhoto(
    mem.db,
    files,
    { usedBytes: 1, totalBytes: 100 },
    "source",
    { ...owner, kind: "ocr" },
    {
      id: "ocr",
      now: 0,
    },
  );
  stageOperation(mem.db, { entity: "trips", entityId: "trip", action: "upsert", payload: { plant_id: "p" } });
  api.upload.mockRejectedValue(new ApiError(503, "http_error", "errors.http_error", {}, "t", null));
  await uploadPhotos(mem.db, api, files, 0);
  const push = pushApi();
  expect(await pushBatch(mem.db, push)).toBe(1);
  expect(push.push.mock.calls[0]![0][0]!.payload).toEqual({ plant_id: "p" });
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([{ id: "ocr" }]); // still retried later
});

it("retries a transient read error and uploads the same photo next time", async () => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "photo",
    now: 0,
  });
  stageOperation(mem.db, {
    entity: "trips",
    entityId: "trip",
    action: "upsert",
    payload: { proof_ids: ["photo"] },
  });
  files.read.mockRejectedValueOnce(Object.assign(new Error("permission denied"), { code: "EACCES" }));
  const [failure] = await uploadPhotos(mem.db, api, files, 0);
  expect(failure?.gaveUp).toBeUndefined();
  expect(files.remove).not.toHaveBeenCalled();
  expect(mem.db.one("SELECT attempts, next_attempt_at FROM photo_queue")).toEqual({
    attempts: 1,
    next_attempt_at: 5000,
  });
  expect(await uploadPhotos(mem.db, api, files, 5000)).toEqual([]);
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([]);
  expect(JSON.parse(mem.db.one<{ payload: string }>("SELECT payload FROM outbox")!.payload)).toEqual({
    proof_ids: ["photo"],
  });
});

it.each([401, 403, 408, 410, 429, 500, 502])("keeps a valid photo queued on HTTP %i", async (status) => {
  const files = photoFiles();
  const api = photoApi();
  await queuePhoto(mem.db, files, { usedBytes: 1, totalBytes: 100 }, "source", owner, {
    id: "photo",
    now: 0,
  });
  api.putFile.mockRejectedValueOnce(new ApiError(status, "http_error", "errors.http_error", {}, "t", null));
  const [failure] = await uploadPhotos(mem.db, api, files, 0);
  expect(failure?.gaveUp).toBeUndefined();
  expect(files.remove).not.toHaveBeenCalled();
  expect(mem.db.all("SELECT id FROM photo_queue")).toEqual([{ id: "photo" }]);
});
