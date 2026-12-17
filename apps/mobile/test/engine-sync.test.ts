import { type ApiClient, ApiError, type Me, type SyncOperation } from "@crusherdesk/api-client";
import { pendingCount, stageOperation } from "@crusherdesk/sync";
import { afterEach, beforeEach, expect, it, type Mock, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import { cabinEngine, type EngineState, type Files } from "../src/core/engine.ts";
import type { CabinSession } from "../src/core/session.ts";

let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
const now = new Date("2026-12-05T08:00:00Z").getTime();
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(db());
  db().setState("cursor", "1");
});
afterEach(() => fixture.raw.close());

const me: Me = {
  user: { id: "driver", name: "Driver", phone: null, language: "mr", mustChangePassword: false },
  twoFactorEnabled: false,
  company: { name: "Shree Stone", code: "SHREE" },
  appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
  plants: [],
  membership: { plantIds: ["plant"], role: "operator", hideMoney: false, historyDays: 2, permissions: {} },
};

function fakeApi(overrides: Partial<Record<keyof ApiClient, Mock>> = {}) {
  const sent: string[][] = [];
  const api = {
    me: vi.fn(async () => me),
    push: vi.fn(async (ops: SyncOperation[]) => {
      sent.push(ops.map((op) => `${op.entity}:${op.entity_id}`));
      return { results: ops.map((op) => ({ op_id: op.op_id, status: "applied" as const, version: 1 })) };
    }),
    pull: vi.fn(async () => ({ next_cursor: 1, rows: {}, has_more: false, tombstones: [] })),
    topUp: vi.fn(),
    upload: vi.fn(async (body: { id: string }) => ({ id: body.id, upload_url: `https://files/${body.id}` })),
    putFile: vi.fn(async () => undefined),
    confirmUpload: vi.fn(async () => ({})),
    openSupportCase: vi.fn(async () => ({ case_no: "CD-1" })),
    diagnostics: vi.fn(async () => ({ last_seq: 1 })),
    requestOcr: vi.fn(),
    ocrStatus: vi.fn(),
    signTrip: vi.fn(),
    ...overrides,
  };
  return { api, sent };
}

const files: Files = {
  capacity: () => ({ totalBytes: 100, usedBytes: 0 }),
  compress: vi.fn(),
  read: vi.fn(async () => new ArrayBuffer(128)),
  remove: vi.fn(async () => undefined),
};

function engineWith(api: ReturnType<typeof fakeApi>["api"]) {
  const states: EngineState[] = [];
  const session = {
    db: db(),
    api: api as unknown as ApiClient,
    close: vi.fn(),
    me,
    device: { id: "phone", userId: "driver", code: "001", origin: "https://cabin.example" },
    vault: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), salt: () => "salt", hash: vi.fn() },
  } as unknown as CabinSession;
  const engine = cabinEngine({
    session,
    files,
    now: () => now,
    onChange: (state) => states.push(state),
    onIdentity: vi.fn(),
    onExit: vi.fn(async () => {}),
  });
  return { engine, states, session };
}

/** A trip whose op carries a photo that has not uploaded yet, plus a gate payment that depends on it. */
function heldTrip(id = "held", photo = "photo-1") {
  db().run(
    "INSERT INTO photo_queue (id, owner_type, owner_id, plant_id, kind, local_path, bytes, next_attempt_at, trace_id) VALUES (?, 'trip', ?, 'plant', 'weigh_slip', ?, 128, 0, 'trace')",
    photo,
    id,
    `/photos/${photo}.jpg`,
  );
  stageOperation(db(), { entity: "trips", entityId: id, action: "upsert", payload: { proof_ids: [photo] } });
  stageOperation(db(), {
    entity: "payments",
    entityId: `${id}-gate`,
    action: "upsert",
    payload: { trip_id: id },
  });
}

it("uploads a held trip's photo, then pushes the trip in another run without waiting for the interval", async () => {
  const { api, sent } = fakeApi();
  heldTrip();
  stageOperation(db(), { entity: "vehicles", entityId: "free", action: "upsert", payload: {} });
  const { engine, states } = engineWith(api);
  try {
    engine.network(true);
    await vi.waitFor(() => expect(pendingCount(db())).toBe(0));
    expect(sent.flat()).toEqual(["vehicles:free", "trips:held", "payments:held-gate"]);
    expect(api.confirmUpload).toHaveBeenCalledExactlyOnceWith("photo-1", { traceId: "trace" });
    expect(db().all("SELECT id FROM photo_queue")).toEqual([]);
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ online: true, pending: 0 }));
  } finally {
    await engine.stop();
  }
});

