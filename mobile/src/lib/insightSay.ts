import { formatWholeCedis } from './money.ts';
import type { Said } from './pebbleSay.ts';

/**
 * Pebble's comparison line on Insights (mockup: "You've spent GH₵214 less than this time in
 * November. Nice."). Kind either way. `partial` = this month so far vs the same days last month.
 */
export function comparisonSay(c: {
  spent: number;
  previous: number;
  previousName: string;
  partial: boolean;
  /** Whole previous month; 0 means there's nothing to compare with at all. */
  previousMonthTotal: number;
  /** The month shown, for "how December went". */
  name: string;
}): Said {
  if (c.previousMonthTotal === 0) {
    if (c.spent === 0) return [{ text: `Nothing spent in ${c.name}${c.partial ? ' yet' : ''}.` }];
    return [
      {
        text: c.partial
          ? `Nothing from ${c.previousName} to compare with. Next month I’ll tell you how ${c.name} went.`
          : `Nothing spent in ${c.previousName} to compare with.`,
      },
    ];
  }
  if (c.partial && c.previous === 0) {
    if (c.spent === 0) return [{ text: `Nothing spent yet. By this time in ${c.previousName}, you hadn’t spent anything either.` }];
    return [{ text: 'You’ve spent ' }, { text: formatWholeCedis(c.spent), bold: true }, { text: ` so far. By this time in ${c.previousName} you hadn’t spent anything yet.` }];
  }
  const diff = c.spent - c.previous;
  const when = c.partial ? `this time in ${c.previousName}` : `in ${c.previousName}`;
  // Within 2% (or under GH₵5) reads as "about the same".
  if (Math.abs(diff) < Math.max(500, c.previous * 0.02)) {
    return [{ text: `About the same as ${when}.` }];
  }
  const amount = { text: `${formatWholeCedis(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'}`, bold: true };
  const verb = c.partial ? 'You’ve spent ' : 'You spent ';
  if (diff < 0) return [{ text: verb }, amount, { text: ` than ${when}. Nice.` }];
  return [{ text: verb }, amount, { text: ` than ${when}.${c.partial ? ' Still time to ease off.' : ''}` }];
}

/** Short axis labels for the bar chart: 860 → "860", 2_940 → "2.9k", 12_000 → "12k" (cedis). */
export function compactCedis(pesewas: number): string {
  const cedis = Math.round(pesewas / 100);
  if (cedis < 1000) return String(cedis);
  const k = cedis / 1000;
  return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`;
}
