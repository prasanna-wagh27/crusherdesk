"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { DAY_MS, startOfDay } from "./calc";
import { challanNumber, defaultSettings, generateSeed, passNumber, type SeedData } from "./seed";
import type {
  Expense,
  Lang,
  Material,
  PartyPass,
  Payment,
  PlantFilter,
  PlantId,
  Role,
  RoyaltyPurchase,
  Settings,
  StockEntry,
  Trip,
  TripEdit,
  TripStatus,
  Weighing,
} from "./types";

export const STORE_KEY = "crusherdesk-demo-v1";

interface UiState {
  lang: Lang;
  role: Role;
  plant: PlantFilter;
  offline: boolean;
  syncing: boolean;
}

export interface AppState extends SeedData {
  seededDay: number | null;
  ui: UiState;
  ready: boolean;

  ensureSeeded: () => void;
  resetDemo: () => void;
  setLang: (l: Lang) => void;
  setRole: (r: Role) => void;
  setPlant: (p: PlantFilter) => void;
  setOffline: (o: boolean) => void;
  updateSettings: (s: Partial<Settings>) => void;
  updateMaterial: (id: string, patch: Partial<Material>) => void;

  nextChallanNo: (plant: PlantId) => string;
  nextPassNo: () => string;
  addTrip: (trip: Omit<Trip, "id" | "challanNo" | "createdAt" | "status" | "edits" | "printCount">) => Trip;
  editTrip: (id: string, patch: Partial<Trip>, edit: Omit<TripEdit, "at" | "by">) => void;
  deleteTrip: (id: string, reason: string) => void;
  restoreTrip: (id: string) => void;
  markPrinted: (id: string) => void;
  setTripStatus: (id: string, status: TripStatus) => void;
  addPayment: (p: Omit<Payment, "id" | "date">) => void;
  addExpense: (e: Omit<Expense, "id" | "date">) => void;
  addRoyaltyPurchase: (p: Omit<RoyaltyPurchase, "id" | "date">) => void;
  addPartyPass: (p: Omit<PartyPass, "id" | "issuedAt">) => void;
  addStockEntry: (e: Omit<StockEntry, "id" | "date">) => void;
  startWeighing: (w: Pick<Weighing, "plantId" | "vehicleId" | "tareKg" | "manual">) => Weighing;
  finishWeighing: (id: string, grossKg: number, manual: boolean) => void;
  cancelWeighing: (id: string) => void;
  linkWeighing: (id: string, tripId: string) => void;
}

const defaultUi: UiState = { lang: "en", role: "owner", plant: "all", offline: false, syncing: false };

const empty: SeedData = {
  plants: [],
  materials: [],
  customers: [],
  vehicles: [],
  trips: [],
  payments: [],
  expenses: [],
  purchases: [],
  royaltyPurchases: [],
  partyPasses: [],
  weighings: [],
  stockEntries: [],
  settings: defaultSettings(),
  challanCounter: { p1: 0, p2: 0 },
  passCounter: 0,
};

/** Shift every date in the dataset by `delta` ms so a stored demo always looks like "today". */
function shiftDates<T>(value: T, delta: number): T {
  if (delta === 0) return value;
  const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string" && isoRe.test(v)) return new Date(new Date(v).getTime() + delta).toISOString();
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) o[k] = walk(x);
      return o;
    }
    return v;
  };
  return walk(value) as T;
}

