import { z } from "zod";

export const WorkerEnv = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  APP_VERSION: z.string().default("0.0.0-dev"),
  DATABASE_URL: z.url(),
  VALKEY_URL: z.url(),
  /** Stored files (photos, exports); never under a web root. */
  FILES_ROOT: z.string().default("/srv/files"),
  /** Per-case support bundle folders (/srv/support/<case_no>/). */
  SUPPORT_ROOT: z.string().default("/srv/support"),
  /** Chromium for PDFs; unset = the one Playwright installed. */
  CHROMIUM_PATH: z.string().optional(),
  /** Vision model for slip and pass photos (AI SDK model id; credentials come from the provider's own env var). */
  OCR_MODEL: z.string().default("anthropic/claude-haiku-5-5"),
  /** Price per million tokens in micro-USD, to record cost per call; 0 = unknown. */
  OCR_PRICE_IN_MICRO_USD: z.coerce.number().int().nonnegative().default(0),
  OCR_PRICE_OUT_MICRO_USD: z.coerce.number().int().nonnegative().default(0),
});
export type WorkerEnv = z.infer<typeof WorkerEnv>;

export function loadEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  const parsed = WorkerEnv.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      `invalid environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.code}`).join("; ")}`,
    );
  }
  return parsed.data;
}
