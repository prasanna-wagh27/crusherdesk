import type { Customer, Material, Payment, PlantFilter, RoyaltyInfo, Trip, TripLine, Unit } from "./types";

export const DAY_MS = 24 * 60 * 60 * 1000;

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function convertQty(qty: number, from: Unit, to: Unit, tonsPerBrass: number) {
  if (from === to) return qty;
  return from === "brass" ? qty * tonsPerBrass : qty / tonsPerBrass;
}

export function lineAmount(line: Pick<TripLine, "qty" | "unit" | "rate" | "rateUnit">, material: Material) {
  const q = convertQty(line.qty, line.unit, line.rateUnit, material.tonsPerBrass);
  return Math.round(q * line.rate);
}

export function lineBrass(line: TripLine, material?: Material) {
  if (!material) return line.qty;
  return convertQty(line.qty, line.unit, "brass", material.tonsPerBrass);
}

export function tripBrass(trip: Trip, materials: Material[]) {
  return trip.lines.reduce(
    (s, l) =>
      s +
      lineBrass(
        l,
        materials.find((m) => m.id === l.materialId),
      ),
    0,
  );
}

export interface TotalsInput {
  lines: TripLine[];
  freightMode: "included" | "separate";
  freightAmount: number;
  discount: number;
  royalty?: Pick<RoyaltyInfo, "onBill" | "amount">;
  gstRate: number;
}

export function computeTotals(input: TotalsInput) {
  const subtotal = input.lines.reduce((s, l) => s + l.amount, 0);
  const freight = input.freightMode === "separate" ? input.freightAmount || 0 : 0;
  const discount = input.discount || 0;
  const taxable = Math.max(0, subtotal + freight - discount);
  const gst = Math.round((taxable * input.gstRate) / 100);
  const royalty = input.royalty?.onBill ? input.royalty.amount : 0;
  const total = taxable + gst + royalty;
  return { subtotal, freight, discount, gst, royalty, total };
}

/** Amount actually received at the time of the trip */
export function tripPaid(trip: Trip) {
  if (trip.paymentMode === "cash" || trip.paymentMode === "upi") return trip.total;
  if (trip.paymentMode === "partial") return Math.min(trip.paidAmount, trip.total);
  return 0;
}

export function tripCashIn(trip: Trip) {
  if (trip.paymentMode === "cash") return trip.total;
  if (trip.paymentMode === "partial" && trip.paidVia === "cash") return tripPaid(trip);
  return 0;
}

export function tripUpiIn(trip: Trip) {
  if (trip.paymentMode === "upi") return trip.total;
  if (trip.paymentMode === "partial" && trip.paidVia === "upi") return tripPaid(trip);
  return 0;
}

export function tripCredit(trip: Trip) {
  return trip.total - tripPaid(trip);
}

export function isActive(trip: Trip) {
  return !trip.deletedAt;
}

export function matchPlant(plantId: string, filter: PlantFilter) {
  return filter === "all" || plantId === filter;
}

/** Recycle bin: deleted trips of the plant shown, newest deletion first. */
export function deletedTrips(trips: Trip[], filter: PlantFilter): Trip[] {
  return trips
    .filter((x) => x.deletedAt && matchPlant(x.plantId, filter))
    .sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!));
}

export function startOfDay(d: Date | string | number) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function isSameDay(a: Date | string, b: Date | string) {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}

export function daysBetween(a: Date | string, b: Date | string) {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);
}

export interface CustomerAccount {
  balance: number;
  billed: number;
  received: number;
  oldestDueDate?: string;
  overdueDays: number;
  limitUsedPct: number;
  overLimit: boolean;
}

export function customerAccount(
  customer: Customer,
  trips: Trip[],
  payments: Payment[],
  now: Date = new Date(),
): CustomerAccount {
  const myTrips = trips
    .filter((t) => t.customerId === customer.id && isActive(t))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const myPayments = payments.filter((p) => p.customerId === customer.id);

  const debits: { date: string; amount: number }[] = [];
  if (customer.openingBalance > 0)
    debits.push({ date: customer.openingDate, amount: customer.openingBalance });
  for (const t of myTrips) {
    const c = tripCredit(t);
    if (c > 0) debits.push({ date: t.createdAt, amount: c });
  }
  const billed = debits.reduce((s, d) => s + d.amount, 0);
  let credits = myPayments.reduce((s, p) => s + p.amount, 0);
  if (customer.openingBalance < 0) credits += -customer.openingBalance;
  const received = credits;

  let oldestDueDate: string | undefined;
  let remaining = credits;
  for (const d of debits) {
    if (remaining >= d.amount) {
      remaining -= d.amount;
      continue;
    }
    oldestDueDate = d.date;
    break;
  }
  const balance = billed - received;
  const overdueDays =
    oldestDueDate && balance > 0 ? Math.max(0, daysBetween(oldestDueDate, now) - customer.creditDays) : 0;
  const limitUsedPct = customer.creditLimit > 0 ? Math.max(0, (balance / customer.creditLimit) * 100) : 0;
  return {
    balance,
    billed,
    received,
    oldestDueDate,
    overdueDays,
    limitUsedPct,
    overLimit: customer.creditLimit > 0 ? balance > customer.creditLimit : false,
  };
}

/** Best rate for a customer / site / material, falls back to material default */
export function findRate(customer: Customer | undefined, siteId: string | undefined, material: Material) {
  if (customer) {
    const candidates = customer.rates
      .filter((r) => r.materialId === material.id)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    const site = siteId ? candidates.find((r) => r.siteId === siteId) : undefined;
    if (site)
      return { rate: site.rate, unit: site.unit, source: "site" as const, effectiveFrom: site.effectiveFrom };
    const base = candidates.find((r) => !r.siteId);
    if (base)
      return {
        rate: base.rate,
        unit: base.unit,
        source: "customer" as const,
        effectiveFrom: base.effectiveFrom,
      };
  }
  return {
    rate: material.defaultRate,
    unit: "brass" as Unit,
    source: "default" as const,
    effectiveFrom: undefined,
  };
}
