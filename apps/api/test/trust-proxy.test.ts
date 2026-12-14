import { describe, expect, inject, it } from "vitest";
import { loadEnv } from "../src/env.ts";
import { startHarness } from "./support.ts";

// req.ip feeds the per-IP OTP and sign-in limits: only as many X-Forwarded-For entries as there
// are proxies of ours are believed, so a client cannot pick its own address.

/** Its own Valkey database: the OTP tests clear otp:wa:* keys in parallel. */
const valkey = () => {
  const url = new URL(inject("valkeyUrl"));
  url.pathname = `/${(Number(url.pathname.slice(1)) || 0) === 12 ? 10 : 12}`;
  return url.href;
};

/** The address the OTP send limit was counted against (an unknown number still counts). */
async function seenIp(trustProxy: string | undefined, xff: string | undefined) {
  const h = await startHarness({
    env: { VALKEY_URL: valkey(), ...(trustProxy !== undefined && { TRUST_PROXY: trustProxy }) },
  });
  try {
    const stale = await h.redis.keys("otp:wa:ip:*");
    if (stale.length) await h.redis.del(...stale);
    const res = await h.app.inject({
      method: "POST",
      url: "/v1/auth/otp/send",
      payload: { phone: "+919777111999" },
      remoteAddress: "10.0.0.9",
      headers: xff ? { "x-forwarded-for": xff } : {},
    });
    expect(res.statusCode).toBe(404);
    const keys = await h.redis.keys("otp:wa:ip:*");
    expect(keys).toHaveLength(1);
    return keys[0]!.slice("otp:wa:ip:".length);
  } finally {
    await h.close();
  }
}

describe("TRUST_PROXY", () => {
  it("defaults to one hop and refuses anything but a small hop count", () => {
    const base = {
      DATABASE_URL: "postgres://u:p@localhost/db",
      VALKEY_URL: "redis://localhost:6379",
      PUBLIC_API_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0009",
    };
    expect(loadEnv(base).TRUST_PROXY).toBe(1);
    expect(loadEnv({ ...base, TRUST_PROXY: "" }).TRUST_PROXY).toBe(1);
    expect(loadEnv({ ...base, TRUST_PROXY: "2" }).TRUST_PROXY).toBe(2);
    expect(loadEnv({ ...base, TRUST_PROXY: "0" }).TRUST_PROXY).toBe(0);
    for (const bad of ["true", "-1", "6", "1.5"])
      expect(() => loadEnv({ ...base, TRUST_PROXY: bad }), bad).toThrow(/TRUST_PROXY/);
  });

  it("takes the address the nearest trusted proxy saw, not a forged first entry", async () => {
    const xff = "6.6.6.6, 203.0.113.7";
    expect(await seenIp(undefined, xff)).toBe("203.0.113.7"); // default: one hop
    expect(await seenIp("2", xff)).toBe("6.6.6.6");
    expect(await seenIp("0", xff)).toBe("10.0.0.9");
    expect(await seenIp(undefined, undefined)).toBe("10.0.0.9"); // no proxy header: the socket
  });
});
