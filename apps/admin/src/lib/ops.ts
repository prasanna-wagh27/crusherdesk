// Response shapes of the slice 4 ops endpoints (apps/api/src/super-admin/ops.ts).

export interface RenewalRow {
  company_code: string;
  name: string;
  status: string;
  due_on: string;
  days_left: number;
}

export interface DrDrill {
  id: string;
  verified_at: string;
  verified_by_name: string | null;
  restore_duration_sec: number;
  notes: string | null;
}

export interface Overview {
  accounts: { active: number; trial: number };
  renewals: { overdue: number; due_7d: number; due_14d: number; upcoming: RenewalRow[] };
  support_cases: { open: number; by_priority: { low: number; normal: number; blocking: number } };
  devices_offline_24h: number;
  jobs: { failed_24h: number };
  otp: {
    provider: "whatsapp" | "minimoth";
    configured: boolean;
    unique_today: number;
    limit: number;
    pct: number;
    alert_80_pct: boolean;
  };
  infra: {
    postgres: { ok: boolean; ms: number };
    valkey: { ok: boolean; ms: number };
    queues: { queue: string; depth: number; failed: number }[];
    backup: {
      last_drill: DrDrill | null;
      recent: DrDrill[];
      days_since_drill: number | null;
      overdue: boolean;
    };
  };
}

export interface SearchResult {
  accounts: { id: string; company_code: string; name: string; status: string }[];
  cases: { id: string; case_no: string; company_code: string; status: string }[];
}

export interface Fleet {
  versions: { app_version: string; platform: string; devices: number; companies: number }[];
  total_devices: number;
  below_min_supported: number;
  below_recommended: number;
  offline_24h: {
    device_id: string;
    account_id: string;
    company_code: string;
    company_name: string;
    device_code: string | null;
    platform: string;
    app_version: string | null;
    last_seen_at: string;
  }[];
  policy: { recommended_apk_version: string | null; min_supported_apk_version: string | null };
  printers: {
    window_days: number;
    results: number;
    ok: number;
    failed: number;
    success_pct: number | null;
    avg_ms: number | null;
    p95_ms: number | null;
    failure_codes: { code: string; count: number }[];
    by_version: { app_version: string; results: number; failed: number }[];
  };
}

export interface QueueCounts {
  queue: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export interface FailedJob {
  id: string;
  queue: string;
  name: string;
  error: string;
  attempts: number;
  created_at: string | null;
  failed_at: string | null;
}

export interface Jobs {
  queues: QueueCounts[];
  failed: FailedJob[];
  ocr: {
    days: number;
    total: number;
    failed: number;
    failure_pct: number | null;
    daily: { day: string; total: number; done: number; low_confidence: number; failed: number }[];
  };
}

export interface TeamMember {
  id: string;
  email: string;
  name: string;
  role: "owner" | "onboarding" | "support" | "billing";
  is_active: boolean;
  last_login_at: string | null;
}

export interface AuditEntry {
  id: string;
  created_at: string;
  admin_name: string | null;
  admin_email: string | null;
  action: string;
  target_company_code: string | null;
  reason_code: string | null;
  reason_note: string | null;
  ip_address: string | null;
  trace_id: string | null;
  metadata: unknown;
}
