/** Small screen decisions, kept apart from React Native so they can be tested in Node. */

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
