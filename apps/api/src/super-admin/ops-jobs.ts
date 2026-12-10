import { AppError, QUEUES, type QueueName } from "@crusherdesk/shared";
import { type Job, Queue } from "bullmq";
import type { Redis } from "ioredis";
import { z } from "zod";

// BullMQ monitor for the console. Only job id, name, error text and counters leave this file:
// job.data (ids and storage keys, possibly tenant references) is never read into a response.

export const MONITORED_QUEUES = Object.values(QUEUES) as QueueName[];
const FAILED_SCAN = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export const QueueParam = z.enum(MONITORED_QUEUES as [QueueName, ...QueueName[]]);

export interface QueueMonitor {
  queue(name: QueueName): Queue;
  close(): Promise<void>;
}

export function createQueueMonitor(connection: Redis): QueueMonitor {
  const queues = new Map<string, Queue>();
  return {
    queue(name) {
      let q = queues.get(name);
      if (!q) {
        q = new Queue(name, { connection });
        queues.set(name, q);
      }
      return q;
    },
    async close() {
      await Promise.allSettled([...queues.values()].map((q) => q.close()));
    },
  };
}

export interface QueueCounts {
  queue: QueueName;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export async function queueCounts(mon: QueueMonitor): Promise<QueueCounts[]> {
  return Promise.all(
    MONITORED_QUEUES.map(async (queue) => {
      const c = await mon.queue(queue).getJobCounts("waiting", "active", "completed", "failed", "delayed");
      return {
        queue,
        waiting: c.waiting ?? 0,
        active: c.active ?? 0,
        completed: c.completed ?? 0,
        failed: c.failed ?? 0,
        delayed: c.delayed ?? 0,
      };
    }),
  );
}

export interface FailedJob {
  id: string;
  queue: QueueName;
  name: string;
  error: string;
  attempts: number;
  created_at: string | null;
  failed_at: string | null;
}

const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : null);

const present = (queue: QueueName, j: Job): FailedJob => ({
  id: String(j.id),
  queue,
  name: j.name,
  // The reason is the error message only (no stack); capped so a stray value cannot pile up.
  error: (j.failedReason ?? "").slice(0, 300),
  attempts: j.attemptsMade,
  created_at: iso(j.timestamp),
  failed_at: iso(j.finishedOn),
});

/** Newest failed jobs first, across the given queues. */
export async function failedJobs(
  mon: QueueMonitor,
  queues: QueueName[],
  limit: number,
): Promise<FailedJob[]> {
  const lists = await Promise.all(
    queues.map(async (q) => (await mon.queue(q).getFailed(0, FAILED_SCAN - 1)).map((j) => present(q, j))),
  );
  return lists
    .flat()
    .sort((a, b) => (b.failed_at ?? "").localeCompare(a.failed_at ?? ""))
    .slice(0, limit);
}

/** Failed jobs that failed in the last 24 h, across every queue. */
export async function failedLast24h(mon: QueueMonitor, now = Date.now()): Promise<number> {
  const all = await failedJobs(mon, MONITORED_QUEUES, Number.POSITIVE_INFINITY);
  return all.filter((j) => j.failed_at && now - Date.parse(j.failed_at) <= DAY_MS).length;
}

/** Moves one failed job back to waiting. Anything else (unknown, not failed) is refused. */
export async function retryJob(mon: QueueMonitor, queue: QueueName, jobId: string): Promise<FailedJob> {
  const job = await mon.queue(queue).getJob(jobId);
  if (!job) throw new AppError("not_found", { entity: "job" });
  if ((await job.getState()) !== "failed") throw new AppError("locked", { reason: "job_not_failed" });
  const before = present(queue, job);
  await job.retry("failed");
  return before;
}
