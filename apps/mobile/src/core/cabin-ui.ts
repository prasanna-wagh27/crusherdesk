/** Small screen decisions, kept apart from React Native so they can be tested in Node. */

import app from "../../app.json" with { type: "json" };

/**
 * The installed app's version for the foot of Settings. The APK workflow writes the build number
 * (`versionCode`) into app.json before bundling, so each APK shows its own build.
 */
export function appVersionLabel(t: (key: string, vars?: Record<string, string | number>) => string) {
  return `CrusherDesk · ${t("cabin.appVersion", { version: app.expo.version, build: app.expo.android.versionCode })}`;
}

/**
 * What the camera sheet shows. Android stops showing the permission prompt once the user denies it for
 * good (`canAskAgain` false): asking again does nothing, so only the app's settings page can turn it on.
 */
export function cameraStep(
  permission: { granted: boolean; canAskAgain: boolean } | null | undefined,
): "loading" | "camera" | "ask" | "settings" {
  if (!permission) return "loading";
  if (permission.granted) return "camera";
  return permission.canAskAgain ? "ask" : "settings";
}

/**
 * The Boulder & royalty page is listed only where the plant uses it. Royalty and boulder intake are off
 * by default, including when older identity payloads omit the flag.
 */
export const royaltyPage = (plant: { royaltyMode: string; boulderIntake?: boolean }) =>
  plant.royaltyMode !== "off" || plant.boulderIntake === true;

/** Android back: every page but Home goes back to Home; on Home the system default (leave the app) applies. */
export function backTarget(page: string): "home" | null {
  return page === "home" ? null : "home";
}

/**
 * The sync pill: entries the server turned down come first (they need the operator), then all
 * saved when nothing waits (online or not), uploading while online, or waiting for the internet.
 */
export function syncPill(state: { online: boolean; pending: number; rejected?: number }) {
  if (state.rejected) return { key: "cabin.notSaved", tone: "danger" } as const;
  if (state.pending === 0) return { key: "cabin.synced", tone: "success" } as const;
  return { key: state.online ? "cabin.uploading" : "cabin.waiting", tone: "warning" } as const;
}

/** What the sign-out confirmation says: a warning while entries have not been uploaded. */
/**
 * Signing out erases this phone so the next person signs in fresh. While anything still waits to upload
 * (or was turned down and not yet sent again or removed), sign-out is blocked: syncing comes first.
 */
export function signOutPrompt(waiting: number): {
  key: string;
  vars: Record<string, number>;
  blocked: boolean;
} {
  return waiting > 0
    ? { key: "cabin.signOutSyncFirst", vars: { count: waiting }, blocked: true }
    : { key: "cabin.signOutConfirm", vars: {}, blocked: false };
}

/** Messages that tell staff to "contact the owner" read wrong to the owner, who gets what to do instead. */
const OWNER_WORDING: Record<string, string> = {
  "cabin.creditBlock": "cabin.creditBlock.owner",
  "cabin.setup": "cabin.setup.owner",
  "cabin.cannotChange": "cabin.cannotChange.owner",
};
export function forRole<F extends (key: string, vars?: Record<string, string | number>) => string>(
  t: F,
  role: string,
): F {
  if (role !== "owner") return t;
  return ((key: string, vars?: Record<string, string | number>) => t(OWNER_WORDING[key] ?? key, vars)) as F;
}

export function shouldAutoPrint(
  prefs: { autoPrint?: boolean; address: string | null },
  online: boolean,
  numbered: boolean,
) {
  return prefs.autoPrint === true && !!prefs.address && online && numbered;
}

/** Quick-action tiles per row: all in one row up to 4, otherwise 3 (5 → 3 + 2 centred, 6 → 3 + 3). */
export const quickColumns = (count: number) => (count <= 4 ? Math.max(count, 1) : 3);

/**
 * Leading icon of a cash-book row, so money in, money out and spending read apart at a glance:
 * green arrow in, orange arrow out, grey for expense, hand-over and diesel.
 */
export function cashTone(kind: string): {
  icon: "arrow-down-left" | "arrow-up-right" | "file-minus" | "repeat" | "droplet";
  tint: "in" | "out" | "neutral";
  color: "success" | "primary" | "muted-foreground";
} {
  if (kind === "in") return { icon: "arrow-down-left", tint: "in", color: "success" };
  if (kind === "out") return { icon: "arrow-up-right", tint: "out", color: "primary" };
  if (kind === "handover") return { icon: "repeat", tint: "neutral", color: "muted-foreground" };
  if (kind === "diesel") return { icon: "droplet", tint: "neutral", color: "muted-foreground" };
  return { icon: "file-minus", tint: "neutral", color: "muted-foreground" };
}

