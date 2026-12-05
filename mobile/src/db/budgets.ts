import { budgetStatus, computeCarry, perDayAllowance, usualSpend, type BudgetStatus } from '../lib/budget.ts';
import { pebbleMood, type Mood } from '../lib/mood.ts';
import {
  daysElapsed,
  daysToGo,
  pace,
  periodFor,
  periodName,
  previousPeriod,
  nextPeriod,
  type Period,
} from '../lib/period.ts';
import type { Db } from './db.ts';
import { getMonthStartDay } from './settings.ts';
import { categorySpent, periodTotals, spentByCategory } from './totals.ts';
import { DataError, type Budget, type BudgetPeriodRow, type Category } from './types.ts';

/** Carry is recalculated for the first few days of a period, so late-confirmed SMS count. */
export const CARRY_GRACE_DAYS = 3;
/** Never open more than this many periods back (spec §3.6). */
export const MAX_PERIODS_BACK = 12;

export type BudgetInput = {
  categoryId: number;
  /** Pesewas per period, > 0. */
  amount: number;
  /** 50–100, or null for no warning. Default 80. */
  warnPct?: number | null;
  rollover?: boolean;
};

function validate(b: BudgetInput) {
  if (!Number.isInteger(b.amount) || b.amount <= 0) {
    throw new DataError('invalid_amount', 'Enter a budget above zero.', 'amount');
  }
  const w = b.warnPct;
  if (w != null && (!Number.isInteger(w) || w < 50 || w > 100)) {
    throw new DataError('invalid_warn', 'Warning must be between 50% and 100%.', 'warnPct');
  }
}

/** A budget made any time on a period's first day counts as covering the whole period. */
function coveredWholePeriod(budget: Budget, p: Period): boolean {
  const s = p.start;
  const endOfFirstDay = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1).getTime();
  return budget.created_at < endOfFirstDay;
}

/**
 * Carry into period `p` (spec §3.6). Uses the row for exactly the previous period; if the
 * start day was changed since, there is no such row and carry resets to 0 (spec §3.6).
 */
async function carryFor(tx: Db, budget: Budget, p: Period, startDay: number) {
  const prev = previousPeriod(p, startDay);
  const prevRow = await tx.first<BudgetPeriodRow>(
    'SELECT * FROM budget_periods WHERE budget_id = ? AND period_start = ?',
    [budget.id, prev.start.getTime()],
  );
  return computeCarry({
    rollover: budget.rollover === 1,
    previous: prevRow,
    previousSpent: prevRow ? await categorySpent(tx, budget.category_id, prev.start.getTime(), prev.end.getTime()) : 0,
    previousCovered: coveredWholePeriod(budget, prev),
    amount: budget.amount,
  });
}

/**
 * Open `budget_periods` rows for every budget up to and including the current period
 * (spec §2.4b, §3.6). Rows are frozen once opened, except the current row's carry during the
 * grace window.
 *
 * Robust to the start day changing and to the phone clock moving backwards: only rows before
 * the current period are used to find where to resume, and the current row is always ensured.
 */
export async function ensureBudgetPeriods(db: Db, now: Date, startDay: number): Promise<void> {
  await db.transaction(async (tx) => {
    const current = periodFor(now, startDay);
    const budgets = await tx.all<Budget>('SELECT * FROM budgets');
    for (const budget of budgets) {
      const open = async (p: Period) => {
        await tx.run(
          'INSERT OR IGNORE INTO budget_periods (budget_id, period_start, amount, carry) VALUES (?, ?, ?, ?)',
          [budget.id, p.start.getTime(), budget.amount, await carryFor(tx, budget, p, startDay)],
        );
      };

      // Fill missed periods between the last row and now: never more than MAX_PERIODS_BACK,
      // and never before the period the budget was created in.
      const last = await tx.first<{ start: number | null }>(
        'SELECT MAX(period_start) AS start FROM budget_periods WHERE budget_id = ? AND period_start < ?',
        [budget.id, current.start.getTime()],
      );
      let earliest = periodFor(new Date(budget.created_at), startDay);
      let floor = current;
      for (let i = 1; i < MAX_PERIODS_BACK; i++) floor = previousPeriod(floor, startDay);
      if (floor.start > earliest.start) earliest = floor;
      let p = last?.start != null ? nextPeriod(periodFor(new Date(last.start), startDay), startDay) : earliest;
      if (p.start < earliest.start) p = earliest;
      // If the last row doesn't line up with today's start day, the start day was changed:
      // don't back-fill periods that overlap the old ones; carry resets (spec §3.6).
      const startDayChanged = last?.start != null && periodFor(new Date(last.start), startDay).start.getTime() !== last.start;
      if (startDayChanged) p = current;
      for (; p.start < current.start; p = nextPeriod(p, startDay)) await open(p);

      await open(current);
      if (daysElapsed(current, now) <= CARRY_GRACE_DAYS) {
        await tx.run('UPDATE budget_periods SET carry = ? WHERE budget_id = ? AND period_start = ?', [
          await carryFor(tx, budget, current, startDay),
          budget.id,
          current.start.getTime(),
        ]);
      }
    }
  });
}

