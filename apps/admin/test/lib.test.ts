import { ApiError } from "@crusherdesk/api-client";
import { CompanyCode, companyCodeBase, companyCodeCandidates } from "@crusherdesk/shared";
import { describe, expect, it } from "vitest";
import { errorMessage } from "../src/lib/api.ts";
import { can } from "../src/lib/session.tsx";

const err = (code: string, details: Record<string, unknown> = {}) =>
  new ApiError(409, code as ApiError["code"], "", details, "t", null);

describe("console helpers", () => {
  it("mirrors the server's RBAC: owner everywhere, others only where listed", () => {
    expect(can("owner", "billing")).toBe(true);
    expect(can("billing", "billing")).toBe(true);
    expect(can("support", "onboarding", "billing")).toBe(false);
    expect(can(undefined, "billing")).toBe(false);
  });

  it("turns errors into plain sentences, preferring the reason", () => {
    expect(errorMessage(err("locked", { reason: "company_code_locked" }))).toMatch(/locked/);
    expect(errorMessage(err("duplicate_key"))).toMatch(/already exists/);
    expect(errorMessage(err("weird"))).toBe("Request failed (weird).");
    expect(errorMessage(new Error("x"))).toBe("Something went wrong.");
  });

  it("suggests company codes from the business name and validates them", () => {
    expect(companyCodeBase("Shree Balaji Stone Crusher")).toBe("BALAJI");
    expect(companyCodeBase("M/s Om")).toBe("OMCD");
    expect(companyCodeCandidates("Shiv Stone")[1]).toBe("SHIV01");
    expect(companyCodeCandidates("Admin Works")).not.toContain("ADMIN");
    expect(CompanyCode.safeParse("shiv").data).toBe("SHIV");
    expect(CompanyCode.safeParse("TEST").success).toBe(false);
    expect(CompanyCode.safeParse("AB").success).toBe(false);
  });
});
