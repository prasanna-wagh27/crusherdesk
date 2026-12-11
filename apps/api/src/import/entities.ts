import { schema, type Tx } from "@crusherdesk/db";
import {
  CreditPolicy,
  normalizeReg,
  PARTY_TYPES,
  RATE_TYPES,
  UNIT_CODES,
  VEHICLE_OWNERS,
} from "@crusherdesk/shared";

const BOULDER_BILLING = ["per_ton", "per_trip"] as const;
const MACHINERY_CATEGORIES = ["excavator", "loader", "dg_set", "other"] as const;

import { and, eq, isNull } from "drizzle-orm";
import type { Member } from "../member.ts";
import { bool, CellError, date, integer, milli, oneOf, paise, phone, scaled, text } from "./parse.ts";
import type { Cell } from "./xlsx-read.ts";

// What each importable sheet means: required columns, how each cell is read, how a row refers to
// existing masters, and which rows already exist (docs/spec/calc-posting.md §20; QA 49).

export const IMPORT_ENTITIES = [
  "customers",
  "suppliers",
  "sites",
  "materials",
  "vehicles",
  "rates",
  "boulder_rates",
  "machinery",
  "opening_dues",
] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

export const MAX_IMPORT_ROWS = 5000;

export interface RowError {
  row: number;
  column: string;
  code: string;
}

/** A validated row: plain JSON, ready to be applied. Keys differ per entity. */
export type ImportRow = Record<string, string | number | boolean | null>;

interface Refs {
  /** lower-case name → live customers (ambiguity is an error) */
  customers: Map<string, string[]>;
  suppliers: Map<string, string[]>;
  materials: Map<string, string[]>;
  sites: Map<string, string[]>; // `${partyId}|${lower name}`
  siteKeys: Set<string>;
  plants: Map<string, string>; // plant code → id, the member's own plants
  /** natural keys already in the database */
  phones: Set<string>; // `${type}|${phone}`
  partyNames: Set<string>; // `${type}|${lower name}`
  regs: Set<string>;
  materialNames: Set<string>;
  /** `${plant id or ""}|${lower name}`: the key machinery is unique on */
  machineryKeys: Set<string>;
}

const lower = (s: string) => s.trim().toLowerCase();

async function loadRefs(tx: Tx, member: Member): Promise<Refs> {
  const acc = member.accountId;
  const parties = await tx
    .select({
      id: schema.parties.id,
      type: schema.parties.type,
      name: schema.parties.name,
      phone: schema.parties.phone,
    })
    .from(schema.parties)
    .where(and(eq(schema.parties.accountId, acc), isNull(schema.parties.deletedAt)));
  const materials = await tx
    .select({ id: schema.materials.id, nameMr: schema.materials.nameMr, nameEn: schema.materials.nameEn })
    .from(schema.materials)
    .where(and(eq(schema.materials.accountId, acc), isNull(schema.materials.deletedAt)));
  const sites = await tx
    .select({ id: schema.partySites.id, partyId: schema.partySites.partyId, name: schema.partySites.name })
    .from(schema.partySites)
    .where(and(eq(schema.partySites.accountId, acc), isNull(schema.partySites.deletedAt)));
  const vehicles = await tx
    .select({ regNo: schema.vehicles.regNo })
    .from(schema.vehicles)
    .where(and(eq(schema.vehicles.accountId, acc), isNull(schema.vehicles.deletedAt)));
  const machinery = await tx
    .select({ plantId: schema.machinery.plantId, name: schema.machinery.name })
    .from(schema.machinery)
    .where(and(eq(schema.machinery.accountId, acc), isNull(schema.machinery.deletedAt)));
  const plants = await tx
    .select({ id: schema.plants.id, code: schema.plants.code })
    .from(schema.plants)
    .where(and(eq(schema.plants.accountId, acc), isNull(schema.plants.deletedAt)));

  const add = (m: Map<string, string[]>, k: string, id: string) => m.set(k, [...(m.get(k) ?? []), id]);
  const refs: Refs = {
    customers: new Map(),
    suppliers: new Map(),
    materials: new Map(),
    sites: new Map(),
    siteKeys: new Set(),
    plants: new Map(
      plants.filter((p) => member.plantIds.includes(p.id)).map((p) => [p.code.toLowerCase(), p.id]),
    ),
    phones: new Set(),
    partyNames: new Set(),
    regs: new Set(vehicles.map((v) => v.regNo)),
    materialNames: new Set(),
    machineryKeys: new Set(machinery.map((m) => `${m.plantId ?? ""}|${lower(m.name)}`)),
  };
  for (const p of parties) {
    if (p.type === "customer") add(refs.customers, lower(p.name), p.id);
    if (p.type === "supplier") add(refs.suppliers, lower(p.name), p.id);
    refs.partyNames.add(`${p.type}|${lower(p.name)}`);
    if (p.phone) refs.phones.add(`${p.type}|${p.phone}`);
  }
  for (const m of materials) {
    add(refs.materials, lower(m.nameMr), m.id);
    refs.materialNames.add(lower(m.nameMr));
    if (m.nameEn) {
      add(refs.materials, lower(m.nameEn), m.id);
    }
  }
  for (const s of sites) {
    add(refs.sites, `${s.partyId}|${lower(s.name)}`, s.id);
    refs.siteKeys.add(`${s.partyId}|${lower(s.name)}`);
  }
  return refs;
}

