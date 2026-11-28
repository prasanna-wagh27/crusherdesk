import { DAY_MS, isActive, isSameDay, lineBrass, matchPlant, startOfDay, tripCashIn, tripPaid } from "./calc";
import type { Customer, Expense, Material, Payment, PlantFilter, PlantId, StockEntry, Trip } from "./types";

/* ------------------------------------------------------------------ */
/* Customer statement                                                  */
/* ------------------------------------------------------------------ */
export interface LedgerRow {
  id: string;
  date: string;
  kind: "opening" | "trip" | "payment";
  debit: number;
  credit: number;
  balance: number;
  trip?: Trip;
  payment?: Payment;
}

/** Running statement. The closing balance matches customerAccount().balance. */
export function customerLedger(customer: Customer, trips: Trip[], payments: Payment[]): LedgerRow[] {
  const rows: Omit<LedgerRow, "balance">[] = [];
  if (customer.openingBalance !== 0) {
    rows.push({
      id: "opening",
      date: customer.openingDate,
      kind: "opening",
      debit: Math.max(0, customer.openingBalance),
      credit: Math.max(0, -customer.openingBalance),
    });
  }
  for (const t of trips) {
    if (t.customerId !== customer.id || !isActive(t)) continue;
    rows.push({ id: t.id, date: t.createdAt, kind: "trip", debit: t.total, credit: tripPaid(t), trip: t });
  }
  for (const p of payments) {
    if (p.customerId !== customer.id) continue;
    rows.push({ id: p.id, date: p.date, kind: "payment", debit: 0, credit: p.amount, payment: p });
  }
  rows.sort((a, b) => (a.kind === "opening" ? -1 : b.kind === "opening" ? 1 : a.date.localeCompare(b.date)));
  let bal = 0;
  return rows.map((r) => {
    bal += r.debit - r.credit;
    return { ...r, balance: bal };
  });
}

/* ------------------------------------------------------------------ */
/* Stock                                                               */
/* ------------------------------------------------------------------ */
export interface StockLine {
  material: Material;
  opening: number;
  produced: number;
  adjusted: number;
  sold: number;
  closing: number;
  producedToday: number;
  soldToday: number;
  avgDailySold: number;
  daysLeft: number | null;
}

