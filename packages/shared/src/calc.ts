/**
 * Trip pricing (docs/spec/calc-posting.md "Trip line and totals"). Pure functions shared by
 * the API, the worker and every client: no app re-implements a formula. Integer math only.
 */

import type { FreightBasis, RateType, UnitCode } from "./enums.ts";
import { AppError } from "./errors.ts";
import { assertSafeInt, MILLI, mulRoundDiv, safeSum } from "./money.ts";

type CreditPolicyValue = "off" | "warn" | "block";

/** Standard tons per brass, used when a material leaves its own factor blank. */
export const DEFAULT_TONS_PER_BRASS_MILLI = 4500;

/** A material's own tons per brass, or the standard 4.5 t when it has none. */
export const tonsPerBrass = (milli: number | null | undefined): number =>
  milli ?? DEFAULT_TONS_PER_BRASS_MILLI;

/** Brass per one unit, as an exact fraction [num, den]: 1 brass = 100 cft = tonsPerBrass t. */
function brassPerUnit(unit: UnitCode, tonsPerBrassMilli: number): [number, number] {
  if (unit === "brass") return [1, 1];
  if (unit === "cft") return [1, 100];
  return [MILLI, tonsPerBrassMilli];
}

/** Converts a milli-unit quantity between units with one rounding. */
export function convertQty(
  qtyMilli: number,
  from: UnitCode,
  to: UnitCode,
  tonsPerBrassMilli: number,
): number {
  assertSafeInt(qtyMilli, "qty");
  if (from === to) return qtyMilli;
  if (!(tonsPerBrassMilli > 0)) throw new RangeError("tons per brass must be positive");
  const [nf, df] = brassPerUnit(from, tonsPerBrassMilli);
  const [nt, dt] = brassPerUnit(to, tonsPerBrassMilli);
  return mulRoundDiv([qtyMilli, nf, dt], df * nt);
}

/** net_kg = gross − tare; must be positive (scenario 5). Net kg equals ton_milli. */
export function netKg(grossKg: number, tareKg: number): number {
  const net = assertSafeInt(grossKg, "gross") - assertSafeInt(tareKg, "tare");
  if (net <= 0) throw new AppError("validation", { fields: ["body/tare_kg"], keys: ["tare_exceeds_gross"] });
  return net;
}

/** Index of the largest value; ties go to the first in line order. */
function largestIndex(values: readonly number[]): number {
  let idx = 0;
  for (let i = 1; i < values.length; i++) if (values[i]! > values[idx]!) idx = i;
  return idx;
}

/**
 * Splits a trip discount across items in proportion to item gross. Shares are floored;
 * remainder paise go to the largest item (ties: first in line order), so parts sum exactly.
 * A share never exceeds its item's gross: remainder that does not fit the largest item spills to
 * the next largest (same tie rule), so no line's taxable value can go below zero. With tiny
 * lines, e.g. grosses [1, 1, 1] and 2 paise off, the plain rule would give the first line 2.
 */
export function allocateDiscount(grosses: readonly number[], discountPaise: number): number[] {
  assertSafeInt(discountPaise, "discount");
  const total = safeSum(grosses, "gross");
  if (discountPaise < 0 || discountPaise > total) {
    throw new AppError("validation", { fields: ["body/discount_paise"], keys: ["discount_out_of_range"] });
  }
  if (discountPaise === 0) return grosses.map(() => 0);
  const shares = grosses.map((g) => Number((BigInt(discountPaise) * BigInt(g)) / BigInt(total)));
  let rest = discountPaise - safeSum(shares);
  // largest gross first, ties in line order (sort is stable)
  const order = grosses.map((_, k) => k).sort((a, b) => grosses[b]! - grosses[a]!);
  for (const k of order) {
    if (rest === 0) break;
    const add = Math.min(rest, grosses[k]! - shares[k]!);
    shares[k]! += add;
    rest -= add;
  }
  return shares;
}

