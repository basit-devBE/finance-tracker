import type { Db } from './db.ts';

/** First-launch categories (spec §2.2). Order here is the display order. */
export const SEED_CATEGORIES = [
  // Expense
  { name: 'Food', emoji: '🍗', color: 'honey', kind: 'expense', description: 'Groceries, chop bar, eating out' },
  { name: 'Transport', emoji: '🚌', color: 'sky', kind: 'expense', description: 'Trotro, Bolt, fuel' },
  { name: 'Airtime & data', emoji: '📶', color: 'lime', kind: 'expense' },
  { name: 'Bills', emoji: '💡', color: 'coral', kind: 'expense', description: 'ECG, water, rent' },
  { name: 'Sending', emoji: '↗️', color: 'violet', kind: 'expense', description: 'MoMo to friends & family', systemKey: 'sending' },
  { name: 'Fun', emoji: '🎉', color: 'violet', kind: 'expense' },
  { name: 'Fees & charges', emoji: '🧾', color: 'sky', kind: 'expense', description: 'MoMo fees, E-levy', systemKey: 'fees' },
  { name: 'Shopping', emoji: '🛍️', color: 'honey', kind: 'expense' },
  { name: 'Health', emoji: '❤️', color: 'coral', kind: 'expense' },
  // Income
  { name: 'Salary', emoji: '💼', color: 'mint', kind: 'income' },
  { name: 'Received', emoji: '↙️', color: 'mint', kind: 'income', systemKey: 'received' },
  { name: 'Gift', emoji: '🎁', color: 'honey', kind: 'income' },
  { name: 'Other income', emoji: '✨', color: 'violet', kind: 'income' },
  // Hidden: balance fixes (never in pickers or totals)
  { name: 'Balance adjustment', emoji: '⚖️', color: 'sky', kind: 'expense', systemKey: 'adjustment_out', hidden: true },
  { name: 'Balance adjustment', emoji: '⚖️', color: 'sky', kind: 'income', systemKey: 'adjustment_in', hidden: true },
] as const satisfies readonly {
  name: string;
  emoji: string;
  color: string;
  kind: 'expense' | 'income';
  description?: string;
  systemKey?: string;
  hidden?: boolean;
}[];

/** Default settings (spec §2.7). Only keys with a default are stored up front. */
export const DEFAULT_SETTINGS: Record<string, string> = {
  onboarding_done: '0',
  month_start_day: '1',
  sms_enabled: '0',
  sms_auto_add: '0',
  app_lock: '0',
};

export async function seed(tx: Db, now: number) {
  let order = 0;
  for (const c of SEED_CATEGORIES) {
    const desc = 'description' in c ? c.description : null;
    const systemKey = 'systemKey' in c ? c.systemKey : null;
    const hidden = 'hidden' in c && c.hidden ? 1 : 0;
    await tx.run(
      `INSERT INTO categories (name, emoji, color, kind, description, system_key, hidden, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.name, c.emoji, c.color, c.kind, desc, systemKey, hidden, order++, now],
    );
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await tx.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }
}