/**
 * Create or change the budget for a category. Fields left undefined keep their current
 * value (new budgets: warn 80%, rollover off). A new amount or rollover setting applies to
 * the current period onwards; missed and closed periods keep the values they had.
 */
export async function upsertBudget(db: Db, input: BudgetInput, now: Date = new Date()): Promise<Budget> {
  validate(input);
  return db.transaction(async (tx) => {
    const startDay = await getMonthStartDay(tx);
    const cat = await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [input.categoryId]);
    if (!cat || cat.kind !== 'expense' || cat.hidden || cat.archived_at != null) {
      throw new DataError('invalid_category', 'Budgets are for spending categories.', 'categoryId');
    }
    // Open any missed periods with the OLD settings before changing anything.
    await ensureBudgetPeriods(tx, now, startDay);

    const existing = await tx.first<Budget>('SELECT * FROM budgets WHERE category_id = ?', [input.categoryId]);
    // Note: warn_pct null means "warning off", so don't use ?? on it.
    const warnPct = input.warnPct !== undefined ? input.warnPct : existing ? existing.warn_pct : 80;
    const rollover = input.rollover !== undefined ? (input.rollover ? 1 : 0) : existing ? existing.rollover : 0;
    const t = now.getTime();
    if (existing) {
      await tx.run('UPDATE budgets SET amount = ?, warn_pct = ?, rollover = ?, updated_at = ? WHERE id = ?', [
        input.amount,
        warnPct,
        rollover,
        t,
        existing.id,
      ]);
    } else {
      await tx.run(
        'INSERT INTO budgets (category_id, amount, warn_pct, rollover, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [input.categoryId, input.amount, warnPct, rollover, t, t],
      );
    }
    const budget = (await tx.first<Budget>('SELECT * FROM budgets WHERE category_id = ?', [input.categoryId]))!;
    await ensureBudgetPeriods(tx, now, startDay); // creates the current row for a new budget
    await tx.run('UPDATE budget_periods SET amount = ? WHERE budget_id = ? AND period_start = ?', [
      budget.amount,
      budget.id,
      periodFor(now, startDay).start.getTime(),
    ]);
    return budget;
  });
}

export function getBudgetForCategory(db: Db, categoryId: number): Promise<Budget | null> {
  return db.first<Budget>('SELECT * FROM budgets WHERE category_id = ?', [categoryId]);
}

/** Spending categories that can take a budget and don't have one yet (for "New budget"). */
export function categoriesWithoutBudget(db: Db): Promise<Category[]> {
  return db.all<Category>(
    `SELECT c.* FROM categories c
     WHERE c.kind = 'expense' AND c.hidden = 0 AND c.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM budgets b WHERE b.category_id = c.id)
     ORDER BY c.sort_order, c.id`,
  );
}

export async function hasAnyBudget(db: Db): Promise<boolean> {
  return (await db.first<{ n: number }>('SELECT EXISTS (SELECT 1 FROM budgets) AS n'))?.n === 1;
}

export async function deleteBudget(db: Db, budgetId: number): Promise<void> {
  await db.transaction((tx) => tx.run('DELETE FROM budgets WHERE id = ?', [budgetId]));
}

export type BudgetLine = {
  budgetId: number;
  categoryId: number;
  name: string;
  emoji: string;
  color: string;
  amount: number;
  carry: number;
  limit: number;
  spent: number;
  left: number;
  status: BudgetStatus;
  warnPct: number | null;
  rollover: boolean;
};

