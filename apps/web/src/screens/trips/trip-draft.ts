import type { TripCreate } from "@crusherdesk/api-client";
import {
  convertQty,
  netKg,
  priceTrip,
  type RateType,
  tonsPerBrass,
  type UnitCode,
} from "@crusherdesk/shared";
import type { PlantInfo, PlantPrintSettings } from "@/lib/identity.ts";
import { invalidInput, scaled } from "../operations.tsx";

export type Material = {
  id: string;
  label: string;
  sellUnit: UnitCode;
  tonsPerBrassMilli: number | null;
  gstBp?: number;
  defaultRatePaise?: number;
  royaltyRatePaise?: number;
};

export type DraftLine = { material: Material | null; quantity: string; rate: string };
export type DraftRate = { ratePaise: number; type: RateType } | null;
type Freight = NonNullable<TripCreate["freight"]>;

export const blankLine: DraftLine = { material: null, quantity: "", rate: "" };

/** Whether a stored New Trip draft holds anything typed, so the form can offer to start blank. */
export function draftHasEntry(previous: {
  vehicle?: unknown;
  plate?: string;
  partySelection?: unknown;
  siteSelection?: unknown;
  lines?: readonly DraftLine[];
  gross?: string;
  tare?: string;
  gateAmount?: string;
  pass?: unknown;
  proof?: unknown;
  gateProof?: unknown;
}): boolean {
  const lineTyped = (previous.lines ?? []).some((l) => l.material || l.quantity.trim() || l.rate.trim());
  return Boolean(
    previous.vehicle ||
      previous.plate?.trim() ||
      previous.partySelection ||
      previous.siteSelection ||
      lineTyped ||
      previous.gross?.trim() ||
      previous.tare?.trim() ||
      previous.gateAmount?.trim() ||
      previous.pass ||
      previous.proof ||
      previous.gateProof,
  );
}

/** Field names the entry form gives its inputs, so a refusal highlights the right one. */
export const draftField = {
  gross: "gross_kg",
  tare: "tare_kg",
  discount: "discount",
  gate: "gate_amount",
  material: (line: number) => `material-${line}`,
  qty: (line: number) => `qty-${line}`,
  rate: (line: number) => `rate-${line}`,
};

function requiredAmount(value: string, decimals: 0 | 1 | 2 | 3, minimum: number, field: string) {
  const amount = scaled(value, decimals);
  if (amount === undefined || amount < minimum) throw invalidInput([field]);
  return amount;
}

export function buildDraft(input: {
  plant: PlantInfo;
  settings: PlantPrintSettings;
  vehicle: { id?: string; registration: string; capacity?: number | null };
  party: { id: string; gst?: boolean; stateCode?: string | null };
  siteId?: string;
  lines: DraftLine[];
  rates: (DraftRate | undefined)[];
  gross: string;
  tare: string;
  discount: string;
  freight?: Freight;
  gateMethod: "cash" | "upi";
  gateAmount: string;
  passId?: string;
  hideMoney: boolean;
}) {
  const { plant, settings, vehicle, party, siteId, hideMoney, freight, lines } = input;
  if (!vehicle.id && !vehicle.registration.trim()) throw invalidInput(["vehicle"]);
  const multiple = lines.length > 1;
  const weighed = plant.mode === "weighbridge" && (!multiple || Boolean(input.gross || input.tare));
  const gross = weighed ? requiredAmount(input.gross, 0, 1, draftField.gross) : undefined;
  const tare = weighed ? requiredAmount(input.tare, 0, 1, draftField.tare) : undefined;
  const net = gross !== undefined && tare !== undefined ? netKg(gross, tare) : undefined;
  const discount =
    !hideMoney && input.discount ? requiredAmount(input.discount, 2, 0, draftField.discount) : 0;
  const gateAmount = input.gateAmount ? requiredAmount(input.gateAmount, 2, 1, draftField.gate) : 0;
  const quantities = lines.map(({ material, quantity, rate }, index) => {
    if (!material) throw invalidInput([draftField.material(index)]);
    const manualQty = quantity ? requiredAmount(quantity, 3, 1, draftField.qty(index)) : undefined;
    const unit = settings.defaultUnit ?? (plant.mode === "brass_only" ? "brass" : material.sellUnit);
    const qty =
      manualQty === undefined
        ? multiple
          ? undefined
          : net !== undefined
            ? convertQty(net, "ton", material.sellUnit, tonsPerBrass(material.tonsPerBrassMilli))
            : vehicle.capacity
              ? convertQty(
                  vehicle.capacity,
                  "brass",
                  material.sellUnit,
                  tonsPerBrass(material.tonsPerBrassMilli),
                )
              : undefined
        : convertQty(manualQty, unit, material.sellUnit, tonsPerBrass(material.tonsPerBrassMilli));
    if (qty === undefined || qty <= 0) throw invalidInput([draftField.qty(index)]);
    const manualRate = !hideMoney && rate ? requiredAmount(rate, 2, 0, draftField.rate(index)) : undefined;
    return { material, qty, unit, manualQty, manualRate, rate: input.rates[index] };
  });
  const body: TripCreate = {
    plant_id: plant.id,
    vehicle_id: vehicle.id,
    vehicle_reg: vehicle.id ? undefined : vehicle.registration,
    party_id: party.id,
    site_id: siteId,
    gross_kg: gross,
    tare_kg: tare,
    items: quantities.map(({ material, unit, manualQty, manualRate }) => ({
      material_id: material.id,
      qty_milli: manualQty,
      unit: manualQty === undefined ? undefined : unit,
      rate_paise: manualRate,
    })),
    discount_paise: discount,
    freight: hideMoney ? undefined : freight,
    royalty_pass_id: input.passId || undefined,
    pay_mode: gateAmount ? "partial" : "credit",
    gate_payment: gateAmount ? { method: input.gateMethod, amount_paise: gateAmount } : undefined,
  };
  const price = hideMoney
    ? null
    : priceTrip({
        items: quantities.map(({ material, qty, manualRate, rate }, index) => {
          if (rate === undefined) throw invalidInput();
          const ratePaise = manualRate ?? rate?.ratePaise ?? material.defaultRatePaise;
          if (ratePaise === undefined) throw invalidInput([draftField.rate(index)]);
          return {
            qtyMilli: qty,
            unit: material.sellUnit,
            tonsPerBrassMilli: tonsPerBrass(material.tonsPerBrassMilli),
            rateType: rate?.type ?? "ex_plant",
            ratePaise,
            gstBp: material.gstBp ?? 0,
            royaltyRatePaise: material.royaltyRatePaise ?? null,
          };
        }),
        gst: settings.gstEnabled && party.gst === true,
        interState: party.stateCode != null && plant.stateCode !== party.stateCode,
        discountPaise: discount,
        royaltyAsBillLine: settings.royaltyAsBillLine,
        freight: freight
          ? {
              basis: freight.basis,
              unit: freight.unit,
              kmX10: freight.km_x10,
              ratePaise: freight.rate_paise,
              amountPaise: freight.amount_paise,
              billed: freight.billed ?? false,
            }
          : { basis: "none", billed: false },
      });
  if (gateAmount && price && gateAmount >= price.totalPaise) body.pay_mode = input.gateMethod;
  return { body, price, quantities };
}
