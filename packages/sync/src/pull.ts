import type { PullPage } from "@crusherdesk/api-client";
import { type ClientRow, type Entity, entityId, isEntity, type LocalDatabase } from "@crusherdesk/local-db";
import { addDays, businessDateIST } from "@crusherdesk/shared";
import { noteServerTime } from "./clock.ts";
import { storeNumberBlocks } from "./numbering.ts";
import type { SyncTransport } from "./outbox.ts";
import { ownerEntities } from "./references.ts";

const postings = new Set<Entity>(["party_postings", "cash_postings", "stock_postings"]);
const dated = [
  "trips",
  "payments",
  "expenses",
  "cash_transfers",
  "day_closings",
  "boulder_entries",
  "fuel_entries",
  "royalty_purchases",
  "stock_adjustments",
] as const;
const maxCursor = (db: LocalDatabase) => Number(db.state("cursor") ?? "0");

export function retireFile(db: LocalDatabase, id: string) {
  const local = db.one<{ local_path: string }>(
    "SELECT local_path FROM photo_queue WHERE id = ? UNION ALL SELECT local_path FROM cached_files WHERE attachment_id = ?",
    id,
    id,
  );
  db.run(
    "INSERT OR IGNORE INTO file_cleanup (attachment_id, local_path) VALUES (?, ?)",
    id,
    local?.local_path ?? null,
  );
  db.run("DELETE FROM photo_queue WHERE id = ?", id);
  db.run("DELETE FROM cached_files WHERE attachment_id = ?", id);
  db.delete("attachments", id);
}

export async function drainFileCleanup(
  db: LocalDatabase,
  remove: (id: string, path: string | null) => Promise<void>,
) {
  for (const file of db.all<{ attachment_id: string; local_path: string | null }>(
    "SELECT * FROM file_cleanup",
  )) {
    await remove(file.attachment_id, file.local_path);
    db.run("DELETE FROM file_cleanup WHERE attachment_id = ?", file.attachment_id);
  }
}

function attachmentsOf(db: LocalDatabase, entity: Entity, id: string) {
  for (const [ownerType, table] of Object.entries(ownerEntities)) {
    if (entity !== table) continue;
    const files = db.all<{ id: string }>(
      "SELECT id FROM attachments WHERE owner_type = ? AND owner_id = ? UNION SELECT id FROM photo_queue WHERE owner_type = ? AND owner_id = ?",
      ownerType,
      id,
      ownerType,
      id,
    );
    for (const file of files) retireFile(db, file.id);
  }
}

function scrubDiagnostics(db: LocalDatabase, id: string) {
  db.run(
    "DELETE FROM diag_events WHERE device_seq IN (SELECT event_id FROM diag_event_entities WHERE entity_id = ?)",
    id,
  );
}

function purge(db: LocalDatabase, entity: string, id: string) {
  scrubDiagnostics(db, id);
  if (!isEntity(entity)) return;
  if (entity === "attachments") retireFile(db, id);
  else {
    if (entity === "trips") {
      for (const item of db.all<{ id: string }>("SELECT id FROM trip_items WHERE trip_id = ?", id))
        scrubDiagnostics(db, item.id);
      db.run("DELETE FROM trip_items WHERE trip_id = ?", id);
    }
    attachmentsOf(db, entity, id);
    db.delete(entity, id);
  }
  db.run("DELETE FROM outbox WHERE entity = ? AND entity_id = ?", entity, id);
}

function field(row: ClientRow, camel: string, snake: string) {
  return row[camel] ?? row[snake];
}

/**
 * A block the server issued to this device that the device never stored (handed out with a plant
 * settings change, or a top-up whose reply was lost) has no locally used numbers: keep it for offline
 * use. A block the device already holds is never replaced, so a used number is never handed out again.
 */
function adoptBlock(db: LocalDatabase, id: string, incoming: ClientRow) {
  const seriesId = field(incoming, "seriesId", "series_id");
  const [start, end, next] = [
    field(incoming, "startNo", "start_no"),
    field(incoming, "endNo", "end_no"),
    field(incoming, "nextNo", "next_no"),
  ];
  if (typeof seriesId !== "string" || ![start, end, next].every(Number.isSafeInteger)) return;
  const series = db.one<{ prefix: string | null }>(
    "SELECT prefix FROM challan_series WHERE id = ?",
    seriesId,
  );
  if (!series?.prefix) return; // a top-up asks for its own block once the series arrives
  try {
    storeNumberBlocks(db, [
      {
        id,
        series_id: seriesId,
        plant_id: "",
        prefix: series.prefix,
        start_no: start as number,
        end_no: end as number,
        next_no: next as number,
      },
    ]);
  } catch {
    // A malformed block is ignored; the device falls back to a top-up or a server (SRV) number.
  }
}

