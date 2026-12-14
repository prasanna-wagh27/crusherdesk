import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../src/env.ts";
import { otpDay } from "../src/otp/whatsapp-cloud.ts";
import { type Admin, adminKit } from "./admin-support.ts";
import { type Harness, type Json, registerPhones, startHarness } from "./support.ts";

// MiniMoth OTP rail (OTP_PROVIDER=minimoth): MiniMoth generates and checks the code, CrusherDesk
// keeps the 60 s cooldown, the 5-try lockout, the per-IP cap and the daily recipient cap.

let h: Harness;
let kit: ReturnType<typeof adminKit>;
let support: Admin;
const calls: { url: string; headers: Json; body: Json }[] = [];
let sendReply: () => Response = () => Response.json({ ok: true });
let verifyReply: () => Response = () => Response.json({ verified: true });

const fake = vi.fn(async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  calls.push({
    url: u,
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
    body: JSON.parse(String(init?.body)),
  });
  return u.endsWith("/v1/otp/verify") ? verifyReply() : sendReply();
});
const whatsapp = vi.fn(async () => Response.json({}));

const num = (n: number) => `+919${String(200_000_000 + n)}`;
const send = (phone: string) =>
  h.app.inject({ method: "POST", url: "/v1/auth/otp/send", payload: { phone } });
const verify = (phone: string, code: string) =>
  h.app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { phone, code } });
const health = async () => (await kit.sa(support, "GET", "/otp/health")).json();
const testSend = (phone: string) => kit.sa(support, "POST", "/otp/test-send", { phone });
const unlock = async () => {
  const keys = await h.redis.keys("otp:mm:cool:*");
  if (keys.length) await h.redis.del(...keys);
};
const clear = async () => {
  const keys = await h.redis.keys("otp:mm:*");
  if (keys.length) await h.redis.del(...keys);
};

beforeAll(async () => {
  h = await startHarness({
    minimothFetch: fake as unknown as typeof fetch,
    whatsappFetch: whatsapp as unknown as typeof fetch,
    env: { OTP_PROVIDER: "minimoth", MINIMOTH_API_KEY: "mm_live_test_key" },
  });
  kit = adminKit(h);
  support = await kit.makeAdmin("support");
  // Login with OTP sends only to members (not_registered otherwise).
  await registerPhones(h, "OTP MiniMoth Co", "OM", [
    ...[1, 2, 3, 10, 20, 21, 22, 23, 24, 25, 26, 27, 90, 91, 92].map(
      (n) => `+9197600000${String(n).padStart(2, "0")}`,
    ),
    ...Array.from({ length: 11 }, (_, i) => num(900 + i)),
  ]);
});
afterAll(async () => {
  await clear();
  await h.close();
});
beforeEach(async () => {
  await clear();
  calls.length = 0;
  whatsapp.mockClear();
  sendReply = () => Response.json({ ok: true });
  verifyReply = () => Response.json({ verified: true });
});

describe("send", () => {
  it("posts the E.164 number to MiniMoth with the API key, and never touches Meta", async () => {
    const res = await send("97600 00001");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ expires_in: 300, resend_in: 60 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.minimoth.dev/v1/otp/send",
      headers: { "x-api-key": "mm_live_test_key", "content-type": "application/json" },
      body: { phone: "+919760000001" },
    });
    expect(Object.keys(calls[0]!.body)).toEqual(["phone"]); // no code: MiniMoth makes it
    expect(whatsapp).not.toHaveBeenCalled();
    // MiniMoth owns the code: nothing secret is stored here
    expect(await h.redis.keys("otp:mm:code:*")).toEqual([]);
    expect(await h.redis.keys("otp:wa:code:*")).toEqual([]);
  });

  it("gives the cooldown back and records the error when MiniMoth rejects the send", async () => {
    sendReply = () => Response.json({ error: { message: "insufficient_credit" } }, { status: 402 });
    const res = await send("+919760000002");
    expect(res.statusCode).toBe(500);
    expect(res.json().details.reason).toBe("otp_send_failed");
    expect(await h.redis.keys("otp:mm:cool:*")).toEqual([]);
    const hh = await health();
    expect(hh.month.failed).toBe(1);
    expect(hh.recent_errors[0]).toMatchObject({ code: "402", title: "insufficient_credit" });
    expect(JSON.stringify(hh)).not.toContain("9760000002");
    sendReply = () => Response.json({ ok: true });
    expect((await send("+919760000002")).statusCode).toBe(200);
  });

  it("gives the cooldown back when the network fails", async () => {
    fake.mockRejectedValueOnce(new Error("socket hang up"));
    expect((await send("+919760000003")).statusCode).toBe(500);
    expect((await health()).recent_errors[0]).toMatchObject({ code: "network" });
    expect((await send("+919760000003")).statusCode).toBe(200);
  });

  it("rejects numbers outside +91 and caps one address at ten sends an hour", async () => {
    expect((await send("+14155550123")).statusCode).toBe(400);
    expect(calls).toHaveLength(0);
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await send(num(900 + i))).statusCode;
    expect(last).toBe(429);
    expect(calls).toHaveLength(9); // the rejected +1 number counted against the address too
    await h.redis.del(...(await h.redis.keys("otp:mm:ip:*")));
  });
});

