import type { BindValue, Db } from './db.ts';
import { DataError, type Account, type Category, type Transaction, type TxKind, type TxSource } from './types.ts';

/** Fee rows are told apart by their note (spec §3.3: one row per fee type). */
export const FEE_NOTE = 'Fee';
export const ELEVY_NOTE = 'E-levy';

export type TransactionInput = {
  kind: TxKind;
  /** Pesewas, > 0. */
  amount: number;
  accountId: number;
  /** Transfers only. */
  toAccountId?: number | null;
  /** Required for expense/income; must be null for transfers. */
  categoryId?: number | null;
  occurredAt: number;
  payee?: string | null;
  note?: string | null;
  source?: TxSource;
  /** Pesewas, ≥ 0. Stored as separate expense rows in Fees & charges. */
  fee?: number;
  elevy?: number;
  /** Remember this category for the payee (default true; spec §2.6). */
  learnPayee?: boolean;
};

type Options = {
  /** Internal: allow the hidden balance-adjustment categories (Phase 8 balance fixes). */
  allowHidden?: boolean;
};

const nonNegativeInt = (n: number) => Number.isInteger(n) && n >= 0;

/**
 * `previous` is the stored row when editing. Archived accounts/categories (and hidden
 * categories) are refused only when newly chosen, so old entries that use them stay editable.
 */
async function validate(tx: Db, t: TransactionInput, { allowHidden = false }: Options, previous?: Transaction) {
  const isNew = (field: 'account_id' | 'to_account_id' | 'category_id', value: number | null | undefined) =>
    !previous || previous[field] !== (value ?? null);
  if (!Number.isInteger(t.amount) || t.amount <= 0) {
    throw new DataError('invalid_amount', 'Enter an amount above zero.', 'amount');
  }
  for (const [field, v] of [['fee', t.fee], ['elevy', t.elevy]] as const) {
    if (v !== undefined && !nonNegativeInt(v)) throw new DataError('invalid_fee', 'Fees can’t be negative.', field);
  }
  if (!Number.isInteger(t.occurredAt)) throw new DataError('invalid_date', 'Pick a date.', 'occurredAt');

  const account = await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [t.accountId]);
  if (!account) throw new DataError('account_missing', 'Pick an account.', 'accountId');
  if (account.archived_at != null && isNew('account_id', t.accountId)) {
    throw new DataError('account_archived', 'That account is archived.', 'accountId');
  }

  if (t.kind === 'transfer') {
    if (t.categoryId != null) throw new DataError('transfer_category', 'Transfers don’t have a category.', 'categoryId');
    if (t.toAccountId == null) throw new DataError('to_account_missing', 'Pick where the money went.', 'toAccountId');
    if (t.toAccountId === t.accountId) {
      throw new DataError('same_account', 'Pick two different accounts.', 'toAccountId');
    }
    const to = await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [t.toAccountId]);
    if (!to) throw new DataError('to_account_missing', 'Pick where the money went.', 'toAccountId');
    if (to.archived_at != null && isNew('to_account_id', t.toAccountId)) {
      throw new DataError('account_archived', 'That account is archived.', 'toAccountId');
    }
    return;
  }

  if (t.toAccountId != null) throw new DataError('not_transfer', 'Only transfers have a second account.', 'toAccountId');
  if (t.categoryId == null) throw new DataError('category_missing', 'Pick a category.', 'categoryId');
  const cat = await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [t.categoryId]);
  if (!cat) throw new DataError('category_missing', 'Pick a category.', 'categoryId');
  if (cat.kind !== t.kind) throw new DataError('category_kind', `That’s not an ${t.kind} category.`, 'categoryId');
  if (cat.hidden && !allowHidden && isNew('category_id', t.categoryId)) {
    throw new DataError('category_hidden', 'Pick a category.', 'categoryId');
  }
  if (cat.archived_at != null && isNew('category_id', t.categoryId)) {
    throw new DataError('category_archived', 'That category is archived.', 'categoryId');
  }
}

async function feesCategoryId(tx: Db): Promise<number> {
  const row = await tx.first<{ id: number }>("SELECT id FROM categories WHERE system_key = 'fees'");
  if (!row) throw new Error('Fees & charges category missing; seed did not run.');
  return row.id;
}

