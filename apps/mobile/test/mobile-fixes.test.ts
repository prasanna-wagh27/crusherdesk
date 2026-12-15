import { describe, expect, it } from "vitest";
import { boulderBatch, netToday } from "../src/core/operations.ts";
import {
  forgottenPin,
  PIN_LIMIT,
  PIN_ROUNDS,
  type Pin,
  slowPin,
  triesLeft,
  withinTime,
} from "../src/core/pin.ts";
import { BadPin, PIN_KEY, readPin } from "../src/core/session.ts";
import {
  capacityIn,
  type Draft,
  draftStarted,
  emptyDraft,
  type Material,
  type Party,
  type Plant,
  packDraft,
  prepareTrip,
  selectVehicle,
  TripIssue,
  unpackDraft,
  type Vehicle,
  withMaterial,
} from "../src/core/trip.ts";

const now = new Date("2026-12-15T06:20:00Z");
const plant: Plant = {
  id: "plant",
  code: "P1",
  name: "Crusher",
  address: null,
  mode: "brass_only",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: true,
  copies: 1,
  language: "en",
  paper: "58mm",
};
const stone: Material = {
  id: "stone",
  name: "Stone",
  unit: "brass",
  factor: 4500,
  rate: 120000,
  gst: 0,
  royalty: null,
};
const dust: Material = {
  id: "dust",
  name: "Dust",
  unit: "ton",
  factor: 4000,
  rate: 50000,
  gst: 0,
  royalty: null,
};
const party: Party = { id: "buyer", name: "Buyer", gst: 0, state: "MH", credit: "ok" };
const truck: Vehicle = { id: "truck", reg: "MH12AB4567", tare: 9000, capacity: 2000 };
const record = (rounds?: number, failures = 0): Pin =>
  ({ salt: "s", digest: "d", failures, ...(rounds ? { rounds } : {}) }) as Pin;
const vault = (value: string | null) =>
  ({ get: async (key: string) => (key === PIN_KEY ? value : null) }) as never;

describe("PIN never leaves the cabin stuck", () => {
  it("a PIN that can't be read is reported, so the screen can offer Try again and Sign in again", async () => {
    await expect(readPin(vault("{not json"))).rejects.toBeInstanceOf(BadPin);
    await expect(readPin(vault(JSON.stringify({ salt: 1 })))).rejects.toBeInstanceOf(BadPin);
    await expect(readPin(vault(null))).resolves.toBeNull();
    const good = { salt: "s", digest: "d", failures: 0, rounds: PIN_ROUNDS };
    await expect(readPin(vault(JSON.stringify(good)))).resolves.toEqual(good);
  });

  it("a PIN saved by the old slow hash is flagged so the check gets a longer time limit", () => {
    expect(slowPin(record())).toBe(true);
    expect(slowPin(record(PIN_ROUNDS))).toBe(false);
    expect(slowPin(null)).toBe(false);
  });

  it("a hung PIN check gives up with its own message", async () => {
    await expect(withinTime(new Promise(() => undefined), 5)).rejects.toThrow("cabin.pinSlow");
    await expect(withinTime(Promise.resolve(7), 50)).resolves.toBe(7);
  });

  it("tries left count down to zero, and Forgot PIN uses them all up so the next sign-in drops it", () => {
    expect(triesLeft(record(PIN_ROUNDS, 2))).toBe(PIN_LIMIT - 2);
    expect(triesLeft(record(PIN_ROUNDS, 99))).toBe(0);
    expect(forgottenPin(record(PIN_ROUNDS)).failures).toBe(PIN_LIMIT);
  });
});

describe("a half-filled trip survives a lock, × or plant switch", () => {
  const data = { vehicles: [truck], parties: [party], materials: [stone, dust] };
  const half: Draft = {
    ...emptyDraft(),
    vehicle: truck,
    reg: truck.reg,
    party,
    material: stone,
    brass: "1.5",
  };

  it("comes back the same day with today's vehicle, customer and material", () => {
    const back = unpackDraft(packDraft(half, "2026-12-15"), "2026-12-15", data);
    expect(back).toMatchObject({
      reg: truck.reg,
      brass: "1.5",
      party: { id: "buyer" },
      material: { id: "stone" },
    });
  });

  it("is dropped on another day, when blank, or when unreadable", () => {
    expect(unpackDraft(packDraft(half, "2026-12-14"), "2026-12-15", data)).toBeNull();
    expect(unpackDraft(packDraft(emptyDraft(), "2026-12-15"), "2026-12-15", data)).toBeNull();
    expect(unpackDraft("{oops", "2026-12-15", data)).toBeNull();
    expect(draftStarted(emptyDraft())).toBe(false);
  });

  it("forgets a customer or material removed since, and never brings back a royalty pass", () => {
    const back = unpackDraft(
      packDraft({ ...half, pass: { id: "p", no: "1" }, freightPayee: "bogus" as never }, "2026-12-15"),
      "2026-12-15",
      { ...data, parties: [], materials: [dust] },
    );
    expect(back).toMatchObject({ party: null, material: null, pass: null, reg: truck.reg });
    expect(back?.freightPayee).toBeUndefined();
  });
});

