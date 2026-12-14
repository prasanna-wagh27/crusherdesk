import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import {
  addMember,
  as,
  createTenant,
  enrollTotp,
  type Harness,
  type Json,
  PASSWORD,
  signIn,
  startHarness,
  type Tenant,
} from "./support.ts";

// Login with OTP (WhatsApp rail here; MiniMoth runs the same routes): only members get a code,
// the code opens the same Better Auth session as password login, and password login stays.

let h: Harness;
let T: Tenant;
let T2: Tenant;
const sent: string[] = [];
const fake = vi.fn(async (_url: unknown, init?: RequestInit) => {
  sent.push(JSON.parse(String(init?.body)).template.components[0].parameters[0].text);
  return Response.json({ messages: [{ id: "wamid.1" }] });
});

const OPERATOR = "+919840006002";
const MUST_CHANGE = "+919840006003";
const REMOVED = "+919840006004";
const TWO_COMPANIES = "+919840006005";
const SUSPENDED_OWNER = "+919840006011";

const send = (phone: string, ip = "10.0.0.1") =>
  h.app.inject({ method: "POST", url: "/v1/auth/otp/send", payload: { phone }, remoteAddress: ip });
const verify = (phone: string, code: string) =>
  h.app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { phone, code } });
const wrong = (c: string) => (c === "000000" ? "111111" : "000000");
const bearer = (token: string, extra: Json = {}) => ({ authorization: `Bearer ${token}`, ...extra });
/** Send, read the code off the fake WhatsApp call, verify. */
async function otpLogin(phone: string) {
  const s = await send(phone);
  expect(s.statusCode, s.body).toBe(200);
  const res = await verify(phone, sent.at(-1)!);
  expect(res.statusCode, res.body).toBe(200);
  return res;
}
const clear = async () => {
  const keys = await h.redis.keys("otp:wa:*");
  if (keys.length) await h.redis.del(...keys);
};

beforeAll(async () => {
  // Its own Valkey database: otp-whatsapp.test.ts clears and counts the same otp:wa:* keys in parallel.
  const valkey = new URL(inject("valkeyUrl"));
  valkey.pathname = `/${(Number(valkey.pathname.slice(1)) || 0) === 14 ? 13 : 14}`;
  h = await startHarness({
    whatsappFetch: fake as unknown as typeof fetch,
    env: { VALKEY_URL: valkey.href },
  });
  T = await createTenant(h, "Otp Login Co", "+919840006001", "OL");
  await addMember(h, T, { phone: OPERATOR, role: "operator", plantIds: [T.plantId] });
  const mustChange = await addMember(h, T, { phone: MUST_CHANGE, role: "partner", plantIds: [T.plantId] });
  await as(h, T, (tx) =>
    tx.update(schema.users).set({ mustChangePassword: true }).where(eq(schema.users.id, mustChange)),
  );
  await addMember(h, T, { phone: REMOVED, role: "operator", plantIds: [T.plantId], active: false });
  // One phone, two companies: onboarding now refuses this, but rows from before the rule still log in.
  const firstUser = await addMember(h, T, { phone: TWO_COMPANIES, role: "operator", plantIds: [T.plantId] });
  T2 = await createTenant(h, "Otp Second Co", "+919840006010", "OS");
  await as(h, T2, (tx) =>
    tx.insert(schema.memberships).values({
      id: newId(),
      accountId: T2.accountId,
      userId: firstUser,
      role: "operator",
      plantIds: [T2.plantId],
    }),
  );
  const suspended = await createTenant(h, "Otp Suspended Co", SUSPENDED_OWNER, "SU");
  await h.admin.db.execute(sql`update accounts set status = 'suspended' where id = ${suspended.accountId}`);
});
afterAll(async () => {
  await clear();
  await h.close();
});
beforeEach(async () => {
  await clear();
  sent.length = 0;
  fake.mockClear();
});

