import { ApiError, type PullPage, type SyncOperation, type SyncResult } from "@crusherdesk/api-client";
import { type ClientRow, LocalDatabase } from "@crusherdesk/local-db";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../local-db/test/sqlite.ts";
import {
  applyPullPage,
  createSyncLoop,
  discardRejected,
  drainFileCleanup,
  pendingCount,
  pruneHistory,
  pullAll,
  pushBatch,
  readLocalRow,
  recordDiagnostics,
  rejectedCount,
  rejectedOps,
  retryRejected,
  stageNewBoulder,
  stageNewTrip,
  stageOperation,
  storeNumberBlocks,
  topUpNumberBlocks,
  unsentCount,
} from "../src/index.ts";

const now = new Date("2026-12-04T19:00:00Z"); // 5 Dec in IST
const entityId = "019afa9d-1000-7000-8000-000000000007";
let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;

const page = (
  next_cursor: number,
  rows: PullPage["rows"] = {},
  has_more = false,
  tombstones: PullPage["tombstones"] = [],
): PullPage => ({ next_cursor, rows, has_more, tombstones });
const row = (id: string, version: number, serverSeq: number, extra: ClientRow = {}) => ({
  id,
  version,
  serverSeq,
  ...extra,
});
const queue = (id: string, value: ClientRow = {}) =>
  stageOperation(
    db(),
    {
      id: `op-${id}`,
      entity: "trips",
      entityId: id,
      action: "upsert",
      payload: { party_id: "p", ...value },
      optimisticRow: { id, ...value },
      traceId: `trace-${id}`,
    },
    now,
  );
const accepted = (ops: SyncOperation[]) => ({
  results: ops.map(({ op_id }): SyncResult => ({ op_id, status: "applied", version: 2 })),
});

beforeEach(() => {
  fixture = openMemory();
});
afterEach(() => fixture.raw.close());

it("QA 18 and 26 saves 40 offline trips, leaves an exhausted trip pending, and drains in creation order", async () => {
  storeNumberBlocks(db(), [
    { id: "block", series_id: "series", plant_id: "p", prefix: "P1NR", start_no: 1, end_no: 39, next_no: 1 },
  ]);
  const trips = Array.from({ length: 40 }, (_, i) =>
    stageNewTrip(
      db(),
      {
        entityId: `t${i}`,
        seriesId: "series",
        deviceCode: "001",
        payload: { status: "printed", items: [], party_id: "p" },
        optimisticRow: { partyName: "customer" },
      },
      now,
    ),
  );
  expect(trips[0]).toMatchObject({ challanNo: "P1NR-001-000001", numberPending: false });
  expect(trips[39]).toMatchObject({ challanNo: null, numberPending: true });
  expect(readLocalRow(db(), "trips", "t39")).toMatchObject({ status: "entered", challanNo: null });
  expect(pendingCount(db())).toBe(40);
  const push = vi.fn(async (ops: SyncOperation[]) => {
    expect(ops.map((op) => op.entity_id)).toEqual(Array.from({ length: 40 }, (_, i) => `t${i}`));
    expect(ops[39]).toMatchObject({ payload: { challan_no: null, status: "entered" } });
    expect(ops.every((op) => op.trace_id)).toBe(true);
    const ack = accepted(ops);
    ack.results[39]!.assigned = { challan_no: "P1NR-SRV-000040" };
    return ack;
  });
  await expect(pushBatch(db(), { push })).resolves.toBe(40);
  expect(readLocalRow(db(), "trips", "t39")).toMatchObject({ challanNo: "P1NR-SRV-000040" });
  await pullAll(db(), {
    pull: async () =>
      page(40, {
        trips: trips.map((trip, i) =>
          row(`t${i}`, 1, i + 1, { challanNo: trip.challanNo ?? "P1NR-SRV-000040" }),
        ),
      }),
  });
  expect(pendingCount(db())).toBe(0);
  expect(db().all("SELECT id FROM trips")).toHaveLength(40);
  expect(db().all("SELECT * FROM outbox")).toHaveLength(0);
});

it("QA 19 reuses op and trace IDs when the response is lost", async () => {
  const id = queue("t");
  const sent: SyncOperation[][] = [];
  const push = vi.fn(async (ops: SyncOperation[]) => {
    sent.push(ops);
    if (sent.length === 1) throw new Error("connection lost");
    return { results: [{ op_id: ops[0]!.op_id, status: "duplicate" as const, version: 2 }] };
  });
  await expect(pushBatch(db(), { push })).rejects.toThrow("connection lost");
  const restarted = new LocalDatabase(fixture.connection);
  expect(pendingCount(restarted)).toBe(1);
  await pushBatch(restarted, { push });
  expect(sent[0]).toEqual(sent[1]);
  expect(sent[1]![0]).toMatchObject({ op_id: id, trace_id: "trace-t" });
  expect(db().one("SELECT state, attempts FROM outbox")).toMatchObject({ state: "sent", attempts: 2 });
  await expect(pushBatch(db(), { push })).resolves.toBe(0);
});

