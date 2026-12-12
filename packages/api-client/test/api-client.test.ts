import { expect, it, vi } from "vitest";
import { createApiClient } from "../src/index.ts";
import { apiQuery, apiQueryKey } from "../src/query.ts";

it("sends device, trace, bearer and step-up headers, JSON and normalized queries", async () => {
  const calls: Request[] = [];
  const client = createApiClient({
    baseUrl: "https://crusherdesk.example",
    cacheScope: "plant-op",
    session: () => ({ token: "test", deviceId: "device" }),
    traceId: () => "generated",
    fetch: vi.fn(async (url, init) => {
      const req = new Request(url, init);
      calls.push(req);
      return Response.json({ ok: true });
    }),
  });
  await client.purgeRecords(["record"], { traceId: "action", totpCode: "654321" });
  expect(calls[0]!.headers.get("x-device-id")).toBe("device");
  expect(calls[0]!.headers.get("x-trace-id")).toBe("action");
  expect(calls[0]!.headers.get("authorization")).toBe("Bearer test");
  expect(calls[0]!.headers.get("x-totp-code")).toBe("654321");
  expect(await calls[0]!.json()).toEqual({ ids: ["record"] });
  await client.pull({ cursor: 123 });
  expect(new URL(calls[1]!.url).search).toBe("?cursor=123");
  expect(calls[1]!.headers.get("x-trace-id")).toBe("generated");
  await client.diagnostics(new Uint8Array([1, 2, 3]).buffer, "case");
  expect(calls[2]!.headers.get("content-encoding")).toBe("gzip");
  expect(calls[2]!.headers.get("content-type")).toBe("application/x-ndjson");
  expect(new URL(calls[2]!.url).search).toBe("?case=case");

  const query = apiQuery(client, ["trip", 7], (api, opts) => api.lookupTrip("A1 N", opts));
  expect(query.queryKey).toEqual(apiQueryKey(client, ["trip", 7]));
  expect(query.queryKey).toEqual(["crusherdesk", "plant-op", "trip", 7]);
  await expect(client.downloadFile("https://example.net/file")).rejects.toThrow("configured origin");
});

it("returns typed API failures, retry metadata, and safe generic errors", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { code: "rate_limited", message_key: "errors.rate_limited", details: { reason: "diag_budget" } },
        { status: 429, headers: { "x-trace-id": "server", "retry-after": "3" } },
      ),
    )
    .mockResolvedValueOnce(new Response("upstream unavailable", { status: 503 }));
  const client = createApiClient({
    baseUrl: "https://crusherdesk.example",
    cacheScope: "test",
    fetch: fetcher,
    traceId: () => "test",
  });
  await expect(client.pull()).rejects.toMatchObject({
    code: "rate_limited",
    status: 429,
    traceId: "server",
    retryAfterMs: 3000,
    details: { reason: "diag_budget" },
  });
  await expect(client.pull()).rejects.toMatchObject({ code: "http_error", messageKey: "errors.http_error" });
});

it("maps Login with OTP refusals to the login.* message keys", async () => {
  const { ApiError, otpErrorKey } = await import("../src/index.ts");
  const err = (
    code: "not_found" | "rate_limited" | "validation" | "internal",
    details: Record<string, unknown>,
  ) => new ApiError(400, code, "x", details, "", null);
  expect(otpErrorKey(err("not_found", { reason: "not_registered" }))).toBe("login.notRegistered");
  expect(otpErrorKey(err("rate_limited", { reason: "otp_cooldown", retry_after: 42 }))).toBe("login.otpWait");
  expect(otpErrorKey(err("rate_limited", { reason: "otp_locked" }))).toBe("login.otpLocked");
  expect(otpErrorKey(err("validation", { fields: ["body/code"], keys: ["otp_invalid"] }))).toBe(
    "login.otpInvalid",
  );
  expect(otpErrorKey(err("validation", { fields: ["body/phone"] }))).toBe("login.mobileInvalid");
  for (const reason of ["otp_ip_limit", "daily_unique_limit", "otp_not_configured", "otp_send_failed"])
    expect(otpErrorKey(err("internal", { reason }))).toBe("login.otpBusy");
  expect(otpErrorKey(err("internal", {}))).toBeNull();
  expect(otpErrorKey(new Error("x"))).toBeNull();
});
