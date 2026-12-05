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

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Nightly jobs run at 02:30 IST (Tech Doc §20). */
export const NIGHTLY_CRON = "30 2 * * *";
export const BUSINESS_TZ = "Asia/Kolkata";
