import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { gzipSync, strToU8 } from "fflate";
import type { SupportCase } from "./session.ts";

type Media = {
  id: string;
  trip_id: string;
  kind: "sign" | "ocr" | "digitp";
  attachment: string | null;
  state: string;
  result_id: string | null;
  trace_id: string;
  next_attempt: number;
};

export function addMedia(
  db: LocalDatabase,
  kind: Media["kind"],
  trip: string,
  attachment: string | null,
  traceId: string,
) {
  const id = newId();
  db.run(
    "INSERT INTO cabin_media (id, trip_id, kind, attachment, state, trace_id) VALUES (?, ?, ?, ?, 'queued', ?)",
    id,
    trip,
    kind,
    attachment,
    traceId,
  );
  return id;
}

export async function syncMedia(
  db: LocalDatabase,
  api: Pick<ApiClient, "requestOcr" | "ocrStatus" | "signTrip">,
  now: number,
) {
  const rows = db.all<Media>(
    "SELECT * FROM cabin_media WHERE state IN ('queued', 'reading') AND next_attempt <= ? ORDER BY next_attempt, id LIMIT 20",
    now,
  );
  for (const row of rows) {
    if (row.attachment && db.one("SELECT id FROM photo_queue WHERE id = ?", row.attachment)) continue;
    const opts = { traceId: row.trace_id };
    try {
      if (row.kind === "sign") {
        await api.signTrip(row.trip_id, { photo_attachment_id: row.attachment ?? undefined }, opts);
        db.run("UPDATE cabin_media SET state = 'done' WHERE id = ?", row.id);
      } else if (!row.result_id && row.attachment) {
        const result = await api.requestOcr(
          row.kind === "digitp"
            ? { attachment_id: row.attachment, kind: "digitp" }
            : { attachment_id: row.attachment, kind: "slip", trip_id: row.trip_id },
          opts,
        );
        db.run(
          "UPDATE cabin_media SET result_id = ?, state = 'reading', next_attempt = ? WHERE id = ?",
          result.id,
          now + 15_000,
          row.id,
        );
      } else if (row.result_id) {
        const result = await api.ocrStatus(row.result_id, opts);
        const state =
          Array.isArray(result.differences) && result.differences.length
            ? "mismatch"
            : result.status === "low_confidence"
              ? "unclear"
              : result.status === "failed"
                ? "failed"
                : result.status === "done"
                  ? "done"
                  : "reading";
        db.run(
          "UPDATE cabin_media SET state = ?, fields = ?, next_attempt = ? WHERE id = ?",
          state,
          row.kind === "digitp" && result.fields ? JSON.stringify(result.fields) : null,
          now + 15_000,
          row.id,
        );
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.code === "device_revoked")) throw error;
      // A weigh photo can arrive before its trip is accepted. Retry that lookup after a later sync.
      const permanent =
        error instanceof ApiError && ["locked", "forbidden", "validation", "deleted"].includes(error.code);
      db.run(
        "UPDATE cabin_media SET state = ?, next_attempt = ? WHERE id = ?",
        permanent ? "failed" : row.state,
        now + Math.max(60_000, error instanceof ApiError ? (error.retryAfterMs ?? 0) : 0),
        row.id,
      );
    }
  }
}

export function supportWhen(choice: "now" | "morning" | "yesterday", now = new Date()) {
  if (choice === "now") return now.toISOString();
  const date = businessDateIST(now);
  const at = new Date(`${choice === "yesterday" ? addDays(date, -1) : date}T08:00:00+05:30`);
  return new Date(Math.min(now.getTime(), at.getTime())).toISOString();
}

export function queueCase(db: LocalDatabase, body: SupportCase) {
  db.run("INSERT OR IGNORE INTO cabin_cases (id, data) VALUES (?, ?)", body.id, JSON.stringify(body));
}

/** Errors that sending the same case again cannot fix: the case is dropped. */
const UNSENDABLE = ["validation", "forbidden", "duplicate_key"];

export async function sendCases(
  db: LocalDatabase,
  api: Pick<ApiClient, "openSupportCase" | "diagnostics">,
  now: number,
) {
  for (const row of db.all<{ id: string; data: string; attempts: number }>(
    "SELECT id, data, attempts FROM cabin_cases WHERE next_attempt <= ? ORDER BY rowid LIMIT 5",
    now,
  )) {
    try {
      await sendCase(db, api, row, now);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.code === "device_revoked")) throw error;
      if (error instanceof ApiError && UNSENDABLE.includes(error.code)) {
        db.run("DELETE FROM cabin_cases WHERE id = ?", row.id);
        continue;
      }
      // Offline or a server fault: keep the case and try it again later, without failing the sync.
      const delay = Math.min(60 * 60_000, 60_000 * 2 ** Math.min(row.attempts, 6));
      db.run(
        "UPDATE cabin_cases SET attempts = attempts + 1, next_attempt = ? WHERE id = ?",
        now + Math.max(delay, error instanceof ApiError ? (error.retryAfterMs ?? 0) : 0),
        row.id,
      );
    }
  }
}

async function sendCase(
  db: LocalDatabase,
  api: Pick<ApiClient, "openSupportCase" | "diagnostics">,
  row: { id: string; data: string },
  now: number,
) {
  const body = JSON.parse(row.data) as SupportCase;
  const options = { traceId: body.id };
  const receipt = await api.openSupportCase(body, options);
  const cutoff = Math.min(now, Date.parse(body.happened_at ?? "") || now) - 86_400_000;
  const limit = 5 * 1024 * 1024;
  const maxBatch = 250 * 1024;
  const events = db.all<{ device_seq: number; body: string; bytes: number }>(
    "SELECT device_seq, body, bytes FROM diag_events WHERE captured_at >= ? ORDER BY device_seq",
    cutoff,
  );
  let batch: string[] = [];
  let size = 0;
  let total = 0;
  const flush = async () => {
    if (!batch.length) return;
    const wire = Uint8Array.from(gzipSync(strToU8(`${batch.join("\n")}\n`))).buffer;
    await api.diagnostics(wire, row.id, options);
    batch = [];
    size = 0;
  };
  for (const event of events) {
    if (event.bytes > maxBatch || total + event.bytes > limit) break;
    if (batch.length === 500 || size + event.bytes > maxBatch) await flush();
    batch.push(JSON.stringify({ ...JSON.parse(event.body), device_seq: event.device_seq }));
    size += event.bytes;
    total += event.bytes;
  }
  await flush();
  db.transaction(() => {
    db.setState(`cabin.case:${row.id}`, receipt.case_no);
    db.run("DELETE FROM cabin_cases WHERE id = ?", row.id);
  });
}
