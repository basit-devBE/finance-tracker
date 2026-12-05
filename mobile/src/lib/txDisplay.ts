import type { ListedTransaction } from '../db/transactions.ts';
import { dayLabel, startOfDay } from './dates.ts';

type AccountNames = Map<number, string>;

/**
 * What a transaction does to the user's money, fees included: income +, expense −,
 * a transfer only costs its fees (moving between your own accounts isn't spending).
 */
export function netEffect(t: Pick<ListedTransaction, 'kind' | 'amount' | 'fee_total'>): number {
  if (t.kind === 'income') return t.amount - t.fee_total;
  if (t.kind === 'expense') return -(t.amount + t.fee_total);
  return -t.fee_total;
}

/** The row's main line: who, else what the user wrote, else the category ("Transfer" for transfers). */
export function txTitle(t: ListedTransaction, accounts: AccountNames): string {
  const written = t.payee?.trim() || t.note?.trim(); // spec §2.3: payee → note → category
  if (written) return written;
  if (t.kind === 'transfer') return 'Transfer';
  return t.category_name ?? (t.kind === 'income' ? 'Income' : 'Expense');
}

/** The row's second line: "Food · GCB Bank", just "GCB Bank" when titled by category, or a transfer's route. */
export function txMeta(t: ListedTransaction, accounts: AccountNames): string {
  const from = accounts.get(t.account_id) ?? 'Removed account';
  if (t.kind === 'transfer') return `${from} → ${accounts.get(t.to_account_id ?? -1) ?? 'Removed account'}`;
  // With nothing written, the title is already the category: don't say it twice.
  if (!(t.note?.trim() || t.payee?.trim())) return from;
  return `${t.category_name ?? 'No category'} · ${from}`;
}

export type DaySection = { key: string; title: string; net: number; data: ListedTransaction[] };

/** Rows (newest first) into day sections with each day's net effect. */
export function groupByDay(rows: ListedTransaction[], now: Date): DaySection[] {
  const sections: DaySection[] = [];
  for (const t of rows) {
    const day = startOfDay(new Date(t.occurred_at));
    const key = String(day.getTime());
    let section = sections[sections.length - 1];
    if (!section || section.key !== key) {
      section = { key, title: dayLabel(day, now), net: 0, data: [] };
      sections.push(section);
    }
    section.data.push(t);
    section.net += netEffect(t);
  }
  return sections;
}
