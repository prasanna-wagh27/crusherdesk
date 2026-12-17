import { schema, type Tx } from "@crusherdesk/db";
import { newId, producedBrassMilli, tonsPerBrass } from "@crusherdesk/shared";
import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { retirePostings } from "../trips/trip-core.ts";

export type BoulderRow = typeof schema.boulderEntries.$inferSelect;

/**
 * Postings of one boulder entry (Fuel & Boulder spec §3.4), re-derived on every create, edit,
 * cancel, delete and restore:
 *  - the supplier is credited `amount_paise` (we owe it);
 *  - a separate transporter is credited `transport_paise`, and then only that: the transport is
 *    never in the supplier's amount (priceBoulderEntry), so it is never owed twice;
 *  - every active material with a yield gets a produced-stock estimate (unknown tons skip it).
 * A cancelled or deleted entry posts nothing; its paid-now payment row is untouched and stays as a
 * supplier advance (the cash really left the drawer). An entry saved without a rate posts nothing.
 */
export async function deriveBoulderPostings(tx: Tx, e: BoulderRow): Promise<void> {
  const pp = schema.partyPostings;
  const sp = schema.stockPostings;
  await retirePostings(
    tx,
    pp,
    and(eq(pp.accountId, e.accountId), eq(pp.sourceType, "boulder"), eq(pp.sourceId, e.id))!,
  );
  await retirePostings(
    tx,
    sp,
    and(eq(sp.accountId, e.accountId), eq(sp.sourceType, "produced_est"), eq(sp.sourceId, e.id))!,
  );
  if (e.deletedAt || e.status === "cancelled") return;
  const posting = { accountId: e.accountId, plantId: e.plantId, businessDate: e.businessDate };
  const credits = [
    { partyId: e.supplierId, creditPaise: e.amountPaise },
    { partyId: e.transporterId, creditPaise: e.transportPaise },
  ].filter((c): c is { partyId: string; creditPaise: number } => c.partyId !== null && c.creditPaise > 0);
  for (const c of credits)
    await tx.insert(pp).values({ id: newId(), ...posting, sourceType: "boulder", sourceId: e.id, ...c });
  if (!e.tonsMilli) return;
  const m = schema.materials;
  const materials = await tx
    .select()
    .from(m)
    .where(
      and(
        eq(m.accountId, e.accountId),
        isNull(m.deletedAt),
        eq(m.active, true),
        isNotNull(m.yieldBp),
        or(isNull(m.plantId), eq(m.plantId, e.plantId)),
      ),
    );
  const rows = materials
    .map((x) => ({
      materialId: x.id,
      delta: producedBrassMilli(e.tonsMilli!, x.yieldBp!, tonsPerBrass(x.tonsPerBrassMilli)),
    }))
    .filter((x) => x.delta > 0)
    .map((x) => ({
      id: newId(),
      ...posting,
      materialId: x.materialId,
      sourceType: "produced_est",
      sourceId: e.id,
      deltaBrassMilli: x.delta,
    }));
  if (rows.length > 0) await tx.insert(sp).values(rows);
}
