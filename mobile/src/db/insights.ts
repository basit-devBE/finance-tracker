import { percentShares } from '../lib/shares.ts';
import { periodFor, periodName, previousPeriod, type Period } from '../lib/period.ts';
import type { Db } from './db.ts';
import { getMonthStartDay } from './settings.ts';
import { periodTotals, spentByCategory } from './totals.ts';

/** How many months the bar chart shows (spec §3.8: current + previous 5). */
export const MONTHS_SHOWN = 6;

export type MonthBar = { key: number; name: string; spent: number; selected: boolean };
export type CategoryShare = { categoryId: number; name: string; emoji: string; color: string; spent: number; share: number };

export type Insights = {
  period: Period;
  name: string;
  /** 0 = this month, 1 = last month, … */
  offset: number;
  /** Start of the month shown (ms): what the screen remembers, so the 1st doesn't shift it. */
  key: number;
  /** Start of this month (ms). */
  currentKey: number;
  /** Year a month is named in (its last day's), for this month and the one shown. */
  currentYear: number;
  year: number;
  /** There's history before this month, so ‹ makes sense. */
  canGoBack: boolean;
  spent: number;
  income: number;
  kept: number;
  /** Oldest first, ending with the month shown. */
  months: MonthBar[];
  /** Largest first; shares are whole percentages adding up to 100 (spec §3.13). */
  categories: CategoryShare[];
  /**
   * This month: the first n days vs the first n days of last month (n = days so far).
   * Past months: the whole month vs the whole month before. `previousMonthTotal` is the whole
   * month before, so the screen can tell "no history" from "nothing by this point last time".
   */
  comparison: { spent: number; previous: number; previousName: string; partial: boolean; previousMonthTotal: number };
};

const spentIn = async (db: Db, p: Period) => (await periodTotals(db, p.start.getTime(), p.end.getTime())).spent;

/**
 * Everything the Insights tab shows for one month (spec §3.8). `monthStart` picks the month
 * (any moment inside it); null means this month.
 */
export async function insightsFor(db: Db, monthStart: number | null, now: Date = new Date()): Promise<Insights> {
  const startDay = await getMonthStartDay(db);
  const current = periodFor(now, startDay);
  const asked = monthStart == null ? current : periodFor(new Date(Math.min(monthStart, now.getTime())), startDay);
  let period = current;
  let offset = 0;
  while (period.start.getTime() > asked.start.getTime() && offset < 120) {
    period = previousPeriod(period, startDay);
    offset++;
  }
  const from = period.start.getTime();
  const to = period.end.getTime();

  const [totals, byCategory, earliest] = await Promise.all([
    periodTotals(db, from, to),
    spentByCategory(db, from, to),
    // Same filter as the totals (§3.5): transfers and hidden adjustments don't make a month worth showing.
    db.first<{ t: number | null }>(
      `SELECT MIN(t.occurred_at) AS t FROM transactions t JOIN categories c ON c.id = t.category_id
       WHERE c.hidden = 0 AND t.kind IN ('expense', 'income')`,
    ),
  ]);

  const months: MonthBar[] = [];
  let p = period;
  for (let i = 0; i < MONTHS_SHOWN; i++) {
    months.unshift({ key: p.start.getTime(), name: periodName(p), spent: await spentIn(db, p), selected: i === 0 });
    p = previousPeriod(p, startDay);
  }

  const prev = previousPeriod(period, startDay);
  const partial = offset === 0;
  const previousMonthTotal = months.length > 1 ? months[months.length - 2].spent : await spentIn(db, prev);
  // This month so far vs last month up to the same point: same days AND same time of day,
  // capped at last month's end (spec §3.8).
  const elapsed = now.getTime() - period.start.getTime();
  const windowEnd = Math.min(prev.start.getTime() + elapsed, prev.end.getTime());
  const previous = partial
    ? (await periodTotals(db, prev.start.getTime(), windowEnd)).spent
    : previousMonthTotal;

  const shares = percentShares(byCategory.map((c) => c.spent));
  return {
    period,
    name: periodName(period),
    offset,
    key: period.start.getTime(),
    currentKey: current.start.getTime(),
    currentYear: new Date(current.end.getTime() - 1).getFullYear(),
    year: new Date(period.end.getTime() - 1).getFullYear(),
    canGoBack: earliest?.t != null && earliest.t < from,
    spent: totals.spent,
    income: totals.income,
    kept: totals.kept,
    months,
    categories: byCategory.map((c, i) => ({
      categoryId: c.category_id,
      name: c.name,
      emoji: c.emoji,
      color: c.color,
      spent: c.spent,
      share: shares[i],
    })),
    comparison: { spent: totals.spent, previous, previousName: periodName(prev), partial, previousMonthTotal },
  };
}