function uid(prefix: string) {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export const useApp = create<AppState>()(
  persist(
    (set, get) => ({
      ...empty,
      seededDay: null,
      ui: defaultUi,
      ready: false,

      ensureSeeded: () => {
        const s = get();
        const today = startOfDay(new Date()).getTime();
        if (!s.seededDay || !s.trips.length) {
          set({ ...generateSeed(), seededDay: today, ready: true });
          return;
        }
        if (s.seededDay !== today) {
          const delta = today - s.seededDay;
          const keys = [
            "customers",
            "vehicles",
            "trips",
            "payments",
            "expenses",
            "purchases",
            "royaltyPurchases",
            "partyPasses",
            "weighings",
            "stockEntries",
          ] as const;
          const patch: Partial<SeedData> = {};
          for (const k of keys) (patch as Record<string, unknown>)[k] = shiftDates(s[k], delta);
          set({ ...patch, seededDay: today, ready: true });
          return;
        }
        set({ ready: true });
      },

      resetDemo: () => {
        const ui = get().ui;
        set({
          ...generateSeed(),
          seededDay: startOfDay(new Date()).getTime(),
          ui: { ...defaultUi, lang: ui.lang },
        });
      },

      setLang: (lang) => set((s) => ({ ui: { ...s.ui, lang } })),
      setRole: (role) =>
        set((s) => ({ ui: { ...s.ui, role, plant: role === "operator" ? "p1" : s.ui.plant } })),
      setPlant: (plant) => set((s) => ({ ui: { ...s.ui, plant } })),
      setOffline: (offline) => {
        if (offline) {
          set((s) => ({ ui: { ...s.ui, offline: true } }));
          return;
        }
        set((s) => ({ ui: { ...s.ui, offline: false, syncing: true } }));
        setTimeout(() => {
          set((s) => ({
            trips: s.trips.map((t) => (t.pendingSync ? { ...t, pendingSync: false } : t)),
            ui: { ...s.ui, syncing: false },
          }));
        }, 2200);
      },
      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      updateMaterial: (id, patch) =>
        set((s) => ({ materials: s.materials.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),

      nextChallanNo: (plant) => challanNumber(plant, get().challanCounter[plant] + 1, new Date()),
      nextPassNo: () => {
        const n = get().passCounter;
        set({ passCounter: n + 1 });
        return passNumber(n, new Date());
      },

      addTrip: (input) => {
        const s = get();
        const n = s.challanCounter[input.plantId] + 1;
        const now = new Date();
        const trip: Trip = {
          ...input,
          id: uid("t"),
          challanNo: challanNumber(input.plantId, n, now),
          createdAt: now.toISOString(),
          status: "open",
          edits: [],
          printCount: 1,
          pendingSync: s.ui.offline,
        };
        set({
          trips: [...s.trips, trip],
          challanCounter: { ...s.challanCounter, [input.plantId]: n },
          vehicles: s.vehicles.map((v) =>
            v.id === input.vehicleId ? { ...v, lastUsedAt: trip.createdAt } : v,
          ),
        });
        return trip;
      },

      editTrip: (id, patch, edit) =>
        set((s) => ({
          trips: s.trips.map((t) =>
            t.id === id
              ? {
                  ...t,
                  ...patch,
                  edits: [...t.edits, { ...edit, at: new Date().toISOString(), by: s.ui.role }],
                  pendingSync: s.ui.offline || t.pendingSync,
                }
              : t,
          ),
        })),

      deleteTrip: (id, reason) =>
        set((s) => ({
          trips: s.trips.map((t) =>
            t.id === id ? { ...t, deletedAt: new Date().toISOString(), deleteReason: reason } : t,
          ),
        })),

      restoreTrip: (id) =>
        set((s) => ({
          trips: s.trips.map((t) =>
            t.id === id ? { ...t, deletedAt: undefined, deleteReason: undefined } : t,
          ),
        })),

      markPrinted: (id) =>
        set((s) => ({
          trips: s.trips.map((t) => (t.id === id ? { ...t, printCount: t.printCount + 1 } : t)),
        })),

      setTripStatus: (id, status) =>
        set((s) => ({ trips: s.trips.map((t) => (t.id === id ? { ...t, status } : t)) })),

      addPayment: (p) =>
        set((s) => ({ payments: [...s.payments, { ...p, id: uid("pay"), date: new Date().toISOString() }] })),

      addExpense: (e) =>
        set((s) => ({ expenses: [...s.expenses, { ...e, id: uid("e"), date: new Date().toISOString() }] })),

      addRoyaltyPurchase: (p) =>
        set((s) => ({
          royaltyPurchases: [...s.royaltyPurchases, { ...p, id: uid("rp"), date: new Date().toISOString() }],
        })),

      addPartyPass: (p) =>
        set((s) => ({
          partyPasses: [...s.partyPasses, { ...p, id: uid("pp"), issuedAt: new Date().toISOString() }],
        })),

      addStockEntry: (e) =>
        set((s) => ({
          stockEntries: [...s.stockEntries, { ...e, id: uid("se"), date: new Date().toISOString() }],
        })),

      startWeighing: (w) => {
        const item: Weighing = { ...w, id: uid("w"), tareAt: new Date().toISOString() };
        set((s) => ({ weighings: [...s.weighings, item] }));
        return item;
      },
      finishWeighing: (id, grossKg, manual) =>
        set((s) => ({
          weighings: s.weighings.map((w) =>
            w.id === id
              ? { ...w, grossKg, grossAt: new Date().toISOString(), manual: w.manual || manual }
              : w,
          ),
        })),
      cancelWeighing: (id) => set((s) => ({ weighings: s.weighings.filter((w) => w.id !== id) })),
      linkWeighing: (id, tripId) =>
        set((s) => ({ weighings: s.weighings.map((w) => (w.id === id ? { ...w, tripId } : w)) })),
    }),
    {
      name: STORE_KEY,
      version: 3,
      // v1 had no weighbridge or stock data, v2 had real-looking phone numbers and invalid
      // GSTINs: start a fresh demo
      migrate: () => ({}) as AppState,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => {
        const { ready: _r, ...rest } = s;
        return { ...rest, ui: { ...rest.ui, syncing: false } };
      },
    },
  ),
);

export const DAY = DAY_MS;