function applyRow(db: LocalDatabase, entity: Entity, id: string, incoming: ClientRow) {
  const seq = Number(field(incoming, "serverSeq", "server_seq"));
  const current = db.row(entity, id);
  const currentVersion = current?.version;
  const incomingVersion = incoming.version;
  if (
    Number(current?.serverSeq ?? -1) >= seq ||
    (typeof currentVersion === "number" &&
      typeof incomingVersion === "number" &&
      currentVersion >= incomingVersion)
  )
    return;

  if (postings.has(entity) && field(incoming, "deletedAt", "deleted_at") != null) db.delete(entity, id);
  else if (entity === "attachments" && field(incoming, "deletedAt", "deleted_at") != null) retireFile(db, id);
  else db.replace(entity, incoming);
  if (entity === "device_number_blocks") {
    const next = field(incoming, "nextNo", "next_no");
    const exhausted =
      field(incoming, "exhaustedAt", "exhausted_at") ?? field(incoming, "deletedAt", "deleted_at");
    if (!exhausted) adoptBlock(db, id, incoming);
    if (exhausted) db.run("UPDATE local_number_blocks SET next_no = end_no + 1 WHERE id = ?", id);
    else if (typeof next === "number")
      db.run("UPDATE local_number_blocks SET next_no = MAX(next_no, ?) WHERE id = ?", next, id);
  }
}

export function applyPullPage(db: LocalDatabase, page: PullPage) {
  db.transaction(() => {
    const cursor = maxCursor(db);
    if (
      !Number.isSafeInteger(page.next_cursor) ||
      page.next_cursor < cursor ||
      (page.has_more && page.next_cursor <= cursor)
    )
      throw new Error("Invalid sync cursor");
    const events: { seq: number; apply: () => void }[] = [];
    for (const [entity, rows] of Object.entries(page.rows)) {
      if (!isEntity(entity)) continue; // a newer server can add a synced entity
      for (const row of rows) {
        const id = entityId(entity, row);
        if (!id) throw new TypeError(`Missing sync row ID for ${entity}`);
        events.push({
          seq: Number(field(row, "serverSeq", "server_seq")),
          apply: () => applyRow(db, entity, id, row),
        });
      }
    }
    for (const stone of page.tombstones)
      events.push({ seq: stone.server_seq, apply: () => purge(db, stone.entity, stone.entity_id) });
    events.sort((a, b) => a.seq - b.seq);
    for (const event of events) {
      if (!Number.isSafeInteger(event.seq) || event.seq > page.next_cursor || event.seq <= cursor)
        throw new Error("Invalid sync sequence");
      event.apply();
    }
    db.setState("cursor", String(page.next_cursor));
  });
}

export async function pullAll(db: LocalDatabase, api: Pick<SyncTransport, "pull">) {
  let more: boolean;
  do {
    const page = await api.pull({ cursor: maxCursor(db), limit: 1000 });
    noteServerTime(db, page.server_at);
    applyPullPage(db, page);
    more = page.has_more;
  } while (more);
  db.run("DELETE FROM outbox WHERE state = 'sent'");
}

export function pruneHistory(db: LocalDatabase, days: number | null, now = new Date()) {
  if (days === null) return;
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError("Invalid history window");
  const cutoff = addDays(businessDateIST(now), 1 - days);
  db.transaction(() => {
    for (const table of dated) {
      const older = db.all<{ id: string }>(
        `SELECT id FROM ${table} WHERE business_date < ?
         AND id NOT IN (SELECT entity_id FROM outbox WHERE entity = ?)`,
        cutoff,
        table,
      );
      for (const { id } of older) {
        if (table === "trips") db.run("DELETE FROM trip_items WHERE trip_id = ?", id);
        attachmentsOf(db, table, id);
        db.delete(table, id);
      }
    }
  });
}