export interface TaxSplit {
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/** Same state: CGST = SGST = taxable×bp/20000; other state: IGST = taxable×bp/10000. */
export function gstSplit(taxablePaise: number, gstBp: number, interState: boolean): TaxSplit {
  if (gstBp === 0 || taxablePaise === 0) return { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  if (interState)
    return { cgstPaise: 0, sgstPaise: 0, igstPaise: mulRoundDiv([taxablePaise, gstBp], 10_000) };
  const half = mulRoundDiv([taxablePaise, gstBp], 20_000);
  return { cgstPaise: half, sgstPaise: half, igstPaise: 0 };
}

export interface PricingItemInput {
  /** In the material's sell unit, which is also the unit the rate is per. */
  qtyMilli: number;
  unit: UnitCode;
  tonsPerBrassMilli: number;
  rateType: RateType;
  ratePaise: number;
  gstBp: number;
  royaltyRatePaise: number | null;
}

export interface PricingFreightInput {
  basis: FreightBasis;
  amountPaise?: number | null; // fixed
  ratePaise?: number | null; // per_unit, per_ton_km
  unit?: UnitCode | null; // per_unit
  kmX10?: number | null; // per_ton_km
  billed: boolean;
}

export interface TripPricingInput {
  items: readonly PricingItemInput[];
  discountPaise: number;
  /** Tax applies (plant and customer both GST). */
  gst: boolean;
  /** Customer state differs from plant state → IGST. */
  interState: boolean;
  freight: PricingFreightInput;
  royaltyAsBillLine: boolean;
}

export interface PricedItem extends TaxSplit {
  qtyMilli: number;
  qtyBrassMilli: number;
  qtyTonMilli: number;
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  gstBp: number;
  totalPaise: number;
}

export interface PricedFreight extends TaxSplit {
  amountPaise: number;
  billed: boolean;
  gstBp: number;
}

export interface TripPricing extends TaxSplit {
  items: PricedItem[];
  freight: PricedFreight;
  royaltyLinePaise: number;
  discountPaise: number;
  taxablePaise: number;
  totalPaise: number;
}

function freightAmount(f: PricingFreightInput, items: readonly PricingItemInput[], tonMilli: number): number {
  const need = (v: number | null | undefined, field: string): number => {
    if (v == null)
      throw new AppError("validation", { fields: [`body/freight/${field}`], keys: ["required"] });
    return assertSafeInt(v, field);
  };
  switch (f.basis) {
    case "none":
      return 0;
    case "fixed":
      return need(f.amountPaise, "amount_paise");
    case "per_unit": {
      const rate = need(f.ratePaise, "rate_paise");
      if (!f.unit) throw new AppError("validation", { fields: ["body/freight/unit"], keys: ["required"] });
      const q = safeSum(items.map((i) => convertQty(i.qtyMilli, i.unit, f.unit!, i.tonsPerBrassMilli)));
      return mulRoundDiv([q, rate], MILLI);
    }
    case "per_ton_km":
      return mulRoundDiv([tonMilli, need(f.kmX10, "km_x10"), need(f.ratePaise, "rate_paise")], 10_000);
  }
}

/** Prices a trip. Σ item totals + billed freight + its tax + royalty line = trip total. */
export function priceTrip(input: TripPricingInput): TripPricing {
  if (input.items.length === 0) {
    throw new AppError("validation", { fields: ["body/items"], keys: ["too_small"] });
  }
  const base = input.items.map((i) => {
    if (i.qtyMilli <= 0)
      throw new AppError("validation", { fields: ["body/items/qty_milli"], keys: ["too_small"] });
    if (i.ratePaise < 0)
      throw new AppError("validation", { fields: ["body/items/rate_paise"], keys: ["too_small"] });
    return {
      qtyMilli: i.qtyMilli,
      qtyBrassMilli: convertQty(i.qtyMilli, i.unit, "brass", i.tonsPerBrassMilli),
      qtyTonMilli: convertQty(i.qtyMilli, i.unit, "ton", i.tonsPerBrassMilli),
      grossPaise: mulRoundDiv([i.qtyMilli, i.ratePaise], MILLI),
      gstBp: input.gst ? i.gstBp : 0,
    };
  });
  const shares = allocateDiscount(
    base.map((b) => b.grossPaise),
    input.discountPaise,
  );
  const items: PricedItem[] = base.map((b, k) => {
    const taxablePaise = b.grossPaise - shares[k]!;
    const tax = gstSplit(taxablePaise, b.gstBp, input.interState);
    return {
      ...b,
      discountPaise: shares[k]!,
      taxablePaise,
      ...tax,
      totalPaise: safeSum([taxablePaise, tax.cgstPaise, tax.sgstPaise, tax.igstPaise], "total"),
    };
  });

  const tonMilli = safeSum(items.map((i) => i.qtyTonMilli));
  const amountPaise = freightAmount(input.freight, input.items, tonMilli);
  // Material+freight rate: freight is already inside the item rate, never billed again.
  const billed =
    input.freight.billed &&
    amountPaise > 0 &&
    input.items.every((i) => i.rateType !== "material_plus_freight");
  // Billed freight is taxed at the rate of the item with the largest taxable value.
  const freightGstBp = billed ? items[largestIndex(items.map((i) => i.taxablePaise))]!.gstBp : 0;
  const freightTax = billed
    ? gstSplit(amountPaise, freightGstBp, input.interState)
    : { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  const freight: PricedFreight = { amountPaise, billed, gstBp: freightGstBp, ...freightTax };

  const royaltyLinePaise = input.royaltyAsBillLine
    ? safeSum(
        input.items.map((i, k) =>
          i.royaltyRatePaise ? mulRoundDiv([items[k]!.qtyBrassMilli, i.royaltyRatePaise], MILLI) : 0,
        ),
      )
    : 0;

  // Every aggregate is checked: a total past 2^53 is refused, never stored rounded.
  const sum = (f: (i: PricedItem) => number, extra: number) => safeSum([...items.map(f), extra]);
  const cgstPaise = sum((i) => i.cgstPaise, freight.cgstPaise);
  const sgstPaise = sum((i) => i.sgstPaise, freight.sgstPaise);
  const igstPaise = sum((i) => i.igstPaise, freight.igstPaise);
  const taxablePaise = safeSum([
    ...items.map((i) => i.taxablePaise),
    billed ? amountPaise : 0,
    royaltyLinePaise,
  ]);
  return {
    items,
    freight,
    royaltyLinePaise,
    discountPaise: input.discountPaise,
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise: safeSum([taxablePaise, cgstPaise, sgstPaise, igstPaise], "total"),
  };
}

export interface RateCandidate {
  id: string;
  plantId: string | null;
  partyId: string | null;
  siteId: string | null;
  type: RateType;
  ratePaise: number;
  effectiveFrom: string; // YYYY-MM-DD
}

/**
 * Rate lookup for one material: customer+site → customer → material default (a rate row with
 * no customer). Each level takes rows with effective_from ≤ business date, newest first; a
 * plant-specific row wins a tie. Null → caller falls back to materials.default_rate_paise.
 */
export function lookupRate(
  candidates: readonly RateCandidate[],
  q: { plantId: string; partyId: string; siteId: string | null; businessDate: string },
): RateCandidate | null {
  const usable = candidates
    .filter((r) => r.effectiveFrom <= q.businessDate && (r.plantId === null || r.plantId === q.plantId))
    .sort((a, b) =>
      a.effectiveFrom === b.effectiveFrom
        ? Number(b.plantId !== null) - Number(a.plantId !== null)
        : a.effectiveFrom < b.effectiveFrom
          ? 1
          : -1,
    );
  const levels: ((r: RateCandidate) => boolean)[] = [
    (r) => q.siteId !== null && r.partyId === q.partyId && r.siteId === q.siteId,
    (r) => r.partyId === q.partyId && r.siteId === null,
    (r) => r.partyId === null && r.siteId === null,
  ];
  for (const match of levels) {
    const hit = usable.find(match);
    if (hit) return hit;
  }
  return null;
}

/** True when this sale takes the customer over the credit limit (balance + unpaid part). */
export function exceedsCreditLimit(
  balancePaise: number,
  unpaidPaise: number,
  limitPaise: number | null,
): boolean {
  return limitPaise != null && balancePaise + unpaidPaise > limitPaise;
}

/** parties.credit_state, recomputed after every posting; Hide Money devices get only this. */
export function creditState(
  balancePaise: number,
  limitPaise: number | null,
  policy: CreditPolicyValue,
): "ok" | "warn" | "block" {
  if (policy === "off" || limitPaise == null || balancePaise <= limitPaise) return "ok";
  return policy;
}

/**
 * Boulder intake amount owed to the supplier (docs/spec/schema.md §9). Per ton: tons × rate,
 * rounded once; per trip: the rate itself. Unknown tons on a per-ton bill cannot be priced → 0.
 */
export function boulderAmountPaise(
  billing: "per_ton" | "per_trip",
  tonsMilli: number | null,
  ratePaise: number,
): number {
  if (billing === "per_trip") return assertSafeInt(ratePaise, "rate");
  return tonsMilli === null ? 0 : mulRoundDiv([tonsMilli, ratePaise], MILLI);
}

/** A `boulder_rates` row as the pricing functions see it. */
export interface BoulderRateRow {
  id: string;
  plantId: string | null;
  supplierId: string;
  billing: "per_ton" | "per_trip";
  ratePaise: number;
  transportPaise: number;
  effectiveFrom: string;
}

/**
 * Rate lookup for (supplier, billing, business date) (spec §3.3): the latest `effective_from <=
 * business_date` of the entry's own plant; only when that plant has none, the latest all-plants
 * (`plant_id` null) one. Ties on the date fall to the later id so the pick is deterministic.
 */
export function pickBoulderRate<T extends BoulderRateRow>(
  rates: readonly T[],
  q: { plantId: string; supplierId: string; billing: "per_ton" | "per_trip"; businessDate: string },
): T | undefined {
  const latest = (plantId: string | null) =>
    rates
      .filter(
        (r) =>
          r.supplierId === q.supplierId &&
          r.billing === q.billing &&
          r.plantId === plantId &&
          r.effectiveFrom <= q.businessDate,
      )
      .sort((a, b) =>
        a.effectiveFrom === b.effectiveFrom
          ? a.id < b.id
            ? 1
            : -1
          : a.effectiveFrom < b.effectiveFrom
            ? 1
            : -1,
      )[0];
  return latest(q.plantId) ?? latest(null);
}

/** A transporter's `freight_rates` row as boulder transport sees it. */
export interface FreightRateRow {
  basis: "per_trip" | "per_unit" | "per_ton_km";
  unit: UnitCode | null;
  amountPaise: number;
  effectiveFrom: string;
}

/**
 * Transport owed for one boulder load from the transporter's freight rates (spec §3.3): per trip
 * is the amount; per ton is amount × tons, rounded once. The rate basis matching the entry's
 * billing is tried first; the other one is the fallback (per ton needs known tons).
 */
export function boulderFreightPaise(
  rates: readonly FreightRateRow[],
  q: { billing: "per_ton" | "per_trip"; tonsMilli: number | null; businessDate: string },
): number | null {
  const live = rates.filter((r) => r.effectiveFrom <= q.businessDate);
  const latest = (pred: (r: FreightRateRow) => boolean) =>
    live.filter(pred).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  const perTrip = latest((r) => r.basis === "per_trip");
  const perTon = latest((r) => r.basis === "per_unit" && r.unit === "ton");
  const byTon = () =>
    perTon && q.tonsMilli !== null ? mulRoundDiv([q.tonsMilli, perTon.amountPaise], MILLI) : null;
  const byTrip = () => (perTrip ? assertSafeInt(perTrip.amountPaise, "freight") : null);
  return q.billing === "per_ton" ? (byTon() ?? byTrip()) : (byTrip() ?? byTon());
}

export interface BoulderPricing {
  materialPaise: number;
  transportPaise: number;
  /** Credited to the supplier: material, plus transport when no separate transporter carries it. */
  supplierPaise: number;
  /** Credited to the transporter (0 without one). Never both owed (spec §3.3). */
  transporterPaise: number;
}

/**
 * Amounts of one boulder entry (spec §3.3). Own quarry (no supplier) has no material. With a
 * transporter the transport goes only to the transporter; without one it is added to the supplier's
 * amount. Own quarry without a transporter owes transport to nobody.
 */
export function priceBoulderEntry(i: {
  billing: "per_ton" | "per_trip";
  tonsMilli: number | null;
  ratePaise: number;
  transportPaise: number;
  hasSupplier: boolean;
  hasTransporter: boolean;
}): BoulderPricing {
  const materialPaise = i.hasSupplier ? boulderAmountPaise(i.billing, i.tonsMilli, i.ratePaise) : 0;
  const transportPaise = assertSafeInt(i.transportPaise, "transport");
  if (i.hasTransporter)
    return { materialPaise, transportPaise, supplierPaise: materialPaise, transporterPaise: transportPaise };
  return {
    materialPaise,
    transportPaise,
    supplierPaise: i.hasSupplier ? materialPaise + transportPaise : 0,
    transporterPaise: 0,
  };
}

/**
 * Produced-stock estimate of one boulder entry for one material: tons × yield ÷ the material's
 * tons per brass, rounded once (calc-posting.md "Boulder entry"; schema.md §9 "Produced estimate").
 */
export function producedBrassMilli(tonsMilli: number, yieldBp: number, tonsPerBrassMilli: number): number {
  return mulRoundDiv([tonsMilli, yieldBp, MILLI], 10_000 * tonsPerBrassMilli);
}