it("QA 20 applies winning versions in order and safely ignores an older version", async () => {
  applyPullPage(db(), page(1, { trips: [row("trip", 1, 1, { partyName: "original" })] }));
  queue("trip", { partyName: "local" });
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  const pull = vi
    .fn()
    .mockResolvedValueOnce(
      page(3, { trips: [row("trip", 3, 3, { partyName: "other device" }), row("trip", 2, 2)] }, true),
    )
    .mockResolvedValueOnce(page(4, { trips: [row("trip", 2, 4, { partyName: "stale" })] }));
  await pushBatch(db(), { push });
  expect(readLocalRow(db(), "trips", "trip")?.partyName).toBe("local");
  await pullAll(db(), { pull });
  expect(pull.mock.calls).toEqual([[{ cursor: 1, limit: 1000 }], [{ cursor: 3, limit: 1000 }]]);
  expect(readLocalRow(db(), "trips", "trip")?.partyName).toBe("other device");
});

it("QA 21 drops a rejected edit silently and uses the latest pulled copy", async () => {
  applyPullPage(db(), page(1, { trips: [row("trip", 1, 1, { partyName: "server" })] }));
  queue("trip", { partyName: "local" });
  await pushBatch(db(), {
    push: async ([op]) => ({ results: [{ op_id: op!.op_id, status: "duplicate", code: "deleted" }] }),
  });
  expect(readLocalRow(db(), "trips", "trip")?.partyName).toBe("server");
  await pullAll(db(), {
    pull: async () => page(2, { trips: [row("trip", 2, 2, { deletedAt: now.toISOString() })] }),
  });
  expect(readLocalRow(db(), "trips", "trip")?.deletedAt).toBe(now.toISOString());
  expect(pendingCount(db())).toBe(0);
});

it("keeps an entry the server turns down on the phone; it can be sent again as a new op or removed", async () => {
  queue("late", { device_at: "2026-12-03T10:00:00+05:30" });
  queue("other");
  const push = vi.fn(async (ops: SyncOperation[]) => ({
    results: ops.map(
      (op): SyncResult =>
        op.entity_id === "late"
          ? { op_id: op.op_id, status: "rejected", code: "validation" }
          : { op_id: op.op_id, status: "rejected", code: "dependency_rejected" },
    ),
  }));
  expect(unsentCount(db())).toBe(2);
  await pushBatch(db(), { push }, now);
  expect(pendingCount(db())).toBe(0);
  expect(rejectedCount(db())).toBe(2);
  // turned-down entries still exist only on this phone, so sign-out stays blocked
  expect(unsentCount(db())).toBe(2);
  expect(rejectedOps(db())).toMatchObject([
    { opId: "op-late", entity: "trips", entityId: "late", code: "validation", rejectedAt: now.getTime() },
    { opId: "op-other", code: "dependency_rejected" },
  ]);
  expect(rejectedOps(db())[0]!.payload).toMatchObject({
    party_id: "p",
    device_at: "2026-12-03T10:00:00+05:30",
  });
  // a turned-down entry no longer shows as if it were saved
  expect(readLocalRow(db(), "trips", "late")).toBeUndefined();

  const retried = retryRejected(db(), "op-late", now);
  expect(retried).not.toBe("op-late"); // the server remembers the old op_id and would reject it again
  expect(rejectedCount(db())).toBe(1);
  expect(pendingCount(db())).toBe(1);
  expect(readLocalRow(db(), "trips", "late")).toMatchObject({ device_at: "2026-12-03T10:00:00+05:30" });
  await pushBatch(db(), { push: async (ops) => accepted(ops) }, now);
  expect(push.mock.calls).toHaveLength(1);
  expect(pendingCount(db())).toBe(0);

  discardRejected(db(), "op-other");
  expect(rejectedOps(db())).toEqual([]);
  expect(unsentCount(db())).toBe(0);
  expect(retryRejected(db(), "op-other", now)).toBeUndefined();
});

it("keeps nothing for a merged duplicate or an edit of a row someone deleted", async () => {
  queue("merged");
  queue("gone");
  await pushBatch(db(), {
    push: async ([a, b]) => ({
      results: [
        { op_id: a!.op_id, status: "rejected", code: "duplicate_key", canonical_id: "server-trip" },
        { op_id: b!.op_id, status: "rejected", code: "deleted" },
      ],
    }),
  });
  expect(rejectedCount(db())).toBe(0);
});

it("QA 22 rewrites a duplicate vehicle locally and queued payloads past the 200-op batch boundary", async () => {
  db().replace("vehicles", { id: "duplicate" });
  db().replace("vehicles", { id: "canonical", regNo: "MH11A1" });
  db().replace("trips", { id: "server-trip", vehicleId: "duplicate" });
  stageOperation(db(), { entity: "vehicles", entityId: "duplicate", action: "upsert" });
  for (let i = 0; i < 200; i++) queue(`queued${i}`, { vehicle_id: "duplicate", note: "duplicate" });
  const push = vi.fn(async (ops: SyncOperation[]) => {
    const response = accepted(ops);
    if (ops[0]!.entity === "vehicles")
      response.results[0] = {
        op_id: ops[0]!.op_id,
        status: "rejected",
        code: "duplicate_key",
        canonical_id: "canonical",
      };
    else expect(ops[0]).toMatchObject({ payload: { vehicle_id: "canonical", note: "duplicate" } });
    return response;
  });
  expect(await pushBatch(db(), { push })).toBe(200);
  expect(pendingCount(db())).toBe(1);
  expect(await pushBatch(db(), { push })).toBe(1);
  expect(db().row("vehicles", "duplicate")).toBeUndefined();
  expect(readLocalRow(db(), "vehicles", "duplicate")?.regNo).toBe("MH11A1");
  expect(db().row("trips", "server-trip")?.vehicleId).toBe("canonical");
  expect(readLocalRow(db(), "trips", "queued199")?.vehicle_id).toBe("canonical");
  queue("new", { vehicle_id: "duplicate" });
  expect(
    db().one<{ payload: string }>("SELECT payload FROM outbox WHERE entity_id = 'new'")?.payload,
  ).toContain("canonical");
});

