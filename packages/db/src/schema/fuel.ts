import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { big, std, tstz } from "./_common.ts";

/**
 * Machinery list (Fuel & Boulder spec v1.5 §4.4, migration 0013): excavators, loaders, DG sets.
 * plant_id null = usable on every plant (a loader moves between plants). Archived (active = false)
 * machines keep showing on old entries.
 */
export const machinery = pgTable(
  "machinery",
  {
    ...std(),
    plantId: uuid(),
    name: text().notNull(),
    category: text().notNull(), // excavator | loader | dg_set | other
    active: boolean().notNull().default(true),
  },
  (t) => [
    check("machinery_category_chk", sql`category in ('excavator', 'loader', 'dg_set', 'other')`),
    uniqueIndex("machinery_name")
      .on(
        t.accountId,
        sql`coalesce(${t.plantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`lower(${t.name})`,
      )
      .where(sql`deleted_at is null`),
    index("machinery_seq").on(t.accountId, t.serverSeq),
  ],
);

/**
 * The diesel log: one entry = diesel poured into one truck or one machine (spec §4). Cash lowers
 * Cash in Hand, credit raises the pump's balance, UPI and "none" post nothing. The CHECK
 * constraints are the spec's, verbatim.
 */
export const fuelEntries = pgTable(
  "fuel_entries",
  {
    ...std(),
    plantId: uuid().notNull(),
    vehicleId: uuid(),
    vehicleReg: text(),
    machineryId: uuid(),
    driverName: text(),
    litresMilli: big().notNull(),
    amountPaise: big(),
    payMethod: text(), // cash | upi | credit | null
    supplierId: uuid(), // the pump; required when pay_method = 'credit'
    odometerKm: integer(),
    hourMeterTenth: integer(),
    meterChanged: boolean().notNull().default(false),
    pumpSlipNo: text(),
    photoAttachmentId: uuid(),
    status: text().notNull().default("active"), // active | cancelled
    cancelledReason: text(),
    cancelledAt: tstz(),
    businessDate: date({ mode: "string" }).notNull(),
    deviceAt: tstz(),
    serverAt: tstz(),
    clockDrift: boolean().notNull().default(false),
  },
  (t) => [
    check("fuel_entries_litres_chk", sql`litres_milli > 0`),
    check("fuel_entries_one_target_chk", sql`(vehicle_id is not null) <> (machinery_id is not null)`),
    check("fuel_entries_odometer_truck_chk", sql`odometer_km is null or vehicle_id is not null`),
    check("fuel_entries_hours_machine_chk", sql`hour_meter_tenth is null or machinery_id is not null`),
    check("fuel_entries_odometer_chk", sql`odometer_km is null or odometer_km >= 0`),
    check("fuel_entries_hours_chk", sql`hour_meter_tenth is null or hour_meter_tenth >= 0`),
    check("fuel_entries_pay_method_chk", sql`pay_method is null or pay_method in ('cash','upi','credit')`),
    check("fuel_entries_paid_how_chk", sql`(pay_method is null) = (amount_paise is null)`),
    check("fuel_entries_amount_chk", sql`amount_paise is null or amount_paise > 0`),
    check(
      "fuel_entries_credit_pump_chk",
      sql`pay_method is distinct from 'credit' or supplier_id is not null`,
    ),
    index("fuel_entries_plant_date").on(t.accountId, t.plantId, t.businessDate),
    index("fuel_entries_vehicle")
      .on(t.accountId, t.vehicleId, t.businessDate)
      .where(sql`vehicle_id is not null`),
    index("fuel_entries_machinery")
      .on(t.accountId, t.machineryId, t.businessDate)
      .where(sql`machinery_id is not null`),
    index("fuel_entries_seq").on(t.accountId, t.serverSeq),
  ],
);
