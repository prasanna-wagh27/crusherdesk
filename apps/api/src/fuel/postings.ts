import { schema, type Tx } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { retirePostings } from "../trips/trip-core.ts";

export type FuelRow = typeof schema.fuelEntries.$inferSelect;

/**
 * Postings of one diesel entry (Fuel & Boulder spec §4.2), re-derived on every create, edit, cancel,
 * delete and restore:
 *  - Credit: the pump (a supplier party) is credited the amount, and nothing touches the cash book;
 *  - Cash: −amount in the cash book, like an expense (the drawer really lost it);
 *  - UPI: nothing (the amount shows under Bank/UPI in the reports);
 *  - no amount (own diesel): nothing.
 * A cancelled or deleted entry retires its postings (soft delete, so devices drop their copy).
 * `payments` stays the only payment posting source: nothing here writes a payments row.
 */
export async function deriveFuelPostings(tx: Tx, e: FuelRow): Promise<void> {
  const pp = schema.partyPostings;
  const cp = schema.cashPostings;
  await retirePostings(
    tx,
    pp,
    and(eq(pp.accountId, e.accountId), eq(pp.sourceType, "fuel"), eq(pp.sourceId, e.id))!,
  );
  await retirePostings(
    tx,
    cp,
    and(eq(cp.accountId, e.accountId), eq(cp.sourceType, "fuel"), eq(cp.sourceId, e.id))!,
  );
  if (e.deletedAt || e.status === "cancelled" || !e.amountPaise || !e.payMethod) return;
  if (e.payMethod === "credit" && e.supplierId) {
    await tx.insert(pp).values({
      id: newId(),
      accountId: e.accountId,
      plantId: e.plantId,
      partyId: e.supplierId,
      sourceType: "fuel",
      sourceId: e.id,
      businessDate: e.businessDate,
      creditPaise: e.amountPaise,
    });
  } else if (e.payMethod === "cash") {
    await tx.insert(cp).values({
      id: newId(),
      accountId: e.accountId,
      plantId: e.plantId,
      sourceType: "fuel",
      sourceId: e.id,
      businessDate: e.businessDate,
      amountPaise: -e.amountPaise,
    });
  }
}