it("rewrites party aliases in local attachments, financial references, and nested freight data", async () => {
  db().replace("parties", { id: "dup" });
  db().replace("parties", { id: "party" });
  db().replace("party_postings", { id: "posting", partyId: "dup", sourceType: "trip", sourceId: "dup" });
  stageOperation(db(), { entity: "parties", entityId: "dup", action: "upsert" });
  queue("new", { party_id: "dup", freight: { transporter_id: "dup" }, items: [{ material_id: "dup" }] });
  await pushBatch(db(), {
    push: async (ops) => ({
      results: [
        { op_id: ops[0]!.op_id, status: "duplicate", code: "duplicate_key", canonical_id: "party" },
        { op_id: ops[1]!.op_id, status: "applied" },
      ],
    }),
  });
  expect(db().row("party_postings", "posting")).toMatchObject({ partyId: "party", sourceId: "dup" });
  expect(readLocalRow(db(), "trips", "new")).toMatchObject({
    party_id: "party",
    freight: { transporter_id: "party" },
    items: [{ material_id: "dup" }],
  });
});

it("removes all retired posting types so incremental and fresh pull converge", () => {
  const types = ["party_postings", "cash_postings", "stock_postings"] as const;
  const one = Object.fromEntries(types.map((table, i) => [table, [row("old", 1, i + 1)]]));
  applyPullPage(db(), page(3, one));
  const changes = Object.fromEntries(
    types.map((table, i) => [
      table,
      [
        { id: "old", server_seq: i * 2 + 4, deleted_at: now.toISOString() },
        { id: "new", serverSeq: i * 2 + 5, deletedAt: null },
      ],
    ]),
  );
  applyPullPage(db(), page(9, changes));
  const fresh = openMemory();
  try {
    applyPullPage(
      fresh.db,
      page(
        9,
        Object.fromEntries(
          types.map((table, i) => [table, [{ id: "new", serverSeq: i * 2 + 5, deletedAt: null }]]),
        ),
      ),
    );
    for (const table of types) {
      expect(db().all(`SELECT * FROM ${table}`)).toEqual(fresh.db.all(`SELECT * FROM ${table}`));
      expect(db().row(table, "old")).toBeUndefined();
    }
  } finally {
    fresh.raw.close();
  }
});

it("tombstones remove trips, child rows, files, pending edits and matching diagnostic events", async () => {
  const unrelated = "019afa9d-1000-7000-8000-000000000008";
  applyPullPage(
    db(),
    page(4, {
      trips: [row(entityId, 1, 1)],
      trip_items: [row("item", 1, 2, { tripId: entityId })],
      attachments: [row("file", 1, 3, { ownerId: entityId, ownerType: "trip" }), row("orphan", 1, 4)],
    }),
  );
  db().run("INSERT INTO cached_files VALUES ('file', 'local/photo.jpg')");
  queue(entityId);
  recordDiagnostics(
    db(),
    [
      { lvl: "warn", evt: "sync.push", entity_ids: [entityId, unrelated] },
      { lvl: "info", evt: "sync.push", entity_ids: [unrelated] },
    ],
    now.getTime(),
  );
  applyPullPage(
    db(),
    page(7, {}, false, [
      { entity: "trips", entity_id: entityId, server_seq: 5 },
      { entity: "attachments", entity_id: "orphan", server_seq: 6 },
      { entity: "unsupported", entity_id: "nothing", server_seq: 7 },
    ]),
  );
  expect(db().all("SELECT id FROM trips")).toEqual([]);
  expect(db().all("SELECT id FROM trip_items")).toEqual([]);
  expect(db().all("SELECT id FROM attachments")).toEqual([]);
  expect(pendingCount(db())).toBe(0);
  expect(db().all("SELECT device_seq FROM diag_events")).toEqual([{ device_seq: 2 }]);
  expect(db().all("SELECT entity_id FROM diag_event_entities")).toEqual([{ entity_id: unrelated }]);
  const fail = vi.fn(async () => {
    throw new Error("storage busy");
  });
  await expect(drainFileCleanup(db(), fail)).rejects.toThrow("storage busy");
  const remove = vi.fn(async () => {});
  await drainFileCleanup(new LocalDatabase(fixture.connection), remove);
  expect(remove.mock.calls).toEqual(
    expect.arrayContaining([
      ["file", "local/photo.jpg"],
      ["orphan", null],
    ]),
  );
  expect(db().all("SELECT * FROM file_cleanup")).toEqual([]);
});

