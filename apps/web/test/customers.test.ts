import { expect, it } from "vitest";
import { paymentShortcut } from "../src/screens/customers/customers.tsx";

it("opens the payment form once from the dashboard shortcut and drops it from the URL", () => {
  const first = paymentShortcut(new URLSearchParams("entry=payment"));
  expect(first.open).toBe(true);
  expect(first.rest.toString()).toBe("");
  // With the shortcut consumed, the next customer opens on the ledger, not the payment form.
  expect(paymentShortcut(first.rest).open).toBe(false);
});

it("keeps other query parameters and ignores other entry values", () => {
  const params = new URLSearchParams("q=shree&entry=payment&plant=p1");
  const { open, rest } = paymentShortcut(params);
  expect(open).toBe(true);
  expect(rest.toString()).toBe("q=shree&plant=p1");
  expect(params.get("entry")).toBe("payment"); // the input is not changed
  expect(paymentShortcut(new URLSearchParams("entry=trip")).open).toBe(false);
  expect(paymentShortcut(new URLSearchParams()).open).toBe(false);
});
