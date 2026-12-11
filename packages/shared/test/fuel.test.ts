import { describe, expect, it } from "vitest";
import {
  compareFills,
  type FuelFill,
  fuelAlerts,
  fuelFiguresOf,
  fuelIntervals,
  isDieselCategory,
  kmPerLitreMilli,
  litresPerHourMilli,
} from "../src/fuel.ts";

let n = 0;
/** A truck fill: litres in whole litres, odometer km. */
const truck = (
  date: string,
  litres: number,
  reading: number | null,
  over: Partial<FuelFill> = {},
): FuelFill => ({
  id: `f${String(++n).padStart(4, "0")}`,
  targetId: "T1",
  kind: "truck",
  businessDate: date,
  deviceAtMs: Date.parse(`${date}T06:00:00Z`),
  litresMilli: litres * 1000,
  amountPaise: null,
  reading,
  meterChanged: false,
  ...over,
});
/** A machine fill: hour meter in tenths of an hour. */
const machine = (
  date: string,
  litres: number,
  tenth: number | null,
  over: Partial<FuelFill> = {},
): FuelFill => truck(date, litres, tenth, { targetId: "M1", kind: "machine", ...over });

describe("fuelIntervals (spec §4.3)", () => {
  it("the first reading is only a baseline; fills without a reading join the next interval", () => {
    const iv = fuelIntervals([
      truck("2026-12-01", 50, 10000), // baseline: its own 50 L are before the first interval
      truck("2026-12-02", 40, null), // no reading: carried into the next interval
      truck("2026-12-03", 60, 10300),
      truck("2026-12-04", 50, 10450),
    ]);
    expect(iv.map((i) => [i.delta, i.litresMilli])).toEqual([
      [300, 100_000],
      [150, 50_000],
    ]);
    expect(iv.every((i) => i.valid && !i.rollback)).toBe(true);
  });

  it("fills before the first reading have no interval to join and are not counted", () => {
    const iv = fuelIntervals([
      truck("2026-12-01", 30, null),
      truck("2026-12-02", 20, 500),
      truck("2026-12-03", 10, 530),
    ]);
    expect(iv).toHaveLength(1);
    expect(iv[0]).toMatchObject({ delta: 30, litresMilli: 10_000 });
  });

  it("'meter changed' starts a new segment: the first reading after it is a baseline again", () => {
    const iv = fuelIntervals([
      truck("2026-12-01", 10, 90_000),
      truck("2026-12-02", 40, 90_120),
      truck("2026-12-03", 20, 5, { meterChanged: true }), // new meter reads 5 km
      truck("2026-12-04", 40, 125),
    ]);
    expect(iv.map((i) => [i.startReading, i.endReading, i.valid, i.rollback])).toEqual([
      [90_000, 90_120, true, false],
      [5, 125, true, false], // never 90_120 → 5
    ]);
  });

  it("an interval of 0 or less gives no figure and less than 0 is a rollback", () => {
    const iv = fuelIntervals([
      truck("2026-12-01", 10, 1000),
      truck("2026-12-02", 10, 1000), // 0 km: no figure, no alert
      truck("2026-12-03", 10, 900), // down: rollback
      truck("2026-12-04", 10, 1000), // the lower reading is the new baseline: 100 km counted
    ]);
    expect(iv.map((i) => [i.delta, i.valid, i.rollback])).toEqual([
      [0, false, false],
      [-100, false, true],
      [100, true, false],
    ]);
  });

  it("orders by (business_date, device_at, id), not by input order", () => {
    const a = truck("2026-12-02", 10, 1200, { id: "b", deviceAtMs: 2 });
    const b = truck("2026-12-02", 10, 1100, { id: "a", deviceAtMs: 1 });
    const c = truck("2026-12-01", 10, 1000);
    expect(fuelIntervals([a, b, c]).map((i) => i.delta)).toEqual([100, 100]);
    const tie1 = truck("2026-12-02", 1, null, { id: "x", deviceAtMs: 5 });
    const tie2 = truck("2026-12-02", 1, null, { id: "y", deviceAtMs: 5 });
    expect(compareFills(tie1, tie2)).toBeLessThan(0);
    const unknownTime = truck("2026-12-02", 1, null, { id: "z", deviceAtMs: null });
    expect(compareFills(unknownTime, tie1)).toBeLessThan(0);
  });
});

