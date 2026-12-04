import type { Db } from './db.ts';
import type { Period } from '../lib/period.ts';

/**
 * Spec §3.5: Spent = expense rows (fee rows included) and Income = income rows, both
 * excluding hidden categories (balance adjustments). Transfers never count.
 */
export async function periodTotals(db: Db, from: number, to: number) {
  const row = await db.first<{ spent: number; income: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount END), 0) AS spent,
       COALESCE(SUM(CASE WHEN t.kind = 'income'  THEN t.amount END), 0) AS income
     FROM transactions t JOIN categories c ON c.id = t.category_id
     WHERE c.hidden = 0 AND t.occurred_at >= ? AND t.occurred_at < ?`,
    [from, to],
  );
  const spent = row?.spent ?? 0;
  const income = row?.income ?? 0;
  return { spent, income, kept: income - spent };
}

export const totalsFor = (db: Db, p: Period) => periodTotals(db, p.start.getTime(), p.end.getTime());

/** Spent per category, largest first ("Where it went", spec §3.8). */
export function spentByCategory(db: Db, from: number, to: number) {
  return db.all<{ category_id: number; name: string; emoji: string; color: string; spent: number }>(
    `SELECT c.id AS category_id, c.name, c.emoji, c.color, SUM(t.amount) AS spent
     FROM transactions t JOIN categories c ON c.id = t.category_id
     WHERE t.kind = 'expense' AND c.hidden = 0 AND t.occurred_at >= ? AND t.occurred_at < ?
     GROUP BY c.id ORDER BY spent DESC, c.sort_order`,
    [from, to],
  );
}

/** Spent in one category over [from, to). */
export async function categorySpent(db: Db, categoryId: number, from: number, to: number): Promise<number> {
  const row = await db.first<{ spent: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS spent FROM transactions
     WHERE kind = 'expense' AND category_id = ? AND occurred_at >= ? AND occurred_at < ?`,
    [categoryId, from, to],
  );
  return row?.spent ?? 0;
}
