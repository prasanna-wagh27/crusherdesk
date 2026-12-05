import type { Me } from "@crusherdesk/api-client";
import type { Language } from "@crusherdesk/i18n";
import { type Action, can } from "@crusherdesk/shared";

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
}

export type Identity = Me["membership"] & {
  userId: string;
  plants: PlantInfo[];
  settings: Record<string, PlantPrintSettings>;
};

export function identityFromMe(me: Me): Identity {
  return {
    ...me.membership,
    userId: me.user.id,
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
        },
      ]),
    ),
  };
}

/** Same check the server runs (shared `can`). */
export const allowed = (identity: Pick<Identity, "role" | "permissions">, action: Action) =>
  can({ role: identity.role, permissions: identity.permissions }, action);
