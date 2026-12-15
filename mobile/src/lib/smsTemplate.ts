/**
 * Turn a MoMo message into an anonymous template, so the owner can share the *formats* of
 * their messages (to build the parser) without sharing names, numbers or amounts:
 *
 *   "Payment received for GHS 10.00 from AKOSUA MENSAH Current Balance: GHS 0.00 ..."
 *   → "Payment received for GHS # from NAME Current Balance: GHS # ..."
 *
 * Runs on the phone only. Masks: links, amounts, dates, times, phone numbers, long IDs,
 * any other digits, and names (runs of capitalised words that aren't known message words).
 */

/** Capitalised words that are part of the message wording, not names. Compared upper-case. */
const KEEP = new Set([
  'GHS', 'GH', 'MTN', 'MOMO', 'MOBILE', 'MONEY', 'TRANSACTION', 'FEE', 'FEES', 'ID', 'TELECEL', 'CASH',
  'VODAFONE', 'AIRTELTIGO', 'AT', 'E-LEVY', 'ELEVY', 'LEVY', 'TAX', 'BALANCE', 'CURRENT', 'AVAILABLE',
  'REFERENCE', 'REF', 'CONFIRMED', 'PAYMENT', 'RECEIVED', 'SENT', 'FROM', 'TO', 'FOR', 'ON', 'AT', 'YOUR',
  'YOU', 'HAVE', 'BEEN', 'THE', 'AND', 'OF', 'IS', 'WAS', 'WITH', 'NEW', 'ACCOUNT', 'WALLET', 'BANK',
  'CHARGED', 'CHARGE', 'AIRTIME', 'DATA', 'BUNDLE', 'CREDIT', 'DEBIT', 'DEBITED', 'CREDITED', 'TRANSFER',
  'WITHDRAWAL', 'DEPOSIT', 'CASHOUT', 'CASH-OUT', 'MERCHANT', 'PAY', 'BILL', 'ECG', 'GWCL', 'DSTV', 'GOTV',
  'APP', 'USSD', 'PIN', 'OTP', 'MOMOPAY', 'QR', 'SMS', 'FREE', 'PLAY', 'T-CASH', 'TCASH', 'INTEREST',
  'LOAN', 'QWIKLOAN', 'XPRESSLOAN', 'REPAYMENT', 'OVERDRAFT', 'AUTO', 'NOTE', 'DEAR', 'CUSTOMER', 'TID',
  'ISSUER', 'NAME', 'AMOUNT', 'DATE', 'TIME', 'PHONE', 'URL', 'MSISDN', 'NETWORK', 'OK', 'NOT', 'NO',
]);

export function smsTemplate(body: string): string {
  let t = body.replace(/\s+/g, ' ').trim();
  t = t.replace(/https?:\/\/\S+|www\.\S+/gi, 'URL');
  // Free-text fields typed by people (notes, nicknames): hide them whole.
  t = t.replace(/\b(Reference|Ref|Message from sender|Message to receiver|Transfer From):\s*[^.]*?(?=\.\s|\.$|$)/gi, '$1: REF');
  // Amounts: "GHS 1,234.50", "GHS5.00", "GH¢ 20", "GHC20.00".
  t = t.replace(/\b(GHS|GH¢|GHC|GH₵|Cedis?)\s?-?\d[\d,]*(\.\d+)?/gi, (m) => `${m.match(/^[A-Za-z¢₵]+/)?.[0] ?? 'GHS'} #`);
  t = t.replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, 'DATE');
  t = t.replace(/\b\d{1,2}:\d{2}(:\d{2})?(\s?[AP]M)?\b/gi, 'TIME');
  t = t.replace(/(\+?233|\b0)\d{9}\b/g, 'PHONE');
  t = t.replace(/\b\d{7,}\b/g, 'ID');
  t = t.replace(/\d+(\.\d+)?/g, '#');
  // Names: two or more capitalised words in a row (ALL CAPS or Title Case) that aren't wording.
  t = t.replace(/\b([A-Z][A-Za-z'.-]*)(\s+[A-Z][A-Za-z'.-]*)+\b/g, (run) => {
    const words = run.split(/\s+/);
    const isName = words.filter((w) => !KEEP.has(w.toUpperCase().replace(/[.,:]$/, ''))).length >= 2;
    return isName ? maskNameWords(words) : run;
  });
  // Whoever comes after "from", "to", "Transfer From:" or "PHONE -", up to the next wording
  // word or full stop: catches one-word and lower-case names the run rule above can't.
  t = t.replace(
    /\b(from|to|Transfer From:|PHONE -|PHONE)\s+((?:(?!(?:Current|on|with|has|have|at|for|Available|Your|through|via|from|the|your|and)\b)[^\s.,()]+\s*){1,5})/g,
    (whole, lead: string, run: string) => {
      const words = run.trim().split(/\s+/);
      // After "to", a lower-case word is wording ("continue to enjoy"), not a name.
      if (lead === 'to' && /^[a-z]/.test(words[0])) return whole;
      // "number" is wording only here ("to MTN Mobile Money number, PHONE"), never inside a
      // run of capitalised words, where it could be part of a name.
      const allWording = words.every((w) => KEEP.has(w.toUpperCase().replace(/[.,:]$/, '')) || /^(NAME|PHONE|ID|URL|DATE|TIME|REF|#|GHS|-|number,?)$/.test(w));
      return allWording ? whole : `${lead} NAME${/\s$/.test(run) ? ' ' : ''}`;
    },
  );
  return t;
}

/** Mask the non-wording words in a run, keeping wording like "MTN MOBILE MONEY" readable. */
function maskNameWords(words: string[]): string {
  const out: string[] = [];
  for (const w of words) {
    const keep = KEEP.has(w.toUpperCase().replace(/[.,:]$/, ''));
    if (keep) {
      out.push(w);
      continue;
    }
    const punct = w.match(/[.,:]$/)?.[0] ?? ''; // "Boateng." keeps its full stop
    if (out[out.length - 1] !== 'NAME') out.push('NAME');
    if (punct) out[out.length - 1] += punct;
  }
  return out.join(' ');
}

export type TemplateGroup = { template: string; count: number };

/** Group message bodies by template, most common first. */
export function groupTemplates(bodies: string[]): TemplateGroup[] {
  const counts = new Map<string, number>();
  for (const b of bodies) {
    const t = smsTemplate(b);
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()].map(([template, count]) => ({ template, count })).sort((a, b) => b.count - a.count);
}
