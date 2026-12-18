import type { LocalDatabase } from "@crusherdesk/local-db";
import { addDays, businessDateIST } from "@crusherdesk/shared";
import { readLocalRow } from "@crusherdesk/sync";
import { type Receipt, receiptOf } from "./trip.ts";

type Line = { ratePaise?: number | null };
/** Historical slips use their own rate snapshot. Never apply today's price retroactively. */
export function saleValue(total: unknown, items: readonly Line[] = []) {
  if (typeof total !== "number" || !Number.isSafeInteger(total)) return null;
  return total !== 0 || items.some((i) => (i.ratePaise ?? 0) > 0) ? total : null;
}
export function entryValue(row: { totalPaise?: unknown }, receipt: Receipt | null) {
  return saleValue(row.totalPaise ?? receipt?.slip.totalPaise, receipt?.slip.items);
}
/** Only the most recent applicable rate in each customer/site scope is current. */
export function hasPricing(db: LocalDatabase, plants: string[], date: string, customer?: string) {
  return plants.some((id) => {
    const materials = db.all<{ id: string; price: number | null }>(
      "SELECT id,default_rate_paise AS price FROM materials WHERE deleted_at IS NULL AND active=1 AND (plant_id IS NULL OR plant_id=?)",
      id,
    );
    const active = db.all<{
      material: string;
      party: string | null;
      site: string | null;
      price: number | null;
    }>(
      `SELECT material_id AS material,party_id AS party,site_id AS site,rate_paise AS price
 FROM rates WHERE deleted_at IS NULL AND (plant_id IS NULL OR plant_id=?) AND effective_from<=?
 AND (? IS NULL OR party_id IS NULL OR party_id=?)
 ORDER BY effective_from DESC,plant_id IS NULL,id`,
      id,
      date,
      customer ?? null,
      customer ?? null,
    );
    const scopes = new Map<string, number>();
    for (const row of active) {
      const key = JSON.stringify([row.material, row.party, row.site]);
      if (!scopes.has(key) && row.price != null) scopes.set(key, row.price);
    }
    return materials.some((m) => {
      const specific = customer ? scopes.get(JSON.stringify([m.id, customer, null])) : undefined;
      const general = scopes.get(JSON.stringify([m.id, null, null]));
      if ((specific ?? general ?? m.price ?? 0) > 0) return true;
      return active.some(
        (r) =>
          r.material === m.id &&
          r.party !== null &&
          (!customer || !!r.site) &&
          (scopes.get(JSON.stringify([m.id, r.party, r.site])) ?? 0) > 0,
      );
    });
  });
}
export function showFinancialCards(
  hidden: boolean,
  configured: boolean,
  today: ReturnType<typeof activity>,
  sales: number | undefined,
) {
  if (hidden) return false;
  if (sales) return true;
  return today.trips.size > 0 ? [...today.trips.values()].some((g) => g.value !== null) : configured;
}
export type Dispatch = {
  id: string;
  date: string;
  party: string;
  name: string;
  material: string;
  unit: string;
  qty: number;
  rate: number | null;
  total: number | null;
  ref: string;
  vehicle?: string | null;
};
export function dispatches(db: LocalDatabase, plants: string[], from: string, to: string, party?: string) {
  if (!plants.length || from > to) return [];
  const marks = plants.map(() => "?").join(",");
  const rows = db.all<Dispatch>(
    `SELECT t.id,t.business_date AS date,t.party_id AS party,t.party_name AS name,t.vehicle_reg AS vehicle,
 i.material_name AS material,i.unit,i.qty_milli AS qty,i.rate_paise AS rate,t.total_paise AS total,t.challan_no AS ref
 FROM trips t JOIN trip_items i ON i.trip_id=t.id AND i.deleted_at IS NULL
 WHERE t.plant_id IN (${marks}) AND t.business_date BETWEEN ? AND ? AND t.deleted_at IS NULL
 AND t.status NOT IN ('cancelled','rejected') AND (? IS NULL OR t.party_id=?)
 AND NOT EXISTS(SELECT 1 FROM outbox o WHERE o.entity='trips' AND o.entity_id=t.id)
 ORDER BY t.business_date DESC,t.device_at DESC`,
    ...plants,
    from,
    to,
    party ?? null,
    party ?? null,
  );
  // Pending trips only have an optimistic row and a local slip. Edits replace their canonical row.
  for (const { id } of db.all<{ id: string }>(
    "SELECT DISTINCT entity_id AS id FROM outbox WHERE entity='trips'",
  )) {
    const r = readLocalRow(db, "trips", id);
    if (
      !r ||
      !plants.includes(String(r.plantId)) ||
      typeof r.businessDate !== "string" ||
      r.businessDate < from ||
      r.businessDate > to ||
      (party && r.partyId !== party)
    )
      continue;
    const slip = receiptOf(db, id)?.slip;
    if (!slip) continue;
    for (const item of slip.items)
      rows.push({
        id,
        date: r.businessDate,
        party: String(r.partyId),
        name: slip.partyName,
        vehicle: slip.vehicleReg,
        material: item.materialName,
        unit: item.unit,
        qty: item.qtyMilli,
        rate: item.ratePaise ?? null,
        total: slip.totalPaise ?? null,
        ref: slip.challanNo ?? "",
      });
  }
  return rows;
}
export function activity(rows: Dispatch[], today = businessDateIST(new Date())) {
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i - 6), count: 0, sales: 0 }));
  const trips = new Map<string, { value: number | null; rows: Dispatch[] }>();
  const materials = new Map<
    string,
    { name: string; unit: string; qty: number; parties: Set<string>; trips: Set<string> }
  >();
  const customers = new Map<string, Set<string>>();
  const customerQty = new Map<string, Map<string, number>>();
  for (const line of rows) {
    const group = trips.get(line.id) ?? { value: null, rows: [] };
    if (group.value === null) group.value = saleValue(line.total, [{ ratePaise: line.rate }]);
    group.rows.push(line);
    trips.set(line.id, group);
    const key = JSON.stringify([line.material, line.unit]);
    const m = materials.get(key) ?? {
      name: line.material,
      unit: line.unit,
      qty: 0,
      parties: new Set<string>(),
      trips: new Set<string>(),
    };
    m.qty += line.qty;
    m.parties.add(line.party);
    m.trips.add(line.id);
    materials.set(key, m);
    const visits = customers.get(line.party) ?? new Set<string>();
    visits.add(line.id);
    customers.set(line.party, visits);
    const units = customerQty.get(line.party) ?? new Map<string, number>();
    units.set(line.unit, (units.get(line.unit) ?? 0) + line.qty);
    customerQty.set(line.party, units);
  }
  for (const group of trips.values()) {
    const day = days.find((d) => d.date === group.rows[0]?.date);
    if (day) {
      day.count++;
      day.sales += group.value ?? 0;
    }
  }
  return { days, trips, customers, customerQty, materials: [...materials.values()] };
}
export function phoneNumber(raw: string) {
  const digits = raw.replace(/[\s()-]/g, "");
  return /^(?:\+?91|0)?\d{10}$/.test(digits) ? `+91${digits.slice(-10)}` : null;
}
