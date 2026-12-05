import { sql } from "drizzle-orm";
import { date, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
    tonsMilli: big(), // weighed, or vehicle.boulder_tons_per_trip; null if unknown
    ratePaise: big().notNull().default(0),
    amountPaise: big().notNull().default(0),
    slipNo: text(),
    photoAttachmentId: uuid(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
  },
  (t) => [
    index("boulder_entries_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("boulder_entries_seq").on(t.accountId, t.serverSeq),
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