/** Reads one row's cells; every problem becomes a {row, column, code} entry instead of an exception. */
class Reader {
  ok = true;
  private readonly cells: Record<string, Cell>;
  readonly rowNo: number;
  private readonly errors: RowError[];

  constructor(cells: Record<string, Cell>, rowNo: number, errors: RowError[]) {
    this.cells = cells;
    this.rowNo = rowNo;
    this.errors = errors;
  }

  err(column: string, code: string) {
    this.ok = false;
    this.errors.push({ row: this.rowNo, column, code });
  }

  get<T>(column: string, parse: (v: Cell) => T | null, required = false): T | null {
    const raw = this.cells[column] ?? null;
    if (raw === null) {
      if (required) this.err(column, "required");
      return null;
    }
    try {
      return parse(raw);
    } catch (e) {
      this.err(column, e instanceof CellError ? e.code : "invalid");
      return null;
    }
  }

  /** A column that names an existing master: exactly one match, else unknown/ambiguous. */
  ref(column: string, from: Map<string, string[]>, required = false): string | null {
    const name = this.get(column, (v) => text(v, 200), required);
    if (name === null) return null;
    const found = from.get(lower(name)) ?? [];
    if (found.length === 1) return found[0]!;
    this.err(column, found.length === 0 ? "unknown_reference" : "ambiguous_reference");
    return null;
  }

  plant(column = "plant", refs: Refs): string | null {
    const code = this.get(column, (v) => text(v, 5));
    if (code === null) return null;
    const id = refs.plants.get(lower(code));
    if (!id) this.err(column, "unknown_plant");
    return id ?? null;
  }
}

type RowFn = (r: Reader, refs: Refs, seen: Set<string>) => ImportRow | null;

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

/** Marks a duplicate inside the file or against what exists, once per natural key. */
function dup(r: Reader, column: string, key: string, seen: Set<string>, existing: Set<string>) {
  if (existing.has(key)) r.err(column, "duplicate_existing");
  else if (seen.has(key)) r.err(column, "duplicate_in_file");
  seen.add(key);
}

