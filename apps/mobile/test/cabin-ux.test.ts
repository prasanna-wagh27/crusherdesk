import { createApiClient, type Me } from "@crusherdesk/api-client";
import { translator } from "@crusherdesk/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import {
  byDate,
  datePresets,
  dayLabel,
  monthGrid,
  pickDay,
  rangeLabel,
  shiftMonth,
} from "../src/core/dates.ts";
import {
  boulderPreview,
  boulderTonsPerTrip,
  brassToTonsMilli,
  fuelLog,
  saveBoulder,
  saveFuel,
  todayFuel,
} from "../src/core/operations.ts";
import type { CabinSession } from "../src/core/session.ts";

const mr = translator("mr");
const en = translator("en");

describe("dates on cabin lists", () => {
  it("names today, yesterday, then weekday and date in the app's language", () => {
    expect(dayLabel("2026-12-17", "2026-12-17", mr)).toBe("आज • 17 डिसें");
    expect(dayLabel("2026-12-16", "2026-12-17", mr)).toBe("काल • 16 डिसें");
    expect(dayLabel("2026-12-11", "2026-12-17", mr)).toBe("शुक्र, 11 डिसें");
    expect(dayLabel("2026-12-11", "2026-12-17", en)).toBe("Fri, 11 Dec");
    expect(rangeLabel("2026-12-11", "2026-12-17", mr)).toBe("11 डिसें – 17 डिसें");
    expect(rangeLabel("2026-12-17", "2026-12-17", en)).toBe("17 Dec");
  });

  it("lays a month out in Monday-first weeks of seven", () => {
    const weeks = monthGrid(2026, 12); // 1 Dec 2026 is a Tuesday
    expect(weeks[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(monthGrid(2028, 2).flat().filter(Boolean)).toHaveLength(29);
    expect(shiftMonth(2026, 1, -1)).toEqual([2025, 12]);
    expect(shiftMonth(2026, 12, 1)).toEqual([2027, 1]);
  });

  it("picks a range with two taps in either order, and a third tap starts over", () => {
    let range = pickDay({}, "2026-12-10");
    expect(range).toEqual({ from: "2026-12-10", to: undefined });
    range = pickDay(range, "2026-12-03");
    expect(range).toEqual({ from: "2026-12-03", to: "2026-12-10" });
    expect(pickDay(range, "2026-12-12")).toEqual({ from: "2026-12-12", to: undefined });
  });

  it("offers today, 7 days, 30 days, this month and last month", () => {
    expect(datePresets("2026-01-15").map((p) => [p.id, p.from, p.to])).toEqual([
      ["today", "2026-01-15", "2026-01-15"],
      ["week", "2026-01-09", "2026-01-15"],
      ["last30", "2025-12-17", "2026-01-15"],
      ["thisMonth", "2026-01-01", "2026-01-15"],
      ["lastMonth", "2025-12-01", "2025-12-31"],
    ]);
  });

  it("groups rows under their date and keeps their order", () => {
    const rows = [
      { d: "2026-12-17", n: 1 },
      { d: "2026-12-17", n: 2 },
      { d: "2026-12-15", n: 3 },
    ];
    expect(byDate(rows, (r) => r.d)).toEqual([
      { date: "2026-12-17", rows: [rows[0], rows[1]] },
      { date: "2026-12-15", rows: [rows[2]] },
    ]);
  });
});

describe("boulder preview", () => {
  const base = { trips: "", tons: "", brass: "", rate: "" };
  it("converts brass to tonnes at the plant factor and keeps the brass amount exact", () => {
    expect(brassToTonsMilli(2_500, 4_500)).toBe(11_250);
    expect(boulderPreview({ ...base, mode: "per_brass", brass: "2.5", rate: "4000" }, 4_500)).toEqual({
      loads: 1,
      brassMilli: 2_500,
      tonsMilli: 11_250,
      amountPaise: 1_000_000,
    });
  });

  it("needs tonnes by tonne and brass by brass, but a per-trip load may leave tonnes to the truck", () => {
    expect(boulderPreview({ ...base, mode: "per_ton" })).toBeNull();
    expect(boulderPreview({ ...base, mode: "per_brass" })).toBeNull();
    expect(boulderPreview({ ...base, mode: "per_trip", rate: "3000" })).toEqual({
      loads: 1,
      brassMilli: null,
      tonsMilli: null,
      amountPaise: 300_000,
    });
  });

  it("multiplies several loads and reads weighed tonnes from gross minus tare", () => {
    expect(
      boulderPreview({ ...base, mode: "per_ton", bulk: true, trips: "3", tons: "12", rate: "500" }),
    ).toEqual({
      loads: 3,
      brassMilli: null,
      tonsMilli: 36_000,
      amountPaise: 1_800_000,
    });
    expect(
      boulderPreview({ ...base, mode: "per_ton", weighed: true, gross: "30000" }, 4_500, 12_000),
    ).toMatchObject({
      tonsMilli: 18_000,
    });
    expect(
      boulderPreview({ ...base, mode: "per_ton", weighed: true, gross: "10000" }, 4_500, 12_000),
    ).toBeNull();
    expect(boulderPreview({ ...base, mode: "per_ton", tons: "1", rate: "abc" })).toBeNull();
  });
});

let fixture: ReturnType<typeof openMemory>;
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(fixture.db);
});
afterEach(() => fixture.raw.close());
const plantId = "plant";
const session = (settings: Record<string, unknown> | null = null, hideMoney = false): CabinSession => ({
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
        settings: settings as never,
        handoverRecipients: [],
      },
    ],
    membership: {
      plantIds: [plantId],
      role: "operator" as Me["membership"]["role"],
      hideMoney,
      historyDays: 2,
      permissions: {},
    },
  },
  api: createApiClient({
    baseUrl: "https://cabin.example",
    cacheScope: "mobile-test",
    fetch: vi.fn(),
  }) as CabinSession["api"],
});
const sent = () =>
  fixture.db
    .all<{ payload: string }>("SELECT payload FROM outbox WHERE entity = 'boulder_entries' ORDER BY sequence")
    .map((r) => JSON.parse(r.payload) as Record<string, unknown>);