describe("send", () => {
  it("refuses unknown, removed and suspended numbers with not_registered, without calling WhatsApp", async () => {
    for (const phone of ["+919840006999", REMOVED, SUSPENDED_OWNER]) {
      const res = await send(phone);
      expect(res.statusCode, phone).toBe(404);
      expect(res.json()).toMatchObject({ code: "not_found", details: { reason: "not_registered" } });
    }
    expect(fake).not.toHaveBeenCalled();
    expect(await h.redis.keys("otp:wa:cool:*")).toEqual([]); // nothing reserved for them either
    const bad = await send("12345");
    expect(bad.statusCode).toBe(400);
    expect(fake).not.toHaveBeenCalled();
  });

  it("sends to an active member, in any spelling of the number", async () => {
    const res = await send("98400 06002");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ expires_in: 300, resend_in: 60 });
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it("allows one send per number per 60 seconds", async () => {
    expect((await send(OPERATOR)).statusCode).toBe(200);
    const again = await send(OPERATOR);
    expect(again.statusCode).toBe(429);
    expect(again.json().details.reason).toBe("otp_cooldown");
    expect(again.json().details.retry_after).toBeLessThanOrEqual(60);
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it("counts unknown numbers against the 10 sends per IP per hour", async () => {
    for (let i = 0; i < 10; i++)
      expect((await send(`+91984000${7000 + i}`, "10.9.9.9")).statusCode).toBe(404);
    const capped = await send(OPERATOR, "10.9.9.9");
    expect(capped.statusCode).toBe(429);
    expect(capped.json().details.reason).toBe("otp_ip_limit");
    expect(fake).not.toHaveBeenCalled();
  });
});

describe("verify", () => {
  it("opens the same session as password login: bearer token, cookie, /v1/me, device registration", async () => {
    const res = await otpLogin(OPERATOR);
    const token = res.headers["set-auth-token"] as string;
    expect(token).toBeTruthy();
    expect(res.json()).toMatchObject({ token: expect.any(String), user: { phoneNumber: OPERATOR } });
    expect(String(res.headers["set-cookie"])).toContain("session_token=");
    const me = await h.app.inject({ method: "GET", url: "/v1/me", headers: bearer(token) });
    expect(me.statusCode, me.body).toBe(200);
    expect(me.json().membership.plantIds).toEqual([T.plantId]);
    const device = await h.app.inject({
      method: "POST",
      url: "/v1/devices/register",
      headers: bearer(token),
      payload: { platform: "android" },
    });
    expect(device.statusCode, device.body).toBe(201);
    const trips = await h.app.inject({
      method: "GET",
      url: "/v1/trips",
      headers: bearer(token, { "x-device-id": device.json().id }),
    });
    expect(trips.statusCode, trips.body).toBe(200);
    const [row] = await h.admin.db
      .select({ loginMethod: schema.authSession.loginMethod })
      .from(schema.authSession)
      .where(eq(schema.authSession.token, res.json().token));
    expect(row?.loginMethod).toBe("otp");
    const [verified] = await h.admin.db
      .select({ v: schema.authUser.phoneNumberVerified })
      .from(schema.authUser)
      .where(eq(schema.authUser.phoneNumber, OPERATOR));
    expect(verified?.v).toBe(true);
  });

  it("a wrong code opens nothing and counts towards the 5-try lockout", async () => {
    expect((await send(OPERATOR)).statusCode).toBe(200);
    const code = sent.at(-1)!;
    for (let i = 1; i <= 4; i++) {
      const bad = await verify(OPERATOR, wrong(code));
      expect(bad.statusCode).toBe(400);
      expect(bad.json().details.keys).toEqual(["otp_invalid"]);
      expect(bad.headers["set-auth-token"]).toBeUndefined();
      const [key] = await h.redis.keys("otp:wa:tries:*");
      expect(await h.redis.get(key!)).toBe(String(i));
    }
    expect((await verify(OPERATOR, wrong(code))).statusCode).toBe(400);
    const locked = await verify(OPERATOR, code);
    expect(locked.statusCode).toBe(429);
    expect(locked.json().details.reason).toBe("otp_locked");
  });

  it("refuses an unknown number without asking the rail", async () => {
    const res = await verify("+919840006999", "123456");
    expect(res.statusCode).toBe(404);
    expect(res.json().details.reason).toBe("not_registered");
    expect(await h.redis.keys("otp:wa:tries:*")).toEqual([]);
  });

  it("does not hold an OTP login at must_change_password; a password login still is", async () => {
    const otp = await otpLogin(MUST_CHANGE);
    const me = await h.app.inject({
      method: "GET",
      url: "/v1/me",
      headers: bearer(otp.headers["set-auth-token"] as string),
    });
    expect(me.json().user.mustChangePassword).toBe(false);
    const pw = await signIn(h, MUST_CHANGE);
    const me2 = await h.app.inject({ method: "GET", url: "/v1/me", headers: bearer(pw) });
    expect(me2.json().user.mustChangePassword).toBe(true);
  });

  it("a phone in two companies picks one after login (x-company-code), as with a password", async () => {
    const token = (await otpLogin(TWO_COMPANIES)).headers["set-auth-token"] as string;
    const ambiguous = await h.app.inject({ method: "GET", url: "/v1/me", headers: bearer(token) });
    expect(ambiguous.statusCode).toBe(403);
    expect(ambiguous.json().details.reason).toBe("company_code_required");
    const codes = ambiguous.json().details.company_codes as string[];
    expect(codes).toHaveLength(2);
    for (const code of codes) {
      const me = await h.app.inject({
        method: "GET",
        url: "/v1/me",
        headers: bearer(token, { "x-company-code": code }),
      });
      expect(me.statusCode, me.body).toBe(200);
    }
  });

  it("an owner with an authenticator app still finishes with TOTP", async () => {
    const pwToken = await signIn(h, T.ownerPhone);
    const totp = await enrollTotp(
      h,
      { headers: bearer(pwToken), deviceId: "", code: null, token: pwToken, phone: T.ownerPhone },
      T.ownerUserId,
    );
    expect((await send(T.ownerPhone)).statusCode).toBe(200);
    const res = await verify(T.ownerPhone, sent.at(-1)!);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    expect(res.headers["set-auth-token"]).toBeUndefined();
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] as string[]);
    const twoFactor = cookies.find((c) => c.includes("two_factor="))!;
    expect(twoFactor).toBeTruthy();
    const done = await h.app.inject({
      method: "POST",
      url: "/v1/auth/two-factor/verify-totp",
      headers: { cookie: twoFactor.split(";")[0]!, origin: "http://localhost:3000" },
      payload: { code: await totp.fresh() },
    });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.headers["set-auth-token"]).toBeTruthy();
  });

  it("the OTP sign-in endpoint itself is not on the HTTP router", async () => {
    const res = await h.app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/phone-otp",
      payload: { phoneNumber: OPERATOR },
    });
    expect(res.statusCode).toBe(404);
    expect(res.headers["set-auth-token"]).toBeUndefined();
  });
});

it("password login keeps working for the same members", async () => {
  const res = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: OPERATOR, password: PASSWORD },
  });
  expect(res.statusCode, res.body).toBe(200);
  const me = await h.app.inject({
    method: "GET",
    url: "/v1/me",
    headers: bearer(res.headers["set-auth-token"] as string),
  });
  expect(me.statusCode).toBe(200);
  const badPw = await h.app.inject({
    method: "POST",
    url: "/v1/auth/sign-in/phone-number",
    payload: { phoneNumber: OPERATOR, password: "wrong-password-1" },
  });
  expect(badPw.statusCode).toBe(401);
});
