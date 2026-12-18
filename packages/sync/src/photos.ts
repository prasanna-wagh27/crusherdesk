import { type ApiClient, ApiError, type UploadRequest } from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { newId } from "@crusherdesk/shared";

const MAX_PHOTO_BYTES = 300 * 1024;
const MAX_LONG_EDGE = 1280;
export interface StorageCapacity {
  usedBytes: number;
  totalBytes: number;
}

export function storageGuard({ usedBytes, totalBytes }: StorageCapacity) {
  if (!Number.isFinite(usedBytes) || !Number.isFinite(totalBytes) || usedBytes < 0 || totalBytes <= 0)
    throw new RangeError("Invalid device storage capacity");
  const ratio = usedBytes / totalBytes;
  return { warn: ratio >= 0.85, photosAllowed: ratio < 0.95 };
}

export interface PreparedPhoto {
  localPath: string;
  bytes: number;
  width: number;
  height: number;
  mime: "image/jpeg";
}

/** The platform compressor implements the actual codec and owns its temporary files. */
export interface PhotoFiles {
  compress(
    source: string,
    constraints: { maxBytes: number; maxEdge: number; mime: "image/jpeg" },
  ): Promise<PreparedPhoto>;
  read(path: string): Promise<ArrayBuffer>;
  remove(attachmentId: string, localPath: string | null): Promise<void>;
}
type Owner = Pick<UploadRequest, "owner_type" | "owner_id" | "plant_id" | "kind">;

