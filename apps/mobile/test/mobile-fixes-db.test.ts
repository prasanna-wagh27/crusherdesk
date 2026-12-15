import { createApiClient, type Me } from "@crusherdesk/api-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import { expenseCategories, ownerDashboard, paymentParties, saveBoulder } from "../src/core/operations.ts";
import type { CabinSession } from "../src/core/session.ts";

let fixture: ReturnType<typeof openMemory>;
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(fixture.db);
});
afterEach(() => fixture.raw.close());
const plantId = "plant";
const session = (role: Me["membership"]["role"], api: Partial<CabinSession["api"]> = {}): CabinSession => ({
  db: fixture.db,
  close: vi.fn(),
  device: { id: "phone", userId: "u", code: "001", origin: "https://cabin.example" },
  vault: { get: vi.fn(async () => null), set: vi.fn(), remove: vi.fn(), salt: () => "salt", hash: vi.fn() },
  me: {
    user: { id: "u", name: "U", phone: null, language: "en", mustChangePassword: false },
    twoFactorEnabled: false,
    company: { name: "Shree Stone", code: "SHREE" },
    appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
    plants: [
      {
        id: plantId,
        name: "P1",
        code: "P1",
        address: null,
        mode: "brass_only",
        stateCode: "27",
        settings: null,
        handoverRecipients: [],
      },
    ],
    membership: { plantIds: [plantId], role, hideMoney: false, historyDays: 2, permissions: {} },
  },
  api: {
    ...createApiClient({ baseUrl: "https://cabin.example", cacheScope: "mobile-test", fetch: vi.fn() }),
    ...api,
  } as CabinSession["api"],
});
const party = (id: string, name: string, type: string) =>
  fixture.db.run("INSERT INTO parties (id, name, type, active) VALUES (?, ?, ?, 1)", id, name, type);

it("money in lists customers first, money out lists suppliers first, and says how many more a search shows", () => {
  party("c1", "Zed Builders", "customer");
  party("s1", "Acme Quarry", "supplier");
  party("t1", "Fast Lorries", "transporter");
  expect(paymentParties(fixture.db, "in", "", 2)).toEqual({
    rows: [
      { id: "c1", name: "Zed Builders", type: "customer" },
      { id: "s1", name: "Acme Quarry", type: "supplier" },
    ],
    more: 1,
  });
  expect(paymentParties(fixture.db, "out").rows.map((p) => p.id)).toEqual(["s1", "t1", "c1"]);
  expect(paymentParties(fixture.db, "out", "zed").rows.map((p) => p.id)).toEqual(["c1"]);
});

it("expense categories offer the plant's most used ones, one spelling each", () => {
  const add = (id: string, category: string) =>
    fixture.db.run(
      "INSERT INTO expenses (id, plant_id, category, created_at) VALUES (?, ?, ?, ?)",
      id,
      plantId,
      category,
      id,
    );
  add("1", "diesel");
  add("2", "Diesel ");
  add("3", "Tea");
  add("4", "");
  expect(expenseCategories(fixture.db, plantId)).toEqual(["Diesel", "Tea"]);
});

it("boulder with Weigh it open but no gross is refused instead of saving a hidden ton value", () => {
  const owner = session("owner");
  owner.me.membership.permissions = { "boulder.create": true } as never;
  expect(() =>
    saveBoulder(
      owner,
      plantId,
      { reg: "MH12AB1234", supplier: "", mode: "per_ton", trips: "", tons: "12", rate: "", weighed: true },
      new Date("2026-12-15T06:00:00Z"),
    ),
  ).toThrow("cabin.boulder.grossNeeded");
});

it("owner dashboard: one failing part doesn't blank the page, and offline shows today's last figures", async () => {
  const figures = { trips: 3, top_overdue: [], alerts: [] };
  const dashboard = vi.fn(async () => figures);
  const owner = session("partner", {
    dashboard,
    cashbook: vi.fn(async () => ({ cash_in_hand_paise: 500 })),
    attention: vi.fn(async () => {
      throw new Error("down");
    }),
    members: vi.fn(async () => {
      throw new Error("forbidden");
    }),
  } as never);
  const first = await ownerDashboard(owner, plantId, () => true);
  expect(first).toMatchObject({ cash: { cash_in_hand_paise: 500 }, items: [], operators: [], missing: true });
  expect(first.stale).toBeUndefined();
  dashboard.mockRejectedValueOnce(new Error("offline"));
  const offline = await ownerDashboard(owner, plantId, () => true);
  expect(offline.dashboard).toEqual(figures);
  expect(typeof offline.stale).toBe("string");
  // never shown once the PIN locks
  dashboard.mockRejectedValueOnce(new Error("offline"));
  await expect(ownerDashboard(owner, plantId, () => false)).rejects.toThrow("cabin.forbidden");
});
