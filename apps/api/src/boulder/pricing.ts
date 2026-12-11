import { schema, type Tx } from "@crusherdesk/db";
import {
  type BoulderRateRow,
  boulderFreightPaise,
  type FreightRateRow,
  pickBoulderRate,
  priceBoulderEntry,
} from "@crusherdesk/shared";
import { and, eq, isNull, lte, or } from "drizzle-orm";

export type PricingSource = "device" | "server" | "rate_missing";

export interface PricingInput {
  accountId: string;
  plantId: string;
  supplierId: string | null;
  transporterId: string | null;
  billing: "per_ton" | "per_trip";
  tonsMilli: number | null;
  businessDate: string;
  /** What the operator typed (money devices only); undefined = not typed, the server prices. */
  typedRatePaise?: number | undefined;
  typedTransportPaise?: number | undefined;
  /** Hide Money devices never price: the server always does (pricing_source = server). */
  hideMoney: boolean;
}

export interface PricedEntry {
  ratePaise: number;
  rateId: string | null;
  transportPaise: number;
  /** Credited to the supplier. */
  amountPaise: number;
  pricingSource: PricingSource;
}

/** Live `boulder_rates` of a supplier that could apply on a date (plant's own and all-plants rows). */
export async function boulderRatesFor(
  tx: Tx,
  accountId: string,
  supplierId: string,
  plantId: string,
  businessDate: string,
): Promise<BoulderRateRow[]> {
  const r = schema.boulderRates;
  const rows = await tx
    .select()
    .from(r)
    .where(
      and(
        eq(r.accountId, accountId),
        eq(r.supplierId, supplierId),
        isNull(r.deletedAt),
        lte(r.effectiveFrom, businessDate),
        or(isNull(r.plantId), eq(r.plantId, plantId)),
      ),
    );
  return rows.map((x) => ({ ...x, billing: x.billing as "per_ton" | "per_trip" }));
}

async function transporterFreight(
  tx: Tx,
  accountId: string,
  transporterId: string,
): Promise<FreightRateRow[]> {
  const f = schema.freightRates;
  const rows = await tx
    .select()
    .from(f)
    .where(and(eq(f.accountId, accountId), eq(f.transporterId, transporterId), isNull(f.deletedAt)));
  return rows.map((x) => ({
    basis: x.basis as FreightRateRow["basis"],
    unit: x.unit,
    amountPaise: x.amountPaise,
    effectiveFrom: x.effectiveFrom,
  }));
}

/**
 * Prices one boulder entry (spec §3.3).
 *
 * Material: a supplier's rate is the one the operator typed (money devices), otherwise the server's
 * `boulder_rates` lookup on the business date: the plant's latest `effective_from <= date`, only
 * then the all-plants one. No matching rate never rejects the entry: it saves at ₹0, posts nothing
 * and is flagged `rate_missing` until a rate is added.
 *
 * Transport, first match wins: typed on the entry, the transporter's `freight_rates`, the supplier's
 * `boulder_rates.transport_paise`. A transporter is owed it alone; without one it is added to the
 * supplier's amount.
 */
export async function priceBoulder(tx: Tx, i: PricingInput): Promise<PricedEntry> {
  const hasSupplier = i.supplierId !== null;
  const serverPriced = i.hideMoney || (hasSupplier && i.typedRatePaise === undefined);
  const rates = hasSupplier
    ? await boulderRatesFor(tx, i.accountId, i.supplierId!, i.plantId, i.businessDate)
    : [];
  const matched = hasSupplier
    ? pickBoulderRate(rates, {
        plantId: i.plantId,
        supplierId: i.supplierId!,
        billing: i.billing,
        businessDate: i.businessDate,
      })
    : undefined;

  if (hasSupplier && serverPriced && !matched) {
    return { ratePaise: 0, rateId: null, transportPaise: 0, amountPaise: 0, pricingSource: "rate_missing" };
  }

  const ratePaise = serverPriced ? (matched?.ratePaise ?? 0) : (i.typedRatePaise ?? 0);
  let transportPaise = i.typedTransportPaise;
  if (transportPaise === undefined && i.transporterId) {
    const freight = await transporterFreight(tx, i.accountId, i.transporterId);
    transportPaise =
      boulderFreightPaise(freight, {
        billing: i.billing,
        tonsMilli: i.tonsMilli,
        businessDate: i.businessDate,
      }) ?? undefined;
  }
  transportPaise ??= matched?.transportPaise ?? 0;

  const priced = priceBoulderEntry({
    billing: i.billing,
    tonsMilli: i.tonsMilli,
    ratePaise,
    transportPaise,
    hasSupplier,
    hasTransporter: i.transporterId !== null,
  });
  return {
    ratePaise: hasSupplier ? ratePaise : 0,
    rateId: serverPriced && matched ? matched.id : null,
    transportPaise: priced.transportPaise,
    amountPaise: priced.supplierPaise,
    pricingSource: serverPriced ? "server" : "device",
  };
}