it("QA 62 prunes by IST business date and retains pending work and ledger postings", () => {
  applyPullPage(
    db(),
    page(7, {
      trips: [
        row("old", 1, 1, { businessDate: "2026-12-03" }),
        row("keep", 1, 2, { businessDate: "2026-12-04" }),
        row("pending", 1, 3, { businessDate: "2026-12-02" }),
      ],
      trip_items: [row("item", 1, 4, { tripId: "old" })],
      payments: [row("payment", 1, 5, { businessDate: "2026-12-03" })],
      party_postings: [{ id: "posting", serverSeq: 6, businessDate: "2026-12-02" }],
      attachments: [row("old-photo", 1, 7, { ownerType: "trip", ownerId: "old" })],
    }),
  );
  queue("pending");
  pruneHistory(db(), null, now);
  expect(db().row("trips", "old")).toBeDefined();
  expect(() => pruneHistory(db(), 0, now)).toThrow("history window");
  pruneHistory(db(), 2, now);
  expect(db().row("trips", "old")).toBeUndefined();
  expect(db().row("trips", "keep")).toBeDefined();
  expect(db().row("trips", "pending")).toBeDefined();
  expect(db().row("trip_items", "item")).toBeUndefined();
  expect(db().row("payments", "payment")).toBeUndefined();
  expect(db().row("attachments", "old-photo")).toBeUndefined();
  expect(db().row("party_postings", "posting")).toBeDefined();
  expect(db().state("cursor")).toBe("7");
});

it("rolls back rows and cursor on malformed pages, and keeps cached block numbers monotonic", () => {
  storeNumberBlocks(db(), [
    { id: "block", series_id: "s", plant_id: "p", prefix: "P1NR", start_no: 1, end_no: 10, next_no: 8 },
  ]);
  applyPullPage(db(), page(1, { device_number_blocks: [{ id: "block", serverSeq: 1, nextNo: 6 }] }));
  expect(db().one("SELECT next_no FROM local_number_blocks")).toMatchObject({ next_no: 8 });
  expect(() => applyPullPage(db(), page(1, {}, true))).toThrow("Invalid sync cursor");
  expect(() => applyPullPage(db(), page(8, { trips: [row("t1", 1, 7), row("t2", 1, 9)] }))).toThrow(
    "Invalid sync sequence",
  );
  expect(() => applyPullPage(db(), page(8, { trips: [{ serverSeq: 8 }] }))).toThrow("Missing sync row ID");
  expect(db().row("trips", "t1")).toBeUndefined();
  expect(db().state("cursor")).toBe("1");
  applyPullPage(
    db(),
    page(3, {
      unknown: [{ id: "ignored" }],
      device_number_blocks: [row("block", 2, 3, { exhaustedAt: now.toISOString() })],
    }),
  );
  expect(db().one("SELECT next_no FROM local_number_blocks")).toMatchObject({ next_no: 11 });
});

it("top ups at 70% and preserves allocation across repeated block delivery", async () => {
  const main = {
    id: "first",
    series_id: "s",
    plant_id: "p",
    prefix: "P1NR",
    start_no: 1,
    end_no: 10,
    next_no: 1,
  };
  const second = { ...main, id: "second", start_no: 11, end_no: 20, next_no: 11 };
  storeNumberBlocks(db(), [main]);
  const topUp = vi.fn(async () => ({ block: second }));
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp).not.toHaveBeenCalled();
  for (let i = 0; i < 7; i++) stageNewTrip(db(), { entityId: `t${i}`, seriesId: "s", deviceCode: "001" });
  storeNumberBlocks(db(), [main]);
  await topUpNumberBlocks(db(), { topUp });
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp).toHaveBeenCalledTimes(1);
  expect(db().one("SELECT next_no FROM local_number_blocks WHERE id = 'first'")).toMatchObject({
    next_no: 8,
  });
  expect(() => storeNumberBlocks(db(), [{ ...main, prefix: "bad" }])).toThrow("Invalid device number block");
  expect(() => stageNewTrip(db(), { entityId: "bad", seriesId: "s", deviceCode: "WEB" })).toThrow(
    "device code",
  );
});

it("requests an initial block for every synced dispatch series, current combination or not", async () => {
  db().replace("plant_settings", { plantId: "p", gstEnabled: true, royaltyMode: "per_trip" });
  db().replace("challan_series", {
    id: "series-gst",
    plantId: "p",
    prefix: "P1GR",
    gst: true,
    royalty: true,
  });
  // A series from before royalty was switched on: kept ready in case it is switched off again.
  db().replace("challan_series", { id: "old", plantId: "p", prefix: "P1N-", gst: false, royalty: false });
  db().replace("challan_series", {
    id: "gone",
    plantId: "p",
    prefix: "P1NR",
    gst: false,
    royalty: true,
    deletedAt: "2026-12-01T00:00:00Z",
  });
  db().setState("cursor", "20");
  const prefixes: Record<string, string> = { "series-gst": "P1GR", old: "P1N-" };
  const topUp = vi.fn(async (series: string) => ({
    block: {
      id: `block-${series}`,
      series_id: series,
      plant_id: "p",
      prefix: prefixes[series]!,
      start_no: 1,
      end_no: 10,
      next_no: 1,
    },
  }));
  await topUpNumberBlocks(db(), { topUp });
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp.mock.calls).toEqual([
    ["old", undefined],
    ["series-gst", undefined],
  ]);
  const trip = stageNewTrip(db(), { entityId: "t", seriesId: "series-gst", deviceCode: "001" });
  expect(trip.challanNo).toBe("P1GR-001-000001");
  expect(stageNewTrip(db(), { entityId: "t2", seriesId: "old", deviceCode: "001" }).challanNo).toBe(
    "P1N--001-000001",
  );
});