describe("ratios", () => {
  it("km/L and L/hr are integers ×1000", () => {
    expect(kmPerLitreMilli(450, 150_000)).toBe(3000);
    expect(litresPerHourMilli(300, 200_000)).toBe(6667); // 200 L over 30.0 h = 6.667
    expect(kmPerLitreMilli(0, 10)).toBeNull();
    expect(litresPerHourMilli(10, 0)).toBeNull();
  });
});

describe("fuelFiguresOf: hand-verified", () => {
  const fills = [
    truck("2026-12-01", 50, 10000), // baseline
    truck("2026-12-02", 40, null),
    truck("2026-12-03", 60, 10300), // 300 km / 100 L
    truck("2026-12-04", 50, 10450), // 150 km / 50 L
    truck("2026-12-05", 20, 5, { meterChanged: true }), // baseline "—"
    truck("2026-12-06", 40, 125), // 120 km / 40 L
    truck("2026-12-07", 30, null),
    truck("2026-12-08", 30, 245), // 120 km / 60 L
    truck("2026-12-09", 10, 200), // rollback: no figure
  ].map((f, i) => (i === 3 ? { ...f, amountPaise: 500_000 } : f));

  it("truck: Σ km ÷ Σ litres over the valid intervals", () => {
    const f = fuelFiguresOf(fills, {}, 0);
    expect(f.km).toBe(690);
    expect(f.intervalLitresMilli).toBe(250_000);
    expect(f.kmPerLitreMilli).toBe(2760); // 690 / 250 = 2.76
    expect(f.litresMilli).toBe(330_000); // every fill, with or without a reading
    expect(f.amountPaise).toBe(500_000);
  });

  it("only intervals ending in the dates count, but they still start at the reading before the range", () => {
    const f = fuelFiguresOf(fills, { from: "2026-12-04", to: "2026-12-06" }, 0);
    expect(f.km).toBe(150 + 120);
    expect(f.kmPerLitreMilli).toBe(kmPerLitreMilli(270, 90_000)); // 3.0 km/L
    expect(f.kmPerLitreMilli).toBe(3000);
    expect(f.litresMilli).toBe(110_000); // 50 + 20 + 40
  });

  it("the baseline alone gives no figure ('—'), never 0", () => {
    const f = fuelFiguresOf([fills[0]!], {}, 0);
    expect(f.kmPerLitreMilli).toBeNull();
    expect(f.km).toBe(0);
  });

  it("L/trip and cost per trip divide by active trips; 0 trips is null; machines are always null", () => {
    expect(fuelFiguresOf(fills, {}, 10)).toMatchObject({
      litresPerTripMilli: 33_000,
      costPerTripPaise: 50_000,
    });
    expect(fuelFiguresOf(fills, {}, 0)).toMatchObject({ litresPerTripMilli: null, costPerTripPaise: null });
    const m = fuelFiguresOf([machine("2026-12-01", 100, 1000), machine("2026-12-02", 80, 1100)], {}, 7);
    expect(m).toMatchObject({ trips: 0, litresPerTripMilli: null, costPerTripPaise: null });
  });

  it("machine: Σ litres ÷ Σ hours, the hour meter in tenths", () => {
    const f = fuelFiguresOf(
      [
        machine("2026-12-01", 100, 1000), // baseline 100.0 h
        machine("2026-12-02", 80, 1100), // 10.0 h / 80 L = 8 L/hr
        machine("2026-12-03", 120, 1300), // 20.0 h / 120 L = 6 L/hr
      ],
      {},
      0,
    );
    expect(f.hoursTenth).toBe(300);
    expect(f.litresPerHourMilli).toBe(6667); // 200 L / 30 h
    expect(f.kmPerLitreMilli).toBeNull();
  });
});

