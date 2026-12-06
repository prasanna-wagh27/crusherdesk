import type { QueueName } from "@crusherdesk/shared";
import { Queue } from "bullmq";
import type { Redis } from "ioredis";

/**
 * Hand-off to the worker (Tech Doc §20). Payloads carry ids and storage keys only, never names
 * or amounts. `enqueue` is called after the database commit, so a job never sees uncommitted rows.
 */
export interface Jobs {
  enqueue(queue: QueueName, name: string, data: Record<string, unknown>, opts?: JobOptions): Promise<void>;
  close(): Promise<void>;
}

export interface JobOptions {
  attempts?: number;
  backoff?: { type: "fixed" | "exponential"; delay: number };
  /** Stable id: adding the same job twice is a no-op. */
  jobId?: string;
  removeOnFail?: boolean;
}

export function createJobs(redis: Redis): Jobs {
  const queues = new Map<string, Queue>();
  const queueOf = (name: QueueName) => {
    let q = queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: redis });
      queues.set(name, q);
    }
    return q;
  };
  return {
    async enqueue(queue, name, data, opts = {}) {
      await queueOf(queue).add(name, data, {
        attempts: opts.attempts ?? 3,
        backoff: opts.backoff ?? { type: "exponential", delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: opts.removeOnFail ?? 5000,
        ...(opts.jobId ? { jobId: opts.jobId } : {}),
      });
    },
    async close() {
      await Promise.allSettled([...queues.values()].map((q) => q.close()));
    },
  };
}

/** Purge-files retries every 30 min for 24 h until the files are gone, then alerts (§19). */
export const PURGE_FILES_OPTS: JobOptions = { attempts: 48, backoff: { type: "fixed", delay: 30 * 60_000 } };

/** For callers that never hand work to the worker (tests, scripts). */
export const noJobs: Jobs = { enqueue: async () => {}, close: async () => {} };
