import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { big, std } from "./_common.ts";
import { partyType, rateType, unitCode, vehicleOwner } from "./enums.ts";

// Tech Doc §6: masters. Customers, suppliers and transporters are all parties.

export const materials = pgTable(
  "materials",
  {
    ...std(),
    plantId: uuid(), // null = all plants
    nameMr: text().notNull(),
    nameEn: text(),
    sellUnit: unitCode().notNull().default("brass"),
    tonsPerBrassMilli: integer().notNull(), // 4500 = 4.5 t per brass
    defaultRatePaise: big().notNull(),
    hsn: text().notNull().default("2517"),
    gstBp: integer().notNull().default(500),
    royaltyRatePaise: big(), // per brass: 60000 stone, 20000 M-Sand
    yieldBp: integer(),
    openingStockMilli: big().notNull().default(0),
    lowStockMilli: big(),
    active: boolean().notNull().default(true),
  },
  (t) => [index("materials_seq").on(t.accountId, t.serverSeq)],
);

export const parties = pgTable(
  "parties",
  {
    ...std(),
    type: partyType().notNull(),
    name: text().notNull(),
    phone: text(), // normalized E.164 (+91XXXXXXXXXX) before save
    gstin: text(),
    address: text(),
    stateCode: char({ length: 2 }),
    gstEnabled: boolean().notNull().default(false),
    creditLimitPaise: big(),
    creditDays: smallint(),
    creditPolicy: text().notNull().default("warn"), // off | warn | block
    creditState: text().notNull().default("ok"), // ok | warn | block; server-derived after every posting
    // Opening dues are dated rows in party_opening_dues (BRD v3.2 FR-A3), not one figure here.
    active: boolean().notNull().default(true),
  },
  (t) => [
    index("parties_type_name").on(t.accountId, t.type, t.name),
    uniqueIndex("parties_phone")
      .on(t.accountId, t.type, t.phone)
      .where(sql`phone is not null and deleted_at is null`),
    index("parties_seq").on(t.accountId, t.serverSeq),
  ],
);

/**
 * BRD v3.2 FR-A3: opening dues are one or more dated amounts per party, so ageing
 * is right from day one. Positive = the party owes us; negative = advance / we owe.
 * Posts to party_postings as source_type 'opening' on due_date.
 */
export const partyOpeningDues = pgTable(
  "party_opening_dues",
  {
    ...std(),
    partyId: uuid()
      .notNull()
      .references(() => parties.id),
    plantId: uuid(), // null = not tied to one plant
    dueDate: date({ mode: "string" }).notNull(),
    amountPaise: big().notNull(),
    note: text(),
  },
  (t) => [
    check("party_opening_dues_amount_chk", sql`amount_paise <> 0`),
    index("party_opening_dues_party").on(t.partyId),
    index("party_opening_dues_seq").on(t.accountId, t.serverSeq),
  ],
);

export const partySites = pgTable(
  "party_sites",
  {
    ...std(),
    partyId: uuid()
      .notNull()
      .references(() => parties.id),
    name: text().notNull(),
    contactName: text(),
    contactPhone: text(),
    distanceKmX10: integer(),
    active: boolean().notNull().default(true),
  },
  (t) => [index("party_sites_party").on(t.partyId), index("party_sites_seq").on(t.accountId, t.serverSeq)],
);

export const rates = pgTable(
  "rates",
  {
    ...std(),
    plantId: uuid(),
    materialId: uuid()
      .notNull()
      .references(() => materials.id),
    partyId: uuid().references(() => parties.id),
    siteId: uuid().references(() => partySites.id),
    type: rateType().notNull().default("ex_plant"),
    ratePaise: big().notNull(), // per material.sell_unit
    freightRatePaise: big(),
    effectiveFrom: date({ mode: "string" }).notNull(),
  },
  (t) => [
    index("rates_lookup").on(t.accountId, t.materialId, t.partyId, t.siteId, t.effectiveFrom.desc()),
    index("rates_seq").on(t.accountId, t.serverSeq),
  ],
);

export const vehicles = pgTable(
  "vehicles",
  {
    ...std(),
    regNo: text().notNull(), // uppercase, no spaces
    ownerType: vehicleOwner().notNull(),
    ownerPartyId: uuid().references(() => parties.id),
    capacityBrassMilli: big(),
    capacityTonMilli: big(),
    tareKg: integer(), // last weighed tare; pre-fills the trip's tare
    boulderTonsPerTripMilli: big(),
    pucUntil: date({ mode: "string" }),
    taxUntil: date({ mode: "string" }),
    insuranceUntil: date({ mode: "string" }),
    fitnessUntil: date({ mode: "string" }),
    gpsUntil: date({ mode: "string" }),
  },
  (t) => [
    uniqueIndex("vehicles_reg").on(t.accountId, t.regNo).where(sql`deleted_at is null`),
    index("vehicles_seq").on(t.accountId, t.serverSeq),
  ],
);

export const freightRates = pgTable(
  "freight_rates",
  {
    ...std(),
    transporterId: uuid()
      .notNull()
      .references(() => parties.id),
    basis: text().notNull(), // per_trip | per_unit | per_ton_km
    unit: unitCode(), // required when basis = per_unit
    amountPaise: big().notNull(),
    effectiveFrom: date({ mode: "string" }).notNull(),
  },
  (t) => [
    check("freight_rates_unit_chk", sql`basis <> 'per_unit' or unit is not null`),
    index("freight_rates_seq").on(t.accountId, t.serverSeq),
  ],
);