describe("60 second cooldown", () => {
  it("allows one send per number per 60 seconds, even when two taps arrive together", async () => {
    const both = await Promise.all([send("+919760000010"), send("+919760000010")]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 429]);
    expect(calls).toHaveLength(1);
    const again = await send("+919760000010");
    expect(again.statusCode).toBe(429);
    expect(again.json().details).toMatchObject({ reason: "otp_cooldown" });
    expect(again.json().details.retry_after).toBeLessThanOrEqual(60);
    expect(calls).toHaveLength(1);
    await unlock();
    expect((await send("+919760000010")).statusCode).toBe(200);
    expect(calls).toHaveLength(2);
  });
});

describe("verify", () => {
  it("treats 200 as verified and marks the account's phone, sending the code to MiniMoth", async () => {
    await send("+919760000020");
    const ok = await verify("9760000020", "123456"); // any spelling of the same number
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ token: expect.any(String), user: { phoneNumber: "+919760000020" } });
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.minimoth.dev/v1/otp/verify",
      headers: { "x-api-key": "mm_live_test_key", "content-type": "application/json" },
      body: { phone: "+919760000020", code: "123456" },
    });
  });

  it("treats a 4xx as a wrong or expired code and clears the tries on success", async () => {
    verifyReply = () => Response.json({ error: "invalid_code" }, { status: 400 });
    for (let i = 0; i < 3; i++) {
      const bad = await verify("+919760000021", "000000");
      expect(bad.statusCode).toBe(400);
      expect(bad.json().details.keys).toEqual(["otp_invalid"]);
    }
    verifyReply = () => Response.json({ verified: true });
    expect((await verify("+919760000021", "123456")).statusCode).toBe(200);
    expect(await h.redis.keys("otp:mm:tries:*")).toEqual([]);
  });

  it("locks the number after five wrong tries, even for the right code, and refuses a resend", async () => {
    verifyReply = () => Response.json({ error: "expired" }, { status: 410 });
    for (let i = 0; i < 5; i++) expect((await verify("+919760000022", "000000")).statusCode).toBe(400);
    verifyReply = () => Response.json({ verified: true });
    const before = calls.length;
    const locked = await verify("+919760000022", "123456");
    expect(locked.statusCode).toBe(429);
    expect(locked.json().details.reason).toBe("otp_locked");
    expect(calls).toHaveLength(before); // the lock answers without calling MiniMoth
    const resend = await send("+919760000022");
    expect(resend.statusCode).toBe(429);
    expect(resend.json().details.reason).toBe("otp_locked");
    expect(calls).toHaveLength(before);
  });

  it("counts each try before asking MiniMoth: a parallel burst gets five checks, then the lock", async () => {
    verifyReply = () => Response.json({ error: "invalid_code" }, { status: 400 });
    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        h.app.inject({
          method: "POST",
          url: "/v1/auth/otp/verify",
          payload: { phone: "+919760000026", code: "000000" },
          remoteAddress: `10.7.0.${i}`,
        }),
      ),
    );
    const codes = burst.map((r) => r.statusCode);
    expect(codes.filter((s) => s === 400)).toHaveLength(5);
    expect(codes.filter((s) => s === 429)).toHaveLength(7);
    expect(calls.filter((c) => c.url.endsWith("/verify"))).toHaveLength(5);
    verifyReply = () => Response.json({ verified: true });
    expect((await verify("+919760000026", "123456")).statusCode).toBe(429);
  });

  it("accepts the right code on the fifth try, and an outage gives its try back", async () => {
    verifyReply = () => Response.json({ error: "invalid_code" }, { status: 400 });
    for (let i = 0; i < 3; i++) expect((await verify("+919760000027", "000000")).statusCode).toBe(400);
    verifyReply = () => new Response("down", { status: 503 });
    expect((await verify("+919760000027", "123456")).statusCode).toBe(500);
    verifyReply = () => Response.json({ error: "invalid_code" }, { status: 400 });
    expect((await verify("+919760000027", "000000")).statusCode).toBe(400); // fourth wrong
    verifyReply = () => Response.json({ verified: true });
    expect((await verify("+919760000027", "123456")).statusCode).toBe(200); // fifth try
  });

  it("does not count a MiniMoth outage as a wrong try", async () => {
    verifyReply = () => new Response("down", { status: 503 });
    for (let i = 0; i < 6; i++) {
      const res = await verify("+919760000023", "123456");
      expect(res.statusCode).toBe(500);
      expect(res.json().details.reason).toBe("otp_verify_failed");
    }
    expect(await h.redis.keys("otp:mm:lock:*")).toEqual([]);
    verifyReply = () => Response.json({ verified: true });
    expect((await verify("+919760000023", "123456")).statusCode).toBe(200);
    expect((await health()).recent_errors[0]).toMatchObject({ code: "503" });
  });

  it("surfaces a bad API key in the console's errors while still refusing the code", async () => {
    verifyReply = () => Response.json({ error: "invalid_api_key" }, { status: 401 });
    expect((await verify("+919760000024", "123456")).statusCode).toBe(400);
    expect((await health()).recent_errors[0]).toMatchObject({ code: "401", title: "invalid_api_key" });
  });

  it("rejects malformed codes without calling MiniMoth", async () => {
    expect((await verify("+919760000025", "12345")).statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("admin health and test-send", () => {
  it("reports the active provider and estimates ₹0.35 per OTP sent", async () => {
    expect((await testSend(num(1))).statusCode).toBe(200);
    expect((await testSend(num(2))).statusCode).toBe(200);
    expect(calls.map((c) => c.body.phone)).toEqual([`+91${num(1).slice(3)}`, `+91${num(2).slice(3)}`]);
    const hh = await health();
    expect(hh).toMatchObject({ provider: "minimoth", cost_per_otp_inr: 0.35, configured: true });
    expect(hh.month).toMatchObject({ sent: 2, failed: 0, est_cost_inr: 0.7 });
    expect(hh.daily).toMatchObject({ unique: 2, limit: 250 });
    const overview = (await kit.sa(support, "GET", "/overview")).json();
    expect(overview.otp).toMatchObject({ provider: "minimoth", configured: true });
  });

  it("keeps the daily recipient cap: alert at 200, new recipients refused past 250", async () => {
    const key = `otp:mm:unique:${otpDay(new Date())}`;
    const seed = (from: number, to: number) =>
      h.redis.sadd(key, ...Array.from({ length: to - from + 1 }, (_, i) => `seed-${from + i}`));
    await seed(1, 199);
    expect((await testSend(num(200))).statusCode).toBe(200);
    expect((await health()).daily).toMatchObject({ unique: 200, pct: 80, alert_80_pct: true });
    await seed(201, 249);
    expect((await testSend(num(250))).statusCode).toBe(200);
    const over = await testSend(num(251));
    expect(over.statusCode).toBe(429);
    expect(over.json().details.reason).toBe("daily_unique_limit");
    await unlock();
    expect((await testSend(num(250))).statusCode).toBe(200); // already counted today
  });

  it("is for owner and support only", async () => {
    const billing = await kit.makeAdmin("billing");
    expect((await kit.sa(billing, "GET", "/otp/health")).statusCode).toBe(403);
    expect((await kit.sa(billing, "POST", "/otp/test-send", { phone: num(1) })).statusCode).toBe(403);
    expect((await kit.sa(null, "GET", "/otp/health")).statusCode).toBe(401);
  });
});

describe("provider switching (OTP_PROVIDER)", () => {
  const base = {
    DATABASE_URL: "postgres://u:p@localhost:5432/d",
    VALKEY_URL: "redis://localhost:6379",
    PUBLIC_API_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: "x".repeat(32),
  };

  it("defaults to whatsapp and treats an empty value as unset", () => {
    const def = loadEnv(base);
    expect(def.OTP_PROVIDER).toBe("whatsapp");
    expect(def.MINIMOTH_API_KEY).toBeUndefined();
    expect(def.MINIMOTH_BASE_URL).toBe("https://api.minimoth.dev");
    const blank = loadEnv({ ...base, OTP_PROVIDER: "", MINIMOTH_API_KEY: "", MINIMOTH_BASE_URL: "" });
    expect(blank.OTP_PROVIDER).toBe("whatsapp");
    expect(blank.MINIMOTH_API_KEY).toBeUndefined();
    expect(blank.MINIMOTH_BASE_URL).toBe("https://api.minimoth.dev");
  });

  it("accepts minimoth with a key and a custom base URL, and refuses any other provider", () => {
    expect(
      loadEnv({
        ...base,
        OTP_PROVIDER: "minimoth",
        MINIMOTH_API_KEY: "mm_live_x",
        MINIMOTH_BASE_URL: "https://otp.example.test",
      }),
    ).toMatchObject({
      OTP_PROVIDER: "minimoth",
      MINIMOTH_API_KEY: "mm_live_x",
      MINIMOTH_BASE_URL: "https://otp.example.test",
    });
    expect(() => loadEnv({ ...base, OTP_PROVIDER: "twilio" })).toThrow(/OTP_PROVIDER/);
  });

  it("uses MINIMOTH_BASE_URL for the calls", async () => {
    const urls: string[] = [];
    const custom = await startHarness({
      minimothFetch: (async (url: unknown) => {
        urls.push(String(url));
        return Response.json({ ok: true });
      }) as unknown as typeof fetch,
      env: {
        OTP_PROVIDER: "minimoth",
        MINIMOTH_API_KEY: "mm_live_k",
        MINIMOTH_BASE_URL: "https://otp.example.test/",
      },
    });
    try {
      const res = await custom.app.inject({
        method: "POST",
        url: "/v1/auth/otp/send",
        payload: { phone: "+919760000090" },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(urls).toEqual(["https://otp.example.test/v1/otp/send"]);
    } finally {
      await custom.redis.del(...(await custom.redis.keys("otp:mm:*")));
      await custom.close();
    }
  });

  it("is off, not broken, without a MiniMoth key", async () => {
    const off = await startHarness({
      minimothFetch: fake as unknown as typeof fetch,
      env: { OTP_PROVIDER: "minimoth" },
    });
    try {
      const res = await off.app.inject({
        method: "POST",
        url: "/v1/auth/otp/send",
        payload: { phone: "+919760000091" },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json().details.reason).toBe("otp_not_configured");
      expect(calls).toHaveLength(0);
    } finally {
      await off.close();
    }
  });

  it("keeps the default rail on Meta: whatsapp health, Meta URL, ₹0.136, no MiniMoth call", async () => {
    const metaCalls: string[] = [];
    const meta = await startHarness({
      whatsappFetch: (async (url: unknown) => {
        metaCalls.push(String(url));
        return Response.json({ messages: [{ id: "wamid.1" }] });
      }) as unknown as typeof fetch,
      minimothFetch: fake as unknown as typeof fetch,
    });
    try {
      const mk = adminKit(meta);
      const admin = await mk.makeAdmin("support");
      const res = await meta.app.inject({
        method: "POST",
        url: "/v1/auth/otp/send",
        payload: { phone: "+919760000092" },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(metaCalls).toEqual(["https://graph.facebook.com/v21.0/1000000000001/messages"]);
      expect(calls).toHaveLength(0);
      const hh = (await mk.sa(admin, "GET", "/otp/health")).json();
      expect(hh).toMatchObject({ provider: "whatsapp", cost_per_otp_inr: 0.136 });
    } finally {
      await meta.redis.del(...(await meta.redis.keys("otp:wa:*")));
      await meta.close();
    }
  });
});
