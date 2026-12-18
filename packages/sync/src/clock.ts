import type { LocalDatabase } from "@crusherdesk/local-db";

/**
 * The phone's idea of "now", taken from the server instead of the phone's own date (third pass #4).
 *
 * Each pull carries the server's time. Time then counts forward on the phone's clock, because the
 * monotonic timer (`performance.now`, CLOCK_MONOTONIC on Android) stops while the phone sleeps with
 * the screen off: an app left open offline overnight would date the morning's trips yesterday. The
 * timer still catches a clock set back: if the phone's clock moved less than the timer, the timer
 * wins. A clock set forward is taken, and the server flags those trips `clock_drift` (a device time
 * ahead of the server's can't happen otherwise). After a restart, before the next pull, the last
 * known gap between the server and the phone's clock is applied. A phone that has never pulled has
 * only its own clock; `clockKnown` says so, and the app warns.
 */
const OFFSET_KEY = "clock.offset_ms";

type Monotonic = () => number;
const defaultMonotonic: Monotonic = () => globalThis.performance.now();

let anchor: { serverMs: number; deviceMs: number; mono: number } | undefined;

/** Timer jitter tolerated before a clock that moved less than the timer counts as set back. */
const SET_BACK_SLACK_MS = 2_000;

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
  anchor = { serverMs, deviceMs, mono: monotonic() };
  db.setState(OFFSET_KEY, String(Math.round(serverMs - deviceMs)));
}

/** Server-based "now" for dating entries. */
export function trustedNow(
  db: LocalDatabase,
  deviceMs = Date.now(),
  monotonic: Monotonic = defaultMonotonic,
): number {
  if (anchor) {
    const wall = deviceMs - anchor.deviceMs;
    const timer = monotonic() - anchor.mono;
    return anchor.serverMs + (wall >= timer - SET_BACK_SLACK_MS ? wall : timer);
  }
  const offset = Number(db.state(OFFSET_KEY));
  return Number.isFinite(offset) && db.state(OFFSET_KEY) !== undefined ? deviceMs + offset : deviceMs;
}

/** False only on a phone that has never pulled the server's time. */
export const clockKnown = (db: LocalDatabase) => anchor !== undefined || db.state(OFFSET_KEY) !== undefined;

/** Forgets the in-memory anchor, as an app restart does. For tests and sign-out. */
export function resetClockAnchor() {
  anchor = undefined;
}
