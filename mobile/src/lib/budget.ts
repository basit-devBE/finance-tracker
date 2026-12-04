/**
 * Pure budget maths (spec §3.6). Everything is in integer pesewas.
 */

export type BudgetStatus = 'ok' | 'warning' | 'over';

/** Carry-over is capped at one month's amount, so a budget can never start above 2× (spec §3.6). */
export function computeCarry(args: {
  rollover: boolean;
  /** The previous period's frozen row, if one exists. */
  previous: { amount: number; carry: number } | null;
  /** Spending in that previous period. */
  previousSpent: number;
  /** True only if the budget existed for the whole previous period. */
  previousCovered: boolean;
  /** This period's budget amount. */
  amount: number;
}): number {
  const { rollover, previous, previousSpent, previousCovered, amount } = args;
  if (!rollover || !previous || !previousCovered) return 0;
  const leftover = previous.amount + previous.carry - previousSpent;
  return Math.min(amount, Math.max(0, leftover));
}

/** Integer maths, so 80% of an odd limit never rounds the wrong way: spent×100 ≥ warn×limit. */
export function budgetStatus(spent: number, limit: number, warnPct: number | null): BudgetStatus {
  if (spent > limit) return 'over';
  if (warnPct != null && spent * 100 >= warnPct * limit) return 'warning';
  return 'ok';
}

/**
 * "About GH₵47 a day": left ÷ max(daysToGo, 1), rounded **down** to whole cedis.
 * Returns null when there's nothing left (the line is hidden).
 */
export function perDayAllowance(left: number, daysToGo: number): number | null {
  if (left <= 0) return null;
  const perDay = Math.floor(left / Math.max(daysToGo, 1));
  return perDay - (perDay % 100);
}

/**
 * "You usually spend about X": average of the last up-to-3 complete periods that had any
 * spending, rounded to the nearest GH₵10. Null when there's no history.
 */
export function usualSpend(previousPeriodsSpent: number[]): number | null {
  const withData = previousPeriodsSpent.filter((v) => v > 0).slice(0, 3);
  if (withData.length === 0) return null;
  const avg = withData.reduce((a, b) => a + b, 0) / withData.length;
  return Math.round(avg / 1000) * 1000;
}