it("tops up only series the login may number, and one refused series does not stop the rest", async () => {
  db().replace("challan_series", { id: "a", plantId: "pa", prefix: "PAN-", gst: false, royalty: false });
  db().replace("challan_series", { id: "b", plantId: "pb", prefix: "PBN-", gst: false, royalty: false });
  db().replace("challan_series", { id: "c", plantId: "pc", prefix: "PCN-", gst: false, royalty: false });
  db().setState("cursor", "20");
  const topUp = vi.fn(async (series: string) => {
    if (series === "b") throw new ApiError(403, "forbidden", "errors.forbidden", {}, "t", null);
    return {
      block: {
        id: `block-${series}`,
        series_id: series,
        plant_id: `p${series}`,
        prefix: `P${series.toUpperCase()}N-`,
        start_no: 1,
        end_no: 10,
        next_no: 1,
      },
    };
  });
  await topUpNumberBlocks(db(), { topUp }, undefined, (s) => s.plant_id !== "pa");
  expect(topUp.mock.calls.map(([id]) => id)).toEqual(["b", "c"]);
  expect(db().all("SELECT series_id FROM local_number_blocks")).toEqual([{ series_id: "c" }]);
});

it("keeps one active loop and enforces client-side spacing across batches", async () => {
  for (let i = 0; i < 201; i++) queue(`batch${i}`);
  let stamp = 0;
  const wait = vi.fn(async (ms: number) => {
    stamp += ms;
  });
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  const sync = createSyncLoop(
    db(),
    {
      push,
      pull: async () => page(0),
      topUp: async () => {
        throw new Error("no blocks");
      },
    },
    { wait, now: () => stamp, historyDays: () => null },
  );
  const current = sync();
  expect(sync()).toBe(current);
  await current;
  expect(push.mock.calls.map(([ops]) => ops.length)).toEqual([200, 1]);
  expect(wait).toHaveBeenCalledExactlyOnceWith(550);
  expect(db().all("SELECT * FROM outbox")).toEqual([]);
});

it("keeps the batch pending if acknowledgements are reordered", async () => {
  queue("first");
  queue("second");
  await expect(
    pushBatch(db(), { push: async (ops) => ({ results: accepted(ops).results.reverse() }) }),
  ).rejects.toThrow("Malformed sync push result");
  expect(pendingCount(db())).toBe(2);
});

it("holds a trip and its dependent ops until the required photo uploads while unrelated rows sync", async () => {
  db().run(
    "INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    "proof",
    "trip",
    "protected",
    "p",
    "proof",
    "/private/photo.jpg",
    128,
    0,
    "trace",
  );
  queue("protected", { proof_ids: ["proof"] });
  stageOperation(db(), {
    entity: "payments",
    entityId: "gate",
    action: "upsert",
    payload: { trip_id: "protected" },
  });
  stageOperation(db(), {
    entity: "trips",
    entityId: "protected",
    action: "upsert",
    payload: { print_only: true },
  });
  queue("unrelated");
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  await expect(pushBatch(db(), { push })).resolves.toBe(1);
  expect(push.mock.calls[0]?.[0].map((op) => op.entity_id)).toEqual(["unrelated"]);
  db().run("DELETE FROM photo_queue WHERE id = ?", "proof");
  await expect(pushBatch(db(), { push })).resolves.toBe(3);
  expect(push.mock.calls[1]?.[0].map((op) => op.entity_id)).toEqual(["protected", "gate", "protected"]);
});

it("boulder slips: numbered from the device's boulder_in block offline, SRV number comes back on push", async () => {
  storeNumberBlocks(db(), [
    { id: "bb", series_id: "bs", plant_id: "p", prefix: "A1IN", start_no: 1, end_no: 2, next_no: 1 },
  ]);
  const stage = (id: string) =>
    stageNewBoulder(
      db(),
      { entityId: id, seriesId: "bs", deviceCode: "003", payload: { plant_id: "p", billing: "per_trip" } },
      now,
    );
  const a = stage("b1");
  const b = stage("b2");
  const c = stage("b3"); // block used up: goes out unnumbered
  expect([a.entryNo, b.entryNo, c.entryNo]).toEqual(["A1IN-003-000001", "A1IN-003-000002", null]);
  expect(c.numberPending).toBe(true);
  expect(readLocalRow(db(), "boulder_entries", "b1")).toMatchObject({ entryNo: "A1IN-003-000001" });
  const push = vi.fn(async (ops: SyncOperation[]) => {
    expect(ops[0]).toMatchObject({ payload: { entry_no: "A1IN-003-000001" } });
    expect(ops[2]!.payload).not.toHaveProperty("entry_no");
    const ack = accepted(ops);
    ack.results[2]!.assigned = { entry_no: "A1IN-SRV-000009" };
    return ack;
  });
  await pushBatch(db(), { push });
  expect(readLocalRow(db(), "boulder_entries", "b3")).toMatchObject({ entryNo: "A1IN-SRV-000009" });
  // no series (slip printing off) or no assignable device code: never numbered, never throws
  expect(stageNewBoulder(db(), { entityId: "b4" }, now).entryNo).toBeNull();
  expect(
    stageNewBoulder(db(), { entityId: "b5", seriesId: "bs", deviceCode: "WEB" }, now).entryNo,
  ).toBeNull();
});

