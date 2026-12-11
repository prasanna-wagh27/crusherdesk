import { z } from "zod";

/**
 * Every enum in the Tech Doc. The first group is mirrored 1:1 as Postgres enums
 * (packages/db builds its pgEnums from these arrays, so they cannot drift).
 * The second group are `text` columns in the Tech Doc DDL; Zod is their only guard.
 */

// --- Postgres enums (Tech Doc §5–§8) ---
export const PLAN_CODES = ["single_plant", "multi_plant"] as const;
export const ROLE_CODES = ["owner", "partner", "operator", "accountant"] as const;
export const UNIT_CODES = ["brass", "ton", "cft"] as const;
export const PARTY_TYPES = ["customer", "supplier", "transporter"] as const;
export const VEHICLE_OWNERS = ["own", "customer", "hired"] as const;
export const RATE_TYPES = ["ex_plant", "material_plus_freight"] as const;
export const TRIP_STATUSES = ["entered", "printed", "signed", "billed", "cancelled", "rejected"] as const;
export const PAY_MODES = ["cash", "upi", "credit", "partial"] as const;
export const FREIGHT_BASES = ["none", "fixed", "per_unit", "per_ton_km"] as const;
export const FREIGHT_PAYEES = ["own", "customer", "transporter"] as const;
export const PAY_METHODS = ["cash", "upi", "cheque", "bank"] as const;
export const PAY_DIRECTIONS = ["in", "out"] as const;

export const PlanCode = z.enum(PLAN_CODES);
export const RoleCode = z.enum(ROLE_CODES);
export const UnitCode = z.enum(UNIT_CODES);
export const PartyType = z.enum(PARTY_TYPES);
export const VehicleOwner = z.enum(VEHICLE_OWNERS);
export const RateType = z.enum(RATE_TYPES);
export const TripStatus = z.enum(TRIP_STATUSES);
export const PayMode = z.enum(PAY_MODES);
export const FreightBasis = z.enum(FREIGHT_BASES);
export const FreightPayee = z.enum(FREIGHT_PAYEES);
export const PayMethod = z.enum(PAY_METHODS);
export const PayDirection = z.enum(PAY_DIRECTIONS);

export type PlanCode = z.infer<typeof PlanCode>;
export type RoleCode = z.infer<typeof RoleCode>;
export type UnitCode = z.infer<typeof UnitCode>;
export type PartyType = z.infer<typeof PartyType>;
export type VehicleOwner = z.infer<typeof VehicleOwner>;
export type RateType = z.infer<typeof RateType>;
export type TripStatus = z.infer<typeof TripStatus>;
export type PayMode = z.infer<typeof PayMode>;
export type FreightBasis = z.infer<typeof FreightBasis>;
export type FreightPayee = z.infer<typeof FreightPayee>;
export type PayMethod = z.infer<typeof PayMethod>;
export type PayDirection = z.infer<typeof PayDirection>;

// --- text columns with a fixed value list (Tech Doc DDL comments) ---
export const AccountStatus = z.enum(["trial", "active", "grace", "read_only", "suspended", "closed"]);
export const Language = z.enum(["mr", "hi", "en"]);
export const PlantMode = z.enum(["weighbridge", "brass_only"]);
export const DevicePlatform = z.enum(["android", "ios", "desktop", "web"]);
export const RoyaltyMode = z.enum(["per_trip", "bulk", "off"]);
export const OversellPolicy = z.enum(["warn", "block"]);
export const PaperSize = z.enum(["80mm", "58mm", "a4"]);
export const CreditPolicy = z.enum(["off", "warn", "block"]);
export const CreditState = z.enum(["ok", "warn", "block"]);
export const WeightSource = z.enum(["manual", "slip_scan", "capacity", "weighbridge"]);
export const FreightRateBasis = z.enum(["per_trip", "per_unit", "per_ton_km"]);
export const CashTransferKind = z.enum(["handover", "deposit", "float_in"]);
export const InvoiceSeriesKind = z.enum(["gst", "non_gst"]);
export const InvoiceKind = z.enum(["tax_invoice", "non_gst_bill"]);
export const InvoiceStatus = z.enum(["issued", "cancelled"]);
export const InvoiceLineKind = z.enum(["material", "freight", "royalty"]);
export const BoulderBilling = z.enum(["per_ton", "per_trip"]);
export const BoulderPricingSource = z.enum(["device", "server", "rate_missing"]);
export const BoulderEntryStatus = z.enum(["active", "cancelled"]);
export const ChallanSeriesKind = z.enum(["dispatch", "boulder_in"]);
export const FuelPayMethod = z.enum(["cash", "upi", "credit"]);
export const FuelEntryStatus = z.enum(["active", "cancelled"]);
export const MachineryCategory = z.enum(["excavator", "loader", "dg_set", "other"]);
export const PassType = z.enum(["tp", "zrtp"]);
export const CaptureMethod = z.enum(["qr", "ocr", "typed"]);
export const AttachmentStatus = z.enum(["pending", "uploaded", "failed"]);
export const AttachmentOwnerType = z.enum([
  "trip",
  "expense",
  "payment",
  "boulder",
  "fuel",
  "pass",
  "slip",
  "invoice",
  "export",
]);
export const PartyPostingSource = z.enum([
  "opening",
  "trip",
  "payment",
  "freight_payable",
  "boulder",
  "fuel",
]);
export const CashPostingSource = z.enum(["payment", "expense", "transfer", "fuel"]);
export const StockPostingSource = z.enum(["opening", "produced_est", "produced", "sold", "adjustment"]);
export const SyncAction = z.enum(["upsert", "delete", "restore"]);
export const SyncResult = z.enum(["applied", "duplicate", "rejected"]);
