import { describe, expect, it, vi } from "vitest";
import { cameraStep } from "../src/core/cabin-ui.ts";
import {
  dieselPrefill,
  ownerSections,
  photoRequired,
  proofPhoto,
  statementRange,
} from "../src/core/operations.ts";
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

describe("customer statement dates", () => {
  it("accepts a real range, including a single day", () => {
    expect(statementRange("2026-11-01", "2026-11-30")).toBeNull();
    expect(statementRange("2026-12-05", "2026-12-05")).toBeNull();
    expect(statementRange("2028-02-29", "2028-03-01")).toBeNull(); // leap day
  });
  it("explains a mistyped or impossible date", () => {
    for (const bad of [
      "",
      "2026-1-05",
      "05-12-2026",
      "2026/12/05",
      "2026-13-01",
      "2026-02-30",
      "2027-02-29",
      "abcd-ef-gh",
      " 2026-12-05",
    ])
      expect(statementRange(bad, "2026-12-31"), bad).toBe("cabin.dateInvalid");
    expect(statementRange("2026-12-01", "2026-12-32")).toBe("cabin.dateInvalid");
  });
  it("refuses From after To", () => {
    expect(statementRange("2026-12-06", "2026-12-05")).toBe("cabin.dateOrder");
    expect(statementRange("2027-01-01", "2026-12-31")).toBe("cabin.dateOrder");
  });
});

describe("owner screen headings", () => {
  const data = (overdue: number, alerts: string[], items: number) =>
    ({
      dashboard: {
        top_overdue: Array.from({ length: overdue }, (_, i) => ({ party_id: `p${i}` })),
        alerts: alerts.map((type) => ({ type })),
      },
      items: Array.from({ length: items }, () => ({})),
    }) as unknown as Parameters<typeof ownerSections>[0];
  it("hides both headings when nothing is overdue or needs attention", () => {
    expect(ownerSections(data(0, [], 0))).toEqual({ overdue: false, attention: false });
  });
  it("hides Needs attention when the only alerts are kinds the phone does not list", () => {
    expect(ownerSections(data(0, ["something_else"], 0)).attention).toBe(false);
  });
  it("shows each heading only with something under it", () => {
    expect(ownerSections(data(2, [], 0))).toEqual({ overdue: true, attention: false });
    expect(ownerSections(data(0, ["low_stock"], 0))).toEqual({ overdue: false, attention: true });
    expect(ownerSections(data(0, ["low_royalty"], 0)).attention).toBe(true);
    expect(ownerSections(data(0, [], 1)).attention).toBe(true);
  });
});

describe("expense typed as Diesel", () => {
  it("carries the amount and a cash or UPI method into the Diesel Log", () => {
    expect(dieselPrefill("1500.50", "cash")).toEqual({ amount: "1500.50", payMethod: "cash" });
    expect(dieselPrefill("800", "upi")).toEqual({ amount: "800", payMethod: "upi" });
  });
  it("keeps the amount but no method the Diesel Log does not have", () => {
    expect(dieselPrefill("800", "cheque")).toEqual({ amount: "800" });
    expect(dieselPrefill("800", "bank")).toEqual({ amount: "800" });
  });
  it("passes an empty amount through, so nothing is invented", () => {
    expect(dieselPrefill("", "cash")).toEqual({ amount: "", payMethod: "cash" });
  });
});