it("boulder_in series are topped up only while the plant prints slips and the device holds a block", async () => {
  db().replace("plant_settings", { plantId: "p", boulderSlipPrint: false });
  db().replace("challan_series", {
    id: "bs",
    plantId: "p",
    prefix: "A1IN",
    kind: "boulder_in",
    gst: false,
    royalty: false,
  });
  db().setState("cursor", "20");
  const block = {
    id: "bb",
    series_id: "bs",
    plant_id: "p",
    prefix: "A1IN",
    start_no: 1,
    end_no: 10,
    next_no: 8,
  };
  const topUp = vi.fn(async () => ({
    block: { ...block, id: "bb2", start_no: 11, end_no: 20, next_no: 11 },
  }));
  storeNumberBlocks(db(), [block]);
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp).not.toHaveBeenCalled(); // slips off
  db().replace("plant_settings", { plantId: "p", boulderSlipPrint: true });
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp).toHaveBeenCalledExactlyOnceWith("bs", undefined);
  // a device that never got a boulder block does not ask for one
  db().run("DELETE FROM local_number_blocks");
  topUp.mockClear();
  await topUpNumberBlocks(db(), { topUp });
  expect(topUp).not.toHaveBeenCalled();
});

it("pulls boulder_rates and the extended boulder entries into SQLite, and a later pull replaces a re-priced entry", () => {
  applyPullPage(
    db(),
    page(5, {
      boulder_rates: [
        row("r1", 1, 1, {
          supplierId: "s",
          billing: "per_ton",
          ratePaise: 85_000,
          transportPaise: 0,
          effectiveFrom: "2026-12-01",
        }),
      ],
      boulder_entries: [
        row("b1", 1, 2, {
          pricingSource: "rate_missing",
          amountPaise: 0,
          status: "active",
          entryNo: "A1IN-003-000001",
        }),
      ],
      challan_series: [row("cs", 1, 3, { plantId: "p", prefix: "A1IN", kind: "boulder_in" })],
      plant_settings: [{ plantId: "p", version: 1, serverSeq: 4, boulderSlipPrint: true }],
    } as PullPage["rows"]),
  );
  expect(db().row("boulder_rates", "r1")).toMatchObject({ ratePaise: 85_000, billing: "per_ton" });
  expect(db().row("boulder_entries", "b1")).toMatchObject({
    pricingSource: "rate_missing",
    entryNo: "A1IN-003-000001",
  });
  expect(db().row("challan_series", "cs")).toMatchObject({ kind: "boulder_in" });
  expect(db().row("plant_settings", "p")).toMatchObject({ boulderSlipPrint: true });
  applyPullPage(
    db(),
    page(6, {
      boulder_entries: [row("b1", 2, 6, { pricingSource: "server", amountPaise: 850_000, status: "active" })],
    }),
  );
  expect(db().row("boulder_entries", "b1")).toMatchObject({ pricingSource: "server", amountPaise: 850_000 });
  // a Hide Money device is sent no rates: nothing to clear, and the entries carry no money columns
  applyPullPage(db(), page(7, { boulder_entries: [row("b2", 1, 7, { status: "active" })] }));
  expect(db().row("boulder_entries", "b2")).toMatchObject({ amountPaise: null, ratePaise: null });
});

it("pulls machinery and fuel_entries into SQLite; a Hide Money pull has no amount and a later pull replaces the row", () => {
  applyPullPage(
    db(),
    page(5, {
      machinery: [row("m1", 1, 1, { name: "JCB 3DX", category: "loader", plantId: null, active: true })],
      fuel_entries: [
        row("f1", 1, 2, {
          plantId: "p",
          machineryId: "m1",
          litresMilli: 60_000,
          hourMeterTenth: 1250,
          status: "active",
          businessDate: "2026-12-05",
          deviceAt: "2026-12-05T06:30:00.000Z",
        }),
      ],
    } as PullPage["rows"]),
  );
  expect(db().row("machinery", "m1")).toMatchObject({ name: "JCB 3DX", active: true });
  expect(db().row("fuel_entries", "f1")).toMatchObject({
    machineryId: "m1",
    litresMilli: 60_000,
    amountPaise: null,
    hourMeterTenth: 1250,
  });
  applyPullPage(
    db(),
    page(6, {
      fuel_entries: [
        row("f1", 2, 6, { plantId: "p", machineryId: "m1", litresMilli: 55_000, status: "cancelled" }),
      ],
    } as PullPage["rows"]),
  );
  expect(db().row("fuel_entries", "f1")).toMatchObject({
    version: 2,
    litresMilli: 55_000,
    status: "cancelled",
    hourMeterTenth: null,
  });
});

