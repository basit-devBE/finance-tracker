/**
 * Pebble's mood (spec §3.7), checked top to bottom.
 */
export type Mood = 'happy' | 'okay' | 'worried' | 'over';

export function pebbleMood(args: {
  hasBudgets: boolean;
  /** 1-based day of the period (today = 1 on the first day). */
  dayOfPeriod: number;
  /** Total spent this period, pesewas. */
  spent: number;
  /** Sum of budget limits, pesewas. */
  plan: number;
  /** Fraction of the period gone (0–1], counting today. */
  pace: number;
  anyBudgetOver: boolean;
}): Mood {
  const { hasBudgets, dayOfPeriod, spent, plan, pace, anyBudgetOver } = args;
  if (!hasBudgets || plan <= 0) return 'okay';
  if (dayOfPeriod <= 3 && spent === 0) return 'okay';
  const ratio = spent / plan;
  if (ratio > 1) return 'over';
  if (ratio > pace + 0.1 || anyBudgetOver) return 'worried';
  if (ratio < pace - 0.1) return 'happy';
  return 'okay';
}
