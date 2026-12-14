import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import { AppError, businessDateIST } from "@crusherdesk/shared";
import { and, asc, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { assertInHistory, type Member } from "../member.ts";
import { assertMoneyViewer } from "./ledger.ts";

export const CashbookQuery = z.object({ plant: z.uuid(), date: z.iso.date().optional() });

/** Σ cash_postings of a plant up to and including `date` (Cash in Hand at the end of that day). */
export async function cashInHand(
  tx: Tx,
  accountId: string,
  plantId: string,
  date: string,
  before = false,
): Promise<number> {
  const cp = schema.cashPostings;
  const [r] = await tx
    .select({ n: sql<string>`coalesce(sum(${cp.amountPaise}), 0)` })
    .from(cp)
    .where(
      and(
        eq(cp.accountId, accountId),
        eq(cp.plantId, plantId),
        before ? lt(cp.businessDate, date) : sql`${cp.businessDate} <= ${date}`,
        isNull(cp.deletedAt),
      ),
    );
  return Number(r!.n);
}

/**
 * GET /v1/cashbook?plant&date: opening, the day's cash postings, Cash in Hand, and the day's
 * closing. A day nobody closed is still open, and the next day opens with the computed balance (35).
 */
export async function cashbook(db: Db, member: Member, q: z.infer<typeof CashbookQuery>) {
  assertMoneyViewer(member);
  if (!member.plantIds.includes(q.plant)) throw new AppError("forbidden");
  const date = q.date ?? businessDateIST(new Date());
  assertInHistory(member, date);
  const cp = schema.cashPostings;
  return withTenant(db, member.accountId, async (tx) => {
    const opening = await cashInHand(tx, member.accountId, q.plant, date, true);
    const postings = await tx
      .select({
        source_type: cp.sourceType,
        source_id: cp.sourceId,
        amount_paise: cp.amountPaise,
        party_id: schema.payments.partyId,
        direction: schema.payments.direction,
        category: sql<
          string | null
        >`coalesce(${schema.expenses.category}, case when ${cp.sourceType} = 'fuel' then 'diesel' end)`,
        kind: schema.cashTransfers.kind,
        recipient_name: schema.users.name,
      })
      .from(cp)
      .leftJoin(schema.payments, and(eq(cp.sourceType, "payment"), eq(schema.payments.id, cp.sourceId)))
      .leftJoin(schema.expenses, and(eq(cp.sourceType, "expense"), eq(schema.expenses.id, cp.sourceId)))
      .leftJoin(
        schema.cashTransfers,
        and(
          eq(cp.sourceType, "transfer"),
          eq(schema.cashTransfers.accountId, cp.accountId),
          eq(schema.cashTransfers.id, cp.sourceId),
        ),
      )
      .leftJoin(
        schema.memberships,
        and(
          eq(schema.memberships.accountId, cp.accountId),
          eq(schema.memberships.userId, schema.cashTransfers.toUserId),
        ),
      )
      .leftJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(cp.accountId, member.accountId),
          eq(cp.plantId, q.plant),
          eq(cp.businessDate, date),
          isNull(cp.deletedAt),
        ),
      )
      .orderBy(asc(cp.serverSeq), asc(cp.id));
    const p = schema.payments;
    const e = schema.expenses;
    const nonCashPayments = await tx
      .select({
        id: p.id,
        method: p.method,
        direction: p.direction,
        amount_paise: p.amountPaise,
      })
      .from(p)
      .where(
        and(
          eq(p.accountId, member.accountId),
          eq(p.plantId, q.plant),
          eq(p.businessDate, date),
          isNull(p.deletedAt),
          ne(p.method, "cash"),
        ),
      )
      .orderBy(asc(p.serverSeq), asc(p.id));
    const nonCashExpenses = await tx
      .select({
        id: e.id,
        method: e.method,
        category: e.category,
        amount_paise: e.amountPaise,
      })
      .from(e)
      .where(
        and(
          eq(e.accountId, member.accountId),
          eq(e.plantId, q.plant),
          eq(e.businessDate, date),
          isNull(e.deletedAt),
          ne(e.method, "cash"),
        ),
      )
      .orderBy(asc(e.serverSeq), asc(e.id));
    // Diesel paid by UPI does not touch the drawer: it shows under Bank/UPI like other non-cash money (spec §4.2).
    const f = schema.fuelEntries;
    const nonCashFuel = await tx
      .select({ id: f.id, method: f.payMethod, amount_paise: f.amountPaise })
      .from(f)
      .where(
        and(
          eq(f.accountId, member.accountId),
          eq(f.plantId, q.plant),
          eq(f.businessDate, date),
          isNull(f.deletedAt),
          eq(f.status, "active"),
          eq(f.payMethod, "upi"),
        ),
      )
      .orderBy(asc(f.serverSeq), asc(f.id));
    const dc = schema.dayClosings;
    const [closing] = await tx
      .select()
      .from(dc)
      .where(and(eq(dc.accountId, member.accountId), eq(dc.plantId, q.plant), eq(dc.businessDate, date)));
    const cashIn = postings.filter((p) => p.amount_paise > 0).reduce((n, p) => n + p.amount_paise, 0);
    const cashOut = postings.filter((p) => p.amount_paise < 0).reduce((n, p) => n - p.amount_paise, 0);
    return {
      plant_id: q.plant,
      business_date: date,
      opening_paise: opening,
      postings,
      non_cash_payments: nonCashPayments,
      non_cash_expenses: nonCashExpenses,
      non_cash_fuel: nonCashFuel,
      cash_in_paise: cashIn,
      cash_out_paise: cashOut,
      cash_in_hand_paise: opening + cashIn - cashOut,
      closed: closing !== undefined && closing.reopenedAt === null,
      closing: closing ? closingView(closing) : null,
    };
  });
}

export function closingView(c: typeof schema.dayClosings.$inferSelect) {
  return {
    id: c.id,
    plant_id: c.plantId,
    business_date: c.businessDate,
    expected_cash_paise: c.expectedCashPaise,
    counted_cash_paise: c.countedCashPaise,
    difference_paise: c.differencePaise,
    difference_reason: c.differenceReason,
    closed_by: c.closedBy,
    closed_server_at: c.closedServerAt,
    reopened_at: c.reopenedAt,
    reopened_by: c.reopenedBy,
  };
}
