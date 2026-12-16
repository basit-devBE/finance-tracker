import { toCsv, type CsvRow } from '../lib/csv.ts';
import type { Db } from './db.ts';

/** Every transaction (fee rows folded into their payment), oldest first, as CSV text. */
export async function exportTransactionsCsv(db: Db): Promise<{ csv: string; count: number }> {
  const rows = await db.all<CsvRow>(
    `SELECT t.occurred_at, t.kind, t.amount, a.name AS account, ta.name AS to_account,
       c.name AS category, t.payee, t.note,
       CASE WHEN EXISTS (SELECT 1 FROM sms_messages s WHERE s.transaction_id = t.id AND s.channel = 'notification' AND s.review_status = 'added')
         THEN 'gcb_app' ELSE t.source END AS source,
       COALESCE((SELECT SUM(f.amount) FROM transactions f WHERE f.parent_id = t.id), 0) AS fees
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     LEFT JOIN accounts ta ON ta.id = t.to_account_id
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.parent_id IS NULL
     ORDER BY t.occurred_at, t.id`,
  );
  return { csv: toCsv(rows), count: rows.length };
}