export type Overview = {
  period: Period;
  periodName: string;
  /** Spent across ALL categories (unbudgeted too), spec §3.5. */
  spent: number;
  income: number;
  hasBudgets: boolean;
  /** Σ limits. 0 when there are no budgets. */
  plan: number;
  /** plan − spent (negative = over). Null when there are no budgets. */
  left: number | null;
  daysToGo: number;
  /** 1-based day of the period (1 on the first day). */
  dayOfPeriod: number;
  /** "About GH₵47 a day", whole cedis in pesewas; null when nothing is left or no budgets. */
  perDay: number | null;
  mood: Mood;
  lines: BudgetLine[];
  /** Spending this period in categories without a budget, largest first. It still uses up the plan. */
  outside: { categoryId: number; name: string; emoji: string; color: string; spent: number }[];
};

/** Everything Home and Budgets show for the period containing `now` (spec §3.6, §3.7). */
export async function budgetOverview(db: Db, now: Date = new Date()): Promise<Overview> {
  return db.transaction(async (tx) => {
    const startDay = await getMonthStartDay(tx);
    await ensureBudgetPeriods(tx, now, startDay);
    const period = periodFor(now, startDay);
    const from = period.start.getTime();
    const to = period.end.getTime();

    // Explicit columns: the period row's amount (frozen) is what counts, not budgets.amount.
    const rows = await tx.all<{
      id: number;
      category_id: number;
      warn_pct: number | null;
      rollover: 0 | 1;
      amount: number;
      carry: number;
      name: string;
      emoji: string;
      color: string;
    }>(
      `SELECT b.id, b.category_id, b.warn_pct, b.rollover, bp.amount, bp.carry, c.name, c.emoji, c.color
       FROM budgets b
       JOIN budget_periods bp ON bp.budget_id = b.id AND bp.period_start = ?
       JOIN categories c ON c.id = b.category_id
       ORDER BY c.sort_order, c.id`,
      [from],
    );

    const lines: BudgetLine[] = [];
    for (const r of rows) {
      const spent = await categorySpent(tx, r.category_id, from, to);
      const limit = r.amount + r.carry;
      lines.push({
        budgetId: r.id,
        categoryId: r.category_id,
        name: r.name,
        emoji: r.emoji,
        color: r.color,
        amount: r.amount,
        carry: r.carry,
        limit,
        spent,
        left: limit - spent,
        status: budgetStatus(spent, limit, r.warn_pct),
        warnPct: r.warn_pct,
        rollover: r.rollover === 1,
      });
    }

    const { spent, income } = await periodTotals(tx, from, to);
    const budgeted = new Set(lines.map((l) => l.categoryId));
    const outside = (await spentByCategory(tx, from, to))
      .filter((c) => !budgeted.has(c.category_id))
      .map((c) => ({ categoryId: c.category_id, name: c.name, emoji: c.emoji, color: c.color, spent: c.spent }));
    const hasBudgets = lines.length > 0;
    const plan = lines.reduce((s, l) => s + l.limit, 0);
    const left = hasBudgets ? plan - spent : null;
    const toGo = daysToGo(period, now);
    return {
      period,
      periodName: periodName(period),
      spent,
      income,
      hasBudgets,
      plan,
      left,
      daysToGo: toGo,
      dayOfPeriod: daysElapsed(period, now),
      perDay: left == null ? null : perDayAllowance(left, toGo),
      mood: pebbleMood({
        hasBudgets,
        dayOfPeriod: daysElapsed(period, now),
        spent,
        plan,
        pace: pace(period, now),
        anyBudgetOver: lines.some((l) => l.status === 'over'),
      }),
      lines,
      outside,
    };
  });
}

/** "You usually spend about X on Food" (spec §3.6): last 3 complete periods with spending. */
export async function usualCategorySpend(db: Db, categoryId: number, now: Date = new Date()): Promise<number | null> {
  const startDay = await getMonthStartDay(db);
  let p = previousPeriod(periodFor(now, startDay), startDay);
  const found: number[] = [];
  for (let i = 0; i < MAX_PERIODS_BACK && found.length < 3; i++) {
    const s = await categorySpent(db, categoryId, p.start.getTime(), p.end.getTime());
    if (s > 0) found.push(s);
    p = previousPeriod(p, startDay);
  }
  return usualSpend(found);
}
