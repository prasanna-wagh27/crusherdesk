import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWhatsAppOtp } from "../src/otp/whatsapp-cloud.ts";
import { type Admin, adminKit } from "./admin-support.ts";
import { type Harness, type Json, registerPhones, startHarness } from "./support.ts";

// Meta WhatsApp Cloud API OTP rail (docs/spec/admin-panel.md §5): hashed 5-minute codes, single
// use, 5-attempt lockout, 60 s cooldown, the 250/24 h quota alert and webhook error records.

let h: Harness;
let kit: ReturnType<typeof adminKit>;
let support: Admin;
let billing: Admin;
const calls: { url: string; headers: Json; body: Json }[] = [];
let reply: () => Response = () => Response.json({ messages: [{ id: "wamid.1" }] });

const fake = vi.fn(async (url: unknown, init?: RequestInit) => {
  calls.push({
    url: String(url),
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
    body: JSON.parse(String(init?.body)),
  });
  return reply();
});

const code = () => {
  const last = calls.at(-1)!.body.template.components[0].parameters[0].text as string;
  expect(last).toMatch(/^\d{6}$/);
  return last;
};
const wrong = (c: string) => (c === "000000" ? "111111" : "000000");
const num = (n: number) => `+919${String(100_000_000 + n)}`;
const send = (phone: string) =>
  h.app.inject({ method: "POST", url: "/v1/auth/otp/send", payload: { phone } });
const verify = (phone: string, c: string, ip = "127.0.0.1") =>
  h.app.inject({
    method: "POST",
    url: "/v1/auth/otp/verify",
    payload: { phone, code: c },
    remoteAddress: ip,
  });
const health = async () => (await kit.sa(support, "GET", "/otp/health")).json();
const testSend = (phone: string) => kit.sa(support, "POST", "/otp/test-send", { phone });
const clear = async () => {
  const keys = await h.redis.keys("otp:wa:*");
  if (keys.length) await h.redis.del(...keys);
};

