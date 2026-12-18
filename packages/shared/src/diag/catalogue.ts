/**
 * Diagnostic event catalogue (Tech Doc §26.2–26.3).
 * Each event lists the only data keys it may carry and their types. Logging an
 * event name that is not here is a type error ("an unknown event fails the build");
 * an unknown key is dropped at runtime and counted. No business field is on any list.
 */

export type DiagKeyType =
  | "id" // uuid
  | "ids" // uuid[]
  | "count" // non-negative integer
  | "ms" // non-negative integer milliseconds
  | "bytes" // non-negative integer
  | "code" // short token: letters, digits and _ . : / + * - [ ] only, at most 64 chars
  | "codes" // array of codes (validation error keys, op results)
  | "bool"
  | { readonly enum: readonly string[] };

export interface DiagEventSpec {
  readonly keys: Readonly<Record<string, DiagKeyType>>;
}

const count_ = "count" as const;
const HTTP_METHODS = { enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] } as const;

export const DIAG_EVENTS = {
  "infra.boot": { keys: { app_version: "code", service: "code" } },
  "infra.shutdown": { keys: { service: "code", reason: "code" } },
  "infra.http.request": { keys: { method: HTTP_METHODS, route: "code", status: "count", dur_ms: "ms" } },
  "infra.http.error": { keys: { route: "code", status: "count", code: "code", error_class: "code" } },
  "infra.diag.partitions": { keys: { created: "count", dur_ms: "ms" } },
  // An error event from a long-lived client (database pool, job worker) that would otherwise crash the process.
  "infra.error": { keys: { source: "code", error_class: "code", code: "code" } },
  "auth.login.ok": { keys: { method: { enum: ["phone", "email"] } } },
  "auth.login.failed": { keys: { method: { enum: ["phone", "email"] }, code: "code" } },
  "job.start": { keys: { queue: "code", job_id: "code", attempt: "count" } },
  "job.done": { keys: { queue: "code", job_id: "code", dur_ms: "ms" } },
  "job.failed": { keys: { queue: "code", job_id: "code", attempt: "count", error_class: "code" } },
  "sync.push": {
    keys: { ops: "count", applied: "count", duplicate: "count", rejected: "count", dur_ms: "ms" },
  },
  "sync.push.op": { keys: { entity: "code", action: "code", result: "code", code: "code" } },
  "sync.pull": {
    keys: { cursor: "count", rows: "count", tombstones: "count", has_more: "bool", dur_ms: "ms" },
  },
  "sync.device.register": { keys: { platform: "code", blocks: "count" } },
  "sync.block.issued": { keys: { series_id: "id", start_no: "count", end_no: "count" } },
  "job.nightly": {
    keys: { accounts: count_, flags: count_, pruned_ops: count_, mismatches: count_, dur_ms: "ms" },
  },
  "job.diag.retention": {
    keys: { created: count_, dropped: count_, summarized: count_, pruned_summaries: count_, dur_ms: "ms" },
  },
  "job.pdf": { keys: { kind: "code", bytes: "bytes", dur_ms: "ms" } },
  "job.purge.drain": { keys: { trigger: "code", done: count_, failed: count_, dur_ms: "ms" } },
  "admin.script": { keys: { script: "code", result: "code" } },
  // Device events (Tech Doc §26.2). Codes and counts only: no record field is on any list.
  "nav.screen": { keys: { screen: "code" } },
  "action.tap": { keys: { action: "code", ms: "ms" } },
  "db.write": { keys: { entity: "code", op: "code", ms: "ms" } },
  "print.result": { keys: { ok: "bool", code: "code", bytes: "count", ms: "ms" } },
  "ocr.result": { keys: { ok: "bool", code: "code", ms: "ms" } },
  "calc.branch": { keys: { branch: "code", reason: "code" } },
  "log.dropped_key": { keys: { evt: "code", keys: "codes" } },
} as const satisfies Record<string, DiagEventSpec>;

export type DiagEventName = keyof typeof DIAG_EVENTS;
