/**
 * Android may close the app while the camera is open. What the photo was for is written down before the
 * camera opens, so a photo recovered on restart goes back only to the same field of the same trip.
 */
export type CapturePurpose = "trip" | "gate";
export interface CaptureContext {
  purpose: CapturePurpose;
  draftId: string;
  plantId: string;
  userId: string;
  deviceId: string;
  at: number;
}
export type CaptureTarget = Omit<CaptureContext, "at">;

/** A photo older than this is from another shift: dropped rather than guessed onto a new trip. */
const MAX_AGE_MS = 6 * 60 * 60_000;

/** The field the recovered photo belongs to, or undefined to discard it (stale, foreign or unreadable). */
export function routeRecovered(
  raw: string | null | undefined,
  expect: Omit<CaptureTarget, "purpose">,
  now = Date.now(),
): CapturePurpose | undefined {
  let ctx: Partial<CaptureContext>;
  try {
    ctx = JSON.parse(raw ?? "");
  } catch {
    return undefined;
  }
  if (!ctx || typeof ctx !== "object" || (ctx.purpose !== "trip" && ctx.purpose !== "gate")) return undefined;
  if (
    ctx.draftId !== expect.draftId ||
    ctx.plantId !== expect.plantId ||
    ctx.userId !== expect.userId ||
    ctx.deviceId !== expect.deviceId ||
    typeof ctx.at !== "number" ||
    ctx.at > now + 60_000 ||
    now - ctx.at > MAX_AGE_MS
  )
    return undefined;
  return ctx.purpose;
}