function partySheet(supplier: boolean): { required: string[]; known: string[]; row: RowFn } {
  return {
    required: ["name"],
    known: [
      "name",
      ...(!supplier ? ["type"] : []),
      "phone",
      "gstin",
      "address",
      "state_code",
      "gst_enabled",
      "credit_limit",
      "credit_days",
      "credit_policy",
    ],
    row(r, refs, seen) {
      const name = r.get("name", (v) => text(v, 120), true);
      const type = supplier ? "supplier" : (r.get("type", (v) => oneOf(v, PARTY_TYPES)) ?? "customer");
      const ph = r.get("phone", phone);
      const gstin = r.get("gstin", (v) => {
        const g = text(v, 15)!.toUpperCase();
        return GSTIN.test(g)
          ? g
          : (() => {
              throw new CellError("bad_gstin");
            })();
      });
      const state = r.get("state_code", (v) => {
        const s = String(typeof v === "number" ? Math.trunc(v) : v).padStart(2, "0");
        return /^\d{2}$/.test(s)
          ? s
          : (() => {
              throw new CellError("bad_state_code");
            })();
      });
      const row: ImportRow = {
        type,
        name,
        phone: ph,
        gstin,
        address: r.get("address", (v) => text(v, 300)),
        state_code: state ?? (gstin ? gstin.slice(0, 2) : null),
        gst_enabled: r.get("gst_enabled", bool),
        credit_limit_paise: r.get("credit_limit", (v) => paise(v, { min: 0 })),
        credit_days: r.get("credit_days", (v) => integer(v, 0, 365)),
        credit_policy: r.get("credit_policy", (v) => oneOf(v, CreditPolicy.options)),
      };
      if (name) {
        // a phone is the natural key (parties_phone); without one the name is
        if (ph) dup(r, "phone", `${type}|${ph}`, seen, refs.phones);
        else dup(r, "name", `${type}|${lower(name)}`, seen, refs.partyNames);
      }
      return r.ok ? row : null;
    },
  };
}

