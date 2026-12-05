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

/** Call separately from record sync. A failure leaves the same attachment ID queued with backoff. */
export async function uploadPhotos(db: LocalDatabase, api: UploadApi, files: PhotoFiles, now = Date.now()) {
  const rows = db.all<Queued>(
    "SELECT * FROM photo_queue WHERE next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 20",
    now,
  );
  const failures: { id: string; error: unknown }[] = [];
  for (const photo of rows) {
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
        const bytes = await files.read(photo.local_path);
        if (bytes.byteLength !== photo.bytes) throw new Error("Queued photo bytes changed");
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
