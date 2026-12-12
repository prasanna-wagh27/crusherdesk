import type { Me } from "@crusherdesk/api-client";
import type { Language } from "@crusherdesk/i18n";
import { type Action, can, canCloseDay, type RoleCode, type UnitCode } from "@crusherdesk/shared";

export type PlantInfo = Omit<Me["plants"][number], "settings">;
export type PaperSize = "80mm" | "58mm" | "a4";

export interface PlantPrintSettings {
  challanLang: Language;
  paper: PaperSize;
  copies: number;
  printAmounts: boolean;
  signedSlipTracking: boolean;
  royaltyMode: string;
  royaltyAsBillLine: boolean;
  gstEnabled: boolean;
  dayCloseRoles?: RoleCode[];
  defaultUnit?: UnitCode;
  defaultGstBp?: number;
  photoRequired?: Record<string, boolean>;
  rejectedLoadTracking?: boolean;
  boulderIntake?: boolean;
  boulderSlipPrint?: boolean;
}

export type Identity = Me["membership"] & {
  userId: string;
  /** The company this session is in (shown beside the plant). */
  company?: Me["company"];
  twoFactorEnabled?: boolean;
  /** Outgrid handed over this password: the app asks for a new one before anything else. */
  mustChangePassword?: boolean;
  language?: Language;
  plants: PlantInfo[];
  settings: Record<string, PlantPrintSettings>;
};

export function identityFromMe(me: Me): Identity {
  return {
    ...me.membership,
    userId: me.user.id,
    company: me.company,
    twoFactorEnabled: me.twoFactorEnabled,
    mustChangePassword: me.user.mustChangePassword === true,
    language: me.user.language === "en" || me.user.language === "hi" ? me.user.language : "mr",
    plants: me.plants.map(({ settings: _, ...plant }) => plant),
    settings: Object.fromEntries(
      me.plants.map(({ id, settings: s }) => [
        id,
        {
          challanLang: s?.challanLang === "hi" || s?.challanLang === "en" ? s.challanLang : "mr",
          paper: s?.paper === "58mm" || s?.paper === "a4" ? s.paper : "80mm",
          copies: s?.copies && s.copies >= 1 && s.copies <= 3 ? s.copies : 1,
          printAmounts: s?.printAmounts === true,
          signedSlipTracking: s?.signedSlipTracking === true,
          royaltyMode: s?.royaltyMode ?? "off",
          royaltyAsBillLine: s?.royaltyAsBillLine === true,
          gstEnabled: s?.gstEnabled === true,
          dayCloseRoles: s?.dayCloseRoles,
          defaultUnit: s?.defaultUnit === "ton" || s?.defaultUnit === "cft" ? s.defaultUnit : "brass",
          defaultGstBp: s?.defaultGstBp,
          photoRequired: s?.photoRequired as Record<string, boolean> | undefined,
          rejectedLoadTracking: s?.rejectedLoadTracking,
          boulderIntake: s?.boulderIntake,
          boulderSlipPrint: s?.boulderSlipPrint,
        },
      ]),
    ),
  };
}

/** Same check the server runs (shared `can`). */
export const allowed = (
  identity: Pick<Identity, "role" | "permissions"> & Partial<Pick<Identity, "plantIds">>,
  action: Action,
  plant?: string,
) =>
  plant
    ? can(identity, action, plant)
    : (identity.plantIds?.some((id) => can(identity, action, id)) ?? can(identity, action));

export const mayClosePlant = (identity: Identity, plant: string) =>
  !identity.hideMoney &&
  canCloseDay(identity, plant, identity.settings[plant]?.dayCloseRoles ?? ["owner", "partner", "accountant"]);
