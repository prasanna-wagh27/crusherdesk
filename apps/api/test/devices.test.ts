import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, gt, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVICE_REGISTRATIONS_PER_ACCOUNT, DEVICE_REGISTRATIONS_PER_USER } from "../src/devices/devices.ts";
import { addMember, as, createTenant, type Harness, signIn, startHarness, type Tenant } from "./support.ts";

// Each app install takes a new device code and a number block per series: registrations are
// capped per rolling 24 hours so a retry loop or reinstall spree can't exhaust a series.

let h: Harness;
let T: Tenant;

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Device Cap Co", "+919777000001", "DC");
});
afterAll(() => h.close());

const register = (token: string, platform = "android") =>
  h.app.inject({
    method: "POST",
    url: "/v1/devices/register",
    headers: { authorization: `Bearer ${token}` },
    payload: { platform },
  });
const blocks = () =>
  as(h, T, (tx) => tx.select({ id: schema.deviceNumberBlocks.id }).from(schema.deviceNumberBlocks)).then(
    (r) => r.length,
  );
const fakeDevices = (userId: string, n: number, createdAt = new Date()) =>
  as(h, T, (tx) =>
    tx.insert(schema.devices).values(
      Array.from({ length: n }, () => ({
        id: newId(),
        accountId: T.accountId,
        userId,
        platform: "android",
        createdAt,
      })),
    ),
  );

describe("device registration cap", () => {
  it("allows a few reinstalls a day per person, then refuses without taking numbers", async () => {
    const phone = "+919777000002";
    const userId = await addMember(h, T, { phone, role: "operator", plantIds: [T.plantId] });
    const token = await signIn(h, phone);
    // Registrations from more than 24 hours ago no longer count.
    await fakeDevices(userId, DEVICE_REGISTRATIONS_PER_USER, new Date(Date.now() - 24 * 3600_000 - 60_000));
    for (let i = 0; i < DEVICE_REGISTRATIONS_PER_USER; i++) {
      const res = await register(token);
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().blocks.length).toBeGreaterThan(0);
    }
    const before = await blocks();
    const refused = await register(token);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({
      code: "rate_limited",
      details: { reason: "device_registrations" },
    });
    expect(await blocks()).toBe(before);
    // The browser takes no code or numbers and is never capped.
    expect((await register(token, "web")).statusCode).toBe(201);
    // Another person of the same company is not held up by this one.
    const other = "+919777000003";
    await addMember(h, T, { phone: other, role: "operator", plantIds: [T.plantId] });
    expect((await register(await signIn(h, other))).statusCode).toBe(201);
  });

  it("caps the whole company per 24 hours, counting up to the limit exactly", async () => {
    const phone = "+919777000004";
    await addMember(h, T, { phone, role: "operator", plantIds: [T.plantId] });
    const token = await signIn(h, phone);
    const since = new Date(Date.now() - 24 * 3600_000);
    const inWindow = await as(h, T, (tx) =>
      tx
        .select({ id: schema.devices.id })
        .from(schema.devices)
        .where(and(ne(schema.devices.platform, "web"), gt(schema.devices.createdAt, since))),
    ).then((r) => r.length);
    await fakeDevices(T.ownerUserId, DEVICE_REGISTRATIONS_PER_ACCOUNT - inWindow - 1);
    expect((await register(token)).statusCode).toBe(201); // the company's 50th in 24 hours
    const refused = await register(token); // this person's second, the company's 51st
    expect(refused.statusCode).toBe(429);
    expect(refused.json().details.reason).toBe("device_registrations");
  });
});