beforeAll(async () => {
  h = await startHarness({ whatsappFetch: fake as unknown as typeof fetch });
  kit = adminKit(h);
  support = await kit.makeAdmin("support");
  billing = await kit.makeAdmin("billing");
  // Login with OTP sends only to members (not_registered otherwise).
  await registerPhones(h, "OTP WhatsApp Co", "OW", [
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => `+91981000000${n}`),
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
  reply = () => Response.json({ messages: [{ id: "wamid.1" }] });
});

describe("send and verify", () => {
  it("sends the Authentication template with the code, and keeps only an HMAC for five minutes", async () => {
    const res = await send("98100 00001");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ expires_in: 300, resend_in: 60 });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.url).toBe("https://graph.facebook.com/v21.0/1000000000001/messages");
    expect(c.headers.authorization).toBe("Bearer test-access-token");
    expect(c.body).toMatchObject({
      messaging_product: "whatsapp",
      to: "919810000001",
      type: "template",
      template: { name: "crusherdesk_otp", language: { code: "en" } },
    });
    const parts = c.body.template.components;
    expect(parts[1]).toMatchObject({ type: "button", sub_type: "url", index: "0" }); // One-Tap Copy Code
    expect(parts[1].parameters[0].text).toBe(code());

    const [key] = await h.redis.keys("otp:wa:code:*");
    const stored = (await h.redis.get(key!))!;
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(code());
    expect(key).not.toContain("9810000001"); // the phone is hashed in the key too
    const ttl = await h.redis.ttl(key!);
    expect(ttl).toBeGreaterThan(290);
    expect(ttl).toBeLessThanOrEqual(300);
  });

  it("burns the code on its first correct use", async () => {
    await send("+919810000002");
    const c = code();
    expect((await verify("+919810000002", wrong(c))).statusCode).toBe(400);
    const ok = await verify("9810000002", c); // any spelling of the same number
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ token: expect.any(String), user: { phoneNumber: "+919810000002" } });
    expect(await h.redis.keys("otp:wa:code:*")).toEqual([]);
    const again = await verify("+919810000002", c);
    expect(again.statusCode).toBe(400);
  });

  it("locks the number after five wrong tries, even for the right code, and refuses a resend", async () => {
    await send("+919810000003");
    const c = code();
    for (let i = 0; i < 4; i++) expect((await verify("+919810000003", wrong(c))).statusCode).toBe(400);
    expect((await verify("+919810000003", wrong(c))).statusCode).toBe(400); // the fifth burns the code
    const locked = await verify("+919810000003", c);
    expect(locked.statusCode).toBe(429);
    expect(locked.json().details.reason).toBe("otp_locked");
    await h.redis.del(...(await h.redis.keys("otp:wa:cool:*")));
    const resend = await send("+919810000003");
    expect(resend.statusCode).toBe(429);
    expect(resend.json().details.reason).toBe("otp_locked");
  });

  it("counts each try before comparing: a parallel burst gets five compares, then the lock", async () => {
    await send("+919810000006");
    const c = code();
    const burst = await Promise.all(
      Array.from({ length: 20 }, (_, i) => verify("+919810000006", wrong(c), `10.9.0.${i}`)),
    );
    const codes = burst.map((r) => r.statusCode).sort();
    expect(codes.filter((s) => s === 400)).toHaveLength(5);
    expect(codes.filter((s) => s === 429)).toHaveLength(15);
    const right = await verify("+919810000006", c, "10.9.1.1");
    expect(right.statusCode).toBe(429);
    expect(right.json().details.reason).toBe("otp_locked");
  });

  it("still accepts the right code on the fifth try", async () => {
    await send("+919810000007");
    const c = code();
    for (let i = 0; i < 4; i++) expect((await verify("+919810000007", wrong(c))).statusCode).toBe(400);
    expect((await verify("+919810000007", c)).statusCode).toBe(200);
    expect(await h.redis.keys("otp:wa:tries:*")).toEqual([]);
  });

  it("caps one address at thirty verify tries an hour, across numbers", async () => {
    for (let i = 0; i < 30; i++) {
      const res = await verify(num(500 + i), "123456", "10.8.0.1"); // not members: 404, still counted
      expect(res.statusCode).toBe(404);
    }
    const capped = await verify("+919810000005", "123456", "10.8.0.1");
    expect(capped.statusCode).toBe(429);
    expect(capped.json().details.reason).toBe("otp_ip_limit");
    expect((await verify(num(530), "123456", "10.8.0.2")).statusCode).toBe(404); // another address
  });

  it("allows one send per number per 60 seconds, even when two taps arrive together", async () => {
    const both = await Promise.all([send("+919810000004"), send("+919810000004")]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 429]);
    expect(calls).toHaveLength(1);
    const again = await send("+919810000004");
    expect(again.statusCode).toBe(429);
    expect(again.json().details).toMatchObject({ reason: "otp_cooldown" });
    expect(again.json().details.retry_after).toBeLessThanOrEqual(60);
    // a resend after the cooldown replaces the code: the old one stops working
    const old = code();
    await h.redis.del(...(await h.redis.keys("otp:wa:cool:*")));
    expect((await send("+919810000004")).statusCode).toBe(200);
    const fresh = code();
    if (fresh !== old) expect((await verify("+919810000004", old)).statusCode).toBe(400);
    expect((await verify("+919810000004", fresh)).statusCode).toBe(200);
  });

  it("gives the cooldown back and records the error when Meta rejects the message", async () => {
    reply = () =>
      Response.json({ error: { code: 131026, message: "Message undeliverable" } }, { status: 400 });
    const res = await send("+919810000005");
    expect(res.statusCode).toBe(500);
    expect(res.json().details.reason).toBe("otp_send_failed");
    expect(await h.redis.keys("otp:wa:code:*")).toEqual([]);
    expect(await h.redis.keys("otp:wa:cool:*")).toEqual([]);
    const hh = await health();
    expect(hh.month.failed).toBe(1);
    expect(hh.recent_errors[0]).toMatchObject({ code: "131026", title: "Message undeliverable" });
    reply = () => Response.json({});
    expect((await send("+919810000005")).statusCode).toBe(200);
  });

  it("rejects numbers outside +91 and caps one address at ten sends an hour", async () => {
    expect((await send("+14155550123")).statusCode).toBe(400);
    expect((await send("12345")).statusCode).toBe(400);
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await send(num(900 + i))).statusCode;
    expect(last).toBe(429);
  });
});

