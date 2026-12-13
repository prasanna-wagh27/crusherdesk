import { translator } from "@crusherdesk/i18n";
import { expect, it } from "vitest";
import { errorText } from "../src/lib/errors.ts";
import { invalidInput, scaled, scaledIn, unscaled } from "../src/screens/operations.tsx";

it("turns a typed GST percent into exact basis points", () => {
  const gst = (text: string) => scaledIn(text, 2, 0, 2800);
  expect(gst("18")).toBe(1800);
  expect(gst("2.5")).toBe(250);
  expect(gst("0.05")).toBe(5);
  expect(gst("0.1")).toBe(10); // 0.1 * 100 is 10.000000000000002 in floating point
  expect(gst("28")).toBe(2800);
  expect(gst("0")).toBe(0);
  expect(gst(" 12 %")).toBe(1200);
  expect(gst("5%")).toBe(500);
});

it("refuses GST outside 0-28 %, extra decimals and text", () => {
  const gst = (text: string) => scaledIn(text, 2, 0, 2800);
  for (const bad of ["28.01", "29", "100", "-1", "18.555", "", "abc", "1e2", "18,5", "%18", "."])
    expect(gst(bad), bad).toBeUndefined();
});

it("turns brass into exact milli-brass and yield into basis points above zero", () => {
  expect(scaledIn("2.5", 3, 0)).toBe(2500);
  expect(scaledIn("0.001", 3, 0)).toBe(1);
  expect(scaledIn("12", 3, 0)).toBe(12_000);
  expect(scaledIn("1.0005", 3, 0)).toBeUndefined();
  expect(scaledIn("65", 2, 1, 10_000)).toBe(6500);
  expect(scaledIn("0", 2, 1, 10_000)).toBeUndefined();
  expect(scaledIn("100.01", 2, 1, 10_000)).toBeUndefined();
  expect(scaledIn("99999999999999999", 3, 0)).toBeUndefined();
});

it("shows stored values back exactly, and round-trips", () => {
  expect(unscaled(1800, 2)).toBe("18");
  expect(unscaled(250, 2)).toBe("2.5");
  expect(unscaled(5, 2)).toBe("0.05");
  expect(unscaled(0, 2)).toBe("0");
  expect(unscaled(2500, 3)).toBe("2.5");
  expect(unscaled(1, 3)).toBe("0.001");
  expect(unscaled(-1050, 2)).toBe("-10.5");
  expect(unscaled(7, 0)).toBe("7");
  expect(unscaled(1.5, 2)).toBe("");
  for (const bp of [0, 1, 5, 10, 99, 250, 1234, 1800, 2800]) expect(scaled(unscaled(bp, 2), 2)).toBe(bp);
});

it("explains a GST or yield out of range in every language and names the field", () => {
  const error = invalidInput(["gst_bp"], ["gst_range"]);
  expect(error.details).toMatchObject({ fields: ["gst_bp"], keys: ["gst_range"] });
  expect(errorText(translator("en"), error)).toContain("0 to 28");
  expect(errorText(translator("mr"), error)).toContain("28");
  expect(errorText(translator("hi"), invalidInput(["yield_bp"], ["yield_range"]))).toContain("100");
});
