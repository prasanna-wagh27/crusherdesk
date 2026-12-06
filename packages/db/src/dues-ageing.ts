import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { invoices, parties, partyPostings, trips } from "./schema/index.ts";

export function ageingPostings(
  tx: Tx,
  scope: { accountId: string; plants: string[]; asOf: string; partyId?: string; limit?: number },
) {
  const p = partyPostings;
  // Opening entries already post on their due date. On a historical view before a bill
  // was dated, the trip was still unbilled and keeps its dispatch date.
  const date = sql<string>`coalesce(${invoices.invoiceDate}, ${p.businessDate})`;
  const query = tx
    .select({
      partyId: p.partyId,
      name: parties.name,
      creditDays: parties.creditDays,
      businessDate: date,
      debitPaise: p.debitPaise,
      creditPaise: p.creditPaise,
    })
    .from(p)
    .innerJoin(parties, and(eq(parties.accountId, p.accountId), eq(parties.id, p.partyId)))
    .leftJoin(
      trips,
      and(
        eq(p.sourceType, "trip"),
        eq(trips.accountId, p.accountId),
        eq(trips.id, p.sourceId),
        isNull(trips.deletedAt),
      ),
    )
    .leftJoin(
      invoices,
      and(
        eq(invoices.accountId, p.accountId),
        eq(invoices.id, trips.invoiceId),
        eq(invoices.plantId, trips.plantId),
        eq(invoices.status, "issued"),
        isNull(invoices.deletedAt),
        lte(invoices.invoiceDate, scope.asOf),
      ),
    )
    .where(
      and(
        eq(p.accountId, scope.accountId),
        eq(parties.type, "customer"),
        isNull(parties.deletedAt),
        or(isNull(p.plantId), inArray(p.plantId, scope.plants)),
        lte(p.businessDate, scope.asOf),
        isNull(p.deletedAt),
        scope.partyId ? eq(p.partyId, scope.partyId) : undefined,
      ),
    )
    .orderBy(asc(date), asc(p.serverSeq));
  return scope.limit === undefined ? query : query.limit(scope.limit);
}
