import type { LocalDatabase } from "@crusherdesk/local-db";
import { DEFAULT_TONS_PER_BRASS_MILLI } from "@crusherdesk/shared";
import type { Plant } from "./trip.ts";
import { type Hint, type Material, type Party, receiptOf, type Vehicle } from "./trip.ts";

export function installCabinTables(db: LocalDatabase) {
  db.run(
    "CREATE TABLE IF NOT EXISTS cabin_receipts (id TEXT PRIMARY KEY, plant_id TEXT NOT NULL, saved_at TEXT NOT NULL, data TEXT NOT NULL)",
  );
  db.run("CREATE TABLE IF NOT EXISTS cabin_cases (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  const caseColumns = db.all<{ name: string }>("PRAGMA table_info(cabin_cases)").map((column) => column.name);
  if (!caseColumns.includes("attempts"))
    db.run("ALTER TABLE cabin_cases ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0");
  if (!caseColumns.includes("next_attempt"))
    db.run("ALTER TABLE cabin_cases ADD COLUMN next_attempt INTEGER NOT NULL DEFAULT 0");
  db.run(`CREATE TABLE IF NOT EXISTS cabin_media (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, kind TEXT NOT NULL, attachment TEXT,
    state TEXT NOT NULL, trace_id TEXT NOT NULL, result_id TEXT, next_attempt INTEGER NOT NULL DEFAULT 0)`);
  if (!db.all<{ name: string }>("PRAGMA table_info(cabin_media)").some((column) => column.name === "fields"))
    db.run("ALTER TABLE cabin_media ADD COLUMN fields TEXT");
  return db;
}

export function catalog(db: LocalDatabase, plant: Plant, language: string) {
  const vehicles =
    db.all<Vehicle>(`SELECT id, reg_no AS reg, tare_kg AS tare, capacity_brass_milli AS capacity FROM vehicles
    WHERE deleted_at IS NULL ORDER BY reg_no`);
  const parties =
    db.all<Party>(`SELECT id, name, phone, address, gst_enabled AS gst, state_code AS state, credit_state AS credit FROM parties
    WHERE deleted_at IS NULL AND type = 'customer' AND active = 1 ORDER BY name`);
  const materials = db.all<Material>(
    `SELECT id, CASE WHEN ? = 'en' THEN coalesce(name_en, name_mr) ELSE name_mr END AS name,
    sell_unit AS unit, coalesce(tons_per_brass_milli, ${DEFAULT_TONS_PER_BRASS_MILLI}) AS factor, default_rate_paise AS rate, gst_bp AS gst, royalty_rate_paise AS royalty
    FROM materials WHERE deleted_at IS NULL AND active = 1 AND (plant_id IS NULL OR plant_id = ?) ORDER BY name`,
    language,
    plant.id,
  );
  const recent: (Hint & { time: string })[] = db.all(
    `SELECT t.vehicle_reg AS reg, t.vehicle_id AS vehicleId,
    t.party_id AS partyId, t.party_name AS partyName, t.site_id AS siteId, t.site_name AS siteName,
    (SELECT i.material_id FROM trip_items i WHERE i.trip_id = t.id AND i.deleted_at IS NULL ORDER BY i.created_at, i.id LIMIT 1) AS materialId,
    t.device_at AS time FROM trips t WHERE t.plant_id = ? AND t.deleted_at IS NULL AND t.status NOT IN ('cancelled','rejected')
    ORDER BY t.device_at DESC LIMIT 300`,
    plant.id,
  );
  for (const row of db.all<{ id: string }>(
    "SELECT id FROM cabin_receipts WHERE plant_id = ? ORDER BY saved_at DESC LIMIT 300",
    plant.id,
  )) {
    const r = receiptOf(db, row.id);
    if (!r || r.plantId !== plant.id) continue;
    const payload = r.payload;
    const material = (payload.items as { material_id: string }[])[0]?.material_id ?? "";
    recent.push({
      reg: r.slip.vehicleReg,
      vehicleId: typeof payload.vehicle_id === "string" ? payload.vehicle_id : null,
      partyId: String(payload.party_id),
      partyName: r.slip.partyName,
      siteId: typeof payload.site_id === "string" ? payload.site_id : null,
      siteName: r.slip.siteName ?? null,
      materialId: material,
      time: r.slip.deviceAt,
    });
  }
  recent.sort((a, b) => b.time.localeCompare(a.time));
  const hints = [...new Map([...recent].reverse().map((r) => [r.reg, r])).values()].reverse().slice(0, 8);
  return {
    vehicles,
    transporters: db.all<{ id: string; name: string }>(
      "SELECT id, name FROM parties WHERE deleted_at IS NULL AND active = 1 AND type = 'transporter' ORDER BY name",
    ),
    parties,
    materials,
    hints,
    recent,
    passes: [
      ...db.all<{ id: string; no: string }>(
        "SELECT id, pass_no AS no FROM royalty_passes WHERE deleted_at IS NULL AND plant_id = ? ORDER BY created_at DESC",
        plant.id,
      ),
      ...db.all<{ id: string; no: string }>(
        `SELECT entity_id AS id, json_extract(payload, '$.pass_no') AS no
        FROM outbox WHERE entity = 'royalty_passes' AND json_extract(payload, '$.plant_id') = ?
        AND entity_id NOT IN (SELECT id FROM royalty_passes)`,
        plant.id,
      ),
    ],
    sites: db.all<{ id: string; name: string; partyId: string }>(
      "SELECT id, name, party_id AS partyId FROM party_sites WHERE deleted_at IS NULL AND active = 1 ORDER BY name",
    ),
  };
}

export function rates(db: LocalDatabase, plantId: string) {
  return db.all<Parameters<typeof import("./trip.ts").prepareTrip>[0]["rates"][number] & { version: number }>(
    `SELECT id, version, plant_id AS plantId,
    party_id AS partyId, site_id AS siteId, material_id AS materialId, type, rate_paise AS ratePaise, effective_from AS effectiveFrom
    FROM rates WHERE deleted_at IS NULL AND (plant_id IS NULL OR plant_id = ?) ORDER BY id`,
    plantId,
  );
}

export function cleanupReceipts(db: LocalDatabase) {
  db.run(`DELETE FROM cabin_receipts WHERE id NOT IN (SELECT id FROM trips WHERE deleted_at IS NULL)
    AND id NOT IN (SELECT entity_id FROM outbox WHERE entity = 'trips')`);
}