const SHEETS: Record<ImportEntity, { required: string[]; known: string[]; row: RowFn }> = {
  customers: partySheet(false),
  suppliers: partySheet(true),
  sites: {
    required: ["customer", "site_name"],
    known: ["customer", "site_name", "contact_name", "contact_phone", "distance_km"],
    row(r, refs, seen) {
      const party = r.ref("customer", refs.customers, true);
      const name = r.get("site_name", (v) => text(v, 120), true);
      const row: ImportRow = {
        party_id: party,
        name,
        contact_name: r.get("contact_name", (v) => text(v, 120)),
        contact_phone: r.get("contact_phone", phone),
        distance_km_x10: r.get("distance_km", (v) => scaled(v, 1, { min: 0, max: 100_000 })),
      };
      if (party && name) {
        const key = `${party}|${lower(name)}`;
        dup(r, "site_name", key, seen, refs.siteKeys);
      }
      return r.ok ? row : null;
    },
  },
  materials: {
    required: ["name_mr", "tons_per_brass", "default_rate"],
    known: [
      "name_mr",
      "name_en",
      "sell_unit",
      "tons_per_brass",
      "default_rate",
      "hsn",
      "gst_percent",
      "royalty_rate",
      "yield_percent",
      "opening_stock",
      "low_stock",
      "plant",
    ],
    row(r, refs, seen) {
      const name = r.get("name_mr", (v) => text(v, 120), true);
      const row: ImportRow = {
        name_mr: name,
        name_en: r.get("name_en", (v) => text(v, 120)),
        sell_unit: r.get("sell_unit", (v) => oneOf(v, UNIT_CODES)),
        tons_per_brass_milli: r.get("tons_per_brass", (v) => milli(v, { min: 1, max: 100_000 }), true),
        default_rate_paise: r.get("default_rate", (v) => paise(v, { min: 0 }), true),
        hsn: r.get("hsn", (v) => {
          const h = String(typeof v === "number" ? Math.trunc(v) : v).trim();
          return /^\d{4,8}$/.test(h)
            ? h
            : (() => {
                throw new CellError("bad_hsn");
              })();
        }),
        gst_bp: r.get("gst_percent", (v) => scaled(v, 2, { min: 0, max: 2800 })),
        royalty_rate_paise: r.get("royalty_rate", (v) => paise(v, { min: 0 })),
        yield_bp: r.get("yield_percent", (v) => scaled(v, 2, { min: 1, max: 10_000 })),
        opening_stock_milli: r.get("opening_stock", (v) => milli(v, { min: 0 })),
        low_stock_milli: r.get("low_stock", (v) => milli(v, { min: 0 })),
        plant_id: r.plant("plant", refs),
      };
      if (name) dup(r, "name_mr", lower(name), seen, refs.materialNames);
      return r.ok ? row : null;
    },
  },
  vehicles: {
    required: ["reg_no"],
    known: [
      "reg_no",
      "owner_type",
      "capacity_brass",
      "capacity_ton",
      "tare_kg",
      "puc_until",
      "tax_until",
      "insurance_until",
      "fitness_until",
      "gps_until",
    ],
    row(r, refs, seen) {
      const reg = r.get(
        "reg_no",
        (v) => {
          const n = normalizeReg(text(v, 20)!);
          return n.length >= 6
            ? n
            : (() => {
                throw new CellError("bad_reg_no");
              })();
        },
        true,
      );
      const row: ImportRow = {
        reg_no: reg,
        owner_type: r.get("owner_type", (v) => oneOf(v, VEHICLE_OWNERS)) ?? "hired",
        capacity_brass_milli: r.get("capacity_brass", (v) => milli(v, { min: 1 })),
        capacity_ton_milli: r.get("capacity_ton", (v) => milli(v, { min: 1 })),
        tare_kg: r.get("tare_kg", (v) => integer(v, 1, 100_000)),
        puc_until: r.get("puc_until", date),
        tax_until: r.get("tax_until", date),
        insurance_until: r.get("insurance_until", date),
        fitness_until: r.get("fitness_until", date),
        gps_until: r.get("gps_until", date),
      };
      if (reg) dup(r, "reg_no", reg, seen, refs.regs);
      return r.ok ? row : null;
    },
  },
  rates: {
    required: ["material", "rate", "effective_from"],
    known: ["material", "customer", "site", "rate", "type", "freight_rate", "effective_from", "plant"],
    row(r, refs) {
      const material = r.ref("material", refs.materials, true);
      const party = r.ref("customer", refs.customers);
      // a site belongs to a customer: look it up under that customer
      let site: string | null = null;
      const siteName = r.get("site", (v) => text(v, 120));
      if (siteName !== null) {
        if (!party) r.err("site", "customer_required");
        else {
          const found = refs.sites.get(`${party}|${lower(siteName)}`) ?? [];
          if (found.length === 1) site = found[0]!;
          else r.err("site", found.length === 0 ? "unknown_reference" : "ambiguous_reference");
        }
      }
      const row: ImportRow = {
        material_id: material,
        party_id: party,
        site_id: site,
        type: r.get("type", (v) => oneOf(v, RATE_TYPES)),
        rate_paise: r.get("rate", (v) => paise(v, { min: 0 }), true),
        freight_rate_paise: r.get("freight_rate", (v) => paise(v, { min: 0 })),
        effective_from: r.get("effective_from", date, true),
        plant_id: r.plant("plant", refs),
      };
      return r.ok ? row : null;
    },
  },
  boulder_rates: {
    required: ["supplier", "billing", "rate", "effective_from"],
    known: ["supplier", "billing", "rate", "transport", "effective_from", "plant"],
    row(r, refs, seen) {
      const supplier = r.ref("supplier", refs.suppliers, true);
      const billing = r.get("billing", (v) => oneOf(v, BOULDER_BILLING), true);
      const effectiveFrom = r.get("effective_from", date, true);
      const plant = r.plant("plant", refs);
      const row: ImportRow = {
        supplier_id: supplier,
        billing,
        rate_paise: r.get("rate", (v) => paise(v, { min: 0 }), true),
        transport_paise: r.get("transport", (v) => paise(v, { min: 0 })) ?? 0,
        effective_from: effectiveFrom,
        plant_id: plant,
      };
      // the same key the database holds unique: one rate per supplier, plant, billing and date
      if (supplier && billing && effectiveFrom)
        dup(r, "effective_from", `${supplier}|${plant ?? ""}|${billing}|${effectiveFrom}`, seen, new Set());
      return r.ok ? row : null;
    },
  },
  machinery: {
    required: ["name", "category"],
    known: ["name", "category", "plant"],
    row(r, refs, seen) {
      const name = r.get("name", (v) => text(v, 80), true);
      const plant = r.plant("plant", refs); // blank = usable on every plant
      const row: ImportRow = {
        name,
        category: r.get("category", (v) => oneOf(v, MACHINERY_CATEGORIES), true),
        plant_id: plant,
      };
      // the key the database holds unique: one machine name per plant (or among the all-plants ones)
      if (name) dup(r, "name", `${plant ?? ""}|${lower(name)}`, seen, refs.machineryKeys);
      return r.ok ? row : null;
    },
  },
  opening_dues: {
    required: ["customer", "due_date", "amount"],
    known: ["customer", "due_date", "amount", "note", "plant"],
    row(r, refs) {
      const row: ImportRow = {
        party_id: r.ref("customer", refs.customers, true),
        due_date: r.get("due_date", date, true),
        amount_paise: r.get(
          "amount",
          (v) => {
            const p = paise(v);
            return p === 0
              ? (() => {
                  throw new CellError("zero_amount");
                })()
              : p;
          },
          true,
        ),
        note: r.get("note", (v) => text(v, 300)),
        plant_id: r.plant("plant", refs),
      };
      return r.ok ? row : null;
    },
  },
};

