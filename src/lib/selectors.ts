"use client";
import { useMemo } from "react";
import {
  customerAccount,
  DAY_MS,
  isActive,
  isSameDay,
  matchPlant,
  startOfDay,
  tripBrass,
  tripCashIn,
  tripCredit,
  tripUpiIn,
} from "./calc";
import { useApp } from "./store";
import type { PlantFilter, Trip } from "./types";

export function useLookups() {
  const customers = useApp((s) => s.customers);
  const vehicles = useApp((s) => s.vehicles);
  const materials = useApp((s) => s.materials);
  return useMemo(
    () => ({
      customer: (id: string) => customers.find((c) => c.id === id),
      vehicle: (id: string) => vehicles.find((v) => v.id === id),
      material: (id: string) => materials.find((m) => m.id === id),
    }),
    [customers, vehicles, materials],
  );
}

export function useAccounts() {
  const customers = useApp((s) => s.customers);
  const trips = useApp((s) => s.trips);
  const payments = useApp((s) => s.payments);
  return useMemo(() => {
    const now = new Date();
    return customers.map((c) => ({ customer: c, ...customerAccount(c, trips, payments, now) }));
  }, [customers, trips, payments]);
}

export function useRoyaltyBalance() {
  const trips = useApp((s) => s.trips);
  const purchases = useApp((s) => s.royaltyPurchases);
  const party = useApp((s) => s.partyPasses);
  return useMemo(() => {
    const bought = purchases.reduce((s, p) => s + p.qtyBrass, 0);
    const used =
      trips
        .filter((t) => isActive(t) && t.royalty && t.royalty.source !== "party")
        .reduce((s, t) => s + (t.royalty?.qtyBrass ?? 0), 0) + party.reduce((s, p) => s + p.qtyBrass, 0);
    return { bought, used, balance: bought - used };
  }, [trips, purchases, party]);
}

export function summarizeDay(trips: Trip[], materials: ReturnType<typeof useApp.getState>["materials"]) {
  let brass = 0;
  let sales = 0;
  let cash = 0;
  let upi = 0;
  let credit = 0;
  for (const t of trips) {
    brass += tripBrass(t, materials);
    sales += t.total;
    cash += tripCashIn(t);
    upi += tripUpiIn(t);
    credit += tripCredit(t);
  }
  return { count: trips.length, brass, sales, cash, upi, credit };
}

export function useDashboard(plant: PlantFilter) {
  const trips = useApp((s) => s.trips);
  const materials = useApp((s) => s.materials);
  const payments = useApp((s) => s.payments);
  const expenses = useApp((s) => s.expenses);
  const settings = useApp((s) => s.settings);
  const accounts = useAccounts();

  return useMemo(() => {
    const now = new Date();
    const today0 = startOfDay(now).getTime();
    const inPlant = trips.filter((t) => matchPlant(t.plantId, plant));
    const active = inPlant.filter(isActive);
    const today = active.filter((t) => isSameDay(t.createdAt, now));
    const yesterday = active.filter((t) => isSameDay(t.createdAt, new Date(today0 - DAY_MS)));
    const s = summarizeDay(today, materials);
    const y = summarizeDay(yesterday, materials);

    const todayPayments = payments.filter((p) => matchPlant(p.plantId, plant) && isSameDay(p.date, now));
    const duesCash = todayPayments.filter((p) => p.mode === "cash").reduce((a, p) => a + p.amount, 0);
    const duesUpi = todayPayments.filter((p) => p.mode === "upi").reduce((a, p) => a + p.amount, 0);
    const todayExpenses = expenses
      .filter((e) => matchPlant(e.plantId, plant) && isSameDay(e.date, now))
      .reduce((a, e) => a + e.amount, 0);
    const openingCash =
      plant === "all" ? settings.openingCash.p1 + settings.openingCash.p2 : settings.openingCash[plant];
    const cashInHand = openingCash + s.cash + duesCash - todayExpenses;

    const owing = accounts.filter((a) => a.balance > 0);
    const totalUdhari = owing.reduce((a, x) => a + x.balance, 0);
    const overdue = accounts
      .filter((a) => a.overdueDays > 0)
      .sort((a, b) => b.overdueDays - a.overdueDays || b.balance - a.balance)
      .slice(0, 5);

    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today0 - (6 - i) * DAY_MS);
      const dayTrips = active.filter((t) => isSameDay(t.createdAt, d));
      const sum = summarizeDay(dayTrips, materials);
      return {
        date: d.toISOString(),
        sales: sum.sales,
        brass: sum.brass,
        trips: sum.count,
        isToday: i === 6,
      };
    });

    const manual = inPlant.filter((t) => isActive(t) && isSameDay(t.createdAt, now) && t.weight?.manual);
    const edited = inPlant.filter((t) => t.edits.some((e) => isSameDay(e.at, now)));
    const deleted = inPlant.filter((t) => t.deletedAt && isSameDay(t.deletedAt, now));
    const attention = [
      ...manual.map((t) => ({ kind: "manual" as const, trip: t, at: t.createdAt })),
      ...edited.map((t) => ({ kind: "edited" as const, trip: t, at: t.edits[t.edits.length - 1].at })),
      ...deleted.map((t) => ({ kind: "deleted" as const, trip: t, at: t.deletedAt! })),
    ].sort((a, b) => b.at.localeCompare(a.at));

    const latest = [...today].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);

    return {
      today: s,
      yesterday: y,
      duesCash,
      duesUpi,
      todayExpenses,
      openingCash,
      cashInHand,
      totalUdhari,
      owingCount: owing.length,
      overdue,
      days,
      attention,
      latest,
      todayTrips: today,
    };
  }, [trips, materials, payments, expenses, settings, accounts, plant]);
}
