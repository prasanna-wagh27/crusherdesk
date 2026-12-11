import { ApiError } from "@crusherdesk/api-client";

/** Console API: same origin (Caddy on admin.crusherdesk.com), session in an HttpOnly cookie. */
const BASE = `${import.meta.env.VITE_API_URL ?? ""}/v1/super-admin`;

const ACCOUNT_PATH = /^\/accounts\/([0-9a-f-]{36})(?:\/|$|\?)/i;

/**
 * Reason or case id typed in the workspace banner. Support staff must give one for money edits;
 * it is sent as `x-reason-note` / `x-case-id` on workspace and import calls and lands in the audit log.
 */
let reasonText = "";
export const setReason = (text: string) => {
  reasonText = text.trim();
};
export const getReason = () => reasonText;

/**
 * Cross-tenant context lock: every /accounts/:id/* call carries X-Target-Account-Id for that :id,
 * so the API refuses a request whose company differs from the one on screen.
 */
function contextHeaders(path: string): Record<string, string> {
  const id = ACCOUNT_PATH.exec(path)?.[1];
  if (!id) return {};
  const h: Record<string, string> = { "x-target-account-id": id };
  if (reasonText && /\/(workspace|import|mark-live)/.test(path))
    h[/^[A-Za-z]{2,4}-\d{2,8}$/.test(reasonText) ? "x-case-id" : "x-reason-note"] = reasonText;
  return h;
}

async function fail(res: Response): Promise<never> {
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  throw new ApiError(
    res.status,
    (json?.code as ApiError["code"]) ?? "http_error",
    String(json?.message_key ?? ""),
    (json?.details as Record<string, unknown>) ?? {},
    res.headers.get("x-trace-id") ?? "",
    null,
  );
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${BASE}${path}`, { credentials: "include", ...init });
  } catch {
    throw new ApiError(0, "http_error", "errors.http_error", {}, "", null);
  }
}

export async function sa<T>(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await send(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...contextHeaders(path),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) return fail(res);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** The Excel workbook as the raw request body (Step 4 dry run). */
export async function saUpload<T>(path: string, file: File): Promise<T> {
  const res = await send(path, {
    method: "POST",
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ...contextHeaders(path),
    },
    body: file,
  });
  if (!res.ok) return fail(res);
  return (await res.json()) as T;
}

/** A file download that carries the context headers (an anchor cannot); the server names the file. */
export async function saDownload(path: string): Promise<string> {
  const res = await send(path, { headers: contextHeaders(path) });
  if (!res.ok) return fail(res);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "download";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

const MESSAGES: Record<string, string> = {
  unauthorized: "Wrong email, password or session expired. Sign in again.",
  forbidden: "Your role cannot do this.",
  validation: "Some fields are missing or invalid.",
  duplicate_key: "That already exists (company code or phone is taken).",
  locked: "This can no longer be changed.",
  needs_2fa: "Enter a fresh 6-digit authenticator code.",
  rate_limited: "Too many wrong attempts. Wait five minutes and try again.",
  plan_limit: "The plan's plant limit is reached. Raise max plants in the subscription first.",
  not_found: "Not found.",
  read_only_account: "The company is read-only.",
  http_error: "Network problem. Check the connection and retry.",
};

const REASONS: Record<string, string> = {
  company_code_locked: "The company code is locked: the company already has trips or invoices.",
  owner_required_first: "Create the Company Admin (owner) first.",
  owner_exists: "This company already has a Company Admin.",
  code_used: "That code was already used. Wait for the next one.",
  invalid_code: "Wrong authenticator code.",
  target_mismatch: "This tab is open on a different company than the request. Reload the company page.",
  account_live: "The company is live. Only an owner or support can edit it now.",
  no_workspace_access: "Billing staff cannot open a company workspace.",
  not_ready: "The go-live checklist is not complete yet.",
  reason_required: "Type a reason or case ID in the bar above the tabs first.",
  tenant_token: "Tenant logins cannot open the console.",
};

/** Error → a plain English sentence for Outgrid staff; never raw values. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "validation" && Array.isArray(error.details.fields)) {
      const fields = error.details.fields as string[];
      if (fields.some((f) => f.includes("x-reason-note"))) return REASONS.reason_required as string;
    }
    const reason = typeof error.details.reason === "string" ? REASONS[error.details.reason] : undefined;
    return reason ?? MESSAGES[error.code] ?? `Request failed (${error.code}).`;
  }
  return "Something went wrong.";
}

export type Role = "owner" | "onboarding" | "support" | "billing";
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export type Stage = "company_created" | "plants_added" | "team_created" | "masters_imported" | "live";
export type Status = "trial" | "active" | "grace" | "read_only" | "suspended" | "closed";

export interface DirectoryRow {
  id: string;
  name: string;
  company_code: string;
  status: Status;
  onboarding_stage: Stage;
  plan_code: string;
  dealer_id: string | null;
  renews_on: string | null;
  trial_ends_at: string | null;
  contact_phone: string | null;
  owner_phone: string | null;
  city: string | null;
}

export interface Account extends DirectoryRow {
  max_plants: number;
  max_devices: number | null;
  default_language: "mr" | "hi" | "en";
  internal_notes: string | null;
}

export interface Plant {
  id: string;
  name: string;
  code: string;
  gstin: string | null;
  address: string | null;
  gst_enabled: boolean | null;
}

export interface MemberRow {
  user_id: string;
  name: string;
  phone: string | null;
  role: "owner" | "partner" | "operator" | "accountant";
  active: boolean;
  must_change_password: boolean;
}

export interface CompanyDetail {
  account: Account;
  plants: Plant[];
  members: MemberRow[];
  has_transactions: boolean;
}

export interface Dealer {
  id: string;
  name: string;
  region: string | null;
  phone: string | null;
  commission_notes: string | null;
  is_active: boolean;
}

export interface Credentials {
  company_code: string;
  login: string;
  password: string;
}
