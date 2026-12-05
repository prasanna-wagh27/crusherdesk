import { describe, expect, it } from "vitest";
import { sanitizeDiagData } from "../src/diag/sanitize.ts";

describe("diag allow-list", () => {
  it("keeps allowed keys with valid values", () => {
    const r = sanitizeDiagData("infra.http.request", {
      method: "POST",
      route: "/v1/sync/push",
      status: 200,
      dur_ms: 12,
    });
    expect(r.data).toEqual({ method: "POST", route: "/v1/sync/push", status: 200, dur_ms: 12 });
    expect(r.dropped).toEqual([]);
  });

  it("drops business values and unknown keys", () => {
    const r = sanitizeDiagData("infra.http.request", {
      route: "/v1/trips",
      party_name: "Patil Constructions",
      amount_paise: 432_075,
      vehicle: "MH12AB1234",
    });
    expect(r.data).toEqual({ route: "/v1/trips" });
    expect(r.dropped).toEqual(["party_name", "amount_paise", "vehicle"]);
  });

  it("rejects free text and strings over 64 characters in code fields", () => {
    expect(sanitizeDiagData("infra.http.error", { code: "Patil owes 5000" }).data).toEqual({});
    expect(sanitizeDiagData("infra.http.error", { code: "a".repeat(65) }).data).toEqual({});
    expect(sanitizeDiagData("infra.http.error", { code: "items[0].taxable" }).data).toEqual({
      code: "items[0].taxable",
    });
  });

  it("accepts route patterns and app versions as codes", () => {
    expect(sanitizeDiagData("infra.http.request", { route: "/v1/auth/*" }).data).toEqual({
      route: "/v1/auth/*",
    });
    expect(sanitizeDiagData("infra.boot", { app_version: "1.0.3+41" }).data).toEqual({
      app_version: "1.0.3+41",
    });
  });

  it("rejects values outside an enum and negative counts", () => {
    expect(sanitizeDiagData("infra.http.request", { method: "BREW", status: -1 }).data).toEqual({});
  });
});
