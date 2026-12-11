import { type ClientRow, type Entity, type LocalDatabase, syncedTables } from "@crusherdesk/local-db";
import { getTableColumns } from "drizzle-orm";

export const ownerEntities = {
  trip: "trips",
  slip: "trips",
  pass: "royalty_passes",
  boulder: "boulder_entries",
  fuel: "fuel_entries",
  payment: "payments",
  expense: "expenses",
  invoice: "invoices",
} as const satisfies Record<string, Entity>;

const references: Readonly<Record<string, Entity>> = {
  plant_id: "plants",
  party_id: "parties",
  owner_party_id: "parties",
  supplier_id: "parties",
  transporter_id: "parties",
  diverted_party_id: "parties",
  site_id: "party_sites",
  diverted_site_id: "party_sites",
  material_id: "materials",
  vehicle_id: "vehicles",
  royalty_pass_id: "royalty_passes",
  trip_id: "trips",
  boulder_entry_id: "boulder_entries",
  machinery_id: "machinery",
  diverted_trip_id: "trips",
  trip_item_id: "trip_items",
  invoice_id: "invoices",
  rate_id: "rates",
  series_id: "challan_series",
  photo_attachment_id: "attachments",
  signed_photo_id: "attachments",
  proof_attachment_id: "attachments",
  bill_attachment_id: "attachments",
  receipt_attachment_id: "attachments",
  pdf_attachment_id: "attachments",
};
const postingSources: Readonly<Record<string, Entity>> = {
  trip: "trips",
  sold: "trips",
  freight_payable: "trips",
  boulder: "boulder_entries",
  produced_est: "boulder_entries",
  fuel: "fuel_entries",
  payment: "payments",
  expense: "expenses",
  transfer: "cash_transfers",
  adjustment: "stock_adjustments",
};

interface Alias {
  entity: Entity;
  from: string;
  to: string;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase());

export function rewritePayload(row: ClientRow, alias: Alias): ClientRow {
  const view = { ...row };
  for (const key of Object.keys(view)) {
    const column = snake(key);
    const ownerType = row.owner_type ?? row.ownerType;
    const sourceType = row.source_type ?? row.sourceType;
    let target: Entity | undefined = references[column];
    if (column === "owner_id" && typeof ownerType === "string" && Object.hasOwn(ownerEntities, ownerType))
      target = ownerEntities[ownerType as keyof typeof ownerEntities];
    if (column === "source_id" && typeof sourceType === "string" && Object.hasOwn(postingSources, sourceType))
      target = postingSources[sourceType];
    if (target === alias.entity && view[key] === alias.from) view[key] = alias.to;
  }
  if (Array.isArray(row.items)) view.items = row.items.map((item) => rewritePayload(item, alias));
  if (row.freight && typeof row.freight === "object")
    view.freight = rewritePayload(row.freight as ClientRow, alias);
  return view;
}

export function canonicalId(db: LocalDatabase, entity: Entity, id: string) {
  let current = id;
  const seen = new Set<string>();
  while (!seen.has(current)) {
    seen.add(current);
    const alias = db.one<{ to_id: string }>(
      "SELECT to_id FROM entity_aliases WHERE entity = ? AND from_id = ?",
      entity,
      current,
    );
    if (!alias) return current;
    current = alias.to_id;
  }
  throw new Error("Sync alias cycle");
}

/** All callers run this in the same local transaction as processing the push reply. */
export function applyAlias(db: LocalDatabase, { entity, from, to }: Alias) {
  const target = canonicalId(db, entity, to);
  if (target === from) return;
  db.run("UPDATE entity_aliases SET to_id = ? WHERE entity = ? AND to_id = ?", target, entity, from);
  db.run(
    "INSERT INTO entity_aliases VALUES (?, ?, ?) ON CONFLICT(entity, from_id) DO UPDATE SET to_id=excluded.to_id",
    entity,
    from,
    target,
  );
  for (const [column, referenced] of Object.entries(references)) {
    if (referenced !== entity) continue;
    for (const candidate of Object.keys(syncedTables) as Entity[]) {
      if (Object.hasOwn(getTableColumns(syncedTables[candidate]), camel(column)))
        db.rewriteReference(candidate, column, from, target);
    }
  }
  for (const [kind, referenced] of Object.entries(ownerEntities)) {
    if (referenced !== entity) continue;
    db.run("UPDATE attachments SET owner_id = ? WHERE owner_id = ? AND owner_type = ?", target, from, kind);
    db.run("UPDATE photo_queue SET owner_id = ? WHERE owner_id = ? AND owner_type = ?", target, from, kind);
  }
  for (const [kind, referenced] of Object.entries(postingSources)) {
    if (referenced !== entity) continue;
    for (const table of ["party_postings", "cash_postings", "stock_postings"])
      db.run(`UPDATE ${table} SET source_id = ? WHERE source_id = ? AND source_type = ?`, target, from, kind);
  }
  db.delete(entity, from);
  for (const op of db.all<{
    sequence: number;
    entity: string;
    entity_id: string;
    payload: string;
    optimistic_row: string | null;
  }>("SELECT sequence, entity, entity_id, payload, optimistic_row FROM outbox")) {
    const id = op.entity === entity && op.entity_id === from ? target : op.entity_id;
    const alias = { entity, from, to: target };
    const row = op.optimistic_row ? rewritePayload(JSON.parse(op.optimistic_row), alias) : null;
    if (row && id !== op.entity_id) row.id = id;
    db.run(
      "UPDATE outbox SET entity_id = ?, payload = ?, optimistic_row = ? WHERE sequence = ?",
      id,
      JSON.stringify(rewritePayload(JSON.parse(op.payload), alias)),
      row ? JSON.stringify(row) : null,
      op.sequence,
    );
  }
}
