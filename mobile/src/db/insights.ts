import { percentShares } from '../lib/shares.ts';
import { comparisonWindow, periodFor, periodName, previousPeriod, type Period } from '../lib/period.ts';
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
   * Past months: the whole month vs the whole month before. Null with no spending last time.
   */
  comparison: { spent: number; previous: number; previousName: string; partial: boolean } | null;
};

const spentIn = async (db: Db, p: Period) => (await periodTotals(db, p.start.getTime(), p.end.getTime())).spent;

/** Everything the Insights tab shows for one month (spec §3.8). */
export async function insightsFor(db: Db, offset: number, now: Date = new Date()): Promise<Insights> {
  const startDay = await getMonthStartDay(db);
  let period = periodFor(now, startDay);
  for (let i = 0; i < offset; i++) period = previousPeriod(period, startDay);
  const from = period.start.getTime();
  const to = period.end.getTime();

  const [totals, byCategory, earliest] = await Promise.all([
    periodTotals(db, from, to),
    spentByCategory(db, from, to),
    db.first<{ t: number | null }>('SELECT MIN(occurred_at) AS t FROM transactions WHERE parent_id IS NULL'),
  ]);

  const months: MonthBar[] = [];
  let p = period;
  for (let i = 0; i < MONTHS_SHOWN; i++) {
    months.unshift({ key: p.start.getTime(), name: periodName(p), spent: await spentIn(db, p), selected: i === 0 });
    p = previousPeriod(p, startDay);
  }

  const prev = previousPeriod(period, startDay);
  const partial = offset === 0;
  const window = partial ? comparisonWindow(period, now, startDay) : prev;
  const previous = await spentIn(db, window);
  // "So far" this month: everything up to now (future-dated entries can't be made).
  const spentSoFar = totals.spent;

  const shares = percentShares(byCategory.map((c) => c.spent));
  return {
    period,
    name: periodName(period),
    offset,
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
    comparison: previous > 0 ? { spent: spentSoFar, previous, previousName: periodName(prev), partial } : null,
  };
}