it("diesel entries wait for their photo (proof_ids), later edits of the same entry wait too, and other rows sync", async () => {
  db().run(
    "INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    "fuel-proof",
    "fuel",
    "f1",
    "p",
    "photo",
    "/private/slip.jpg",
    128,
    0,
    "trace",
  );
  const stageFuel = (payload: ClientRow, id = "f1") =>
    stageOperation(
      db(),
      {
        entity: "fuel_entries",
        entityId: id,
        action: "upsert",
        payload: { plant_id: "p", vehicle_id: "v", litres_milli: 40_000, ...payload },
        optimisticRow: { id, plantId: "p", litresMilli: payload.litres_milli ?? 40_000 },
      },
      now,
    );
  stageFuel({ proof_ids: ["fuel-proof"] });
  stageFuel({ litres_milli: 41_000 }); // an edit of the same entry stays behind its photo
  stageFuel({}, "f2"); // own diesel without a photo requirement
  queue("unrelated");
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  await expect(pushBatch(db(), { push })).resolves.toBe(2);
  expect(push.mock.calls[0]?.[0].map((op) => op.entity_id)).toEqual(["f2", "unrelated"]);
  db().run("DELETE FROM photo_queue WHERE id = ?", "fuel-proof");
  await expect(pushBatch(db(), { push })).resolves.toBe(2);
  expect(push.mock.calls[1]?.[0].map((op) => `${op.entity}:${op.entity_id}`)).toEqual([
    "fuel_entries:f1",
    "fuel_entries:f1",
  ]);
  expect(readLocalRow(db(), "fuel_entries", "f1")).toMatchObject({ litresMilli: 41_000 });
});

const holdPhoto = (id: string, owner: string, ownerType = "trip") =>
  db().run(
    "INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    ownerType,
    owner,
    "p",
    "proof",
    `/private/${id}.jpg`,
    128,
    0,
    "trace",
  );

it("the loop ends and still pulls when every pending op waits for a photo", async () => {
  holdPhoto("held-photo", "held");
  queue("held", { proof_ids: ["held-photo"] });
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  const pull = vi
    .fn()
    .mockResolvedValueOnce(page(5, { trips: [row("other", 1, 5)] }))
    .mockResolvedValue(page(5));
  const topUp = vi.fn();
  const wait = vi.fn(async () => {});
  const sync = createSyncLoop(db(), { push, pull, topUp }, { wait, historyDays: () => null });
  await expect(sync()).resolves.toBeUndefined();
  expect(push).not.toHaveBeenCalled();
  expect(pull).toHaveBeenCalledOnce();
  expect(db().row("trips", "other")).toBeDefined();
  expect(pendingCount(db())).toBe(1);
  // A second run (e.g. the next interval) still returns instead of spinning.
  await expect(sync()).resolves.toBeUndefined();
  expect(push).not.toHaveBeenCalled();
  expect(pull).toHaveBeenCalledTimes(2);
  expect(wait.mock.calls.length).toBeLessThanOrEqual(2);
});

it("a held op pushes on the next run once its photo has uploaded; free ops go first", async () => {
  holdPhoto("held-photo", "held");
  queue("free-before");
  queue("held", { proof_ids: ["held-photo"] });
  stageOperation(db(), {
    entity: "payments",
    entityId: "gate",
    action: "upsert",
    payload: { trip_id: "held" },
  });
  queue("free-after");
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  let stamp = 0;
  const sync = createSyncLoop(
    db(),
    { push, pull: async () => page(0), topUp: vi.fn() },
    {
      wait: async (ms) => {
        stamp += ms;
      },
      now: () => stamp,
      historyDays: () => null,
    },
  );
  await sync();
  expect(push.mock.calls.map(([ops]) => ops.map((op) => op.entity_id))).toEqual([
    ["free-before", "free-after"],
  ]);
  expect(pendingCount(db())).toBe(2);
  db().run("DELETE FROM photo_queue WHERE id = 'held-photo'"); // uploaded
  await sync();
  expect(push.mock.calls[1]?.[0].map((op) => op.entity_id)).toEqual(["held", "gate"]);
  expect(pendingCount(db())).toBe(0);
});

it("a failed push still pulls, then rejects the run so the caller can mark sync unhealthy and retry", async () => {
  holdPhoto("held-photo", "held");
  queue("held", { proof_ids: ["held-photo"] });
  queue("free");
  const pull = vi.fn(async () => page(0));
  const sync = createSyncLoop(
    db(),
    {
      push: async () => {
        throw new TypeError("Network request failed");
      },
      pull,
      topUp: vi.fn(),
    },
    { wait: async () => {}, historyDays: () => null },
  );
  await expect(sync()).rejects.toThrow("Network request failed");
  // Downloads still run, so a push the server keeps failing never cuts the phone off from new data.
  expect(pull).toHaveBeenCalled();
  expect(pendingCount(db())).toBe(2);
});

