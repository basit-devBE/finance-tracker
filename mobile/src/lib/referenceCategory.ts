/**
 * The reference typed on a MoMo payment ("food", "trotro fare") often says what it was for.
 * Spec §3.9: Review suggests a category from it first, before what was used last time for that
 * person, because one person can be paid for different things.
 */

export type RefCategory = { id: number; name: string; kind: 'expense' | 'income'; system_key: string | null };

/** Words that say nothing about what a payment was for. */
const STOP = new Set([
  'a', 'an', 'and', 'the', 'for', 'of', 'to', 'my', 'me', 'your', 'our', 'is', 'on', 'in', 'at', 'with', 'from', 'by',
  'momo', 'mobile', 'money', 'pay', 'paid', 'payment', 'payments', 'send', 'sent', 'sending', 'transfer', 'cash',
  'gh', 'ghs', 'ghc', 'cedi', 'cedis', 'thanks', 'thank', 'you', 'ok', 'okay', 'other', 'income', 'na', 'nil', 'none',
  'ref', 'reference', 'no',
]);

/**
 * Everyday words for the starter categories (seed.ts), looked up by category name. A word only
 * counts if that category still exists under that name.
 */
const KEYWORDS: Record<string, string[]> = {
  Food: [
    'chop', 'chopbar', 'lunch', 'breakfast', 'supper', 'dinner', 'waakye', 'kenkey', 'banku', 'jollof', 'fufu',
    'rice', 'groceries', 'grocery', 'provisions', 'snacks', 'snack', 'eat', 'eating', 'meal', 'meals', 'kelewele',
    'tz', 'gari', 'yam', 'bread', 'soup',
  ],
  Transport: ['trotro', 'tro', 'taxi', 'uber', 'bolt', 'yango', 'fare', 'fares', 'fuel', 'petrol', 'diesel', 'okada', 'ride', 'bus', 'lorry'],
  'Airtime & data': ['airtime', 'data', 'bundle', 'bundles', 'recharge', 'topup'],
  // Not "light" or "water" alone: "light soup" and "pure water" are food. "Light bill" still
  // matches through "bill".
  Bills: ['rent', 'ecg', 'electricity', 'prepaid', 'dstv', 'gotv', 'wifi', 'internet', 'bill', 'bills', 'gwcl'],
  Health: ['hospital', 'clinic', 'pharmacy', 'drugs', 'medicine', 'meds', 'doctor', 'nhis'],
  Shopping: ['clothes', 'shoes', 'dress', 'shirt', 'shopping'],
  Fun: ['party', 'movie', 'movies', 'cinema', 'outing'],
};

/** Category names that must not be matched by name: "school fees" isn't a MoMo charge. */
const NO_NAME_MATCH = new Set(['fees', 'adjustment_in', 'adjustment_out']);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const sameWord = (a: string, b: string) => a === b || a === `${b}s` || `${a}s` === b;

/**
 * The part of a reference someone typed. Payments across networks and banks wrap it as
 * "NAME ,0201234567,food from VODAFONE" or "NAME,PHONE,food" (smsParser.ts): keep "food",
 * drop the name, number and the network's own tail. Null when there's nothing typed.
 */
export function typedReference(reference: string | null | undefined): string | null {
  if (!reference) return null;
  let r = reference.trim();
  if (r.includes(',')) {
    const parts = r.split(',').map((x) => x.trim());
    // Only the NAME,NUMBER,TEXT shape; other commas are bank narrations.
    if (parts.length < 3 || !/^(?:\+?\d[\d\s]{5,}|\d*[x*]+\d*|\d{4,}[x*]+\d{2,})$/i.test(parts[1])) return null;
    r = parts.slice(2).join(', ');
    r = r.replace(/\s*\bfrom (?:VODAFONE|AIRTELTIGO|TELECEL|[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)? Bank)\s*$/, '');
    r = r.replace(/^GIPS Transfer\b/i, '').trim();
  }
  return r && r.length <= 60 ? r : null;
}

/** The words of a reference worth reading, or [] when it's a name list, a number or filler. */
export function meaningfulWords(reference: string | null | undefined): string[] {
  const r = typedReference(reference);
  if (!r) return [];
  return words(r).filter((w) => !STOP.has(w) && !/^\d+$/.test(w) && w.length > 1);
}

/**
 * What to keep as the entry's note: the typed part of the reference, when it says something
 * ("lunch", "For Ama") or is a long number like a meter or student ID; not filler like "1".
 */
export function noteFromReference(reference: string | null | undefined): string | null {
  const r = typedReference(reference);
  if (!r) return null;
  return meaningfulWords(r).length > 0 || /^\d{6,}$/.test(r.replace(/\s/g, '')) ? r : null;
}

/**
 * The one category the reference points to, with the word that matched, or null when it
 * names none, or more than one (e.g. "food and transport": no guess).
 */
export function categoryFromReference(
  reference: string | null | undefined,
  kind: 'expense' | 'income',
  categories: RefCategory[],
): { categoryId: number; word: string } | null {
  const ref = meaningfulWords(reference);
  if (!ref.length) return null;
  const own = categories.filter((c) => c.kind === kind);

  // 1. Category names. The one whose name matches the most words wins ("data bundle" → a
  //    "Data bundle" category over "Airtime & data"); a tie is no guess.
  const byName: { id: number; word: string; score: number }[] = [];
  for (const c of own) {
    if (c.system_key && NO_NAME_MATCH.has(c.system_key)) continue;
    const nameWords = words(c.name).filter((w) => !STOP.has(w) && w.length > 2);
    const hits = ref.filter((w) => nameWords.some((n) => sameWord(w, n)));
    if (hits.length) byName.push({ id: c.id, word: hits[0], score: new Set(hits).size });
  }
  if (byName.length) {
    const best = Math.max(...byName.map((b) => b.score));
    const top = byName.filter((b) => b.score === best);
    return top.length === 1 ? { categoryId: top[0].id, word: top[0].word } : null;
  }

  // 2. Everyday words: spending only (money in for "food" is someone paying you back).
  if (kind !== 'expense') return null;
  const found = new Map<number, string>();
  for (const [name, list] of Object.entries(KEYWORDS)) {
    const c = own.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
    if (!c) continue;
    const hit = ref.find((w) => list.some((k) => sameWord(w, k)));
    if (hit) found.set(c.id, hit);
  }
  if (found.size !== 1) return null;
  const [[categoryId, word]] = [...found];
  return { categoryId, word };
}
