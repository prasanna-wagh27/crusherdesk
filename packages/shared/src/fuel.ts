import { addDays } from "./dates.ts";
import { mulRoundDiv, roundDiv } from "./money.ts";

// Diesel log figures (Fuel & Boulder spec v1.5 §4.3 and §6). Pure integer maths: the API report,
// the dashboard, Needs Attention and the worker's PDF all read the same entries through here, so
// their numbers cannot drift apart. Litres are milli-litres; an odometer is whole km; an hour
// meter is in tenths of an hour. A ratio is returned ×1000 as an integer ("3500" = 3.5 km/L).

export type FuelKind = "truck" | "machine";

/** One diesel entry as the figures see it. Cancelled and deleted entries are never passed in. */
export interface FuelFill {
  id: string;
  /** The vehicle id (truck) or machinery id (machine) the diesel went into. */
  targetId: string;
  kind: FuelKind;
  businessDate: string;
  /** device_at as epoch ms; null sorts first within its date. */
  deviceAtMs: number | null;
  litresMilli: number;
  amountPaise: number | null;
  /** Odometer km (trucks) or hour meter tenths (machines); null = no reading on this fill. */
  reading: number | null;
  meterChanged: boolean;
}

/** Entries are taken in order of (business_date, device_at, id), never by when they synced (§4.3). */
export function compareFills(a: FuelFill, b: FuelFill): number {
  if (a.businessDate !== b.businessDate) return a.businessDate < b.businessDate ? -1 : 1;
  const x = a.deviceAtMs ?? Number.NEGATIVE_INFINITY;
  const y = b.deviceAtMs ?? Number.NEGATIVE_INFINITY;
  if (x !== y) return x < y ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** From one reading to the next of the same truck or machine, inside one meter segment. */
export interface FuelInterval {
  targetId: string;
  kind: FuelKind;
  /** The entry holding the later reading. */
  endId: string;
  endDate: string;
  startReading: number;
  endReading: number;
  /** km or hour-meter tenths: endReading − startReading (≤ 0 means no figure). */
  delta: number;
  /** Every fill after the earlier reading up to and including the later one. */
  litresMilli: number;
  /** delta > 0: counts in km/L and L/hr. */
  valid: boolean;
  /** delta < 0: the meter went down without "meter changed" (Needs Attention). */
  rollback: boolean;
}

/**
 * Intervals of ONE truck or machine (§4.3 1–4):
 *  - "meter changed" starts a new segment; readings are never compared across segments;
 *  - the first reading of a segment is the baseline: it starts the count and gives no figure;
 *  - a fill without a reading belongs to the next interval of its segment, never dropped;
 *  - an interval with a distance or hours of 0 or less gives no figure, less than 0 is a rollback.
 * After a bad interval the later reading becomes the new baseline, so one wrong reading raises
 * one alert and does not poison the next figure.
 */
export function fuelIntervals(fills: readonly FuelFill[]): FuelInterval[] {
  const out: FuelInterval[] = [];
  let baseline: number | null = null;
  let pending = 0;
  for (const f of [...fills].sort(compareFills)) {
    if (f.meterChanged) {
      baseline = null;
      pending = 0;
    }
    if (f.reading === null) {
      if (baseline !== null) pending += f.litresMilli; // before the first reading there is no interval to join
      continue;
    }
    if (baseline === null) {
      baseline = f.reading;
      pending = 0; // the baseline fill itself is before its own interval
      continue;
    }
    const delta = f.reading - baseline;
    out.push({
      targetId: f.targetId,
      kind: f.kind,
      endId: f.id,
      endDate: f.businessDate,
      startReading: baseline,
      endReading: f.reading,
      delta,
      litresMilli: pending + f.litresMilli,
      valid: delta > 0,
      rollback: delta < 0,
    });
    baseline = f.reading;
    pending = 0;
  }
  return out;
}

/** km ÷ litres ×1000 (3500 = 3.5 km/L); null when there is no distance or no diesel. */
export function kmPerLitreMilli(km: number, litresMilli: number): number | null {
  return km > 0 && litresMilli > 0 ? mulRoundDiv([km, 1_000_000], litresMilli) : null;
}

/** litres ÷ hours ×1000 (5000 = 5 L/hr), hours given in tenths; null without hours or diesel. */
export function litresPerHourMilli(hoursTenth: number, litresMilli: number): number | null {
  return hoursTenth > 0 && litresMilli > 0 ? mulRoundDiv([litresMilli, 10], hoursTenth) : null;
}

export interface FuelFigures {
  targetId: string;
  kind: FuelKind;
  /** Every live fill of the dates, with or without a reading. */
  litresMilli: number;
  amountPaise: number;
  /** Σ over the valid intervals ending in the dates. */
  km: number;
  hoursTenth: number;
  /** Litres of those same valid intervals (what the ratio divides by). */
  intervalLitresMilli: number;
  kmPerLitreMilli: number | null;
  litresPerHourMilli: number | null;
  trips: number;
  litresPerTripMilli: number | null;
  costPerTripPaise: number | null;
}

/**
 * Figures of one truck or machine for [from, to] (§4.3 5–7). Intervals are built from ALL the fills
 * passed in, so the first interval of the range still starts at the reading before it; only
 * intervals ending inside the range count. L/trip and cost per trip are trucks-only: a machine does
 * no trips, and a truck with no active trips in the range shows null ("—").
 */
export function fuelFiguresOf(
  fills: readonly FuelFill[],
  range: { from?: string | undefined; to?: string | undefined },
  trips: number,
): FuelFigures {
  const first = fills[0]!;
  const inRange = (d: string) => (!range.from || d >= range.from) && (!range.to || d <= range.to);
  const mine = fills.filter((f) => inRange(f.businessDate));
  const litres = mine.reduce((n, f) => n + f.litresMilli, 0);
  const amount = mine.reduce((n, f) => n + (f.amountPaise ?? 0), 0);
  const valid = fuelIntervals(fills).filter((i) => i.valid && inRange(i.endDate));
  const delta = valid.reduce((n, i) => n + i.delta, 0);
  const intervalLitres = valid.reduce((n, i) => n + i.litresMilli, 0);
  const truck = first.kind === "truck";
  return {
    targetId: first.targetId,
    kind: first.kind,
    litresMilli: litres,
    amountPaise: amount,
    km: truck ? delta : 0,
    hoursTenth: truck ? 0 : delta,
    intervalLitresMilli: intervalLitres,
    kmPerLitreMilli: truck ? kmPerLitreMilli(delta, intervalLitres) : null,
    litresPerHourMilli: truck ? null : litresPerHourMilli(delta, intervalLitres),
    trips: truck ? trips : 0,
    litresPerTripMilli: truck && trips > 0 ? roundDiv(litres, trips) : null,
    costPerTripPaise: truck && trips > 0 ? roundDiv(amount, trips) : null,
  };
}

// ---------------------------------------------------------------- Needs Attention (§6)

export type FuelAlertCode = "truck_low_efficiency" | "machine_high_consumption" | "meter_rollback";

export interface FuelAlert {
  code: FuelAlertCode;
  targetId: string;
  kind: FuelKind;
  /** The fill whose reading raised it. */
  entryId: string;
  businessDate: string;
}

export const FUEL_AVERAGE_DAYS = 30;
export const FUEL_AVERAGE_MIN_INTERVALS = 3;

/**
 * Alerts of ONE truck or machine over its whole history, in (business_date, device_at, id) order, so
 * an offline entry that syncs days late is placed by its own date and time and never looks like a
 * rollback (§6.2). The caller keeps the ones it is showing.
 *  - Truck: an interval's km/L below 0.75 × its average over the previous 30 days.
 *  - Machine: an interval's L/hr above 1.25 × its 30-day average.
 *  - Both only when the previous 30 days hold at least 3 valid intervals; the average is Σ ÷ Σ.
 *  - A meter lower than the previous reading without "meter changed" is a rollback.
 * Comparisons are cross-multiplied in BigInt: no float, no rounding.
 */
export function fuelAlerts(fills: readonly FuelFill[]): FuelAlert[] {
  const intervals = fuelIntervals(fills);
  const alerts: FuelAlert[] = [];
  for (const [index, cur] of intervals.entries()) {
    const base = { targetId: cur.targetId, kind: cur.kind, entryId: cur.endId, businessDate: cur.endDate };
    if (cur.rollback) {
      alerts.push({ code: "meter_rollback", ...base });
      continue;
    }
    if (!cur.valid || cur.litresMilli <= 0) continue;
    const floor = addDays(cur.endDate, -FUEL_AVERAGE_DAYS);
    const prior = intervals.slice(0, index).filter((i) => i.valid && i.endDate >= floor);
    if (prior.length < FUEL_AVERAGE_MIN_INTERVALS) continue;
    const sumDelta = BigInt(prior.reduce((n, i) => n + i.delta, 0));
    const sumLitres = BigInt(prior.reduce((n, i) => n + i.litresMilli, 0));
    if (sumDelta === 0n || sumLitres === 0n) continue;
    const delta = BigInt(cur.delta);
    const litres = BigInt(cur.litresMilli);
    if (cur.kind === "truck") {
      // delta/litres < 3/4 × sumDelta/sumLitres
      if (delta * sumLitres * 4n < 3n * sumDelta * litres)
        alerts.push({ code: "truck_low_efficiency", ...base });
    } else if (litres * sumDelta * 4n > 5n * sumLitres * delta) {
      // litres/delta > 5/4 × sumLitres/sumDelta
      alerts.push({ code: "machine_high_consumption", ...base });
    }
  }
  return alerts;
}

/** Spec §4.1: an Expense whose category is "Diesel" belongs in the Diesel Log (English, Marathi and Hindi spellings). */
export const isDieselCategory = (category: string) =>
  ["diesel", "डिझेल", "डीजल", "डीज़ल", "डिज़ेल"].includes(category.trim().toLowerCase());
