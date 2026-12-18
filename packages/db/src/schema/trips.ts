import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";
import { freightBasis, freightPayee, payMode, rateType, tripStatus, unitCode } from "./enums.ts";
import { devices, plants } from "./tenancy.ts";

// Tech Doc §7: trips and challans

export const challanSeries = pgTable(
  "challan_series",
  {
    ...std(),
    plantId: uuid()
      .notNull()
      .references(() => plants.id),
    gst: boolean().notNull(),
    royalty: boolean().notNull(),
    prefix: text().notNull(), // 'A1GR' = plant A1, GST, royalty; 'A1IN' = boulder inward slips of plant A1
    kind: text().notNull().default("dispatch"), // dispatch | boulder_in (migration 0012)
  },
  (t) => [
    uniqueIndex("challan_series_kind").on(t.plantId, t.kind, t.gst, t.royalty).where(sql`deleted_at is null`),
    index("challan_series_seq").on(t.accountId, t.serverSeq),
  ],
);

/** Only for offline trip devices (mobile, desktop). */
export const deviceNumberBlocks = pgTable(
  "device_number_blocks",
  {
    ...std(),
    seriesId: uuid()
      .notNull()
      .references(() => challanSeries.id),
    deviceId: uuid()
      .notNull()
      .references(() => devices.id),
    startNo: integer().notNull(),
    endNo: integer().notNull(),
    nextNo: integer().notNull(),
    exhaustedAt: tstz(),
  },
  (t) => [
    index("device_number_blocks_series").on(t.seriesId, t.endNo.desc()),
    // backstop for "blocks never overlap": allocation is max(end_no)+1 under the series row lock
    uniqueIndex("device_number_blocks_start").on(t.seriesId, t.startNo),
    index("device_number_blocks_seq").on(t.accountId, t.serverSeq),
  ],
);

/**
 * Counters for the per-plant server series WEB (online web trips) and SRV (numbers
 * assigned on push when a device block ran out offline), Tech Doc §13. The Tech Doc
 * names these series but gives them no table; kept server-only (not synced) so a
 * counter bump never makes every device pull the series row again.
 */
export const serverChallanCounters = pgTable(
  "server_challan_counters",
  {
    seriesId: uuid()
      .notNull()
      .references(() => challanSeries.id),
    code: char({ length: 3 }).notNull(), // 'WEB' | 'SRV'
    accountId: uuid().notNull(),
    nextNo: integer().notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.code] })],
);

export const trips = pgTable(
  "trips",
  {
    ...std(),
    plantId: uuid().notNull(),
    deviceId: uuid().notNull(),
    seriesId: uuid().notNull(),
    challanNo: text(), // 'A1GR-003-000457'; null only while number pending
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz().notNull(),
    serverAt: tstz(),
    clockDrift: boolean().notNull().default(false),
    status: tripStatus().notNull().default("entered"),
    vehicleId: uuid(),
    vehicleReg: text(), // null: the customer came in their own truck
    partyId: uuid().notNull(),
    partyName: text().notNull(),
    siteId: uuid(),
    siteName: text(),
    grossKg: integer(),
    tareKg: integer(),
    netKg: integer(),
    weightSource: text(), // manual | slip_scan | capacity | weighbridge (Phase 2)
    // freight (trip level)
    freightBasis: freightBasis().notNull().default("none"),
    freightPayee: freightPayee(),
    transporterId: uuid(),
    freightUnit: unitCode(), // per_unit: quantity = sum of items converted to this unit
    freightKmX10: integer(),
    freightRatePaise: big(),
    freightAmountPaise: big().notNull().default(0),
    freightBilled: boolean().notNull().default(false),
    freightGstBp: integer().notNull().default(0), // rate of the principal item (confirm with CA)
    freightCgstPaise: big().notNull().default(0),
    freightSgstPaise: big().notNull().default(0),
    freightIgstPaise: big().notNull().default(0),
    // royalty as a bill line (plant setting), computed at save so it is in the ledger
    royaltyLinePaise: big().notNull().default(0),
    // totals = sum(items) + billed freight + royalty line
    discountPaise: big().notNull().default(0), // allocated to items (Tech Doc §11)
    taxablePaise: big().notNull(),
    cgstPaise: big().notNull().default(0),
    sgstPaise: big().notNull().default(0),
    igstPaise: big().notNull().default(0),
    totalPaise: big().notNull(),
    pricingSource: text().notNull().default("device"), // device | server (Hide Money pushes are priced on receipt)
    payMode: payMode().notNull(),
    paidNowPaise: big().notNull().default(0), // display/print snapshot only; the linked payments row posts
    royaltyPassId: uuid(),
    signedAt: tstz(),
    signedBy: uuid(),
    signedPhotoId: uuid(),
    rejectedReason: text(),
    divertedPartyId: uuid(),
    divertedSiteId: uuid(),
    divertedTripId: uuid(),
    cancelledReason: text(),
    cancelledAt: tstz(),
    invoiceId: uuid(),
    reprintCount: smallint().notNull().default(0),
    note: text(), // web-only remark, never printed
    // Bin (soft delete, deleted_at/by): the preset reason and optional note; the audit row keeps both too.
    binReason: text(),
    binNote: text(),
    // no day_closed column: closed status comes from day_closings
  },
  (t) => [
    uniqueIndex("trips_challan").on(t.accountId, t.challanNo), // full: numbers never reused
    uniqueIndex("trips_pass")
      .on(t.accountId, t.royaltyPassId)
      .where(
        sql`royalty_pass_id is not null and deleted_at is null and status not in ('cancelled','rejected')`,
      ),
    index("trips_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("trips_party_date").on(t.accountId, t.partyId, t.businessDate),
    index("trips_seq").on(t.accountId, t.serverSeq),
    index("trips_open_status").on(t.accountId, t.status).where(sql`status in ('printed','entered')`),
    index("trips_binned").on(t.accountId, t.deletedAt.desc()).where(sql`deleted_at is not null`),
  ],
);

export const tripItems = pgTable(
  "trip_items",
  {
    ...std(),
    tripId: uuid()
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    materialId: uuid().notNull(),
    materialName: text().notNull(),
    hsn: text(),
    qtyMilli: big().notNull(),
    unit: unitCode().notNull(),
    qtyBrassMilli: big().notNull(),
    qtyTonMilli: big().notNull(),
    tonsPerBrassMilli: integer().notNull(),
    rateId: uuid(),
    rateType: rateType().notNull(),
    ratePaise: big().notNull(),
    grossPaise: big().notNull(), // round(qty * rate)
    discountPaise: big().notNull().default(0), // this item's share of the trip discount
    taxablePaise: big().notNull(), // gross - discount
    gstBp: integer().notNull().default(0),
    cgstPaise: big().notNull().default(0),
    sgstPaise: big().notNull().default(0),
    igstPaise: big().notNull().default(0),
    totalPaise: big().notNull(),
  },
  (t) => [index("trip_items_trip").on(t.tripId), index("trip_items_seq").on(t.accountId, t.serverSeq)],
);