describe("daily quota and monthly cost", () => {
  it("raises the 80 % alert at 200 unique recipients and refuses new ones past 250", async () => {
    // Earlier recipients are seeded straight into the day's set (hashed, as the service keeps them),
    // so the test makes a handful of requests instead of hundreds against the shared rate limiter.
    const key = `otp:wa:unique:${new Date().toISOString().slice(0, 10)}`;
    const seed = (from: number, to: number) =>
      h.redis.sadd(key, ...Array.from({ length: to - from + 1 }, (_, i) => `seed-${from + i}`));
    await seed(1, 198);
    expect((await testSend(num(199))).statusCode).toBe(200);
    let hh = await health();
    expect(hh.daily).toMatchObject({ unique: 199, limit: 250, alert_80_pct: false });
    expect((await testSend(num(200))).statusCode).toBe(200);
    hh = await health();
    expect(hh.daily).toMatchObject({ unique: 200, pct: 80, alert_80_pct: true });
    await seed(201, 249);
    expect((await testSend(num(250))).statusCode).toBe(200);
    const over = await testSend(num(251));
    expect(over.statusCode).toBe(429);
    expect(over.json().details.reason).toBe("daily_unique_limit");
    // a number already counted today may still get a fresh code
    await h.redis.del(...(await h.redis.keys("otp:wa:cool:*")));
    expect((await testSend(num(250))).statusCode).toBe(200);
    expect(await h.redis.ttl(key)).toBeGreaterThan(47 * 3600);
    hh = await health();
    expect(hh.daily.unique).toBe(250);
    expect(hh.month.sent).toBe(4);
  });

  it("rolls the daily recipient count over at IST midnight, not at 05:30 IST", async () => {
    let at = new Date("2026-12-13T18:29:00Z"); // 23:59 IST, 13 Dec
    const otp = createWhatsAppOtp({
      redis: h.redis,
      secret: "test-secret-test-secret-test-secret-0003",
      fetch: fake as unknown as typeof fetch,
      now: () => at,
      config: {
        phoneNumberId: "1",
        accessToken: "t",
        templateName: "crusherdesk_otp",
        apiVersion: "v21.0",
        dailyUniqueLimit: 250,
      },
    });
    await otp.send("+919810000001");
    expect((await otp.health()).daily.unique).toBe(1);
    expect(await h.redis.exists("otp:wa:unique:2026-12-13")).toBe(1);
    at = new Date("2026-12-13T18:30:00Z"); // 00:00 IST, 14 Dec: a new business day
    expect((await otp.health()).daily.unique).toBe(0);
    await h.redis.del(...(await h.redis.keys("otp:wa:cool:*")));
    await otp.send("+919810000001");
    at = new Date("2026-12-13T23:59:00Z"); // 05:29 IST, 14 Dec: same day (UTC still says the 13th)
    expect((await otp.health()).daily.unique).toBe(1);
    expect(await h.redis.exists("otp:wa:unique:2026-12-14")).toBe(1);
    at = new Date("2026-12-14T00:01:00Z"); // 05:31 IST: no reset at UTC midnight
    expect((await otp.health()).daily.unique).toBe(1);
  });

  it("estimates the month's cost from delivered messages at ₹0.136 each", async () => {
    const statuses = (n: number) => ({
      entry: [
        { changes: [{ value: { statuses: Array.from({ length: n }, () => ({ status: "delivered" })) } }] },
      ],
    });
    await h.app.inject({ method: "POST", url: "/v1/webhooks/whatsapp", payload: statuses(100) });
    const hh = await health();
    expect(hh.month).toMatchObject({ delivered: 100, est_cost_inr: 13.6 });
  });

  it("is for owner and support only", async () => {
    expect((await kit.sa(billing, "GET", "/otp/health")).statusCode).toBe(403);
    expect((await kit.sa(billing, "POST", "/otp/test-send", { phone: num(1) })).statusCode).toBe(403);
    expect((await kit.sa(null, "GET", "/otp/health")).statusCode).toBe(401);
    const owner = await kit.makeAdmin("owner");
    expect((await kit.sa(owner, "GET", "/otp/health")).statusCode).toBe(200);
  });
});

describe("webhook", () => {
  it("answers Meta's challenge only for the right verify token", async () => {
    const q = (token: string) =>
      h.app.inject({
        method: "GET",
        url: `/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=abc123`,
      });
    const ok = await q("verify-token-123");
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("abc123");
    expect((await q("wrong-token-xyz")).statusCode).toBe(403);
  });

  it("records delivery failures and errors for the console, without any phone number", async () => {
    const res = await h.app.inject({
      method: "POST",
      url: "/v1/webhooks/whatsapp",
      payload: {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      status: "failed",
                      recipient_id: "919810000009",
                      errors: [{ code: 131049, title: "Not delivered to protect ecosystem" }],
                    },
                    { status: "delivered", recipient_id: "919810000009" },
                  ],
                  errors: [{ code: 190, title: "Access token expired" }],
                },
              },
            ],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const hh = await health();
    expect(hh.month).toMatchObject({ failed: 2, delivered: 1 });
    expect(hh.recent_errors.map((e: Json) => e.code).sort()).toEqual(["131049", "190"]);
    expect(JSON.stringify(hh)).not.toContain("919810000009");
    // junk is accepted and ignored: Meta must not retry it
    expect(
      (await h.app.inject({ method: "POST", url: "/v1/webhooks/whatsapp", payload: { nope: 1 } })).statusCode,
    ).toBe(200);
  });
});
