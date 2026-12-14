import { expect, it } from "vitest";
import { dieselTotal } from "../src/screens/diesel/diesel.tsx";
import { nextOffset } from "../src/screens/operations.tsx";

const entry = (litresMilli: number, status = "active") => ({ litresMilli, status });

it("asks for the next page only while the server says there is more", () => {
  expect(nextOffset({ has_more: true }, 1, 100)).toBe(100);
  expect(nextOffset({ has_more: true }, 3, 100)).toBe(300);
  expect(nextOffset({ has_more: false }, 3, 100)).toBeUndefined();
});

it("totals litres of every loaded entry, leaving out cancelled ones", () => {
  const rows = [
    entry(50_000),
    entry(20_500),
    entry(99_000, "cancelled"),
    { status: "active", litresMilli: null },
  ];
  expect(dieselTotal(rows, false)).toEqual({ litres: 70_500, partial: false });
  expect(dieselTotal([], false)).toEqual({ litres: 0, partial: false });
});

it("uses the server total past the first page, and marks a sum of loaded rows as partial without one", () => {
  const firstPage = Array.from({ length: 100 }, () => entry(10_000));
  expect(dieselTotal(firstPage, true, 1_234_500)).toEqual({ litres: 1_234_500, partial: false });
  expect(dieselTotal(firstPage, true)).toEqual({ litres: 1_000_000, partial: true });
  // Once every page is loaded the loaded rows are the whole list again.
  expect(dieselTotal(firstPage, false, 5)).toEqual({ litres: 1_000_000, partial: false });
});
