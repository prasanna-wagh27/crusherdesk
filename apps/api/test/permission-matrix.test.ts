import { newId } from "@crusherdesk/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 4: who may call what, by role and Hide Money (docs/spec/logging-security.md §14).
// Each cell is "allowed" (anything but 401/403: the request is judged on its content) or "denied" (403).

let h: Harness;
let T: Tenant;
const who: Record<string, Client> = {};
let party: string;

const ROLES = ["owner", "partner", "accountant", "operator", "partner_hide_money"] as const;
type Role = (typeof ROLES)[number];

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Matrix Co", "+919800000901", "M1");
  party = await seedParty(h, T, "Matrix Customer");
  await addMember(h, T, { phone: "+919800000902", role: "partner", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800000903", role: "accountant", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800000904", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, { phone: "+919800000905", role: "partner", plantIds: [T.plantId], hideMoney: true });
  who.owner = await client(h, T.ownerPhone);
  who.partner = await client(h, "+919800000902");
  who.accountant = await client(h, "+919800000903");
  who.operator = await client(h, "+919800000904", "android");
  who.partner_hide_money = await client(h, "+919800000905");
});
afterAll(async () => h.close());

const day = new Date().toISOString().slice(0, 10);
const range = `from=${day}&to=${day}`;

// [label, method, url, body, allowed roles]
const MATRIX: [string, "GET" | "POST", () => string, () => unknown, Role[]][] = [
  ["dashboard", "GET", () => "/v1/dashboard", () => undefined, ["owner", "partner"]],
  ["attention", "GET", () => "/v1/attention", () => undefined, ["owner", "partner"]],
  [
    "daily-sales",
    "GET",
    () => `/v1/reports/daily-sales?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "material-sales",
    "GET",
    () => `/v1/reports/material-sales?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "dues-ageing",
    "GET",
    () => "/v1/reports/dues-ageing",
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "boulder-stock",
    "GET",
    () => `/v1/reports/boulder-stock?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "expenses report",
    "GET",
    () => `/v1/reports/expenses?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "vehicle-freight",
    "GET",
    () => `/v1/reports/vehicle-freight?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "royalty-register",
    "GET",
    () => `/v1/reports/royalty-register?${range}`,
    () => undefined,
    ["owner", "partner", "accountant"],
  ],
  [
    "export",
    "POST",
    () => "/v1/exports",
    () => ({ report: "ca_export", from: day, to: day }),
    ["owner", "partner", "accountant"],
  ],
  [
    "invoice preview",
    "POST",
    () => "/v1/invoices/preview",
    () => ({ party_id: party, plant_id: T.plantId }),
    ["owner", "partner", "accountant"],
  ],
  [
    "invoice cancel",
    "POST",
    () => `/v1/invoices/${newId()}/cancel`,
    () => ({ reason: "x" }),
    ["owner", "partner", "accountant"],
  ],
  ["recycle bin list", "GET", () => "/v1/recycle-bin", () => undefined, ["owner", "partner"]],
  [
    "recycle bin restore",
    "POST",
    () => "/v1/recycle-bin/restore",
    () => ({ ids: [newId()] }),
    ["owner", "partner"],
  ],
  [
    "add plant",
    "POST",
    () => "/v1/plants",
    () => ({ name: "More", code: `X${Math.floor(Math.random() * 90 + 10)}` }),
    ["owner"],
  ],
  ["support case", "POST", () => "/v1/support/cases", () => ({ id: newId(), category: "other" }), [...ROLES]],
  ["diag upload", "POST", () => "/v1/diag/batch", () => ({ lines: [] }), [...ROLES]],
];

describe("role × Hide Money", () => {
  for (const [label, method, url, body, allowed] of MATRIX)
    describe(label, () => {
      for (const role of ROLES)
        it(`${role}: ${allowed.includes(role) ? "allowed" : "denied"}`, async () => {
          const res = await call(h, who[role]!, method, url(), body());
          if (allowed.includes(role)) expect([401, 403], res.body).not.toContain(res.statusCode);
          else {
            expect(res.statusCode, res.body).toBe(403);
            expect(res.json().code).toBe("forbidden");
          }
        });
    });

  it("purge: only the owner, and only with a fresh 2FA code; no one else is even asked for one", async () => {
    const codes: Record<string, string> = {};
    for (const role of ROLES) {
      const res = await call(h, who[role]!, "POST", "/v1/recycle-bin/purge", { ids: [newId()] });
      expect(res.statusCode, role).toBe(403);
      codes[role] = res.json().code;
    }
    expect(codes.partner).toBe("forbidden");
    expect(codes.operator).toBe("forbidden");
    expect(codes.owner).not.toBe("forbidden"); // the owner is asked for the code instead
  });

  it("every new endpoint needs a session", async () => {
    for (const [, method, url, body] of MATRIX) {
      const res = await h.app.inject({
        method,
        url: url(),
        payload: method === "POST" ? (body() as object) : undefined,
      });
      expect(res.statusCode, url()).toBe(401);
    }
  });
});
