import type { Db } from './db.ts';

/**
 * Spec §3.2: opening balance plus signed sums by kind, over transactions dated at or after
 * the account's `opening_at` (older ones are already in the typed opening balance).
 * Includes fee rows and balance adjustments, which exist to move the balance.
 */
const BALANCE_SQL = `
  SELECT a.id AS account_id,
    a.opening_balance + COALESCE((
      SELECT SUM(CASE
        WHEN t.kind = 'income'   AND t.account_id    = a.id THEN  t.amount
        WHEN t.kind = 'expense'  AND t.account_id    = a.id THEN -t.amount
        WHEN t.kind = 'transfer' AND t.account_id    = a.id THEN -t.amount
        WHEN t.kind = 'transfer' AND t.to_account_id = a.id THEN  t.amount
        ELSE 0 END)
      FROM transactions t
      WHERE (t.account_id = a.id OR t.to_account_id = a.id)
        AND t.occurred_at >= a.opening_at
        AND (?1 IS NULL OR t.occurred_at <= ?1)
    ), 0) AS balance
  FROM accounts a`;

/** Current balance of one account, or as of a moment (inclusive) for SMS balance checks. */
export async function accountBalance(db: Db, accountId: number, asOf: number | null = null): Promise<number> {
  const row = await db.first<{ balance: number }>(`${BALANCE_SQL} WHERE a.id = ?2`, [asOf, accountId]);
  if (!row) throw new Error(`Account ${accountId} not found`);
  return row.balance;
}

/** Balances of all active accounts, keyed by account id. */
export async function allBalances(db: Db): Promise<Map<number, number>> {
  const rows = await db.all<{ account_id: number; balance: number }>(
    `${BALANCE_SQL} WHERE a.archived_at IS NULL`,
    [null],
  );
  return new Map(rows.map((r) => [r.account_id, r.balance]));
}
