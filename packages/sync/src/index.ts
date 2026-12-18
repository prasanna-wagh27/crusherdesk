import type { ApiClient } from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { topUpNumberBlocks } from "./numbering.ts";
import { pendingCount, pushBatch } from "./outbox.ts";
import { pruneHistory, pullAll } from "./pull.ts";

export * from "./clock.ts";
export * from "./diagnostics.ts";
export * from "./numbering.ts";
export * from "./outbox.ts";
export * from "./photos.ts";
export * from "./pull.ts";

const PUSH_GAP_MS = 550;
export const SYNC_INTERVAL_MS = 15_000;
export const DIAGNOSTICS_INTERVAL_MS = 5 * 60_000;

export function createSyncLoop(
  db: LocalDatabase,
  api: Pick<ApiClient, "topUp" | "push" | "pull">,
  options: {
    historyDays: () => number | null;
    numberBlocks?: () => boolean;
    /** Series this login may number: dispatch series need trip.create, boulder slips boulder.create. */
    numberSeries?: (series: { plant_id: string; kind: string | null }) => boolean;
    now?: () => number;
    wait?: (milliseconds: number) => Promise<void>;
  },
) {
  const now = options.now ?? Date.now;
  const wait =
    options.wait ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  let active: Promise<void> | undefined;
  let lastPush = -Infinity;

  async function run() {
    // A failed upload must not also stop downloads: the phone still gets the server's changes, and
    // the upload error is reported once the pull has run.
    let pushFailed: { error: unknown } | undefined;
    try {
      while (pendingCount(db) > 0) {
        const gap = PUSH_GAP_MS - (now() - lastPush);
        if (gap > 0) await wait(gap);
        lastPush = now();
        // Zero sent: every pending op waits for a photo. Pull and top up anyway; a later run pushes them.
        if ((await pushBatch(db, api)) === 0) break;
      }
    } catch (error) {
      pushFailed = { error };
    }
    await pullAll(db, api);
    pruneHistory(db, options.historyDays(), new Date(now()));
    if (options.numberBlocks?.() ?? true) await topUpNumberBlocks(db, api, undefined, options.numberSeries);
    if (pushFailed) throw pushFailed.error;
  }

  // Call upon a save, connectivity/focus changes and on the interval while online.
  // Auxiliary queues can run separately, even when this work is throttled.
  return () => {
    active ??= run().finally(() => {
      active = undefined;
    });
    return active;
  };
}
