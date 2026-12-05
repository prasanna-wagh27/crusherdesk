import {
  FREIGHT_BASES,
  FREIGHT_PAYEES,
  PARTY_TYPES,
  PAY_DIRECTIONS,
  PAY_METHODS,
  PAY_MODES,
  PLAN_CODES,
  RATE_TYPES,
  ROLE_CODES,
  TRIP_STATUSES,
  UNIT_CODES,
  VEHICLE_OWNERS,
} from "@crusherdesk/shared";
import { pgEnum } from "drizzle-orm/pg-core";

// Built from packages/shared so Postgres and Zod enums cannot drift (Tech Doc §4).
export const planCode = pgEnum("plan_code", PLAN_CODES);
export const roleCode = pgEnum("role_code", ROLE_CODES);
export const unitCode = pgEnum("unit_code", UNIT_CODES);
export const partyType = pgEnum("party_type", PARTY_TYPES);
export const vehicleOwner = pgEnum("vehicle_owner", VEHICLE_OWNERS);
export const rateType = pgEnum("rate_type", RATE_TYPES);
export const tripStatus = pgEnum("trip_status", TRIP_STATUSES);
export const payMode = pgEnum("pay_mode", PAY_MODES);
export const freightBasis = pgEnum("freight_basis", FREIGHT_BASES);
export const freightPayee = pgEnum("freight_payee", FREIGHT_PAYEES);
export const payMethod = pgEnum("pay_method", PAY_METHODS);
export const payDirection = pgEnum("pay_direction", PAY_DIRECTIONS);
