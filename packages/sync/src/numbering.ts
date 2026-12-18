import { type ApiClient, ApiError, type BlockOut, type RequestOptions } from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import {
  CHALLAN_BLOCK_TOPUP_AT,
  CHALLAN_SEQ_MAX,
  formatChallanNo,
  isAssignableDeviceCode,
  parseBoulderEntryNo,
  parseChallanNo,
} from "@crusherdesk/shared";
import { type StageOperation, stageOperation } from "./outbox.ts";

export function storeNumberBlocks(db: LocalDatabase, blocks: readonly BlockOut[]) {
  for (const block of blocks) {
    if (
      !block.id ||
      !block.series_id ||
      ![block.start_no, block.end_no, block.next_no].every(Number.isSafeInteger) ||
      block.start_no < 1 ||
      block.start_no > block.end_no ||
      block.end_no > CHALLAN_SEQ_MAX ||
      block.next_no < block.start_no ||
      block.next_no > block.end_no + 1 ||
      !(parseChallanNo(`${block.prefix}-001-000001`) || parseBoulderEntryNo(`${block.prefix}-001-000001`))
    )
      throw new Error("Invalid device number block");
    db.run(
      `INSERT INTO local_number_blocks (id, series_id, prefix, start_no, end_no, next_no)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET next_no = MAX(next_no, excluded.next_no)`,
      block.id,
      block.series_id,
      block.prefix,
      block.start_no,
      block.end_no,
      block.next_no,
    );
  }
}

interface Block {
  id: string;
  series_id: string;
  prefix: string;
  start_no: number;
  end_no: number;
  next_no: number;
}

/** Persist a locally consumed number in the same transaction as the trip operation. */
function allocate(db: LocalDatabase, seriesId: string, deviceCode: string) {
  if (!isAssignableDeviceCode(deviceCode)) throw new RangeError("Offline device code required");
  const block = db.one<Block>(
    "SELECT * FROM local_number_blocks WHERE series_id = ? AND next_no <= end_no ORDER BY start_no LIMIT 1",
    seriesId,
  );
  if (!block) return null;
  const challanNo = formatChallanNo(block.prefix, deviceCode, block.next_no);
  db.run("UPDATE local_number_blocks SET next_no = next_no + 1 WHERE id = ?", block.id);
  return challanNo;
}

export function stageNewTrip(
  db: LocalDatabase,
  input: Omit<StageOperation, "entity" | "action" | "baseVersion"> & {
    seriesId: string;
    deviceCode: string;
    afterStage?: (challanNo: string | null) => void;
  },
  now = new Date(),
) {
  return db.transaction(() => {
    const challanNo = allocate(db, input.seriesId, input.deviceCode);
    const status = challanNo === null ? "entered" : (input.payload?.status ?? "entered");
    const opId = stageOperation(
      db,
      {
        ...input,
        entity: "trips",
        action: "upsert",
        deviceAt: input.deviceAt ?? now.toISOString(),
        payload: {
          ...input.payload,
          device_at: input.payload?.device_at ?? input.deviceAt ?? now.toISOString(),
          challan_no: challanNo,
          status,
        },
        optimisticRow: { ...input.optimisticRow, challanNo, status },
      },
      now,
    );
    input.afterStage?.(challanNo);
    return { opId, challanNo, numberPending: challanNo === null };
  });
}

/**
 * A numbered boulder inward slip (spec §3.2): the number is consumed from the device's `boulder_in`
 * block in the same transaction as the entry. With no block (slip printing off, or the block used up)
 * the entry goes out without a number and the server assigns the next SRV one on push.
 */
type BoulderStage = Omit<StageOperation, "entity" | "action" | "baseVersion"> & {
  seriesId?: string | null;
  deviceCode?: string | null;
  afterStage?: (entryNo: string | null) => void;
};

/** Call within the caller's transaction, e.g. to stage a whole bulk batch and its one payment together. */
export function stageBoulderInTransaction(db: LocalDatabase, input: BoulderStage, now = new Date()) {
  const entryNo =
    input.seriesId && input.deviceCode && isAssignableDeviceCode(input.deviceCode)
      ? allocate(db, input.seriesId, input.deviceCode)
      : null;
  const opId = stageOperation(
    db,
    {
      ...input,
      entity: "boulder_entries",
      action: "upsert",
      deviceAt: input.deviceAt ?? now.toISOString(),
      payload: {
        ...input.payload,
        device_at: input.payload?.device_at ?? input.deviceAt ?? now.toISOString(),
        ...(entryNo ? { entry_no: entryNo } : {}),
      },
      optimisticRow: { ...input.optimisticRow, entryNo, ...(entryNo ? { seriesId: input.seriesId } : {}) },
    },
    now,
  );
  input.afterStage?.(entryNo);
  return { opId, entryNo, numberPending: entryNo === null };
}

export function stageNewBoulder(db: LocalDatabase, input: BoulderStage, now = new Date()) {
  return db.transaction(() => stageBoulderInTransaction(db, input, now));
}

/**
 * Keeps each series this login may number stocked with blocks. `allowed` skips series at plants where
 * the member may not create those entries (the server would answer `forbidden`), and one series that
 * fails does not stop the others: a network error is thrown after the rest were tried.
 */
export async function topUpNumberBlocks(
  db: LocalDatabase,
  api: Pick<ApiClient, "topUp">,
  opts?: RequestOptions,
  allowed?: (series: { plant_id: string; kind: string | null }) => boolean,
) {
  const blocks = db.all<Block>("SELECT * FROM local_number_blocks ORDER BY series_id, start_no");
  const bySeries = new Map<string, Block[]>();
  // Every dispatch series, not only the plant's current GST/royalty combination: a settings change
  // reaches the phone through /me before it can ask for numbers, and may be undone while offline.
  const eligible = db.all<{
    id: string;
    plant_id: string;
    kind: string | null;
  }>(`SELECT s.id, s.plant_id, s.kind FROM challan_series s
    LEFT JOIN plant_settings p ON p.plant_id = s.plant_id
    WHERE s.deleted_at IS NULL AND
      (CASE WHEN s.kind = 'boulder_in'
        THEN p.boulder_slip_print = 1 AND EXISTS (SELECT 1 FROM local_number_blocks b WHERE b.series_id = s.id)
        ELSE 1 END)
    ORDER BY s.id`);
  const skipped = new Set<string>();
  for (const series of eligible) {
    if (allowed && !allowed(series)) skipped.add(series.id);
    else bySeries.set(series.id, []);
  }
  const replicated = db.state("cursor") !== undefined;
  for (const block of blocks) {
    if (skipped.has(block.series_id) || (replicated && !bySeries.has(block.series_id))) continue;
    const existing = bySeries.get(block.series_id) ?? [];
    existing.push(block);
    bySeries.set(block.series_id, existing);
  }
  let failure: { error: unknown } | undefined;
  for (const [seriesId, series] of bySeries) {
    const open = series.filter((block) => block.next_no <= block.end_no);
    const current = open[0];
    if (open.length > 1) continue;
    if (
      current &&
      (current.next_no - current.start_no) / (current.end_no - current.start_no + 1) < CHALLAN_BLOCK_TOPUP_AT
    )
      continue;
    try {
      const { block } = await api.topUp(seriesId, opts);
      if (block.series_id !== seriesId) throw new Error("Number block belongs to another series");
      db.transaction(() => storeNumberBlocks(db, [block]));
    } catch (error) {
      // Refused for this series only (permission or series changed on the server): try the next one.
      if (error instanceof ApiError && (error.code === "forbidden" || error.code === "not_found")) continue;
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}