/** Create, update or remove one fee row of a parent (amount 0 removes it). */
async function setFeeRow(tx: Db, parent: Transaction, note: string, amount: number, now: number) {
  const existing = await tx.first<{ id: number }>(
    'SELECT id FROM transactions WHERE parent_id = ? AND note = ?',
    [parent.id, note],
  );
  if (amount === 0) {
    if (existing) await tx.run('DELETE FROM transactions WHERE id = ?', [existing.id]);
    return;
  }
  if (existing) {
    await tx.run('UPDATE transactions SET amount = ?, updated_at = ? WHERE id = ?', [amount, now, existing.id]);
    return;
  }
  await tx.run(
    `INSERT INTO transactions (kind, amount, account_id, category_id, occurred_at, payee, note, parent_id,
       source, created_at, updated_at)
     VALUES ('expense', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    [amount, parent.account_id, await feesCategoryId(tx), parent.occurred_at, note, parent.id, parent.source, now, now],
  );
}

/** Remember the category for this payee, per kind (spec §2.6). */
async function learnPayee(tx: Db, t: Transaction, now: number) {
  if (!t.payee?.trim() || t.kind === 'transfer' || t.category_id == null) return;
  await tx.run(
    `INSERT INTO payee_rules (payee_key, kind, category_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(payee_key, kind) DO UPDATE SET category_id = excluded.category_id, updated_at = excluded.updated_at`,
    [t.payee.trim().toLowerCase(), t.kind, t.category_id, now],
  );
}

export async function createTransaction(
  db: Db,
  input: TransactionInput,
  now: number = Date.now(),
  options: Options = {},
): Promise<Transaction> {
  return db.transaction(async (tx) => {
    await validate(tx, input, options);
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO transactions (kind, amount, account_id, to_account_id, category_id, occurred_at, payee, note,
         source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.kind,
        input.amount,
        input.accountId,
        input.kind === 'transfer' ? (input.toAccountId ?? null) : null,
        input.kind === 'transfer' ? null : (input.categoryId ?? null),
        input.occurredAt,
        input.payee?.trim() || null,
        input.note?.trim() || null,
        input.source ?? 'manual',
        now,
        now,
      ],
    );
    const parent = (await tx.first<Transaction>('SELECT * FROM transactions WHERE id = ?', [lastInsertRowId]))!;
    if (input.fee) await setFeeRow(tx, parent, FEE_NOTE, input.fee, now);
    if (input.elevy) await setFeeRow(tx, parent, ELEVY_NOTE, input.elevy, now);
    if (input.learnPayee !== false) await learnPayee(tx, parent, now);
    return parent;
  });
}

export type TransactionPatch = Partial<Omit<TransactionInput, 'source' | 'learnPayee'>>;

/**
 * Edit in place (spec §3.11: never delete-and-reinsert, so SMS links and fee rows survive).
 * Fee rows follow the parent's account (database trigger) and time (here).
 */
export async function updateTransaction(
  db: Db,
  id: number,
  patch: TransactionPatch,
  now: number = Date.now(),
  options: Options = {},
): Promise<Transaction> {
  return db.transaction(async (tx) => {
    const cur = await tx.first<Transaction>('SELECT * FROM transactions WHERE id = ?', [id]);
    if (!cur) throw new DataError('not_found', 'Transaction not found.');
    if (cur.parent_id != null) throw new DataError('fee_row', 'Edit the payment this fee belongs to.');

    const kind = patch.kind ?? cur.kind;
    const merged: TransactionInput = {
      kind,
      amount: patch.amount ?? cur.amount,
      accountId: patch.accountId ?? cur.account_id,
      toAccountId: kind === 'transfer' ? ('toAccountId' in patch ? patch.toAccountId : cur.to_account_id) : null,
      categoryId: kind === 'transfer' ? null : ('categoryId' in patch ? patch.categoryId : cur.category_id),
      occurredAt: patch.occurredAt ?? cur.occurred_at,
      payee: 'payee' in patch ? patch.payee : cur.payee,
      note: 'note' in patch ? patch.note : cur.note,
    };
    await validate(tx, merged, options, cur);

    await tx.run(
      `UPDATE transactions SET kind = ?, amount = ?, account_id = ?, to_account_id = ?, category_id = ?,
         occurred_at = ?, payee = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [
        merged.kind,
        merged.amount,
        merged.accountId,
        merged.toAccountId ?? null,
        merged.categoryId ?? null,
        merged.occurredAt,
        merged.payee?.trim() || null,
        merged.note?.trim() || null,
        now,
        id,
      ] satisfies BindValue[],
    );
    await tx.run('UPDATE transactions SET occurred_at = ?, updated_at = ? WHERE parent_id = ?', [
      merged.occurredAt,
      now,
      id,
    ]);
    const updated = (await tx.first<Transaction>('SELECT * FROM transactions WHERE id = ?', [id]))!;
    if (patch.fee !== undefined) await setFeeRow(tx, updated, FEE_NOTE, patch.fee, now);
    if (patch.elevy !== undefined) await setFeeRow(tx, updated, ELEVY_NOTE, patch.elevy, now);
    // Only a changed category, kind or payee teaches anything; editing the amount or time doesn't
    // turn a one-off category (e.g. picked from an SMS reference) into the person's usual.
    if (updated.category_id !== cur.category_id || updated.kind !== cur.kind || updated.payee !== cur.payee)
      await learnPayee(tx, updated, now);
    return updated;
  });
}

