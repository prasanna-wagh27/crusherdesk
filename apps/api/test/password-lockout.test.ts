import { afterAll, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { addMember, createTenant, type Harness, PASSWORD, startHarness } from "./support.ts";

// Spec logging-security: 5 wrong passwords lock the number for 15 minutes. The count and its expiry
// are set in one Valkey step, so a counter can never be left without a TTL.

let h: Harness;
const PHONE = "+919840007102";
const KEY = `crusherdesk:login:fail:${PHONE}`;
const login = (password: string) =>
  h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: PHONE, password },
  });

beforeAll(async () => {
  // Its own Valkey database so the parallel OTP suites' key clean-ups never touch it.
  const valkey = new URL(inject("valkeyUrl"));
  valkey.pathname = "/12";
  h = await startHarness({ env: { VALKEY_URL: valkey.href } });
  const t = await createTenant(h, "Lockout Co", "+919840007101", "LK");
  await addMember(h, t, { phone: PHONE, role: "operator", plantIds: [t.plantId] });
});
afterAll(async () => {
  await h.redis.del(KEY);
  await h.close();
});
beforeEach(() => h.redis.del(KEY));

it("locks after 5 wrong passwords, with the counter always expiring within 15 minutes", async () => {
  for (let i = 1; i <= 5; i++) {
    expect((await login("wrong-password-1")).statusCode).toBe(401);
    expect(Number(await h.redis.get(KEY))).toBe(i);
    const ttl = await h.redis.ttl(KEY);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(15 * 60);
  }
  const locked = await login(PASSWORD);
  expect(locked.statusCode).toBe(429);
  expect(locked.json().details.reason).toBe("password_locked");
});

it("repairs a counter left without expiry by an older build", async () => {
  await h.redis.set(KEY, "2");
  expect((await login("wrong-password-1")).statusCode).toBe(401);
  expect(Number(await h.redis.get(KEY))).toBe(3);
  expect(await h.redis.ttl(KEY)).toBeGreaterThan(0);
});

it("clears the count on a successful login", async () => {
  for (let i = 0; i < 4; i++) await login("wrong-password-1");
  expect((await login(PASSWORD)).statusCode).toBe(200);
  expect(await h.redis.exists(KEY)).toBe(0);
});

it("lets the app sign in with a cookie left from an earlier login; browsers keep the Origin check", async () => {
  const signIn = (headers: Record<string, string>) =>
    h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-number",
      headers,
      payload: { phoneNumber: PHONE, password: PASSWORD },
    });
  const stale = { cookie: "better-auth.session_token=stale" };
  expect((await signIn(stale)).statusCode).toBe(200);
  expect((await signIn({ ...stale, origin: "https://evil.example" })).statusCode).toBe(403);
});
