import { describe, expect, it } from "vitest";
import { deletedTrips, isActive } from "../src/lib/calc";
import { generateSeed } from "../src/lib/seed";
import type { Trip } from "../src/lib/types";

const seed = generateSeed(new Date("2026-12-13T10:00:00+05:30"));
const trip = (id: string, plantId: "p1" | "p2", deletedAt?: string) =>
  ({ ...seed.trips[0]!, id, plantId, deletedAt }) as Trip;

describe("recycle bin", () => {
  it("lists only deleted trips, newest deletion first", () => {
    const trips = [
      trip("a", "p1", "2026-12-10T09:00:00Z"),
      trip("b", "p1"),
      trip("c", "p2", "2026-12-12T09:00:00Z"),
      trip("d", "p1", "2026-12-11T09:00:00Z"),
    ];
    expect(deletedTrips(trips, "all").map((t) => t.id)).toEqual(["c", "d", "a"]);
  });

  it("keeps to the plant shown", () => {
    const trips = [trip("a", "p1", "2026-12-10T09:00:00Z"), trip("c", "p2", "2026-12-12T09:00:00Z")];
    expect(deletedTrips(trips, "p1").map((t) => t.id)).toEqual(["a"]);
    expect(deletedTrips(trips, "p2").map((t) => t.id)).toEqual(["c"]);
  });

  it("is empty when nothing is deleted, and never lists an active trip", () => {
    expect(deletedTrips([trip("b", "p1")], "all")).toEqual([]);
    expect(deletedTrips([], "all")).toEqual([]);
    for (const t of deletedTrips(seed.trips, "all")) expect(isActive(t)).toBe(false);
  });

  it("has the seeded deleted trip for the dashboard's attention list to point at", () => {
    expect(deletedTrips(seed.trips, "all").length).toBeGreaterThan(0);
  });
});