/**
 * Spec §3.11: mark linked SMS as `deleted` (so a re-scan never brings it back), then delete.
 * Fee rows cascade. The order matters: the database refuses to leave an `added` message
 * without its transaction.
 */
export async function deleteTransaction(db: Db, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const cur = await tx.first<Transaction>('SELECT * FROM transactions WHERE id = ?', [id]);
    if (!cur) return;
    if (cur.parent_id != null) throw new DataError('fee_row', 'Delete the payment this fee belongs to.');
    await tx.run("UPDATE sms_messages SET review_status = 'deleted' WHERE transaction_id = ?", [id]);
    await tx.run('DELETE FROM transactions WHERE id = ?', [id]);
  });
}

export type TransactionWithFees = Transaction & { fee: number; elevy: number };

export async function getTransaction(db: Db, id: number): Promise<TransactionWithFees | null> {
  return db.first<TransactionWithFees>(
    `SELECT t.*,
       COALESCE((SELECT amount FROM transactions f WHERE f.parent_id = t.id AND f.note = ?), 0) AS fee,
       COALESCE((SELECT amount FROM transactions f WHERE f.parent_id = t.id AND f.note = ?), 0) AS elevy
     FROM transactions t WHERE t.id = ?`,
    [FEE_NOTE, ELEVY_NOTE, id],
  );
}

export type ListedTransaction = Transaction & {
  fee_total: number;
  category_name: string | null;
  category_emoji: string | null;
  category_color: string | null;
  category_hidden: 0 | 1 | null;
};

/**
 * Transactions for lists (Activity, Home "Recent"). Fee rows are folded into their parent
 * (`fee_total`), never listed on their own (spec §3.3). Newest first.
 */
export function listTransactions(
  db: Db,
  filter: {
    from?: number;
    to?: number;
    accountId?: number;
    categoryId?: number;
    kind?: TxKind;
    search?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<ListedTransaction[]> {
  const where = ['t.parent_id IS NULL'];
  const params: BindValue[] = [];
  if (filter.from != null) {
    where.push('t.occurred_at >= ?');
    params.push(filter.from);
  }
  if (filter.to != null) {
    where.push('t.occurred_at < ?');
    params.push(filter.to);
  }
  if (filter.accountId != null) {
    where.push('(t.account_id = ? OR t.to_account_id = ?)');
    params.push(filter.accountId, filter.accountId);
  }
  if (filter.categoryId != null) {
    // Also match payments whose fee rows are in this category, so filtering by
    // Fees & charges shows the payments that carried fees (fee rows are never listed alone).
    where.push('(t.category_id = ? OR EXISTS (SELECT 1 FROM transactions f WHERE f.parent_id = t.id AND f.category_id = ?))');
    params.push(filter.categoryId, filter.categoryId);
  }
  if (filter.kind) {
    where.push('t.kind = ?');
    params.push(filter.kind);
  }
  if (filter.search?.trim()) {
    where.push("(t.payee LIKE ? ESCAPE '\\' OR t.note LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
    const like = `%${filter.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    params.push(like, like, like);
  }
  params.push(filter.limit ?? 200, filter.offset ?? 0);
  return db.all<ListedTransaction>(
    `SELECT t.*,
       COALESCE((SELECT SUM(f.amount) FROM transactions f WHERE f.parent_id = t.id), 0) AS fee_total,
       c.name AS category_name, c.emoji AS category_emoji, c.color AS category_color, c.hidden AS category_hidden
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE ${where.join(' AND ')}
     ORDER BY t.occurred_at DESC, t.id DESC
     LIMIT ? OFFSET ?`,
    params,
  );
}

/**
 * Accounts to preselect on the Add screen: the ones used by the newest manual entry of this
 * kind (people tend to pay the same way), else the first account. Archived accounts are skipped.
 */
export async function suggestedAccounts(db: Db, kind: TxKind): Promise<{ from: number | null; to: number | null }> {
  const active = await db.all<{ id: number }>(
    'SELECT id FROM accounts WHERE archived_at IS NULL ORDER BY sort_order, id',
  );
  const ids = new Set(active.map((a) => a.id));
  const last = await db.first<Pick<Transaction, 'account_id' | 'to_account_id'>>(
    `SELECT account_id, to_account_id FROM transactions
     WHERE kind = ? AND parent_id IS NULL AND source = 'manual'
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [kind],
  );
  const first = active[0]?.id ?? null;
  const from = last && ids.has(last.account_id) ? last.account_id : first;
  if (kind !== 'transfer') return { from, to: null };
  const lastTo = last?.to_account_id;
  const to = lastTo != null && ids.has(lastTo) && lastTo !== from ? lastTo : (active.find((a) => a.id !== from)?.id ?? null);
  return { from, to };
}
