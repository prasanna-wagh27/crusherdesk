import { afterEach, beforeEach, expect, it } from "vitest";
import { openMemory } from "../../local-db/test/sqlite.ts";
import { clockKnown, noteServerTime, pullAll, resetClockAnchor, trustedNow } from "../src/index.ts";

let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
beforeEach(() => {
  fixture = openMemory();
  resetClockAnchor();
});
afterEach(() => {
  fixture.raw.close();
  resetClockAnchor();
});

const server = Date.parse("2026-12-14T10:00:00Z");

it("a phone that never synced uses its own clock and says so", () => {
  expect(clockKnown(db())).toBe(false);
  expect(trustedNow(db(), 1234)).toBe(1234);
});

it("counts forward from the server's time, even across deep sleep where the timer stops", () => {
  let mono = 500;
  const phoneTwoDaysBehind = server - 2 * 86_400_000;
  noteServerTime(db(), new Date(server).toISOString(), phoneTwoDaysBehind, () => mono);
  expect(clockKnown(db())).toBe(true);
  mono += 60_000; // one awake minute, then 8 hours asleep with the screen off: the timer did not move
  expect(trustedNow(db(), phoneTwoDaysBehind + 60_000 + 8 * 3_600_000, () => mono)).toBe(
    server + 60_000 + 8 * 3_600_000,
  );
});

it("ignores the phone's clock being set back: the timer wins", () => {
  let mono = 0;
  const phone = server;
  noteServerTime(db(), new Date(server).toISOString(), phone, () => mono);
  mono += 60_000; // a minute later the operator moved the phone's date a day back
  expect(trustedNow(db(), phone + 60_000 - 86_400_000, () => mono)).toBe(server + 60_000);
});

it("after a restart, before the next pull, the last known gap to the phone's clock is applied", () => {
  const phone = server - 3_600_000; // phone an hour behind
  noteServerTime(db(), new Date(server).toISOString(), phone, () => 0);
  resetClockAnchor();
  expect(clockKnown(db())).toBe(true);
  expect(trustedNow(db(), phone + 10_000)).toBe(server + 10_000);
});

it("ignores a pull without a usable server time (older server)", () => {
  noteServerTime(db(), undefined, 1);
  noteServerTime(db(), "not a date", 1);
  expect(clockKnown(db())).toBe(false);
});

it("pullAll notes the server's time from each page", async () => {
  await pullAll(db(), {
    pull: async () =>
      ({
        rows: {},
        tombstones: [],
        next_cursor: 0,
        has_more: false,
        server_at: new Date(server).toISOString(),
      }) as never,
  });
  expect(clockKnown(db())).toBe(true);
});
