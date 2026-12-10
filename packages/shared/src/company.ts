import { z } from "zod";

// Super-admin console (docs/spec/admin-panel.md §2): company codes, commercial plans, onboarding.

export const COMPANY_CODE_RE = /^[A-Z0-9]{3,6}$/;
export const RESERVED_COMPANY_CODES = ["ADMIN", "OUTGRD", "SYS", "TEST"] as const;

export const CompanyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(COMPANY_CODE_RE, "bad_company_code")
  .refine((c) => !(RESERVED_COMPANY_CODES as readonly string[]).includes(c), "reserved_company_code");

export const COMMERCIAL_PLANS = ["starter", "growth", "multi_plant"] as const;
export const CommercialPlan = z.enum(COMMERCIAL_PLANS);
export type CommercialPlan = z.infer<typeof CommercialPlan>;

export const ONBOARDING_STAGES = [
  "company_created",
  "plants_added",
  "team_created",
  "masters_imported",
  "live",
] as const;
export const OnboardingStage = z.enum(ONBOARDING_STAGES);
export type OnboardingStage = z.infer<typeof OnboardingStage>;

/** Status values Outgrid may set from the console (`closed` belongs to account closure). */
export const ConsoleAccountStatus = z.enum(["trial", "active", "grace", "read_only", "suspended"]);

const FILLER = new Set([
  "SHREE",
  "SHRI",
  "SRI",
  "M",
  "S",
  "MS",
  "THE",
  "AND",
  "STONE",
  "CRUSHER",
  "CRUSHERS",
]);

/**
 * First guess at a company code from the business name: the first distinctive word, cut to six
 * characters ("Shree Balaji Stone Crusher" → BALAJI). The server appends digits when taken.
 */
export function companyCodeBase(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const plain = words.filter((w) => !FILLER.has(w));
  const pick = plain.find((w) => w.length >= 3) ?? (plain.join("") || words.join(""));
  const base = pick.slice(0, 6);
  return base.length >= 3 ? base : `${base}CD`.padEnd(3, "X").slice(0, 6);
}

/** Candidates in order: the base, then base[0..4] + 01..99. Reserved codes are skipped. */
export function companyCodeCandidates(name: string): string[] {
  const base = companyCodeBase(name);
  const stem = base.slice(0, 4);
  const out = [base];
  for (let i = 1; i < 100; i++) out.push(`${stem}${String(i).padStart(2, "0")}`);
  return out.filter((c) => !(RESERVED_COMPANY_CODES as readonly string[]).includes(c));
}
