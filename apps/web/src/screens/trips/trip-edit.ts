import type { Trip, TripEdit } from "@crusherdesk/api-client";
import type { PayMode } from "@crusherdesk/shared";
import { invalidInput, scaled } from "../operations.tsx";
import { value } from "../records.tsx";

/** What the edit form picks with buttons (not typed): vehicle, customer, materials, pay mode, reason. */
export interface EditPicks {
  /** The plate (normalised), `null` for the customer's own truck; `undefined` keeps the saved one. */
  vehicle?: string | null;
  partyId: string;
  siteId: string | null;
  /** One per line, in order; `key` names its form inputs, `id` is a saved line's id (none for a new line). */
  lines: { key: string; id?: string; materialId: string }[];
  payMode: PayMode;
  reasonCode: string;
}

/**
 * The PATCH /v1/trips/:id body of a web edit. Quantities, rates and money are exact integers (milli,
 * paise); a blank rate keeps the saved one (or looks it up for a new material), a blank discount keeps
 * it, and a blank gate amount lets the server use the new total. `pricing` members (money, trip.price)
 * may type rates and a discount; Hide Money members send quantities only.
 */
export function tripEditBody(trip: Trip, form: FormData, picks: EditPicks, pricing: boolean): TripEdit {
  const typed = (name: string, decimals: 0 | 2 | 3) => {
    const text = value(form, name);
    return text === "" ? undefined : (scaled(text, decimals) ?? Number.NaN);
  };
  const items = picks.lines.map((line) => ({
    ...(line.id ? { id: line.id } : {}),
    material_id: line.materialId,
    qty_milli: typed(`qty-${line.key}`, 3),
    rate_paise: pricing ? typed(`rate-${line.key}`, 2) : undefined,
  }));
  const weighed = trip.grossKg !== null;
  const gross = weighed ? typed("gross", 0) : undefined;
  const tare = weighed ? typed("tare", 0) : undefined;
  const discount = pricing ? typed("discount", 2) : undefined;
  const gate = picks.payMode === "credit" ? undefined : typed("gate", 2);
  const reasonNote = value(form, "reasonNote");
  const bad = (n: number | undefined, required = false) =>
    n === undefined ? required : !Number.isSafeInteger(n) || n < 0;
  const tareOver = weighed && gross !== undefined && tare !== undefined && tare > gross;
  const fields = [
    ...picks.lines.flatMap((line, k) => [
      (bad(items[k]!.qty_milli, true) || items[k]!.qty_milli === 0) && `qty-${line.key}`,
      bad(items[k]!.rate_paise) && `rate-${line.key}`,
    ]),
    weighed && (bad(gross, true) || gross === 0) && "gross",
    weighed && (bad(tare, true) || tare === 0 || tareOver) && "tare",
    bad(discount) && "discount",
    bad(gate, picks.payMode === "partial") && "gate",
    !picks.partyId && "party_id",
    ...picks.lines.map((line) => !line.materialId && `material-${line.key}`),
    !picks.reasonCode && "reason",
    picks.reasonCode === "other" && !reasonNote && "reasonNote",
  ].filter((name): name is string => Boolean(name));
  if (picks.lines.length === 0) fields.push("material");
  if (fields.length)
    throw invalidInput(fields, tareOver && fields.length === 1 ? ["tare_exceeds_gross"] : []);
  return {
    base_version: trip.version,
    reason: {
      code: picks.reasonCode as TripEdit["reason"]["code"],
      ...(reasonNote ? { note: reasonNote } : {}),
    },
    changes: {
      items: items.map(({ rate_paise, qty_milli, ...item }) => ({
        ...item,
        qty_milli: qty_milli!,
        ...(rate_paise === undefined ? {} : { rate_paise }),
      })),
      ...(gross === undefined ? {} : { gross_kg: gross }),
      ...(tare === undefined ? {} : { tare_kg: tare }),
      ...(discount === undefined ? {} : { discount_paise: discount }),
      ...(picks.vehicle === undefined || picks.vehicle === trip.vehicleReg
        ? {}
        : picks.vehicle === null
          ? { customer_vehicle: true, vehicle_id: null, vehicle_reg: null }
          : { vehicle_id: null, vehicle_reg: picks.vehicle }),
      ...(picks.partyId === trip.partyId ? {} : { party_id: picks.partyId }),
      // A new customer without a picked site clears the old customer's site on the server.
      ...(picks.siteId === trip.siteId ? {} : { site_id: picks.siteId }),
      ...(picks.payMode === trip.payMode ? {} : { pay_mode: picks.payMode }),
      ...(gate === undefined ? {} : { gate_payment: { amount_paise: gate } }),
      note: value(form, "note") || null,
    },
  };
}
