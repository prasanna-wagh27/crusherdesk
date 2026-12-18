/**
 * One permission check for server and clients (docs/spec/logging-security.md §14).
 * The UI only hides what the server would refuse.
 */
import type { RoleCode } from "./enums.ts";

type Grant = boolean | "if_allowed"; // "if_allowed": off unless memberships.permissions turns it on

// Columns: owner, partner, operator, accountant.
const DEFAULTS = {
  "trip.create": [true, true, true, false],
  "boulder.create": [true, true, true, false],
  "boulder.rates": [true, "if_allowed", false, false], // supplier boulder rates (Fuel & Boulder spec §5)
  "fuel.create": [true, true, true, false], // diesel log entries (spec §5)
  "machinery.manage": [true, "if_allowed", false, false], // machinery list (spec §5)
  "expense.create": [true, true, true, false],
  // Edit any uninvoiced trip of the plant inside the member's history window: trips are entered
  // across cabin phones and shifts, so operators are not limited to their own (decision 4).
  "trip.edit.own": [true, true, true, false],
  "trip.edit.any": [true, true, false, false], // also: any age (no history window), stock adjustments
  "trip.bin": [true, true, true, false], // move to the Bin with a reason; same plant/window/billed rules as edit
  // Overriding the applicable rate on a single trip or giving a discount.
  "trip.price": [true, true, false, true],
  "rates.manage": [true, "if_allowed", false, true], // per-material sale rates; `settings` also allows it
  "trip.sign": [true, true, true, false],
  "payment.in.create": [true, true, false, true],
  "payment.in.gate": [true, true, true, false], // gate cash with a trip
  "payment.out.create": [true, true, false, true],
  "transfer.create": [true, true, false, true],
  "transfer.handover": [true, true, true, true],
  "credit.override": [true, true, false, false], // scenario 9
  "invoice.create": [true, true, false, true],
  "invoice.cancel": [true, true, false, true],
  "day.close": [true, true, "if_allowed", true],
  "day.reopen": [true, false, false, false], // + 2FA
  "record.delete": [true, true, false, false], // owner may switch a partner off
  "record.restore": [true, true, false, false], // Bin view and Restore (web)
  "record.purge": [true, false, false, false], // + 2FA
  "reports.view": [true, true, false, true],
  exports: [true, true, false, true],
  settings: [true, "if_allowed", false, false],
  members: [true, "if_allowed", false, false],
  devices: [true, "if_allowed", false, false],
} as const satisfies Record<string, readonly [Grant, Grant, Grant, Grant]>;

export type Action = keyof typeof DEFAULTS;
export const ACTIONS = Object.keys(DEFAULTS) as [Action, ...Action[]];

export const PLANT_ACTIONS = [
  "trip.create",
  "trip.edit.own",
  "trip.edit.any",
  "trip.bin",
  "trip.price",
  "trip.sign",
  "boulder.create",
  "fuel.create",
  "expense.create",
  "payment.in.create",
  "payment.in.gate",
  "payment.out.create",
  "transfer.create",
  "transfer.handover",
  "credit.override",
  "invoice.create",
  "invoice.cancel",
  "day.close",
] as const satisfies readonly Action[];

export type PlantPermissions = Record<string, Partial<Record<(typeof PLANT_ACTIONS)[number], boolean>>>;

export function plantPermissions(member: PermissionSubject): PlantPermissions {
  return (member.permissions?.plants ?? {}) as PlantPermissions;
}

const ROLE_COLUMN: Record<RoleCode, 0 | 1 | 2 | 3> = { owner: 0, partner: 1, operator: 2, accountant: 3 };

export interface PermissionSubject {
  role: RoleCode;
  permissions?: Record<string, unknown> | null;
}

/** Cabin operators can set customer prices at plants where they enter trips. */
export function canSetCustomerRate(member: PermissionSubject & { hideMoney: boolean }, plantId: string) {
  return member.role === "operator" && !member.hideMoney && can(member, "trip.create", plantId);
}

/** Customer name, phone and village: settings holders, and cabin operators (contact fields only). */
export function canEditCustomer(member: PermissionSubject) {
  return can(member, "settings") || member.role === "operator";
}

