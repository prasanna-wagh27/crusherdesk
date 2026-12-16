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
 * saved, uploading while online with work pending, or waiting for the internet.
 */
export function syncPill(state: { online: boolean; pending: number; rejected?: number }) {
  if (state.rejected) return { key: "cabin.notSaved", tone: "danger" } as const;
  if (state.online && state.pending === 0) return { key: "cabin.synced", tone: "success" } as const;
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
