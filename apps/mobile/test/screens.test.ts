import { describe, expect, it, vi } from "vitest";
import { cameraStep } from "../src/core/cabin-ui.ts";
import { photoRequired, proofPhoto } from "../src/core/operations.ts";
import type { CabinSession } from "../src/core/session.ts";
import { TripIssue } from "../src/core/trip.ts";

const withSettings = (settings: Record<string, unknown> | null) =>
  ({ me: { plants: [{ id: "plant", settings }] } }) as unknown as CabinSession;

describe("camera permission", () => {
  it("opens the camera once granted and asks while Android still shows its prompt", () => {
    expect(cameraStep({ granted: true, canAskAgain: false })).toBe("camera");
    expect(cameraStep({ granted: false, canAskAgain: true })).toBe("ask");
  });
  it("sends a permanently denied camera to the app's settings instead of a dead Allow button", () => {
    expect(cameraStep({ granted: false, canAskAgain: false })).toBe("settings");
  });
  it("shows nothing to press while the permission is still being read", () => {
    expect(cameraStep(null)).toBe("loading");
    expect(cameraStep(undefined)).toBe("loading");
  });
});

describe("optional proof photos while storage pauses photos", () => {
  const paused = vi.fn(async () => {
    throw new TripIssue("cabin.photosPaused");
  });

  it("queues the photo normally", async () => {
    const prepare = vi.fn(async (photo: string) => `att-${photo}`);
    await expect(proofPhoto("p1", false, prepare)).resolves.toEqual({ attachment: "att-p1", dropped: false });
    expect(prepare).toHaveBeenCalledWith("p1");
  });

  it("saves without a photo when none was taken, without touching storage", async () => {
    const prepare = vi.fn(async () => "never");
    await expect(proofPhoto(undefined, true, prepare)).resolves.toEqual({ dropped: false });
    await expect(proofPhoto("", false, prepare)).resolves.toEqual({ dropped: false });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("drops an optional photo when photos are paused, so the entry still saves", async () => {
    await expect(proofPhoto("p1", false, paused)).resolves.toEqual({ dropped: true });
  });

  it("keeps the photos-paused error when the plant requires a photo", async () => {
    await expect(proofPhoto("p1", true, paused)).rejects.toThrow("cabin.photosPaused");
  });

  it("never hides other failures", async () => {
    const broken = async () => {
      throw new Error("disk");
    };
    await expect(proofPhoto("p1", false, broken)).rejects.toThrow("disk");
    const other = async () => {
      throw new TripIssue("cabin.operationFailed");
    };
    await expect(proofPhoto("p1", false, other)).rejects.toThrow("cabin.operationFailed");
  });

  it("reads the plant's photo rule per kind, off when the plant has none", () => {
    const session = withSettings({ photoRequired: { fuel: true, boulder: false } });
    expect(photoRequired(session, "plant", "fuel")).toBe(true);
    expect(photoRequired(session, "plant", "boulder")).toBe(false);
    expect(photoRequired(session, "plant", "expense")).toBe(false);
    expect(photoRequired(session, "other-plant", "fuel")).toBe(false);
    expect(photoRequired(withSettings(null), "plant", "fuel")).toBe(false);
    expect(photoRequired(withSettings({}), "plant", "boulder")).toBe(false);
  });
});
