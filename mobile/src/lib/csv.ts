/** CSV export of transactions (spec §3.12). RFC 4180 quoting; amounts as GH₵ decimals. */

export type CsvRow = {
  occurred_at: number;
  kind: string;
  amount: number;
  account: string | null;
  to_account: string | null;
  category: string | null;
  payee: string | null;
  note: string | null;
  source: string;
  fees: number;
};

export const CSV_HEADER = ['Date', 'Time', 'Kind', 'Amount (GHS)', 'Fees (GHS)', 'Account', 'To account', 'Category', 'Payee', 'Note', 'Source'];

/** Quote when needed; also stop spreadsheet formula injection ("=…", "+…", "-…", "@…"). */
export function csvCell(value: string | number | null): string {
  if (value == null) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const cedis = (pesewas: number) => (pesewas / 100).toFixed(2);

export function toCsv(rows: CsvRow[]): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const lines = [CSV_HEADER.map(csvCell).join(',')];
  for (const r of rows) {
    const d = new Date(r.occurred_at);
    lines.push(
      [
        `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
        `${p(d.getHours())}:${p(d.getMinutes())}`,
        r.kind,
        cedis(r.amount),
        cedis(r.fees),
        r.account,
        r.to_account,
        r.category,
        r.payee,
        r.note,
        r.source,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  // CRLF and a BOM so Excel and Google Sheets open it with the ₵ and accents intact.
  return `﻿${lines.join('\r\n')}\r\n`;
}