describe("changing material re-converts the vehicle's load", () => {
  const tons = { defaultUnit: "ton" as const };
  it("a pre-filled load follows the new material's factor", () => {
    const draft = { ...emptyDraft(), vehicle: truck, material: stone, brass: capacityIn(truck, tons, stone) };
    expect(draft.brass).toBe("9");
    expect(withMaterial(draft, dust, tons).brass).toBe("8");
  });
  it("a quantity the operator typed is kept", () => {
    const draft = { ...emptyDraft(), vehicle: truck, material: stone, brass: "7" };
    expect(withMaterial(draft, dust, tons).brass).toBe("7");
  });
  it("a load in brass doesn't depend on the material", () => {
    const draft = { ...emptyDraft(), vehicle: truck, material: stone, brass: "2" };
    expect(withMaterial(draft, dust, plant).brass).toBe("2");
  });
});

describe("save errors say what to fix", () => {
  const trip = (draft: Partial<Draft>) =>
    prepareTrip({
      draft: {
        ...selectVehicle(null, "MH12AB4567", undefined, [party], [stone]),
        party,
        material: stone,
        brass: "1",
        ...draft,
      },
      plant,
      hideMoney: false,
      canOverrideCredit: false,
      rates: [],
      now,
    });
  const issue = (draft: Partial<Draft>) => {
    try {
      trip(draft);
    } catch (error) {
      return error instanceof TripIssue ? error.key : String(error);
    }
    return "saved";
  };
  it("names the missing km, the missing transporter and a discount bigger than the bill", () => {
    expect(issue({ freight: "10", freightBasis: "per_ton_km" })).toBe("cabin.freightKm");
    expect(issue({ freight: "500", freightPayee: "transporter" })).toBe("cabin.freightTransporter");
    expect(issue({ discount: "999999" })).toBe("cabin.discountTooBig");
  });
});

describe("money adds up", () => {
  it("bulk boulder shows the whole batch: tons and rate are per trip", () => {
    expect(boulderBatch({ mode: "bulk", trips: "5", tons: "20", rate: "3000" })).toEqual({
      trips: 5,
      tonsMilli: 100_000,
      amountPaise: 1_500_000,
    });
    expect(boulderBatch({ mode: "bulk", trips: "5", tons: "20", rate: "" })?.amountPaise).toBeNull();
    expect(boulderBatch({ mode: "per_trip", trips: "5", tons: "20", rate: "3000" })).toBeNull();
  });
  it("the owner card's bottom line is the rows above it", () => {
    expect(
      netToday({ cash_paise: 50_000, upi_paise: 20_000, other_paise: 5_000, expenses_paise: 15_000 }),
    ).toBe(60_000);
  });
});

describe("second batch: bugs 10 to 14 and UX gaps", () => {
  it("Home and Today count live trips only; cancelled and returned ones and their slips don't count", async () => {
    const { tripCounts, endedTrip } = await import("../src/core/operations.ts");
    const entries = [
      { row: { status: "entered" }, receipt: { status: "entered" } },
      { row: { status: "printed" }, receipt: { status: "printed" } },
      { row: { status: "cancelled" }, receipt: { status: "entered" } },
      { row: { status: "rejected" }, receipt: null },
    ];
    expect(tripCounts(entries)).toEqual({ live: 2, unprinted: 1 });
    expect(endedTrip("cancelled") && endedTrip("rejected") && !endedTrip("printed")).toBe(true);
  });

  it("statement ranges fill From and To in one tap, across a year end", async () => {
    const { statementPresets } = await import("../src/core/operations.ts");
    expect(statementPresets("2027-01-15")).toEqual([
      { id: "last30", from: "2026-12-17", to: "2027-01-15" },
      { id: "thisMonth", from: "2027-01-01", to: "2027-01-15" },
      { id: "lastMonth", from: "2026-12-01", to: "2026-12-31" },
    ]);
  });

  it("the owner is told what to do, not to contact the owner; staff wording is unchanged", async () => {
    const { forRole } = await import("../src/core/cabin-ui.ts");
    const { translator } = await import("@crusherdesk/i18n");
    const en = translator("en");
    expect(forRole(en, "owner")("cabin.creditBlock")).not.toMatch(/contact the owner/i);
    expect(forRole(en, "operator")("cabin.creditBlock")).toMatch(/contact the owner/i);
    expect(forRole(en, "owner")("cabin.pinSet")).toBe(en("cabin.pinSet"));
  });

  it("partners see the dashboard too; Hide Money and operators still don't", async () => {
    const { dashboardViewer } = await import("../src/core/operations.ts");
    expect(dashboardViewer({ role: "partner", hideMoney: false })).toBe(true);
    expect(dashboardViewer({ role: "owner", hideMoney: true })).toBe(false);
    expect(dashboardViewer({ role: "operator", hideMoney: false })).toBe(false);
  });
});