export async function queuePhoto(
  db: LocalDatabase,
  files: PhotoFiles,
  capacity: StorageCapacity,
  source: string,
  owner: Owner,
  options: { id?: string; traceId?: string; now?: number } = {},
) {
  const guard = storageGuard(capacity);
  if (!guard.photosAllowed) return { ...guard, id: null };
  const id = options.id ?? newId();
  const photo = await files.compress(source, {
    maxBytes: MAX_PHOTO_BYTES,
    maxEdge: MAX_LONG_EDGE,
    mime: "image/jpeg",
  });
  try {
    if (
      !photo.localPath ||
      photo.mime !== "image/jpeg" ||
      ![photo.bytes, photo.width, photo.height].every(Number.isSafeInteger) ||
      photo.bytes < 1 ||
      photo.bytes > MAX_PHOTO_BYTES ||
      Math.min(photo.width, photo.height) < 1 ||
      Math.max(photo.width, photo.height) > MAX_LONG_EDGE
    )
      throw new Error("Photo compressor did not satisfy JPEG constraints");
    db.run(
      `INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      owner.owner_type,
      owner.owner_id,
      owner.plant_id,
      owner.kind,
      photo.localPath,
      photo.bytes,
      options.now ?? Date.now(),
      options.traceId ?? newId(),
    );
  } catch (error) {
    await files.remove(id, photo.localPath);
    throw error;
  }
  return { ...guard, id };
}

interface Queued extends Owner {
  id: string;
  local_path: string;
  bytes: number;
  attempts: number;
  trace_id: string;
}

type UploadApi = Pick<ApiClient, "upload" | "putFile" | "confirmUpload">;

/**
 * Failures that repeat forever: the server refused the photo (a 4xx other than sign-in, permission,
 * timeout, an expired upload URL and rate limits). Everything else, including any network error,
 * 5xx and storage hiccup, is retried with backoff.
 */
const refused = (error: unknown) =>
  error instanceof ApiError &&
  error.status >= 400 &&
  error.status < 500 &&
  ![401, 403, 408, 410, 429].includes(error.status);

/** Only a file that is confirmed gone is lost; a busy or locked file system can be read later. */
const missingFile = (error: unknown) => {
  const e = error as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === "ENOENT" ||
    (typeof e?.message === "string" && /ENOENT|no such file|does not exist/i.test(e.message))
  );
};

/**
 * Gives a photo up for good in one transaction: every queued or turned-down entry that waited for it
 * drops the photo from `proof_ids` and carries `photo_skipped`, so the server flags a required photo
 * instead of rejecting with `photo_required` (it ignores the flag where the photo is optional). Rows
 * queued by older builds are plain JSON and are rewritten the same way.
 */
export function giveUpPhoto(db: LocalDatabase, id: string) {
  db.transaction(() => {
    for (const table of ["outbox", "rejected_ops"] as const) {
      const key = table === "outbox" ? "sequence" : "op_id";
      const rows = db.all<{ key: string | number; payload: string }>(
        `SELECT ${key} AS key, payload FROM ${table} t
          WHERE ${table === "outbox" ? "state = 'pending' AND " : ""}EXISTS (
            SELECT 1 FROM json_each(t.payload, '$.proof_ids') proof WHERE proof.value = ?)`,
        id,
      );
      for (const row of rows) {
        const payload = JSON.parse(row.payload) as { proof_ids?: string[] };
        const proof = (payload.proof_ids ?? []).filter((value) => value !== id);
        db.run(
          `UPDATE ${table} SET payload = ? WHERE ${key} = ?`,
          JSON.stringify({ ...payload, proof_ids: proof.length ? proof : undefined, photo_skipped: true }),
          row.key,
        );
      }
    }
    db.run("DELETE FROM photo_queue WHERE id = ?", id);
  });
}

/**
 * Call separately from record sync. A failure that can pass later leaves the same attachment ID queued
 * with backoff. One that can't is given up (`gaveUp`, see `giveUpPhoto`) so the entry it held back is
 * pushed with `photo_skipped` and the phone can sign out.
 */
export async function uploadPhotos(db: LocalDatabase, api: UploadApi, files: PhotoFiles, now = Date.now()) {
  const rows = db.all<Queued>(
    "SELECT * FROM photo_queue WHERE next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 20",
    now,
  );
  const failures: { id: string; error: unknown; gaveUp?: boolean }[] = [];
  for (const photo of rows) {
    let unreadable = false;
    try {
      const opts = { traceId: photo.trace_id };
      const { id, owner_id, owner_type, plant_id, kind } = photo;
      let upload: Awaited<ReturnType<UploadApi["upload"]>> | undefined;
      try {
        upload = await api.upload(
          { id, owner_id, owner_type, plant_id, kind, bytes: photo.bytes, mime: "image/jpeg" },
          opts,
        );
      } catch (error) {
        // A lost confirm response may leave an already-uploaded attachment. Confirm is idempotent.
        if (!(error instanceof ApiError) || error.code !== "duplicate_key") throw error;
      }
      if (upload) {
        if (upload.id !== id) throw new Error("Upload response did not preserve attachment ID");
        const bytes = await files.read(photo.local_path).catch((error: unknown) => {
          unreadable = missingFile(error);
          throw error;
        });
        if (bytes.byteLength !== photo.bytes) {
          unreadable = true;
          throw new Error("Queued photo bytes changed");
        }
        await api.putFile(upload.upload_url, bytes, "image/jpeg", opts);
      }
      await api.confirmUpload(id, opts);
      db.transaction(() => {
        // A pull may have purged this photo while an HTTP request was in flight.
        if (!db.one("SELECT id FROM photo_queue WHERE id = ?", id)) return;
        db.run(
          "INSERT OR REPLACE INTO cached_files (attachment_id, local_path) VALUES (?, ?)",
          id,
          photo.local_path,
        );
        db.run("DELETE FROM photo_queue WHERE id = ?", id);
      });
    } catch (error) {
      if (unreadable || refused(error)) {
        giveUpPhoto(db, photo.id);
        await files.remove(photo.id, photo.local_path).catch(() => undefined);
        failures.push({ id: photo.id, error, gaveUp: true });
        continue;
      }
      const delay = Math.min(60 * 60_000, 5000 * 2 ** Math.min(photo.attempts, 10));
      db.run(
        "UPDATE photo_queue SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ?",
        now + Math.max(delay, error instanceof ApiError ? (error.retryAfterMs ?? 0) : 0),
        photo.id,
      );
      failures.push({ id: photo.id, error });
    }
  }
  return failures;
}
