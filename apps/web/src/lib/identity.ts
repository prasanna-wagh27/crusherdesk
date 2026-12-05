import type { Language } from "@crusherdesk/i18n";
import { type Action, can, ROLE_CODES, type RoleCode } from "@crusherdesk/shared";

/**
 * Who is signed in, as the server sees them. The API has no "me" endpoint; the same rows a phone
 * pulls (this user's membership, their plants and plant settings) carry it, so the web reads them
 * from /v1/sync/pull instead of guessing a role from the login.
 */
export interface PlantInfo {
  id: string;
  name: string;
  code: string;
  address: string | null;
  mode: "weighbridge" | "brass_only";
}

export type PaperSize = "80mm" | "58mm" | "a4";

export interface PlantPrintSettings {
  challanLang: Language;
  paper: PaperSize;
  copies: number;
  printAmounts: boolean;
  signedSlipTracking: boolean;
}

export interface Identity {
  userId: string;
  role: RoleCode;
  plantIds: string[];
  hideMoney: boolean;
  historyDays: number | null;
  permissions: Record<string, unknown>;
  plants: PlantInfo[];
  settings: Record<string, PlantPrintSettings>;
}

type Row = Record<string, unknown>;
export type PullRows = Record<string, Row[] | undefined>;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const LANGS: readonly string[] = ["mr", "hi", "en"];
const PAPERS: readonly string[] = ["80mm", "58mm", "a4"];

/** A role the web does not know is treated as the least-privileged one (operator). */
export const roleOf = (value: unknown): RoleCode =>
  (ROLE_CODES as readonly string[]).includes(value as string) ? (value as RoleCode) : "operator";

const toPlant = (r: Row): PlantInfo | null => {
  const id = str(r.id);
  const name = str(r.name);
  if (!id || !name || r.deletedAt) return null;
  return {
    id,
    name,
    code: str(r.code) ?? "",
    address: str(r.address),
    mode: r.mode === "brass_only" ? "brass_only" : "weighbridge",
  };
};

const toSettings = (r: Row): PlantPrintSettings => ({
  challanLang: LANGS.includes(r.challanLang as string) ? (r.challanLang as Language) : "mr",
  paper: PAPERS.includes(r.paper as string) ? (r.paper as PaperSize) : "80mm",
  copies:
    Number.isInteger(r.copies) && (r.copies as number) >= 1 && (r.copies as number) <= 3
      ? (r.copies as number)
      : 1,
  printAmounts: r.printAmounts === true,
  signedSlipTracking: r.signedSlipTracking === true,
});

/** Accumulates pull pages until the membership, all its plants and their settings have arrived. */
export class IdentityCollector {
  private membership: Row | null = null;
  private readonly plants = new Map<string, PlantInfo>();
  private readonly settings = new Map<string, PlantPrintSettings>();

  private readonly userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  add(rows: PullRows): void {
    for (const m of rows.memberships ?? []) {
      if (m.userId === this.userId || this.membership === null) this.membership = m;
    }
    for (const p of rows.plants ?? []) {
      const plant = toPlant(p);
      if (plant) this.plants.set(plant.id, plant);
    }
    for (const s of rows.plant_settings ?? []) {
      const plantId = str(s.plantId);
      if (plantId) this.settings.set(plantId, toSettings(s));
    }
  }

  private get plantIds(): string[] {
    const ids = this.membership?.plantIds;
    return Array.isArray(ids) ? ids.filter((i): i is string => typeof i === "string") : [];
  }

  get complete(): boolean {
    return (
      this.membership !== null && this.plantIds.every((id) => this.plants.has(id) && this.settings.has(id))
    );
  }

  get found(): boolean {
    return this.membership !== null;
  }

  build(): Identity | null {
    const m = this.membership;
    if (!m) return null;
    const plantIds = this.plantIds.filter((id) => this.plants.has(id));
    return {
      userId: this.userId,
      role: roleOf(m.role),
      plantIds,
      hideMoney: m.hideMoney === true,
      historyDays: typeof m.historyDays === "number" ? m.historyDays : null,
      permissions:
        m.permissions && typeof m.permissions === "object" ? (m.permissions as Record<string, unknown>) : {},
      plants: plantIds.map((id) => this.plants.get(id)!).sort((a, b) => a.code.localeCompare(b.code)),
      settings: Object.fromEntries(
        plantIds.flatMap((id) => (this.settings.has(id) ? [[id, this.settings.get(id)!]] : [])),
      ),
    };
  }
}

/** Same check the server runs (shared `can`): the UI only hides what the server would refuse. */
export const allowed = (identity: Pick<Identity, "role" | "permissions">, action: Action) =>
  can({ role: identity.role, permissions: identity.permissions }, action);