/**
 * Edit a material's name, unit and price. Settings holders anywhere; cabin operators for a material of
 * a plant where they enter trips, or an all-plant one (null) if they enter trips. Operators add
 * materials only to a plant (the server checks). Hide Money never sees prices.
 */
export function canEditMaterial(member: PermissionSubject & { hideMoney: boolean }, plantId: string | null) {
  if (member.hideMoney) return false;
  if (can(member, "settings")) return true;
  return member.role === "operator" && can(member, "trip.create", plantId ?? undefined);
}

/** Edit any vehicle's number, ownership, capacity and tare: settings holders and cabin operators who enter trips. */
export function canEditVehicle(member: PermissionSubject) {
  return can(member, "settings") || (member.role === "operator" && can(member, "trip.create"));
}

/** Overrides in memberships.permissions ({"trip.create": false}) apply to every role but owner. */
export function can(member: PermissionSubject, action: Action, plantId?: string): boolean {
  if (member.role === "owner") return true;
  const local: Partial<Record<Action, boolean>> | undefined = plantId
    ? plantPermissions(member)[plantId]
    : undefined;
  const override = local?.[action] ?? member.permissions?.[action];
  if (typeof override === "boolean") return override;
  return DEFAULTS[action][ROLE_COLUMN[member.role]] === true;
}

export function canCloseDay(member: PermissionSubject, plantId: string, roles: readonly RoleCode[]) {
  if (member.role === "owner") return true;
  if (!roles.includes(member.role)) return false;
  if (member.role === "operator") {
    return (plantPermissions(member)[plantId]?.["day.close"] ?? member.permissions?.["day.close"]) !== false;
  }
  return can(member, "day.close", plantId);
}

/** Fields stripped from every response for hide_money members (§14 Hide Money). */
export const TRIP_MONEY_FIELDS = [
  "freightRatePaise",
  "freightAmountPaise",
  "freightGstBp",
  "freightCgstPaise",
  "freightSgstPaise",
  "freightIgstPaise",
  "royaltyLinePaise",
  "discountPaise",
  "taxablePaise",
  "cgstPaise",
  "sgstPaise",
  "igstPaise",
  "totalPaise",
  "paidNowPaise",
] as const;

export const TRIP_ITEM_MONEY_FIELDS = [
  "rateId",
  "rateType",
  "ratePaise",
  "grossPaise",
  "discountPaise",
  "taxablePaise",
  "gstBp",
  "cgstPaise",
  "sgstPaise",
  "igstPaise",
  "totalPaise",
] as const;

/**
 * Hide Money serializer per synced entity (pull). Entities in HIDE_MONEY_EXCLUDED are never
 * sent at all; payments and expenses go only to the member who typed them (gate cash).
 */
export const HIDE_MONEY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  trips: TRIP_MONEY_FIELDS,
  trip_items: TRIP_ITEM_MONEY_FIELDS,
  materials: ["defaultRatePaise", "royaltyRatePaise", "gstBp"],
  parties: ["creditLimitPaise"], // credit_state stays: it is all a Hide Money device gets
  // paidNowPaise stays: the operator typed it and sees only what he typed (spec §3.2)
  boulder_entries: ["ratePaise", "amountPaise", "transportPaise", "rateId"],
  // the operator types the amount paid and sees nothing else of it (spec §4.1)
  fuel_entries: ["amountPaise"],
  day_closings: ["expectedCashPaise", "countedCashPaise", "differencePaise", "differenceReason"],
};

export const HIDE_MONEY_EXCLUDED: readonly string[] = [
  "rates",
  "boulder_rates",
  "freight_rates",
  "party_opening_dues",
  "cash_transfers",
  "royalty_purchases",
  "party_postings",
  "cash_postings",
  "invoices",
  "invoice_lines",
];

export function stripFields<T extends object>(row: T, fields: readonly string[]): Partial<T> {
  const out = { ...row } as Record<string, unknown>;
  for (const f of fields) delete out[f];
  return out as Partial<T>;
}
