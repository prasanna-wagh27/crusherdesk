import {
  type FuelAlert,
  type FuelFigures,
  type FuelFill,
  type FuelKind,
  fuelAlerts,
  fuelFiguresOf,
} from "@crusherdesk/shared";
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import * as schema from "./schema/index.ts";

// Diesel log reads shared by the API (report, dashboard, Needs Attention) and the worker (PDF), so a
// report total, the dashboard and the PDF are the same numbers (Fuel & Boulder spec v1.5 §4.3, §6).

const num = (v: unknown) => Number(v ?? 0);

export interface FuelScope {
  accountId: string;
  plantIds: string[];
  /** Entries up to this business date are read (a report needs the readings before its range too). */
  to?: string | undefined;
}

/** Live (not cancelled, not deleted) diesel entries of the plants, as the figures see them. */
export async function loadFuelFills(tx: Tx, s: FuelScope): Promise<(FuelFill & { plantId: string })[]> {
  const e = schema.fuelEntries;
  const rows = await tx
    .select()
    .from(e)
    .where(
      and(
        eq(e.accountId, s.accountId),
        inArray(e.plantId, s.plantIds),
        isNull(e.deletedAt),
        ne(e.status, "cancelled"),
        s.to ? lte(e.businessDate, s.to) : undefined,
      ),
    )
    .orderBy(asc(e.businessDate), asc(e.deviceAt), asc(e.id));
  return rows.map((r) => ({
    id: r.id,
    plantId: r.plantId,
    targetId: (r.vehicleId ?? r.machineryId)!,
    kind: (r.vehicleId ? "truck" : "machine") as FuelKind,
    businessDate: r.businessDate,
    deviceAtMs: r.deviceAt ? r.deviceAt.getTime() : null,
    litresMilli: r.litresMilli,
    amountPaise: r.amountPaise,
    reading: r.vehicleId ? r.odometerKm : r.hourMeterTenth,
    meterChanged: r.meterChanged,
  }));
}

/** Fills of one truck or machine at a time (the unit every figure is computed on). */
export const fillsByTarget = <T extends FuelFill>(fills: readonly T[]): Map<string, T[]> =>
  Map.groupBy(fills, (f) => f.targetId);

/**
 * Total litres of live diesel entries (spec §6 dashboard): one query, used by the dashboard tile and
 * by the report's totals row, so they cannot differ.
 */
export async function fuelLitresTotal(tx: Tx, s: FuelScope & { from?: string | undefined }) {
  const e = schema.fuelEntries;
  const [row] = await tx
    .select({ litres: sql<string>`coalesce(sum(${e.litresMilli}), 0)` })
    .from(e)
    .where(
      and(
        eq(e.accountId, s.accountId),
        inArray(e.plantId, s.plantIds),
        isNull(e.deletedAt),
        ne(e.status, "cancelled"),
        s.from ? gte(e.businessDate, s.from) : undefined,
        s.to ? lte(e.businessDate, s.to) : undefined,
      ),
    );
  return num(row?.litres);
}

export interface FuelReportRow extends FuelFigures {
  /** Plate (trucks) or machine name. */
  name: string;
  category: string | null;
}

/** Active (not cancelled, not deleted) dispatch trips plus boulder trips of each truck in the dates. */
async function tripCounts(tx: Tx, s: FuelScope & { from: string; to: string }, vehicleIds: string[]) {
  const counts = new Map<string, number>();
  if (vehicleIds.length === 0) return counts;
  const t = schema.trips;
  const dispatch = await tx
    .select({ id: t.vehicleId, n: sql<string>`count(*)` })
    .from(t)
    .where(
      and(
        eq(t.accountId, s.accountId),
        inArray(t.plantId, s.plantIds),
        inArray(t.vehicleId, vehicleIds),
        isNull(t.deletedAt),
        ne(t.status, "cancelled"),
        gte(t.businessDate, s.from),
        lte(t.businessDate, s.to),
      ),
    )
    .groupBy(t.vehicleId);
  const b = schema.boulderEntries;
  const boulder = await tx
    .select({ id: b.vehicleId, n: sql<string>`count(*)` })
    .from(b)
    .where(
      and(
        eq(b.accountId, s.accountId),
        inArray(b.plantId, s.plantIds),
        inArray(b.vehicleId, vehicleIds),
        isNull(b.deletedAt),
        ne(b.status, "cancelled"),
        gte(b.businessDate, s.from),
        lte(b.businessDate, s.to),
      ),
    )
    .groupBy(b.vehicleId);
  for (const r of [...dispatch, ...boulder]) if (r.id) counts.set(r.id, (counts.get(r.id) ?? 0) + num(r.n));
  return counts;
}

/**
 * Diesel Report (spec §6): per truck and machine for [from, to] its litres, amount, km or hours,
 * km/L, L/hr, L/trip and cost per trip, trucks first, by plate or name. Targets with no entry in
 * the dates are left out.
 */
export async function fuelReport(tx: Tx, s: FuelScope & { from: string; to: string }) {
  const fills = await loadFuelFills(tx, s);
  const byTarget = fillsByTarget(fills);
  const inRange = new Set(
    fills.filter((f) => f.businessDate >= s.from && f.businessDate <= s.to).map((f) => f.targetId),
  );
  const vehicleIds = [...inRange].filter((id) => byTarget.get(id)![0]!.kind === "truck");
  const machineIds = [...inRange].filter((id) => byTarget.get(id)![0]!.kind === "machine");
  const trips = await tripCounts(tx, s, vehicleIds);
  const names = new Map<string, { name: string; category: string | null }>();
  if (vehicleIds.length) {
    const v = schema.vehicles;
    for (const r of await tx
      .select({ id: v.id, regNo: v.regNo })
      .from(v)
      .where(and(eq(v.accountId, s.accountId), inArray(v.id, vehicleIds))))
      names.set(r.id, { name: r.regNo, category: null });
  }
  if (machineIds.length) {
    const m = schema.machinery;
    for (const r of await tx
      .select({ id: m.id, name: m.name, category: m.category })
      .from(m)
      .where(and(eq(m.accountId, s.accountId), inArray(m.id, machineIds))))
      names.set(r.id, { name: r.name, category: r.category });
  }
  const rows: FuelReportRow[] = [...inRange].map((id) => {
    const list = byTarget.get(id)!;
    return {
      ...fuelFiguresOf(list, { from: s.from, to: s.to }, trips.get(id) ?? 0),
      ...(names.get(id) ?? { name: id, category: null }),
    };
  });
  rows.sort(
    (a, b) =>
      Number(a.kind === "machine") - Number(b.kind === "machine") ||
      a.name.localeCompare(b.name) ||
      (a.targetId < b.targetId ? -1 : 1),
  );
  return {
    rows,
    litresMilli: rows.reduce((n, r) => n + r.litresMilli, 0),
    amountPaise: rows.reduce((n, r) => n + r.amountPaise, 0),
  };
}

/**
 * Needs Attention alerts (spec §6) of every truck and machine in the plants, over their whole
 * history in (business_date, device_at, id) order. The caller picks the ones to show.
 */
export async function fuelAttention(tx: Tx, s: FuelScope): Promise<(FuelAlert & { plantId: string })[]> {
  const fills = await loadFuelFills(tx, s);
  const plantOf = new Map(fills.map((f) => [f.id, f.plantId]));
  return [...fillsByTarget(fills).values()]
    .flatMap((list) => fuelAlerts(list))
    .map((a) => ({ ...a, plantId: plantOf.get(a.entryId)! }));
}