it.each([
  ["a network error", new TypeError("Network request failed")],
  ["a server error", new ApiError(500, "internal", "boom", {}, "", null)],
])(
  "a photo upload that fails with %s leaves the op held but sync finishes and stays online",
  async (_, error) => {
    const { api, sent } = fakeApi({
      upload: vi.fn(async () => {
        throw error;
      }),
    });
    heldTrip();
    stageOperation(db(), { entity: "vehicles", entityId: "free", action: "upsert", payload: {} });
    const { engine, states } = engineWith(api);
    try {
      engine.network(true);
      await engine.tick();
      await vi.waitFor(() =>
        expect(db().one("SELECT attempts FROM photo_queue")).toMatchObject({ attempts: 1 }),
      );
      expect(sent.flat()).toEqual(["vehicles:free"]);
      expect(api.pull).toHaveBeenCalled();
      expect(pendingCount(db())).toBe(2);
      // Backed off: the photo waits at least 5 s before the next try.
      expect(
        db().one<{ next_attempt_at: number }>("SELECT next_attempt_at FROM photo_queue")!.next_attempt_at,
      ).toBeGreaterThanOrEqual(now + 5000);
      await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ online: true, pending: 2 }));
      // The next interval run is not stuck either.
      await engine.tick();
      expect(api.pull.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      await engine.stop();
    }
  },
);

it("a session that expires during the photo upload still exits instead of looping", async () => {
  const { api } = fakeApi({
    upload: vi.fn(async () => {
      throw new ApiError(401, "unauthorized", "expired", {}, "", null);
    }),
  });
  heldTrip();
  const onExit = vi.fn(async () => {});
  const session = {
    db: db(),
    api: api as unknown as ApiClient,
    close: vi.fn(),
    me,
    device: { id: "phone", userId: "driver", code: "001", origin: "https://cabin.example" },
    vault: {},
  } as unknown as CabinSession;
  const engine = cabinEngine({
    session,
    files,
    now: () => now,
    onChange: vi.fn(),
    onIdentity: vi.fn(),
    onExit,
  });
  try {
    engine.network(true);
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith("expired"));
    expect(engine.active).toBe(false);
  } finally {
    await engine.stop();
  }
});

it("a support case the server fails on keeps the status online and diagnostics still upload", async () => {
  const { api } = fakeApi({
    openSupportCase: vi.fn(async () => {
      throw new ApiError(500, "internal", "boom", {}, "", null);
    }),
  });
  db().run(
    "INSERT INTO diag_events (device_seq, body, bytes, captured_at) VALUES (1, ?, 30, ?)",
    JSON.stringify({ lvl: "info", evt: "action.tap", data: { action: "trip.save" } }),
    now - 1000,
  );
  const { engine, states } = engineWith(api);
  try {
    engine.network(true);
    engine.report({ id: "019afa9d-1000-7000-8000-0000000000c1", category: "print" });
    await vi.waitFor(() => expect(api.diagnostics).toHaveBeenCalled());
    // the periodic diagnostics batch went, not a case upload
    expect(api.diagnostics.mock.calls[0]?.[1]).toBeUndefined();
    await vi.waitFor(() =>
      expect(db().one("SELECT attempts FROM cabin_cases")).toMatchObject({ attempts: 1 }),
    );
    await engine.tick();
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ online: true }));
    expect(states.slice(1).every((state) => state.online)).toBe(true);
  } finally {
    await engine.stop();
  }
});

it("a support case refused with 401 signs the operator out", async () => {
  const { api } = fakeApi({
    openSupportCase: vi.fn(async () => {
      throw new ApiError(401, "unauthorized", "expired", {}, "", null);
    }),
  });
  const onExit = vi.fn(async () => {});
  const session = {
    db: db(),
    api: api as unknown as ApiClient,
    close: vi.fn(),
    me,
    device: { id: "phone", userId: "driver", code: "001", origin: "https://cabin.example" },
    vault: {},
  } as unknown as CabinSession;
  const engine = cabinEngine({
    session,
    files,
    now: () => now,
    onChange: vi.fn(),
    onIdentity: vi.fn(),
    onExit,
  });
  try {
    engine.network(true);
    engine.report({ id: "019afa9d-1000-7000-8000-0000000000c2", category: "print" });
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith("expired"));
    expect(db().all("SELECT id FROM cabin_cases")).toHaveLength(1);
  } finally {
    await engine.stop();
  }
});

it("switches language offline and keeps the latest selection through failed and stale identity refreshes", async () => {
  const setLanguage = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ language: "hi" });
  const { api } = fakeApi({ setLanguage });
  const { engine, session } = engineWith(api);
  try {
    engine.chooseLanguage("en");
    expect(session.me.user.language).toBe("en");
    expect(JSON.parse(db().state("cabin.identity")!).user.language).toBe("en");
    expect(setLanguage).not.toHaveBeenCalled();
    engine.network(true);
    await engine.tick();
    expect(session.me.user.language).toBe("en");
    expect(db().state("cabin.pendingLanguage")).toBe("en");
    engine.chooseLanguage("hi");
    await engine.tick();
    expect(setLanguage).toHaveBeenLastCalledWith("hi");
    expect(session.me.user.language).toBe("hi");
    expect(db().state("cabin.pendingLanguage")).toBe("");
  } finally {
    await engine.stop();
  }
});
