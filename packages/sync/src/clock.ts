import type { LocalDatabase } from "@crusherdesk/local-db";

/**
 * The phone's idea of "now", taken from the server instead of the phone's own date (third pass #4).
 *
 * Each pull carries the server's time. While the app runs, time counts forward from that moment on
 * a monotonic timer, which changing the phone's date cannot move. After a restart, before the next
 * pull, the last known gap between the server and the phone's clock is applied instead. A phone
 * that has never pulled has only its own clock; `clockKnown` says so, and the app warns.
 */
const OFFSET_KEY = "clock.offset_ms";

type Monotonic = () => number;
const defaultMonotonic: Monotonic = () => globalThis.performance.now();

let anchor: { serverMs: number; mono: number } | undefined;

/** Records the server's time from a pull; `deviceMs` is the phone's own clock at that moment. */
export function noteServerTime(
  db: LocalDatabase,
  serverAt: string | undefined,
  deviceMs = Date.now(),
  monotonic: Monotonic = defaultMonotonic,
) {
  if (!serverAt) return; // an older server
  const serverMs = Date.parse(serverAt);
  if (!Number.isFinite(serverMs)) return;
  anchor = { serverMs, mono: monotonic() };
  db.setState(OFFSET_KEY, String(Math.round(serverMs - deviceMs)));
}

/** Server-based "now" for dating entries. */
export function trustedNow(
  db: LocalDatabase,
  deviceMs = Date.now(),
  monotonic: Monotonic = defaultMonotonic,
): number {
  if (anchor) return anchor.serverMs + (monotonic() - anchor.mono);
  const offset = Number(db.state(OFFSET_KEY));
  return Number.isFinite(offset) && db.state(OFFSET_KEY) !== undefined ? deviceMs + offset : deviceMs;
}

/** False only on a phone that has never pulled the server's time. */
export const clockKnown = (db: LocalDatabase) => anchor !== undefined || db.state(OFFSET_KEY) !== undefined;

/** Forgets the in-memory anchor, as an app restart does. For tests and sign-out. */
export function resetClockAnchor() {
  anchor = undefined;
}