/**
 * The right side of a trip row. Money hidden: nothing. Priced: the amount. No rate yet: a muted
 * "no rate" pill, never ₹0 or a blank. Cancelled and returned trips show only their status.
 */
export function tripMoney(
  amount: number | null,
  showMoney: boolean,
  ended: boolean,
): { kind: "hidden" } | { kind: "amount"; paise: number } | { kind: "noRate" } {
  if (!showMoney) return { kind: "hidden" };
  if (amount !== null) return { kind: "amount", paise: amount };
  return ended ? { kind: "hidden" } : { kind: "noRate" };
}

/** A trip status tone as a list pill tone: orange for "not printed", grey for cancelled. */
export const tagTone = (tone: "success" | "warning" | "danger" | "secondary" | "primary") =>
  tone === "secondary" ? "muted" : tone === "primary" ? "warning" : tone;

// Vehicle plates (MH-20-AT-8766, 22-BH-1234-AA) and clock times (3:04 pm) inside mixed Marathi text.
const FIGURE =
  /([A-Z]{2}-\d{1,2}(?:-[A-Z]{1,3})?-\d{1,4}|\d{2}-BH-\d{4}-[A-Z]{1,2}|\d{1,2}:\d{2}(?:\s?[AaPp]\.?[Mm]\.?)?)/;

/**
 * Splits text into runs so plates and times can be drawn in the number face while the words stay
 * in Noto: `MH-20-AT-8766 · खडी` → [{ "MH-20-AT-8766", figure }, { " · खडी" }]. Joined back, the runs
 * are the original text exactly.
 */
export function figureRuns(text: string): { text: string; figure: boolean }[] {
  return text
    .split(FIGURE)
    .map((part, i) => ({ text: part, figure: i % 2 === 1 }))
    .filter((run) => run.text !== "");
}

/** A stepper's next value: one decimal place (2.5 ब्रास), never below zero. */
export function stepQty(value: number, delta: number): number {
  return Math.max(0, Math.round((value + delta) * 10) / 10);
}

/**
 * Monogram for a list avatar. Devanagari names get one letter ("सुरेश पाटील" → "स"): two read as a
 * word. Latin names get the first letters of two words ("Ganesh Traders" → "GT").
 */
/** Which of `count` avatar tints a name gets: the same name always lands on the same tint. */
export function avatarIndex(name: string, count: number): number {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return count > 0 ? hash % count : 0;
}

export function monogram(name: string): string {
  const [first = "", second = ""] = name
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word)[0] ?? "");
  return (/[a-z]/i.test(first) ? first + second : first).toUpperCase();
}

/**
 * Rows for a searchable list: those whose text holds the query (case, spaces and dashes ignored, so
 * "mh 20" finds MH-20-AT-8766), sorted by one column. Ties keep their order.
 */
export function tableRows<R>(
  rows: readonly R[],
  query: string,
  text: (row: R) => string,
  sort?: { by: (row: R) => string | number; desc?: boolean },
): R[] {
  const fold = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  const q = fold(query);
  const hits = q ? rows.filter((r) => fold(text(r)).includes(q)) : [...rows];
  if (!sort) return hits;
  const dir = sort.desc ? -1 : 1;
  return hits.sort((a, b) => {
    const x = sort.by(a);
    const y = sort.by(b);
    return (
      dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)))
    );
  });
}

export type DropdownAnchor = { top: number; bottom: number; left: number; width: number };

/** The keyboard can shrink the usable area after the trigger has been measured. */
export function dropdownPosition(
  anchor: DropdownAnchor | null | undefined,
  width: number,
  height: number,
  top: number,
  end: number,
) {
  const below = (anchor?.bottom ?? top) + 4,
    above = (anchor?.top ?? end) - 4;
  const down = end - below >= 250 || end - below >= above - top;
  const room = down ? end - below : above - top;
  const floating = room < 160 || !anchor || anchor.bottom <= top || anchor.top >= end;
  const maxHeight = Math.max(100, Math.min(360, floating ? end - top : room));
  const w = Math.min(width - 24, Math.max(anchor?.width ?? 0, Math.min(300, width - 24)));
  const left = floating ? (width - w) / 2 : Math.max(12, Math.min(anchor.left, width - 12 - w));
  const edge = floating
    ? { top: top + Math.max(0, (end - top - maxHeight) / 2) }
    : down
      ? { top: below }
      : { bottom: height - above };
  return { left, width: w, maxHeight, ...edge };
}
