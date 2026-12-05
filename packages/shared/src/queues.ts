/** BullMQ queue names (Tech Doc §20). */
export const QUEUES = {
  ocr: "ocr",
  pdf: "pdf",
  export: "export",
  purgeFiles: "purge-files",
  postingsRebuild: "postings-rebuild",
  nightly: "nightly",
  diagRetention: "diag-retention",
} as const;

/** Job name on the purge-files queue: drain the purge_cleanup outbox (all accounts, idempotent). */
export const PURGE_DRAIN_JOB = "purge-drain";
/** The worker also drains the outbox on start and on this schedule, so no clean-up waits on the API. */
export const PURGE_DRAIN_CRON = "*/15 * * * *";

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Nightly jobs run at 02:30 IST (Tech Doc §20). */
export const NIGHTLY_CRON = "30 2 * * *";
export const BUSINESS_TZ = "Asia/Kolkata";
