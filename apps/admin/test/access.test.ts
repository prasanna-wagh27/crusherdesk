import { describe, expect, it } from "vitest";
import { canOpen, issueConfirmCopy, ROUTE_ROLES, statusChangeWarning } from "../src/lib/access.ts";

describe("route access", () => {
  it("lets the owner open every screen", () => {
    for (const path of Object.keys(ROUTE_ROLES)) expect(canOpen("owner", path)).toBe(true);
  });

  it("keeps owner-only screens from every other role", () => {
    for (const role of ["onboarding", "support", "billing"] as const) {
      expect(canOpen(role, "/team")).toBe(false);
      expect(canOpen(role, "/audit")).toBe(false);
    }
  });

  it("mirrors the API's roles per screen", () => {
    expect(canOpen("support", "/support")).toBe(true);
    expect(canOpen("support", "/dealers")).toBe(false);
    expect(canOpen("support", "/companies/new")).toBe(false);
    expect(canOpen("billing", "/dealers")).toBe(true);
    expect(canOpen("billing", "/fleet")).toBe(false);
    expect(canOpen("onboarding", "/companies/new")).toBe(true);
    expect(canOpen("onboarding", "/jobs")).toBe(false);
    expect(canOpen("billing", "/companies/:id")).toBe(true);
  });

  it("refuses unknown paths and a missing role", () => {
    expect(canOpen("owner", "/nope")).toBe(false);
    expect(canOpen(undefined, "/")).toBe(false);
  });
});

describe("status change confirm", () => {
  it("warns before Read only and Grace", () => {
    expect(statusChangeWarning("active", "read_only")).toMatch(/refused/);
    expect(statusChangeWarning("active", "grace")).toMatch(/overdue/);
    expect(statusChangeWarning("grace", "read_only")).not.toBeNull();
  });

  it("does not warn when nothing restricting changes", () => {
    expect(statusChangeWarning("read_only", "read_only")).toBeNull();
    expect(statusChangeWarning("grace", "active")).toBeNull();
    expect(statusChangeWarning("trial", "active")).toBeNull();
    // Suspension has its own step-up dialog with an authenticator code.
    expect(statusChangeWarning("active", "suspended")).toBeNull();
  });
});

describe("issue invoice confirm", () => {
  it("says the number is used for good and cancel is same-day only", () => {
    const c = issueConfirmCopy("tax_invoice", 3, "₹1,000.00");
    expect(c.title).toBe("Issue a GST tax invoice for ₹1,000.00?");
    expect(c.description).toMatch(/3 trip\(s\)/);
    expect(c.description).toMatch(/for good/);
    expect(c.description).toMatch(/only be cancelled today/);
    expect(c.confirmLabel).toBe("Issue GST invoice");
  });

  it("names a non-GST bill as such", () => {
    const c = issueConfirmCopy("non_gst_bill", 1, "₹0.00");
    expect(c.title).toMatch(/non-GST bill/);
    expect(c.confirmLabel).toBe("Issue bill");
  });
});