const now = new Date("2026-12-17T06:00:00Z");

describe("boulder saved in brass", () => {
  it("stores tonnes at the plant's factor and sends the exact brass amount as the load's price", () => {
    saveBoulder(
      session({ boulderTonsPerBrassMilli: 4_000 }),
      plantId,
      {
        reg: "MH12AB1234",
        supplier: "sup",
        mode: "per_brass",
        trips: "",
        tons: "",
        brass: "3",
        rate: "3333.33",
      },
      now,
    );
    expect(sent()[0]).toMatchObject({ tons_milli: 12_000, billing: "per_trip", rate_paise: 999_999 });
  });

  it("without a typed rate, or on a Hide Money phone, lets the server price the tonnes", () => {
    saveBoulder(
      session(),
      plantId,
      { reg: "MH12AB1234", supplier: "sup", mode: "per_brass", trips: "", tons: "", brass: "2", rate: "" },
      now,
    );
    saveBoulder(
      session(null, true),
      plantId,
      { reg: "MH12AB1234", supplier: "sup", mode: "per_brass", trips: "", tons: "", brass: "2", rate: "900" },
      now,
    );
    for (const row of sent()) {
      expect(row).toMatchObject({ tons_milli: 9_000, billing: "per_ton" }); // default 4.5 t per brass
      expect(row.rate_paise).toBeUndefined();
    }
  });

  it("refuses an empty brass box and keeps several loads in one batch", () => {
    expect(() =>
      saveBoulder(
        session(),
        plantId,
        { reg: "MH12AB1234", supplier: "", mode: "per_brass", trips: "", tons: "", rate: "" },
        now,
      ),
    ).toThrow("cabin.positiveAmount");
    saveBoulder(
      session(),
      plantId,
      { reg: "MH12AB1234", supplier: "", mode: "per_ton", bulk: true, trips: "3", tons: "10", rate: "" },
      now,
    );
    const rows = sent();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.billing === "per_ton" && r.tons_milli === 10_000)).toBe(true);
    expect(new Set(rows.map((r) => r.batch_id)).size).toBe(1);
  });

  it("needs the required photo, unless storage paused photos: then it saves with photo_skipped", () => {
    const draft = {
      reg: "MH12AB1234",
      supplier: "",
      mode: "per_ton" as const,
      trips: "",
      tons: "10",
      rate: "",
    };
    const strict = session({ photoRequired: { boulder: true } });
    expect(() => saveBoulder(strict, plantId, draft, now, { id: "b1" })).toThrow("cabin.photoRequired");
    saveBoulder(strict, plantId, draft, now, { id: "b2", skipped: true });
    expect(sent()[0]).toMatchObject({ photo_skipped: true });
  });

  it("reads the truck's usual load for per-trip entries", () => {
    fixture.db.replace("vehicles", { id: "v1", regNo: "MH12AB1234", boulderTonsPerTripMilli: 18_000 });
    expect(boulderTonsPerTrip(fixture.db, "mh12 ab 1234")).toBe(18_000);
    expect(boulderTonsPerTrip(fixture.db, "MH12ZZ0000")).toBeNull();
  });
});

