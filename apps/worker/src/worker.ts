import { createAiSdkExtractor } from "@crusherdesk/adapters/ai";
import { createDb } from "@crusherdesk/db";
import { BUSINESS_TZ, NIGHTLY_CRON, PURGE_DRAIN_CRON, PURGE_DRAIN_JOB, QUEUES } from "@crusherdesk/shared";
import { type Job, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { loadEnv } from "./env.ts";
import { runCaExport } from "./jobs/ca-export.ts";
import { ensureDiagPartitions, runDiagRetention } from "./jobs/diag-retention.ts";
import { runNightly } from "./jobs/nightly.ts";
import { type OcrJobData, runOcr } from "./jobs/ocr.ts";
import { type PdfJobData, type PdfJobName, runPdf } from "./jobs/pdf.ts";
import { drainPurgeCleanup, type PurgeFilesData, purgeFiles } from "./jobs/purge-files.ts";
import { createLogger, logEvent } from "./logger.ts";
import { createPdfRenderer } from "./pdf/renderer.ts";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL, env.APP_VERSION);
const { db, close: closeDb } = createDb({
  connectionString: env.DATABASE_URL,
  max: 4,
  applicationName: "crusherdesk-worker",
  onError: (error) =>
    logEvent(log, "error", "infra.error", { source: "db.pool", error_class: error.name, code: error.code }),
});
// BullMQ workers need maxRetriesPerRequest: null on their blocking connection.
const connection = new Redis(env.VALKEY_URL, { maxRetriesPerRequest: null });

const renderer = createPdfRenderer({ executablePath: env.CHROMIUM_PATH });

const extractor = createAiSdkExtractor({
  model: env.OCR_MODEL,
  modelName: env.OCR_MODEL,
  ...(env.OCR_PRICE_IN_MICRO_USD + env.OCR_PRICE_OUT_MICRO_USD > 0
    ? { pricePerMTokenMicroUsd: { input: env.OCR_PRICE_IN_MICRO_USD, output: env.OCR_PRICE_OUT_MICRO_USD } }
    : {}),
});

async function diagRetention(): Promise<void> {
  const started = Date.now();
  const r = await runDiagRetention(db, { files: env.FILES_ROOT, support: env.SUPPORT_ROOT });
  logEvent(log, "info", "job.diag.retention", {
    created: r.created,
    dropped: r.dropped,
    summarized: r.summarized,
    pruned_summaries: r.prunedSummaries,
    dur_ms: Date.now() - started,
  });
}

// The retention job recreates partitions on start too (Tech Doc §22 disaster recovery).
await ensureDiagPartitions(db);

const diagQueue = new Queue(QUEUES.diagRetention, { connection });
await diagQueue.upsertJobScheduler(
  "diag-retention-nightly",
  { pattern: NIGHTLY_CRON, tz: BUSINESS_TZ },
  { name: QUEUES.diagRetention, opts: { attempts: 1 } },
);

// Purge clean-up lives in the purge_cleanup outbox (written with the purge itself): drain what a
// restart or a queue outage left behind, then keep draining on a schedule.
const roots = { files: env.FILES_ROOT, support: env.SUPPORT_ROOT };
async function drain(trigger: string) {
  const started = Date.now();
  const r = await drainPurgeCleanup(db, roots);
  logEvent(log, r.failed > 0 ? "warn" : "info", "job.purge.drain", {
    trigger,
    done: r.done,
    failed: r.failed,
    dur_ms: Date.now() - started,
  });
  return r;
}
await drain("boot").catch((err) =>
  logEvent(log, "error", "job.failed", {
    queue: QUEUES.purgeFiles,
    job_id: "boot",
    attempt: 1,
    error_class: (err as Error).name,
  }),
);
const purgeQueue = new Queue(QUEUES.purgeFiles, { connection });
await purgeQueue.upsertJobScheduler(
  "purge-drain-15m",
  { pattern: PURGE_DRAIN_CRON, tz: BUSINESS_TZ },
  { name: PURGE_DRAIN_JOB, opts: { attempts: 1 } },
);

