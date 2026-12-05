import { DIAG_EVENTS, type DiagEventName, type DiagKeyType } from "./catalogue.ts";

export const DIAG_MAX_STRING = 64;
const CODE_RE = /^[A-Za-z0-9_.:/+*\-[\]]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ARRAY = 50;

function valid(type: DiagKeyType, value: unknown): boolean {
  if (typeof type === "object") return typeof value === "string" && type.enum.includes(value);
  switch (type) {
    case "id":
      return typeof value === "string" && UUID_RE.test(value);
    case "ids":
      return (
        Array.isArray(value) &&
        value.length <= MAX_ARRAY &&
        value.every((v) => typeof v === "string" && UUID_RE.test(v))
      );
    case "count":
    case "ms":
    case "bytes":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    case "code":
      return typeof value === "string" && CODE_RE.test(value);
    case "codes":
      return (
        Array.isArray(value) &&
        value.length <= MAX_ARRAY &&
        value.every((v) => typeof v === "string" && CODE_RE.test(v))
      );
    case "bool":
      return typeof value === "boolean";
  }
}

export interface SanitizeResult {
  data: Record<string, unknown>;
  dropped: string[];
}

/** Keeps only allow-listed keys whose values match their declared type. */
export function sanitizeDiagData(evt: DiagEventName, data: Record<string, unknown> = {}): SanitizeResult {
  const spec: Readonly<Record<string, DiagKeyType>> = DIAG_EVENTS[evt].keys;
  const out: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    const type = spec[key];
    if (type !== undefined && valid(type, value)) out[key] = value;
    else dropped.push(CODE_RE.test(key) ? key : "invalid_key");
  }
  return { data: out, dropped };
}

/** Header and body keys that must never reach a log, even by mistake (second guard). */
export const LOG_DENY_KEYS = [
  "password",
  "newPassword",
  "currentPassword",
  "otp",
  "code",
  "token",
  "secret",
  "backupCodes",
  "authorization",
  "cookie",
  "set-cookie",
] as const;