it("a boulder payment waits behind its entry's photo instead of reaching the server first", async () => {
  holdPhoto("boulder-photo", "b1", "boulder");
  const stageBoulder = (id: string, proof?: string) =>
    stageNewBoulder(
      db(),
      {
        entityId: id,
        payload: { plant_id: "p", billing: "per_trip", proof_ids: proof ? [proof] : undefined },
      },
      now,
    );
  const stagePaid = (id: string, entry: string) =>
    stageOperation(db(), {
      entity: "payments",
      entityId: id,
      action: "upsert",
      payload: { direction: "out", amount_paise: 50_000, boulder_entry_id: entry },
    });
  stageBoulder("b1", "boulder-photo");
  stageBoulder("b1-batch"); // same bulk batch, its own row: not held
  stagePaid("pay-held", "b1");
  stageBoulder("b2");
  stagePaid("pay-free", "b2");
  // The server answers not_found for a payment whose entry it has not seen; that would drop the op.
  const seen = new Set<string>();
  const push = vi.fn(async (ops: SyncOperation[]) => ({
    results: ops.map((op): SyncResult => {
      if (op.entity === "boulder_entries") seen.add(op.entity_id);
      const entry = op.payload?.boulder_entry_id as string | undefined;
      return entry && !seen.has(entry)
        ? { op_id: op.op_id, status: "rejected", code: "not_found" }
        : { op_id: op.op_id, status: "applied", version: 1 };
    }),
  }));
  await expect(pushBatch(db(), { push })).resolves.toBe(3);
  expect(push.mock.calls[0]?.[0].map((op) => op.entity_id)).toEqual(["b1-batch", "b2", "pay-free"]);
  await expect(push.mock.results[0]?.value).resolves.toMatchObject({
    results: [{ status: "applied" }, { status: "applied" }, { status: "applied" }],
  });
  expect(pendingCount(db())).toBe(2);
  await expect(pushBatch(db(), { push })).resolves.toBe(0); // photo still queued
  db().run("DELETE FROM photo_queue WHERE id = 'boulder-photo'");
  await expect(pushBatch(db(), { push })).resolves.toBe(2);
  expect(push.mock.calls[1]?.[0].map((op) => op.entity_id)).toEqual(["b1", "pay-held"]);
  expect(db().all("SELECT state FROM outbox WHERE entity = 'payments'")).toEqual([
    { state: "sent" },
    { state: "sent" },
  ]);
});

it("a payment linked to a trip and a boulder entry with no photo is never held", async () => {
  holdPhoto("other-photo", "unrelated-trip");
  queue("unrelated-trip", { proof_ids: ["other-photo"] });
  stageOperation(db(), {
    entity: "payments",
    entityId: "gate",
    action: "upsert",
    payload: { trip_id: "t-free", boulder_entry_id: "b-free" },
  });
  const push = vi.fn(async (ops: SyncOperation[]) => accepted(ops));
  await expect(pushBatch(db(), { push })).resolves.toBe(1);
  expect(push.mock.calls[0]?.[0].map((op) => op.entity_id)).toEqual(["gate"]);
});

it("adopts a block the server issued with a settings change, in the same pull, for offline numbering", async () => {
  applyPullPage(
    db(),
    page(12, {
      plant_settings: [row("p", 2, 10, { plantId: "p", gstEnabled: false, royaltyMode: "per_trip" })],
      challan_series: [row("royalty", 1, 11, { plantId: "p", prefix: "P1NR", gst: false, royalty: true })],
      device_number_blocks: [
        row("issued", 1, 12, { seriesId: "royalty", startNo: 2001, endNo: 3000, nextNo: 2001 }),
      ],
    }),
  );
  // The network is gone before any top-up: the trip is still numbered.
  const topUp = vi.fn(async () => {
    throw new TypeError("Network request failed");
  });
  await expect(topUpNumberBlocks(db(), { topUp })).resolves.toBeUndefined();
  expect(topUp).not.toHaveBeenCalled();
  expect(stageNewTrip(db(), { entityId: "t", seriesId: "royalty", deviceCode: "001" }, now).challanNo).toBe(
    "P1NR-001-002001",
  );
});

it("never re-adopts a held block, an exhausted block or a block whose series has not arrived", () => {
  storeNumberBlocks(db(), [
    { id: "held", series_id: "s", plant_id: "p", prefix: "P1N-", start_no: 1, end_no: 10, next_no: 1 },
  ]);
  for (let i = 0; i < 4; i++) stageNewTrip(db(), { entityId: `t${i}`, seriesId: "s", deviceCode: "001" });
  applyPullPage(
    db(),
    page(5, {
      challan_series: [row("s", 1, 1, { plantId: "p", prefix: "P1N-" })],
      device_number_blocks: [
        // the server has not seen the offline numbers yet: the local position must win
        row("held", 1, 2, { seriesId: "s", startNo: 1, endNo: 10, nextNo: 1 }),
        row("spent", 1, 3, {
          seriesId: "s",
          startNo: 11,
          endNo: 20,
          nextNo: 21,
          exhaustedAt: "2026-12-04T00:00:00Z",
        }),
        row("unknown-series", 1, 4, { seriesId: "later", startNo: 1, endNo: 10, nextNo: 1 }),
        row("broken", 1, 5, { seriesId: "s", startNo: 30, endNo: 20, nextNo: 30 }),
      ],
    }),
  );
  expect(db().all("SELECT id, next_no FROM local_number_blocks ORDER BY id")).toEqual([
    { id: "held", next_no: 5 },
  ]);
  expect(stageNewTrip(db(), { entityId: "next", seriesId: "s", deviceCode: "001" }).challanNo).toBe(
    "P1N--001-000005",
  );
});
