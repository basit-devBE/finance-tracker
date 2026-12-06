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
    'tz', 'gari', 'yam', 'bread',
  ],
  Transport: ['trotro', 'tro', 'taxi', 'uber', 'bolt', 'yango', 'fare', 'fares', 'fuel', 'petrol', 'diesel', 'okada', 'ride', 'bus', 'lorry'],
  'Airtime & data': ['airtime', 'data', 'bundle', 'bundles', 'recharge', 'topup'],
  Bills: ['rent', 'ecg', 'light', 'electricity', 'prepaid', 'water', 'dstv', 'gotv', 'wifi', 'internet', 'bill', 'bills', 'gwcl'],
  Health: ['hospital', 'clinic', 'pharmacy', 'drugs', 'medicine', 'meds', 'lab', 'doctor', 'nhis'],
  Shopping: ['clothes', 'shoes', 'dress', 'shirt', 'bag', 'shopping'],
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

/** The words of a reference worth reading, or [] when it's a name list, a number or filler. */
export function meaningfulWords(reference: string | null | undefined): string[] {
  if (!reference) return [];
  const r = reference.trim();
  // "NAME,PHONE,…" references and long bank narrations aren't something the user typed.
  if (r.length > 60 || r.includes(',')) return [];
  return words(r).filter((w) => !STOP.has(w) && !/^\d+$/.test(w) && w.length > 1);
}

/** Worth keeping as the entry's note: not empty filler like "1" or "momo". */
export function isMeaningfulReference(reference: string | null | undefined): boolean {
  return meaningfulWords(reference).length > 0;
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
  const found = new Map<number, string>();
  const own = categories.filter((c) => c.kind === kind);

  for (const c of own) {
    if (c.system_key && NO_NAME_MATCH.has(c.system_key)) continue;
    const nameWords = words(c.name).filter((w) => !STOP.has(w) && w.length > 2);
    const hit = ref.find((w) => nameWords.some((n) => sameWord(w, n)));
    if (hit) found.set(c.id, hit);
  }
  // Everyday words: spending only (money in for "food" is someone paying you back, not a category).
  if (kind === 'expense') {
    for (const [name, list] of Object.entries(KEYWORDS)) {
      const c = own.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
      if (!c || found.has(c.id)) continue;
      const hit = ref.find((w) => list.some((k) => sameWord(w, k)));
      if (hit) found.set(c.id, hit);
    }
  }
  if (found.size !== 1) return null;
  const [[categoryId, word]] = [...found];
  return { categoryId, word };
}
