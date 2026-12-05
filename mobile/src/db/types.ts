/** Row shapes as stored (spec §2). Money in pesewas, times in Unix ms. */

export type AccountKind = 'momo' | 'bank' | 'cash' | 'other';
export type Provider = 'mtn' | 'telecel' | 'at' | 'gcb';
export type CategoryKind = 'expense' | 'income';
export type TxKind = 'expense' | 'income' | 'transfer';
export type TxSource = 'manual' | 'sms';

export type Account = {
  id: number;
  name: string;
  kind: AccountKind;
  provider: Provider | null;
  phone_number: string | null;
  holder_name: string | null;
  /** Mobile money: SIM its messages arrive on (0 = SIM 1, 1 = SIM 2). Schema v2. */
  sim_slot: 0 | 1 | null;
  initial: string;
  color: string;
  opening_balance: number;
  opening_at: number;
  sort_order: number;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
};

export type Category = {
  id: number;
  name: string;
  emoji: string;
  color: string;
  kind: CategoryKind;
  description: string | null;
  system_key: string | null;
  hidden: 0 | 1;
  sort_order: number;
  archived_at: number | null;
  created_at: number;
};

export type Transaction = {
  id: number;
  kind: TxKind;
  amount: number;
  account_id: number;
  to_account_id: number | null;
  category_id: number | null;
  occurred_at: number;
  payee: string | null;
  note: string | null;
  parent_id: number | null;
  source: TxSource;
  created_at: number;
  updated_at: number;
};

export type Budget = {
  id: number;
  category_id: number;
  kind: 'expense';
  amount: number;
  warn_pct: number | null;
  rollover: 0 | 1;
  created_at: number;
  updated_at: number;
};

export type BudgetPeriodRow = {
  budget_id: number;
  period_start: number;
  amount: number;
  carry: number;
};

/** A validation problem the UI can show. `field` says which input to highlight. */
export class DataError extends Error {
  readonly code: string;
  readonly field?: string;

  constructor(code: string, message: string, field?: string) {
    super(message);
    this.name = 'DataError';
    this.code = code;
    this.field = field;
  }
}
