import { ApiError } from "@crusherdesk/api-client";
import { newId } from "@crusherdesk/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { queueCase, sendCases } from "../src/core/background.ts";
import { installCabinTables } from "../src/core/catalog.ts";

let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
const now = new Date("2026-12-05T08:00:00Z").getTime();
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(db());
});
afterEach(() => fixture.raw.close());

const apiError = (status: number, code: string, retryAfterMs: number | null = null) =>
  new ApiError(status, code as ApiError["code"], code, {}, "", retryAfterMs);
const cases = () =>
  db().all<{ id: string; attempts: number; next_attempt: number }>(
    "SELECT id, attempts, next_attempt FROM cabin_cases ORDER BY rowid",
  );
const queue = () => {
  const id = newId();
  queueCase(db(), { id, category: "print", happened_at: new Date(now).toISOString() });
  return id;
};

it("a server error keeps the case, backs off exponentially and sends it once the wait is over", async () => {
  const id = queue();
  const openSupportCase = vi
    .fn()
    .mockRejectedValueOnce(apiError(500, "internal"))
    .mockRejectedValueOnce(apiError(503, "internal"))
    .mockResolvedValue({ case_no: "CD-0007" });
  const api = { openSupportCase, diagnostics: vi.fn() };
  await expect(sendCases(db(), api, now)).resolves.toBeUndefined();
  expect(cases()).toEqual([{ id, attempts: 1, next_attempt: now + 60_000 }]);
  await sendCases(db(), api, now + 30_000); // still waiting
  expect(openSupportCase).toHaveBeenCalledTimes(1);
  await sendCases(db(), api, now + 60_000);
  expect(cases()).toEqual([{ id, attempts: 2, next_attempt: now + 60_000 + 120_000 }]);
  await sendCases(db(), api, now + 180_000);
  expect(cases()).toEqual([]);
  expect(db().state(`cabin.case:${id}`)).toBe("CD-0007");
});

it("a network failure and a long Retry-After are both honoured, and the backoff stops at an hour", async () => {
  const id = queue();
  db().run("UPDATE cabin_cases SET attempts = 20");
  const api = {
    openSupportCase: vi.fn().mockRejectedValue(new TypeError("Network request failed")),
    diagnostics: vi.fn(),
  };
  await sendCases(db(), api, now);
  expect(cases()).toEqual([{ id, attempts: 21, next_attempt: now + 3_600_000 }]);
  api.openSupportCase.mockRejectedValue(apiError(429, "rate_limited", 2 * 3_600_000));
  await sendCases(db(), api, now + 3_600_000);
  expect(cases()[0]?.next_attempt).toBe(now + 3_600_000 + 2 * 3_600_000);
});

it.each(["validation", "forbidden", "duplicate_key"])(
  "drops a case the server refuses for good (%s) and still sends the next one",
  async (code) => {
    const refused = queue();
    const fine = queue();
    const openSupportCase = vi.fn(async (body: { id: string }) => {
      if (body.id === refused) throw apiError(code === "forbidden" ? 403 : 400, code);
      return { id: body.id, case_no: "CD-0002", status: "open", receipt_key: "", copied_lines: 0 };
    });
    await sendCases(db(), { openSupportCase, diagnostics: vi.fn() }, now);
    expect(cases()).toEqual([]);
    expect(db().state(`cabin.case:${refused}`)).toBeUndefined();
    expect(db().state(`cabin.case:${fine}`)).toBe("CD-0002");
  },
);

it.each([
  ["an expired session", apiError(401, "unauthorized")],
  ["a revoked device", apiError(403, "device_revoked")],
])("rethrows %s and keeps the case untouched for after sign-in", async (_, error) => {
  const id = queue();
  const api = { openSupportCase: vi.fn().mockRejectedValue(error), diagnostics: vi.fn() };
  await expect(sendCases(db(), api, now)).rejects.toBe(error);
  expect(cases()).toEqual([{ id, attempts: 0, next_attempt: 0 }]);
});

it("a diagnostics upload failure after the case opened retries the whole case later", async () => {
  const id = queue();
  db().run(
    "INSERT INTO diag_events (device_seq, body, bytes, captured_at) VALUES (1, ?, 20, ?)",
    JSON.stringify({ lvl: "info", evt: "action.tap" }),
    now - 1000,
  );
  const api = {
    openSupportCase: vi.fn().mockResolvedValue({ case_no: "CD-0009" }),
    diagnostics: vi.fn().mockRejectedValueOnce(apiError(502, "internal")).mockResolvedValue({}),
  };
  await sendCases(db(), api, now);
  expect(cases()).toMatchObject([{ id, attempts: 1 }]);
  await sendCases(db(), api, now + 60_000);
  expect(cases()).toEqual([]);
  expect(api.openSupportCase).toHaveBeenCalledTimes(2);
  expect(db().state(`cabin.case:${id}`)).toBe("CD-0009");
});

it("upgrades a cabin_cases table from before the retry columns without losing queued cases", () => {
  fixture.raw.close();
  fixture = openMemory();
  db().run("CREATE TABLE cabin_cases (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  db().run("INSERT INTO cabin_cases (id, data) VALUES ('old', '{}')");
  installCabinTables(db());
  installCabinTables(db()); // idempotent
  expect(cases()).toEqual([{ id: "old", attempts: 0, next_attempt: 0 }]);
});