const nightlyQueue = new Queue(QUEUES.nightly, { connection });
await nightlyQueue.upsertJobScheduler(
  "nightly-0230-ist",
  { pattern: NIGHTLY_CRON, tz: BUSINESS_TZ },
  { name: QUEUES.nightly, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 } } },
);

const workers = [
  new Worker(
    QUEUES.diagRetention,
    async (job: Job) => {
      const started = Date.now();
      logEvent(log, "info", "job.start", {
        queue: job.queueName,
        job_id: job.id,
        attempt: job.attemptsMade + 1,
      });
      await diagRetention();
      logEvent(log, "info", "job.done", {
        queue: job.queueName,
        job_id: job.id,
        dur_ms: Date.now() - started,
      });
    },
    { connection, concurrency: 1 },
  ),
  new Worker(
    QUEUES.nightly,
    async () => {
      const started = Date.now();
      const r = await runNightly(db);
      logEvent(log, "info", "job.nightly", {
        accounts: r.accounts,
        flags: r.flags,
        pruned_ops: r.prunedOps,
        mismatches: r.mismatches,
        dur_ms: Date.now() - started,
      });
      return r;
    },
    { connection, concurrency: 1 },
  ),
  new Worker(
    QUEUES.purgeFiles,
    async (job: Job<Partial<PurgeFilesData>>) => {
      // Jobs queued before the outbox existed still carry their own list of files.
      if (job.data.storage_keys || job.data.case_nos)
        await purgeFiles(db, roots, {
          account_id: job.data.account_id!,
          storage_keys: job.data.storage_keys ?? [],
          case_nos: job.data.case_nos ?? [],
        });
      const r = await drain(job.name);
      // A nudged drain that left failures is retried (PURGE_FILES_OPTS) and alerted; scheduled runs just recur.
      if (r.failed > 0 && !job.repeatJobKey) throw new Error("purge_cleanup_incomplete");
      return r;
    },
    { connection, concurrency: 1 },
  ),
  new Worker(
    QUEUES.ocr,
    async (job: Job<OcrJobData>) =>
      runOcr(db, { filesRoot: env.FILES_ROOT, extractor }, job.data, {
        final: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
      }),
    { connection, concurrency: 2 },
  ),
  // One Chromium, one page at a time: the renderer queues, so concurrency here is only bookkeeping.
  new Worker(
    QUEUES.pdf,
    async (job: Job<PdfJobData>) => {
      const started = Date.now();
      const out = await runPdf(db, { filesRoot: env.FILES_ROOT, renderer }, job.name as PdfJobName, job.data);
      logEvent(log, "info", "job.pdf", {
        kind: job.name,
        bytes: out.bytes,
        dur_ms: Date.now() - started,
      });
      return out;
    },
    { connection, concurrency: 1 },
  ),
  new Worker(
    QUEUES.export,
    async (job: Job<{ job_id: string; account_id: string }>) => runCaExport(db, env.FILES_ROOT, job.data),
    { connection, concurrency: 1 },
  ),
];

// A Redis blip emits "error" on queues and workers; with no listener Node would crash the process.
for (const q of [diagQueue, purgeQueue, nightlyQueue])
  q.on("error", (err) =>
    logEvent(log, "error", "infra.error", { source: `queue.${q.name}`, error_class: err.name }),
  );
for (const w of workers) {
  w.on("error", (err) => {
    logEvent(log, "error", "infra.error", { source: `worker.${w.name}`, error_class: err.name });
  });
  w.on("failed", (job, err) => {
    logEvent(log, "error", "job.failed", {
      queue: w.name,
      job_id: job?.id,
      attempt: job?.attemptsMade ?? 0,
      error_class: err.name,
    });
  });
}

logEvent(log, "info", "infra.boot", { service: "worker", app_version: env.APP_VERSION });

let stopping = false;
async function shutdown(reason: string) {
  if (stopping) return;
  stopping = true;
  logEvent(log, "info", "infra.shutdown", { service: "worker", reason });
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled([
    diagQueue.close(),
    nightlyQueue.close(),
    purgeQueue.close(),
    renderer.close(),
    closeDb(),
    connection.quit(),
  ]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