export interface DryRun {
  totalRows: number;
  rows: ImportRow[];
  errors: RowError[];
}

/** Header names are matched case-blind with spaces and dashes as underscores ("Site Name" = site_name). */
const headerKey = (v: Cell) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

/**
 * Validates the whole sheet: the first row names the columns, every later non-empty row is one
 * record. Returns the normalized rows (only meaningful when `errors` is empty) and every problem
 * found, so the user can fix the file once.
 */
export async function validateSheet(
  tx: Tx,
  member: Member,
  entity: ImportEntity,
  sheet: Cell[][],
): Promise<DryRun> {
  const spec = SHEETS[entity];
  const headers = (sheet[0] ?? []).map(headerKey);
  const errors: RowError[] = [];
  for (const col of spec.required)
    if (!headers.includes(col)) errors.push({ row: 1, column: col, code: "missing_column" });
  for (const h of headers)
    if (h && !spec.known.includes(h)) errors.push({ row: 1, column: h, code: "unknown_column" });
  const body = sheet
    .slice(1)
    .map((cells, i) => ({ cells, rowNo: i + 2 }))
    .filter((r) => r.cells.some((c) => c !== null));
  if (body.length === 0 && errors.length === 0) errors.push({ row: 1, column: "", code: "no_rows" });
  if (body.length > MAX_IMPORT_ROWS) errors.push({ row: 1, column: "", code: "too_many_rows" });
  if (errors.length > 0) return { totalRows: body.length, rows: [], errors };

  const refs = await loadRefs(tx, member);
  const seen = new Set<string>();
  const rows: ImportRow[] = [];
  for (const { cells, rowNo } of body) {
    const byName: Record<string, Cell> = {};
    headers.forEach((h, i) => {
      if (h) byName[h] = cells[i] ?? null;
    });
    const row = spec.row(new Reader(byName, rowNo, errors), refs, seen);
    if (row) rows.push(row);
  }
  return { totalRows: body.length, rows: errors.length === 0 ? rows : [], errors };
}
