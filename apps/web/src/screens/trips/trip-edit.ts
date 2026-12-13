import type { SyncOperation, Trip } from "@crusherdesk/api-client";
import { invalidInput, scaled } from "../operations.tsx";
import { upsert, value } from "../records.tsx";

/**
 * Operations for a web trip edit. While a save is being retried the form is locked (a disabled
 * fieldset leaves its inputs out of FormData), so a retry sends nothing new: the pending operations
 * kept by useSaveRecords are pushed again under the same op ID.
 */
export function tripEditOps(
  trip: Trip,
  form: FormData,
  hideMoney: boolean,
  retrying: boolean,
): SyncOperation[] {
  if (retrying) return [];
  const items = trip.items.map((item) => ({
    id: item.id,
    qty_milli: scaled(value(form, item.id), 3),
    rate_paise: hideMoney ? undefined : scaled(value(form, `rate-${item.id}`), 2),
  }));
  const gross = scaled(value(form, "gross"), 0);
  const tare = scaled(value(form, "tare"), 0);
  const discount = hideMoney ? undefined : scaled(value(form, "discount"), 2);
  if (
    items.some((item) => !item.qty_milli || (!hideMoney && item.rate_paise === undefined)) ||
    (trip.grossKg !== null && (!gross || !tare || tare > gross)) ||
    (!hideMoney && discount === undefined)
  )
    throw invalidInput();
  return [
    upsert(
      "trips",
      { web_edit: { items, gross_kg: gross, tare_kg: tare, discount_paise: discount } },
      trip.id,
      trip.version,
    ),
  ];
}
