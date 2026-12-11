import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { unitCode } from "./enums.ts";

// Tech Doc §9: boulder intake, stock, royalty. Royalty is an internal register only.

/** Bulk entry = N rows sharing batch_id. */
export const boulderEntries = pgTable(
  "boulder_entries",
  {
    ...std(),
    plantId: uuid().notNull(),
    supplierId: uuid(), // null = own quarry
    vehicleId: uuid(),
    vehicleReg: text().notNull(),
    billing: text().notNull(), // per_ton | per_trip
    batchId: uuid(),
    tonsMilli: big(), // weighed (= net_kg), or vehicle.boulder_tons_per_trip; null if unknown
    ratePaise: big().notNull().default(0),
    amountPaise: big().notNull().default(0), // owed to the supplier (material, plus transport when no transporter)
    slipNo: text(), // the supplier's own slip / RST no.
    photoAttachmentId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
    // Fuel & Boulder spec v1.5 §3.5 (migration 0012): every column is nullable or defaulted so an
    // older APK that does not know them keeps syncing.
    transporterId: uuid(), // hired tipper owed the transport; null = none or supplier carries it
    transportPaise: big().notNull().default(0),
    grossKg: integer(),
    tareKg: integer(),
    netKg: integer(),
    rateId: uuid(), // the boulder_rates row that priced the entry (server pricing)
    pricingSource: text().notNull().default("device"), // device | server | rate_missing
    paidNowPaise: big().notNull().default(0), // snapshot only; the linked payments row posts
    entryNo: text(), // numbered inward slip, only when boulder_slip_print is on
    seriesId: uuid(),
    deviceId: uuid(),
    clockDrift: boolean().notNull().default(false),
    status: text().notNull().default("active"), // active | cancelled
    cancelledReason: text(),
    cancelledAt: tstz(),
  },
  (t) => [
    index("boulder_entries_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("boulder_entries_seq").on(t.accountId, t.serverSeq),
    uniqueIndex("boulder_entry_no").on(t.accountId, t.entryNo).where(sql`entry_no is not null`),
    check(
      "boulder_weights_chk",
      sql`((gross_kg is null) = (tare_kg is null)) and (gross_kg is null or (tare_kg >= 0 and gross_kg > tare_kg and net_kg = gross_kg - tare_kg))`,
    ),
    check("boulder_amounts_chk", sql`paid_now_paise >= 0 and transport_paise >= 0`),
    check("boulder_paid_now_chk", sql`paid_now_paise = 0 or supplier_id is not null`),
  ],
);

/**
 * Supplier boulder rates (Fuel & Boulder spec v1.5 §3). plant_id null = every plant; the latest
 * `effective_from <= business_date` wins, the plant's own rate before an all-plants one.
 */
export const boulderRates = pgTable(
  "boulder_rates",
  {
    ...std(),
    plantId: uuid(),
    supplierId: uuid().notNull(),
    billing: text().notNull(), // per_ton | per_trip
    ratePaise: big().notNull(),
    transportPaise: big().notNull().default(0),
    effectiveFrom: date({ mode: "string" }).notNull(),
  },
  (t) => [
    check("boulder_rates_rate_chk", sql`rate_paise >= 0 and transport_paise >= 0`),
    check("boulder_rates_billing_chk", sql`billing in ('per_ton', 'per_trip')`),
    uniqueIndex("boulder_rates_key")
      .on(
        t.accountId,
        sql`coalesce(${t.plantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        t.supplierId,
        t.billing,
        t.effectiveFrom,
      )
      .where(sql`deleted_at is null`),
    index("boulder_rates_seq").on(t.accountId, t.serverSeq),
  ],
);

/** Phase 1.5; defined now so the schema does not change later. */
export const productionEntries = pgTable(
  "production_entries",
  {
    ...std(),
    plantId: uuid().notNull(),
    materialId: uuid().notNull(),
    shift: text(),
    qtyMilli: big().notNull(),
    unit: unitCode().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
  },
  (t) => [index("production_entries_seq").on(t.accountId, t.serverSeq)],
);

export const stockAdjustments = pgTable(
  "stock_adjustments",
  {
    ...std(),
    plantId: uuid().notNull(),
    materialId: uuid().notNull(),
    deltaBrassMilli: big().notNull(),
    reason: text().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
  },
  (t) => [index("stock_adjustments_seq").on(t.accountId, t.serverSeq)],
);

/** Derived, server-written. */
export const stockPostings = pgTable(
  "stock_postings",
  {
    id: uuid().primaryKey(),
    accountId: uuid().notNull(),
    plantId: uuid().notNull(),
    materialId: uuid().notNull(),
    sourceType: text().notNull(), // opening | produced_est | produced | sold | adjustment
    sourceId: uuid().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
    deltaBrassMilli: big().notNull(),
    serverSeq: big().notNull().default(0),
    /** See party_postings.deleted_at. */
    deletedAt: tstz(),
  },
  (t) => [
    index("stock_postings_material_date").on(t.accountId, t.plantId, t.materialId, t.businessDate),
    index("stock_postings_source").on(t.sourceType, t.sourceId),
    index("stock_postings_seq").on(t.accountId, t.serverSeq),
  ],
);

export const royaltyPurchases = pgTable(
  "royalty_purchases",
  {
    ...std(),
    plantId: uuid().notNull(),
    materialId: uuid(),
    brassMilli: big().notNull(),
    amountPaise: big().notNull(),
    reference: text(),
    receiptAttachmentId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
  },
  (t) => [
    index("royalty_purchases_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("royalty_purchases_seq").on(t.accountId, t.serverSeq),
  ],
);

export const royaltyPasses = pgTable(
  "royalty_passes",
  {
    ...std(),
    plantId: uuid().notNull(),
    passNo: text().notNull(),
    passType: text().notNull().default("tp"), // tp | zrtp
    partyId: uuid(),
    vehicleReg: text(),
    brassMilli: big().notNull(),
    issuedAt: tstz(),
    captureMethod: text().notNull(), // qr | ocr | typed
    rawQr: text(),
    photoAttachmentId: uuid(),
  },
  (t) => [
    uniqueIndex("royalty_pass_no").on(t.accountId, t.passNo).where(sql`deleted_at is null`),
    index("royalty_passes_plant_issued").on(t.accountId, t.plantId, t.issuedAt),
    index("royalty_passes_seq").on(t.accountId, t.serverSeq),
  ],
);
