import { type ApiClient, ApiError, type RequestOptions, type UploadRequest } from "@crusherdesk/api-client";
import { gunzipSync, strFromU8 } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../local-db/test/sqlite.ts";
import {
  type PhotoFiles,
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
  files.read.mockRejectedValueOnce(new Error("file not found"));
  api.upload.mockRejectedValueOnce(new ApiError(403, "forbidden", "errors.forbidden", {}, "trace", null));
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
