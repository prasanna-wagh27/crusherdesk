import { describe, expect, it } from "vitest";
import { dropdownPosition, royaltyPage } from "../src/core/cabin-ui.ts";
import { createPin, pinNeedsSave } from "../src/core/pin.ts";
import { emptyDraft, type Material, type Party, selectVehicle, type Vehicle } from "../src/core/trip.ts";

const truck: Vehicle = { id: "v1", reg: "MH12AB1234", tare: 9000, capacity: 3000 } as Vehicle;
const party = { id: "c1", name: "Mula Developers" } as Party;
const stone = { id: "m1", name: "6 mm" } as Material;

describe("new trip: vehicle, customer, material, brass, nothing pre-filled", () => {
  it("picking a vehicle fills in no customer, material or brass", () => {
    expect(selectVehicle(truck, truck.reg)).toMatchObject({
      reg: "MH12AB1234",
      vehicle: truck,
      party: null,
      site: null,
      material: null,
      brass: "",
      gross: "",
    });
  });

  it("brings only the vehicle's own tare, for weighbridge plants", () => {
    expect(selectVehicle(truck, truck.reg).tare).toBe("9000");
    expect(selectVehicle(null, "mh 12 xy 9").tare).toBe("");
    expect(selectVehicle(null, "mh 12 xy 9").reg).toBe("MH12XY9");
  });

  it("changing the vehicle keeps what the operator already chose", () => {
    const chosen = { ...emptyDraft(), reg: "MH12ZZ1", party, material: stone, brass: "2.5" };
    expect(selectVehicle(truck, truck.reg, chosen)).toMatchObject({
      reg: truck.reg,
      party,
      material: stone,
      brass: "2.5",
      tare: "9000",
    });
  });
});

describe("unlocking with the PIN", () => {
  const hash = async (pin: string, salt: string, rounds: number) => `${pin}:${salt}:${rounds}`;

  it("writes nothing back when the right PIN leaves the record unchanged", async () => {
    const saved = await createPin("1234", "salt", hash);
    expect(pinNeedsSave(saved, { ...saved })).toBe(false);
  });

  it("saves a new PIN, a counted miss, a cleared miss and a re-hashed record", async () => {
    const saved = await createPin("1234", "salt", hash);
    expect(pinNeedsSave(null, saved)).toBe(true);
    expect(pinNeedsSave(saved, { ...saved, failures: 1 })).toBe(true);
    expect(pinNeedsSave({ ...saved, failures: 2 }, saved)).toBe(true);
    expect(pinNeedsSave({ ...saved, rounds: undefined }, saved)).toBe(true);
    expect(pinNeedsSave(saved, await createPin("4321", "salt", hash))).toBe(true);
  });
});

describe("Boulder & royalty in More", () => {
  it("is hidden for a new plant, where royalty and boulder intake are off", () => {
    expect(royaltyPage({ royaltyMode: "off", boulderIntake: false })).toBe(false);
  });
  it("shows once the plant uses royalty or boulder intake", () => {
    expect(royaltyPage({ royaltyMode: "per_trip", boulderIntake: false })).toBe(true);
    expect(royaltyPage({ royaltyMode: "bulk", boulderIntake: false })).toBe(true);
    expect(royaltyPage({ royaltyMode: "off", boulderIntake: true })).toBe(true);
    expect(royaltyPage({ royaltyMode: "off" })).toBe(false);
  });
});

describe("trip dropdowns", () => {
  it("opens below a filter and stays within the right edge", () => {
    expect(
      dropdownPosition({ top: 220, bottom: 256, left: 280, width: 72 }, 360, 800, 32, 770),
    ).toMatchObject({ left: 48, top: 260, width: 300 });
  });
  it("opens above a changed card with the keyboard visible", () => {
    expect(
      dropdownPosition({ top: 330, bottom: 394, left: 16, width: 328 }, 360, 800, 32, 430),
    ).toMatchObject({ left: 16, bottom: 474, maxHeight: 294 });
  });
  it("centres an unmeasured picker instead of pinning it to the top left", () => {
    expect(dropdownPosition(null, 360, 800, 32, 770)).toMatchObject({ left: 30, top: 221 });
  });
});
