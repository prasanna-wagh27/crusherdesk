/**
 * Customer ageing (docs/spec/calc-posting.md "Derived figures", BRD v3.2 buckets).
 * Credits are applied to the oldest debits first (FIFO); whatever debit is left is unpaid and
 * ages from its own date. Integer paise throughout.
 */

/** Upper age bound in days (inclusive) of each bucket; the last bucket is open-ended. */
export const AGEING_BUCKET_LIMITS = [30, 60, 90, 180, 365] as const;
export const AGEING_BUCKET_LABELS = ["0-30", "31-60", "61-90", "91-180", "181-365", "365+"] as const;

export interface AgeingPosting {
  businessDate: string; // YYYY-MM-DD
  debitPaise: number;
  creditPaise: number;
}

export interface Ageing {
  /** Σ debit − Σ credit; negative = the customer has paid in advance (29). */
  balancePaise: number;
  /** Unpaid debit per bucket, same order as AGEING_BUCKET_LABELS. All zero for an advance. */
  bucketsPaise: number[];
  /** Date of the oldest debit that is not fully paid; null when nothing is due. */
  oldestUnpaidDate: string | null;
  /** Days between that date and `asOf`, 0 when nothing is due. */
  oldestUnpaidDays: number;
}

const DAY_MS = 86_400_000;

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function bucketIndex(ageDays: number): number {
  const i = AGEING_BUCKET_LIMITS.findIndex((limit) => ageDays <= limit);
  return i === -1 ? AGEING_BUCKET_LIMITS.length : i;
}

/** Postings must already be limited to the plants and dates the caller may see. */
export function fifoAgeing(postings: readonly AgeingPosting[], asOf: string): Ageing {
  const ordered = [...postings].sort((a, b) =>
    a.businessDate < b.businessDate ? -1 : a.businessDate > b.businessDate ? 1 : 0,
  );
  let credit = ordered.reduce((n, p) => n + p.creditPaise, 0);
  const debitTotal = ordered.reduce((n, p) => n + p.debitPaise, 0);
  const bucketsPaise = AGEING_BUCKET_LIMITS.map(() => 0).concat(0);
  let oldest: string | null = null;
  for (const p of ordered) {
    if (p.debitPaise === 0) continue;
    const applied = Math.min(credit, p.debitPaise);
    credit -= applied;
    const unpaid = p.debitPaise - applied;
    if (unpaid === 0) continue;
    oldest ??= p.businessDate;
    const i = bucketIndex(Math.max(0, daysBetween(p.businessDate, asOf)));
    bucketsPaise[i] = (bucketsPaise[i] ?? 0) + unpaid;
  }
  return {
    balancePaise: debitTotal - ordered.reduce((n, p) => n + p.creditPaise, 0),
    bucketsPaise,
    oldestUnpaidDate: oldest,
    oldestUnpaidDays: oldest ? Math.max(0, daysBetween(oldest, asOf)) : 0,
  };
}

/** Days past the credit period: positive means overdue, 0 when within terms or nothing is due. */
export function overdueDays(ageing: Ageing, creditDays: number | null): number {
  return Math.max(0, ageing.oldestUnpaidDays - (creditDays ?? 0));
}