export function stockSummary(
  materials: Material[],
  trips: Trip[],
  entries: StockEntry[],
  now: Date = new Date(),
): StockLine[] {
  const today0 = startOfDay(now).getTime();
  const weekAgo = today0 - 6 * DAY_MS;
  return materials.map((m) => {
    let produced = 0;
    let adjusted = 0;
    let producedToday = 0;
    for (const e of entries) {
      if (e.materialId !== m.id) continue;
      if (e.kind === "production") produced += e.qtyBrass;
      else adjusted += e.qtyBrass;
      if (e.kind === "production" && isSameDay(e.date, now)) producedToday += e.qtyBrass;
    }
    let sold = 0;
    let soldToday = 0;
    let soldPastDays = 0;
    for (const t of trips) {
      if (!isActive(t)) continue;
      for (const l of t.lines) {
        if (l.materialId !== m.id) continue;
        const b = lineBrass(l, m);
        sold += b;
        const ts = new Date(t.createdAt).getTime();
        if (ts >= today0) soldToday += b;
        else if (ts >= weekAgo) soldPastDays += b;
      }
    }
    const closing = m.openingBrass + produced + adjusted - sold;
    const avgDailySold = soldPastDays / 6;
    return {
      material: m,
      opening: m.openingBrass,
      produced,
      adjusted,
      sold,
      closing,
      producedToday,
      soldToday,
      avgDailySold,
      daysLeft: avgDailySold > 0 ? closing / avgDailySold : null,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Cash book                                                           */
/* ------------------------------------------------------------------ */
export interface CashRow {
  id: string;
  date: string;
  kind: "sale" | "payment" | "expense";
  plantId: PlantId;
  amountIn: number;
  amountOut: number;
  balance: number;
  trip?: Trip;
  payment?: Payment;
  expense?: Expense;
}

export interface CashDay {
  opening: number;
  rows: CashRow[];
  cashIn: number;
  cashOut: number;
  closing: number;
  upi: number;
  cheque: number;
}

function cashMoves(day: Date, plant: PlantFilter, trips: Trip[], payments: Payment[], expenses: Expense[]) {
  const rows: Omit<CashRow, "balance">[] = [];
  for (const t of trips) {
    if (!isActive(t) || !matchPlant(t.plantId, plant) || !isSameDay(t.createdAt, day)) continue;
    const c = tripCashIn(t);
    if (c > 0)
      rows.push({
        id: t.id,
        date: t.createdAt,
        kind: "sale",
        plantId: t.plantId,
        amountIn: c,
        amountOut: 0,
        trip: t,
      });
  }
  for (const p of payments) {
    if (p.mode !== "cash" || !matchPlant(p.plantId, plant) || !isSameDay(p.date, day)) continue;
    rows.push({
      id: p.id,
      date: p.date,
      kind: "payment",
      plantId: p.plantId,
      amountIn: p.amount,
      amountOut: 0,
      payment: p,
    });
  }
  for (const e of expenses) {
    if (!matchPlant(e.plantId, plant) || !isSameDay(e.date, day)) continue;
    rows.push({
      id: e.id,
      date: e.date,
      kind: "expense",
      plantId: e.plantId,
      amountIn: 0,
      amountOut: e.amount,
      expense: e,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Cash book for one day. Today's opening comes from settings; earlier days
 * are worked backwards so every day closes into the next day's opening.
 */
export function cashDay(
  day: Date,
  plant: PlantFilter,
  openingToday: number,
  trips: Trip[],
  payments: Payment[],
  expenses: Expense[],
  now: Date = new Date(),
): CashDay {
  const today0 = startOfDay(now).getTime();
  const d0 = startOfDay(day).getTime();
  let opening = openingToday;
  for (let t = d0; t < today0; t += DAY_MS) {
    const moves = cashMoves(new Date(t), plant, trips, payments, expenses);
    opening -= moves.reduce((s, r) => s + r.amountIn - r.amountOut, 0);
  }
  const moves = cashMoves(day, plant, trips, payments, expenses);
  let bal = opening;
  const rows = moves.map((r) => {
    bal += r.amountIn - r.amountOut;
    return { ...r, balance: bal };
  });
  const cashIn = rows.reduce((s, r) => s + r.amountIn, 0);
  const cashOut = rows.reduce((s, r) => s + r.amountOut, 0);
  let upi = 0;
  let cheque = 0;
  for (const t of trips) {
    if (!isActive(t) || !matchPlant(t.plantId, plant) || !isSameDay(t.createdAt, day)) continue;
    if (t.paymentMode === "upi") upi += t.total;
    if (t.paymentMode === "partial" && t.paidVia === "upi") upi += tripPaid(t);
  }
  for (const p of payments) {
    if (!matchPlant(p.plantId, plant) || !isSameDay(p.date, day)) continue;
    if (p.mode === "upi") upi += p.amount;
    if (p.mode === "cheque") cheque += p.amount;
  }
  return { opening, rows, cashIn, cashOut, closing: opening + cashIn - cashOut, upi, cheque };
}

/** Part of the balance that is older than the customer's credit days (FIFO) */
export function overdueAmount(
  customer: Customer,
  trips: Trip[],
  payments: Payment[],
  now: Date = new Date(),
) {
  const debits: { date: string; amount: number }[] = [];
  if (customer.openingBalance > 0)
    debits.push({ date: customer.openingDate, amount: customer.openingBalance });
  for (const t of trips) {
    if (t.customerId !== customer.id || !isActive(t)) continue;
    const c = t.total - tripPaid(t);
    if (c > 0) debits.push({ date: t.createdAt, amount: c });
  }
  debits.sort((a, b) => a.date.localeCompare(b.date));
  let credits = payments.filter((p) => p.customerId === customer.id).reduce((s, p) => s + p.amount, 0);
  if (customer.openingBalance < 0) credits += -customer.openingBalance;
  const cutoff = startOfDay(now).getTime() - customer.creditDays * DAY_MS;
  let due = 0;
  for (const d of debits) {
    const left = Math.max(0, d.amount - credits);
    credits = Math.max(0, credits - d.amount);
    if (left > 0 && new Date(d.date).getTime() < cutoff) due += left;
  }
  return due;
}

/* ------------------------------------------------------------------ */
/* Dues ageing                                                         */
/* ------------------------------------------------------------------ */
export const AGE_BUCKETS = ["0–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;

/** Unpaid balance split by how old each unpaid bill is (oldest bills are paid first). */
export function ageing(customer: Customer, trips: Trip[], payments: Payment[], now: Date = new Date()) {
  const debits: { date: string; amount: number }[] = [];
  if (customer.openingBalance > 0)
    debits.push({ date: customer.openingDate, amount: customer.openingBalance });
  for (const t of trips) {
    if (t.customerId !== customer.id || !isActive(t)) continue;
    const c = t.total - tripPaid(t);
    if (c > 0) debits.push({ date: t.createdAt, amount: c });
  }
  debits.sort((a, b) => a.date.localeCompare(b.date));
  let credits = payments.filter((p) => p.customerId === customer.id).reduce((s, p) => s + p.amount, 0);
  if (customer.openingBalance < 0) credits += -customer.openingBalance;
  const buckets = [0, 0, 0, 0];
  const today0 = startOfDay(now).getTime();
  for (const d of debits) {
    const left = Math.max(0, d.amount - credits);
    credits = Math.max(0, credits - d.amount);
    if (left <= 0) continue;
    const age = Math.floor((today0 - startOfDay(d.date).getTime()) / DAY_MS);
    buckets[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] += left;
  }
  return buckets;
}