describe("fuelAlerts (spec §6)", () => {
  /** Three 3.0 km/L intervals, then a 4th. */
  const history = (): FuelFill[] => [
    truck("2026-12-01", 10, 1000),
    truck("2026-12-02", 50, 1150), // 3.0
    truck("2026-12-03", 50, 1300), // 3.0
    truck("2026-12-04", 50, 1450), // 3.0
  ];

  it("a truck interval below 0.75 × its 30-day km/L alerts, once 3 valid intervals precede it", () => {
    const low = [...history(), truck("2026-12-05", 50, 1550)]; // 100 km / 50 L = 2.0 < 2.25
    expect(fuelAlerts(low)).toEqual([
      {
        code: "truck_low_efficiency",
        targetId: "T1",
        kind: "truck",
        entryId: low[4]!.id,
        businessDate: "2026-12-05",
      },
    ]);
  });

  it("2.25 km/L is the boundary: exactly 0.75 × is not below it; 2.3 is fine", () => {
    expect(fuelAlerts([...history(), truck("2026-12-05", 40, 1540)])).toEqual([]); // 90/40 = 2.25
    expect(fuelAlerts([...history(), truck("2026-12-05", 50, 1565)])).toEqual([]); // 115/50 = 2.3
  });

  it("fewer than 3 prior valid intervals never alert", () => {
    const two = [truck("2026-12-01", 10, 1000), truck("2026-12-02", 50, 1150), truck("2026-12-03", 50, 1300)];
    expect(fuelAlerts([...two, truck("2026-12-04", 50, 1350)])).toEqual([]); // 1.0 km/L but only 1 prior
    // intervals older than 30 days are not "the previous 30 days"
    const old = [
      truck("2026-10-01", 10, 1000),
      truck("2026-10-02", 50, 1150),
      truck("2026-10-03", 50, 1300),
      truck("2026-10-04", 50, 1450),
      truck("2026-12-05", 50, 1550),
    ];
    expect(fuelAlerts(old)).toEqual([]);
  });

  it("a machine interval above 1.25 × its 30-day L/hr alerts", () => {
    const base = [
      machine("2026-12-01", 10, 1000),
      machine("2026-12-02", 40, 1100), // 4 L/hr
      machine("2026-12-03", 40, 1200),
      machine("2026-12-04", 40, 1300),
    ];
    const high = [...base, machine("2026-12-05", 60, 1400)]; // 6 L/hr > 5
    expect(fuelAlerts(high)).toMatchObject([
      { code: "machine_high_consumption", businessDate: "2026-12-05" },
    ]);
    expect(fuelAlerts([...base, machine("2026-12-05", 50, 1400)])).toEqual([]); // exactly 5 L/hr
  });

  it("a meter lower than the previous reading raises the rollback alert, 'meter changed' stops it", () => {
    const down = [truck("2026-12-01", 10, 5000), truck("2026-12-02", 10, 4000)];
    expect(fuelAlerts(down)).toMatchObject([{ code: "meter_rollback", businessDate: "2026-12-02" }]);
    const replaced = [truck("2026-12-01", 10, 5000), truck("2026-12-02", 10, 40, { meterChanged: true })];
    expect(fuelAlerts(replaced)).toEqual([]);
  });

  it("a late-syncing offline entry is placed by its own date and time: no false rollback", () => {
    // Day 2's fill reaches the server last, but it was made between day 1 and day 3.
    const d1 = truck("2026-12-01", 10, 1000);
    const d3 = truck("2026-12-03", 10, 1200);
    const lateD2 = truck("2026-12-02", 10, 1100);
    expect(fuelAlerts([d1, d3, lateD2])).toEqual([]); // input order is the sync order
    expect(fuelAlerts([d1, lateD2, d3])).toEqual([]);
  });
});

it("recognises the Expense screen's Diesel category in English, Marathi and Hindi, and nothing near it", () => {
  for (const c of ["diesel", "Diesel", "  DIESEL ", "डिझेल", "डीजल", "डीज़ल"])
    expect(isDieselCategory(c), c).toBe(true);
  for (const c of ["", "diesel tank repair", "petrol", "dieselx"]) expect(isDieselCategory(c), c).toBe(false);
});
