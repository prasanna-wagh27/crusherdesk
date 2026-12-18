import { describe, expect, it } from "vitest";
import { routeRecovered } from "../src/core/capture.ts";
import { draftIdOf, emptyDraft, missingPhotos, packDraft } from "../src/core/trip.ts";

const expectOn = { draftId: "d1", plantId: "p1", userId: "u1", deviceId: "dev" };
const note = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ purpose: "trip", ...expectOn, at: 1_000, ...over });

describe("Android camera recovery", () => {
  it("routes the recovered photo to the field it was taken for", () => {
    expect(routeRecovered(note({ purpose: "gate" }), expectOn, 2_000)).toBe("gate");
    expect(routeRecovered(note({ purpose: "trip" }), expectOn, 2_000)).toBe("trip");
  });

  it("drops a photo for another draft, plant, user or device", () => {
    for (const over of [{ draftId: "d2" }, { plantId: "p2" }, { userId: "u2" }, { deviceId: "x" }])
      expect(routeRecovered(note(over), expectOn, 2_000)).toBeUndefined();
  });

  it("drops stale, missing, unknown-purpose and unreadable notes", () => {
    expect(routeRecovered(note(), expectOn, 1_000 + 7 * 60 * 60_000)).toBeUndefined();
    expect(routeRecovered(note({ at: 999_999 }), expectOn, 2_000)).toBeUndefined();
    expect(routeRecovered(note({ purpose: "fuel" }), expectOn, 2_000)).toBeUndefined();
    expect(routeRecovered(null, expectOn, 2_000)).toBeUndefined();
    expect(routeRecovered("{oops", expectOn, 2_000)).toBeUndefined();
  });

  it("keeps the draft id with the kept draft, for the same day only", () => {
    const packed = packDraft({ ...emptyDraft(), reg: "MH12AB1234" }, "2026-12-15", "d1");
    expect(draftIdOf(packed, "2026-12-15")).toBe("d1");
    expect(draftIdOf(packed, "2026-12-16")).toBeUndefined();
    expect(draftIdOf(packDraft(emptyDraft(), "2026-12-15"), "2026-12-15")).toBeUndefined();
    expect(draftIdOf("{oops", "2026-12-15")).toBeUndefined();
  });
});

describe("Save button photo rule (same as the save)", () => {
  const gate = { ...emptyDraft(), gate: "500" };
  it("blocks Save on a missing required gate receipt photo", () => {
    expect(missingPhotos({ draft: gate, required: { payment: true }, photosAllowed: true })).toEqual({
      trip: false,
      gate: true,
    });
    expect(
      missingPhotos({ draft: gate, required: { payment: true }, photosAllowed: true, gatePhoto: "g" }).gate,
    ).toBe(false);
  });
  it("waives required photos while storage pauses photos", () => {
    expect(
      missingPhotos({ draft: gate, required: { payment: true, trip: true }, photosAllowed: false }),
    ).toEqual({ trip: false, gate: false });
  });
  it("never blocks on optional photos or without gate cash", () => {
    expect(missingPhotos({ draft: gate, required: {}, photosAllowed: true })).toEqual({
      trip: false,
      gate: false,
    });
    expect(
      missingPhotos({ draft: emptyDraft(), required: { payment: true }, photosAllowed: true }).gate,
    ).toBe(false);
    expect(missingPhotos({ draft: gate, required: { trip: true }, photosAllowed: true }).trip).toBe(true);
  });
});
