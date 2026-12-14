import { z } from "zod";

const csv = z
  .string()
  .default("")
  .transform((s) =>
    s
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  );

/** Compose passes unset optional variables as empty strings: treat them as not set. */
const blank = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" ? undefined : v), schema);

/** Validated at boot (Tech Doc §3 "Env config"); the process exits on any error. */
export const ApiEnv = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  APP_VERSION: z.string().default("0.0.0-dev"),
  /** app_user connection; the API never holds owner credentials (Tech Doc §22). */
  DATABASE_URL: z.url(),
  /** diag_writer connection for /v1/diag/batch; unset = the endpoint is off. */
  DIAG_DATABASE_URL: z.url().optional(),
  VALKEY_URL: z.url(),
  /** Public base URL of this API, e.g. https://api.example.com (Better Auth baseURL). */
  PUBLIC_API_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Seals super-admin TOTP secrets; unset = derived from BETTER_AUTH_SECRET. */
  SUPER_ADMIN_SECRET: z.string().min(32).optional(),
  /** Browser origins allowed to call the API with credentials; empty = no CORS. */
  CORS_ORIGINS: csv,
  /**
   * Proxy hops in front of the API whose X-Forwarded-For entries are trusted (req.ip is the entry
   * that many hops back). 1 = one proxy that sets or appends the client address (Railway's edge,
   * the console's Caddy); 0 = the socket address. Never "trust all": a client could forge the header.
   */
  TRUST_PROXY: blank(z.coerce.number().int().min(0).max(5).default(1)),
  /**
   * Host names the super-admin console API answers on (comma list, e.g. "admin.crusherdesk.com").
   * Empty = every host. When set, /v1/super-admin/* is 404 on the public tenant API host, so the
   * console is reachable only through the host behind Cloudflare Access.
   */
  SUPER_ADMIN_HOSTS: csv,
  /** Requests per minute per device (Tech Doc §15: 600). */
  RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(600),
  /** Stored photos, PDFs and exports. Outside any web root; reached only through the API (Tech Doc §22). */
  FILES_ROOT: z.string().default("/srv/files"),
  /** Outgrid support bundles (`/srv/support/{company_code}/{case_no}/`), shared with the worker. */
  SUPPORT_ROOT: z.string().default("/srv/support"),
  /** Which OTP rail is live: Meta WhatsApp Cloud API (default) or MiniMoth. Switching needs no client change. */
  OTP_PROVIDER: blank(z.enum(["whatsapp", "minimoth"]).default("whatsapp")),
  /** MiniMoth API key (`mm_live_...`); unset with OTP_PROVIDER=minimoth = OTP sending is off. */
  MINIMOTH_API_KEY: blank(z.string().min(1).optional()),
  MINIMOTH_BASE_URL: blank(z.url().default("https://api.minimoth.dev")),
  /** Meta WhatsApp Cloud API OTP rail; unset id or token = OTP sending is off (503). */
  WHATSAPP_PHONE_NUMBER_ID: blank(z.string().optional()),
  WHATSAPP_ACCESS_TOKEN: blank(z.string().optional()),
  WHATSAPP_OTP_TEMPLATE_NAME: blank(z.string().default("crusherdesk_otp")),
  WHATSAPP_API_VERSION: blank(
    z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default("v21.0"),
  ),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: blank(z.string().min(8).optional()),
  /** Meta app secret: when set, POST /v1/webhooks/whatsapp must carry a valid X-Hub-Signature-256. */
  WHATSAPP_APP_SECRET: blank(z.string().min(8).optional()),
  /** Meta's unverified-business tier: 250 unique recipients per 24 h. Also the daily cap on the MiniMoth rail. */
  WHATSAPP_DAILY_UNIQUE_LIMIT: blank(z.coerce.number().int().positive().default(250)),
  /** Sync pushes per second per device (docs/spec/sync-numbering.md: 2). */
  SYNC_PUSH_PER_SEC: z.coerce.number().int().positive().default(2),
});

export type ApiEnv = z.infer<typeof ApiEnv>;

export function loadEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const parsed = ApiEnv.safeParse(source);
  if (!parsed.success) {
    // Names only: values may be secrets.
    const bad = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.code}`);
    throw new Error(`invalid environment: ${bad.join("; ")}`);
  }
  return parsed.data;
}
