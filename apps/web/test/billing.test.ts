import { expect, it } from "vitest";
import { tickedTrips } from "../src/screens/billing/billing.tsx";

const group = (...ids: string[]) => ({ trips: ids.map((id) => ({ id })) });

it("ticks every trip of a first preview", () => {
  expect(tickedTrips([group("a", "b"), group("c")], [], [])).toEqual(["a", "b", "c"]);
  expect(tickedTrips([], [], [])).toEqual([]);
});

it("keeps unticked trips unticked when the preview is re-run after a stale preview", () => {
  const before = ["a", "b", "c"];
  const ticked = ["a", "c"]; // the person unticked b
  expect(tickedTrips([group("a", "b", "c")], before, ticked)).toEqual(["a", "c"]);
  // b was billed elsewhere meanwhile and d is new: d is ticked, b simply disappears
  expect(tickedTrips([group("a", "c", "d")], before, ticked)).toEqual(["a", "c", "d"]);
  // everything unticked stays unticked
  expect(tickedTrips([group("a", "b")], ["a", "b"], [])).toEqual([]);
});

it("ticks only the first 500 new trips of a group, but keeps a later trip the person ticked", () => {
  const ids = Array.from({ length: 502 }, (_, i) => `t${i}`);
  const first = tickedTrips([group(...ids)], [], []);
  expect(first).toHaveLength(500);
  expect(first).not.toContain("t500");
  const chosen = [...first.slice(1), "t501"]; // untick t0, tick t501
  const again = tickedTrips([group(...ids)], ids, chosen);
  expect(again).toHaveLength(500);
  expect(again).toContain("t501");
  expect(again).not.toContain("t0");
});
