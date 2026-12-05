import type { ApiClient } from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { businessDateIST, DIAG_EVENTS, type DiagEventName, sanitizeDiagData } from "@crusherdesk/shared";
import { gzipSync, strToU8 } from "fflate";
import { z } from "zod";

const BUFFER_BYTES = 20 * 1024 * 1024;
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const DAILY_BYTES = 1024 * 1024;
const MAX_WIRE = 256 * 1024;
// Limiting plaintext too guarantees the server can always decompress valid batches.
const MAX_PLAIN = 256 * 1024;
const fields = z.object({
  lvl: z.enum(["debug", "info", "warn", "error"]),
  evt: z.string(),
  device_at: z.iso.datetime({ offset: true }).optional(),
  clock_offset_ms: z.number().int().min(-2147483648).max(2147483647).optional(),
  plant_id: z.uuid().optional(),
  trace_id: z.uuid().optional(),
  session_id: z.uuid().optional(),
  op_id: z.uuid().optional(),
  entity: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .optional(),
  entity_ids: z.array(z.uuid()).max(50).optional(),
  app_version: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,40}$/)
    .optional(),
});
export type Diagnostic = Omit<z.input<typeof fields>, "evt"> & {
  evt: DiagEventName;
  data?: Record<string, unknown>;
};

function prune(db: LocalDatabase, now: number) {
  db.run("DELETE FROM diag_events WHERE captured_at < ?", now - RETENTION_MS);
  db.run(
    `DELETE FROM diag_events WHERE device_seq IN (
       SELECT device_seq FROM (SELECT device_seq, sum(bytes) OVER (ORDER BY device_seq DESC) AS size FROM diag_events)
       WHERE size > ?
     )`,
    BUFFER_BYTES,
  );
}

export function recordDiagnostics(db: LocalDatabase, lines: readonly Diagnostic[], now = Date.now()) {
  db.transaction(() => {
    for (const line of lines) {
      const meta = fields.parse(line);
      if (!Object.hasOwn(DIAG_EVENTS, line.evt)) throw new TypeError("Unknown diagnostic event");
      const { data } = sanitizeDiagData(line.evt, line.data);
      const body = JSON.stringify({ ...meta, data });
      const bytes = strToU8(body).byteLength + 32; // sequence field and line delimiter
      if (bytes > MAX_PLAIN) throw new RangeError("Diagnostic event exceeds upload limit");
      const { device_seq } = db.one<{ device_seq: number }>(
        "INSERT INTO diag_events (captured_at, body, bytes) VALUES (?, ?, ?) RETURNING device_seq",
        now,
        body,
        bytes,
      )!;
      for (const id of new Set(meta.entity_ids))
        db.run("INSERT INTO diag_event_entities (event_id, entity_id) VALUES (?, ?)", device_seq, id);
    }
    prune(db, now);
  });
}

export async function uploadDiagnostics(
  db: LocalDatabase,
  api: Pick<ApiClient, "diagnostics">,
  now = Date.now(),
) {
  db.transaction(() => prune(db, now));
  const dayKey = `diag_bytes:${businessDateIST(new Date(now))}`;
  const sent = Number(db.state(dayKey) ?? "0");
  const remaining = DAILY_BYTES - sent;
  const pending = db.all<{ device_seq: number; body: string; bytes: number }>(
    "SELECT device_seq, body, bytes FROM diag_events ORDER BY device_seq LIMIT 500",
  );
  const selected: string[] = [];
  let plain = 0;
  for (const line of pending) {
    if (plain + line.bytes > MAX_PLAIN) break;
    selected.push(JSON.stringify({ ...JSON.parse(line.body), device_seq: line.device_seq }));
    plain += line.bytes;
  }
  let packed: ArrayBuffer | undefined;
  while (selected.length) {
    const bytes = gzipSync(strToU8(`${selected.join("\n")}\n`));
    if (bytes.byteLength <= MAX_WIRE && bytes.byteLength <= remaining) {
      packed = Uint8Array.from(bytes).buffer;
      break;
    }
    selected.pop();
  }
  if (!packed) return 0;
  // The server charges attempted requests too, so reserve the bytes even if a reply is lost.
  db.transaction(() => {
    db.run("DELETE FROM sync_state WHERE key LIKE 'diag_bytes:%' AND key <> ?", dayKey);
    db.setState(dayKey, String(sent + packed!.byteLength));
  });
  const result = await api.diagnostics(packed);
  if (result.last_seq === null || !Number.isSafeInteger(result.last_seq))
    throw new Error("Diagnostic upload missing sequence");
  db.run(
    "DELETE FROM diag_events WHERE device_seq <= ?",
    Math.min(result.last_seq, pending[selected.length - 1]!.device_seq),
  );
  return selected.length;
}
