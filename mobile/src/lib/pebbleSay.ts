import { formatCedis, formatCedisShort, formatWholeCedis } from './money.ts';
import type { Mood } from './mood.ts';

/** A sentence with some parts in bold (amounts), so the UI can style them. */
export type Said = { text: string; bold?: boolean }[];

type Line = { name: string; left: number; status: 'ok' | 'warning' | 'over' };

export type SayInput = {
  mood: Mood;
  hasBudgets: boolean;
  hasTransactions: boolean;
  /** 1-based day of the period. */
  dayOfPeriod: number;
  daysToGo: number;
  spent: number;
  plan: number;
  /** plan − spent; null without budgets. */
  left: number | null;
  /** Whole-cedi daily allowance in pesewas, or null. */
  perDay: number | null;
  lines: Line[];
};

const b = (text: string) => ({ text, bold: true });
const t = (text: string) => ({ text });

/**
 * "for the next 13 days", "until the month ends", "for today, the last day".
 * Days to go are days after today (spec §3.6), matching the per-day figure.
 */
function forTheRest(daysToGo: number): string {
  if (daysToGo <= 0) return 'for today, the last day';
  if (daysToGo === 1) return 'until the month ends';
  return `for the next ${daysToGo} days`;
}

/**
 * What Pebble says on Home (spec §3.7 moods; the mockups' kind, never-scolding voice).
 * Amounts are bold. Pure, so it's tested without the UI.
 */
export function pebbleSay(s: SayInput): Said {
  if (!s.hasTransactions && !s.hasBudgets) return [t('Hi! I’m all set. Tap Add to record your first expense.')];
  if (!s.hasBudgets) return [t('Hi! Set a monthly budget and I’ll keep an eye on how it’s going.')];
  const left = s.left ?? 0;

  if (s.mood === 'over') {
    const days = s.daysToGo <= 0 ? 'on the last day' : `with ${s.daysToGo} day${s.daysToGo === 1 ? '' : 's'} left`;
    return [t('We’ve gone a little over: '), b(formatCedis(-left)), t(` past the plan, ${days}. That’s okay, we can ease off.`)];
  }
  if (s.dayOfPeriod <= 3 && s.spent === 0) {
    return [t('A fresh month. '), b(formatCedis(s.plan)), t(' to plan with.')];
  }
  if (s.mood === 'worried') {
    const over = s.lines.filter((l) => l.status === 'over');
    const perDay = s.perDay ? [t(', about '), b(formatWholeCedis(s.perDay)), t(' a day')] : [];
    if (over.length) {
      const what = over.length === 1 ? `${over[0].name} has` : `${over.length} budgets have`;
      return [t(`${what} gone over. `), b(formatCedis(left)), t(` left in the plan ${forTheRest(s.daysToGo)}`), ...perDay, t('.')];
    }
    return [t('We’re spending a bit fast. '), b(formatCedis(left)), t(` left in the plan ${forTheRest(s.daysToGo)}`), ...perDay, t('.')];
  }
  const opener = s.mood === 'happy' ? 'Nice and steady. ' : 'You’re on track. ';
  return [t(opener), b(formatCedis(left)), t(` left in the plan ${forTheRest(s.daysToGo)}.`)];
}

export const saidText = (said: Said) => said.map((p) => p.text).join('');

/**
 * The over-budget tip on Home (mockup home-over): biggest overspends first, at most two named.
 * Null when nothing is over.
 */
export function overTip(lines: Line[], nextMonthName: string): { title: string; body: string } | null {
  const over = lines.filter((l) => l.status === 'over').sort((x, y) => x.left - y.left);
  if (!over.length) return null;
  const amount = (l: Line) => formatCedisShort(-l.left);
  const [first, second] = over;
  const title = second ? `Most of it went on ${first.name} and ${second.name}` : `${first.name} is past its budget`;
  const parts = [first, second].filter(Boolean).map((l) => `${l.name} is ${amount(l)} over`);
  const more = over.length > 2 ? ` (and ${over.length - 2} more)` : '';
  return { title, body: `${parts.join(' and ')}${more}. No stress, ${nextMonthName} is a fresh start.` };
}

/**
 * "You spent GH₵100.00 on Sending, outside your budgets." Names up to two categories.
 * Null when everything spent was inside a budget (or there are no budgets).
 */
export function outsideNote(outside: { name: string; spent: number }[]): { total: number; text: string } | null {
  const total = outside.reduce((s, c) => s + c.spent, 0);
  if (total <= 0) return null;
  const names = outside.map((c) => c.name);
  const where =
    names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and more`;
  return { total, text: `You spent ${formatCedis(total)} on ${where}, outside your budgets.` };
}
