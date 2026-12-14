import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, can } from "@crusherdesk/shared";
import { and, asc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { type Member, reportRange } from "../member.ts";

/** Ledger, cash book and day closing are money views: owner, partner, accountant; never Hide Money (50, 51). */
export function assertMoneyViewer(member: Member): void {
  if (!can(member, "reports.view") || member.hideMoney) throw new AppError("forbidden");
}

export const LedgerQuery = z
  .object({ plant: z.uuid().optional(), from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ["to"], message: "before_from" });

/**
 * GET /v1/parties/:id/ledger: postings of one party with a running balance (debit − credit,
 * negative = advance, 29). Opening = everything before `from`. Only postings of the member's
 * plants (and plant-less ones such as opening dues) are shown (53). Without dates it covers the
 * last 30 days; `from` never reaches past the member's history window.
 */
export async function partyLedger(db: Db, member: Member, partyId: string, q: z.infer<typeof LedgerQuery>) {
  assertMoneyViewer(member);
  if (q.plant && !member.plantIds.includes(q.plant)) throw new AppError("forbidden");
  const plants = q.plant ? [q.plant] : member.plantIds;
  const { from, to } = reportRange(member, q);
  const pp = schema.partyPostings;
  const scope = and(
    eq(pp.accountId, member.accountId),
    eq(pp.partyId, partyId),
    or(isNull(pp.plantId), inArray(pp.plantId, plants)),
    isNull(pp.deletedAt),
  );
  return withTenant(db, member.accountId, async (tx) => {
    const [party] = await tx
      .select({ id: schema.parties.id, name: schema.parties.name, type: schema.parties.type })
      .from(schema.parties)
      .where(
        and(
          eq(schema.parties.accountId, member.accountId),
          eq(schema.parties.id, partyId),
          isNull(schema.parties.deletedAt),
        ),
      );
    if (!party) throw new AppError("not_found", { entity: "party" });

    const [o] = await tx
      .select({ n: sql<string>`coalesce(sum(${pp.debitPaise} - ${pp.creditPaise}), 0)` })
      .from(pp)
      .where(and(scope, lt(pp.businessDate, from)));
    const opening = Number(o!.n);
    const rows = await tx
      .select({
        business_date: pp.businessDate,
        source_type: pp.sourceType,
        source_id: pp.sourceId,
        debit_paise: pp.debitPaise,
        credit_paise: pp.creditPaise,
        challan_no: schema.trips.challanNo,
        method: schema.payments.method,
        direction: schema.payments.direction,
      })
      .from(pp)
      .leftJoin(
        schema.trips,
        and(inArray(pp.sourceType, ["trip", "freight_payable"]), eq(schema.trips.id, pp.sourceId)),
      )
      .leftJoin(schema.payments, and(eq(pp.sourceType, "payment"), eq(schema.payments.id, pp.sourceId)))
      .where(and(scope, gte(pp.businessDate, from), lte(pp.businessDate, to)))
      .orderBy(asc(pp.businessDate), asc(pp.serverSeq), asc(pp.id));

    let balance = opening;
    const lines = rows.map((r) => {
      balance += r.debit_paise - r.credit_paise;
      return { ...r, balance_paise: balance };
    });
    return {
      party,
      from,
      to,
      opening_paise: opening,
      rows: lines,
      closing_paise: balance,
    };
  });
}
