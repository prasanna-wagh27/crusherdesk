import { ApiError } from "@crusherdesk/api-client";

/** Console API: same origin (Caddy on admin.crusherdesk.in), session in an HttpOnly cookie. */
const BASE = `${import.meta.env.VITE_API_URL ?? ""}/v1/super-admin`;

export async function sa<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: "include",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "http_error", "errors.http_error", {}, "", null);
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (json?.code as ApiError["code"]) ?? "http_error",
      String(json?.message_key ?? ""),
      (json?.details as Record<string, unknown>) ?? {},
      res.headers.get("x-trace-id") ?? "",
      null,
    );
  }
  return json as T;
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
  http_error: "Network problem. Check the connection and retry.",
};

const REASONS: Record<string, string> = {
  company_code_locked: "The company code is locked: the company already has trips or invoices.",
  owner_required_first: "Create the Company Admin (owner) first.",
  owner_exists: "This company already has a Company Admin.",
  code_used: "That code was already used. Wait for the next one.",
  invalid_code: "Wrong authenticator code.",
  tenant_token: "Tenant logins cannot open the console.",
};

/** Error → a plain English sentence for Outgrid staff; never raw values. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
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