describe("diesel log", () => {
  const fuel = (id: string, date: string, extra: Record<string, string | number>) =>
    fixture.db.run(
      `INSERT INTO fuel_entries (id, plant_id, business_date, litres_milli, status, device_at, vehicle_reg, machinery_id, amount_paise)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      plantId,
      date,
      extra.litres ?? 10_000,
      extra.status ?? "active",
      `${date}T05:00:00Z`,
      extra.reg ?? null,
      extra.machine ?? null,
      extra.amount ?? null,
    );

  it("includes offline saves until the server row arrives, without double counting", () => {
    const s = session();
    fuel("first", "2026-12-17", { reg: "MH12AA0001", litres: 30_000 });
    const id = saveFuel(s, plantId, { target: "truck", reg: "MH12AA0002", litres: "15" }, now);
    const total = () => todayFuel(s, plantId, now).reduce((sum, row) => sum + row.litresMilli, 0);
    expect(total()).toBe(45_000);
    expect(fuelLog(s, "other", "2026-12-17", "2026-12-17")).toEqual([]);
    expect(fuelLog(s, plantId, "2026-12-17", "2026-12-17", "machine")).toEqual([]);
    fuel(id, "2026-12-17", { reg: "MH12AA0002", litres: 15_000 });
    expect(total()).toBe(45_000);
  });

  it("lists a date range newest first, by trucks or machines, with amounts only for money viewers", () => {
    fixture.db.replace("machinery", { id: "m1", name: "JCB", plantId });
    fuel("a", "2026-12-17", { reg: "MH12AA0001", amount: 50_000 });
    fuel("b", "2026-12-15", { machine: "m1", litres: 60_000 });
    fuel("c", "2026-12-01", { reg: "MH12AA0002" });
    const s = session();
    expect(
      fuelLog(s, plantId, "2026-12-10", "2026-12-17").map((r) => [r.id, r.date, r.name, r.machine]),
    ).toEqual([
      ["a", "2026-12-17", "MH12AA0001", false],
      ["b", "2026-12-15", "JCB", true],
    ]);
    expect(fuelLog(s, plantId, "2026-12-01", "2026-12-17", "truck").map((r) => r.id)).toEqual(["a", "c"]);
    expect(fuelLog(s, plantId, "2026-12-01", "2026-12-17", "machine").map((r) => r.id)).toEqual(["b"]);
    expect(fuelLog(s, plantId, "2026-12-17", "2026-12-17")[0]?.amountPaise).toBe(50_000);
    expect(fuelLog(session(null, true), plantId, "2026-12-17", "2026-12-17")[0]?.amountPaise).toBeNull();
    expect(todayFuel(s, plantId, now).map((r) => r.id)).toEqual(["a"]);
  });
});
