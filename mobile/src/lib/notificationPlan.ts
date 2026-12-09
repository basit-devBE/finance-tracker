import { formatCedis } from './money.ts';

/**
 * Which reminders to schedule, and what they say. Pure, so it's tested without a phone.
 *
 * The app's code doesn't run while it's closed, so every reminder is planned ahead with the
 * figures known now, and the whole plan is rebuilt each time the app opens or goes to the
 * background. Anything that could be out of date by the time it fires says so, or stays general.
 */

export type NotificationPrefs = {
  /** "Spent any cash today?" every evening. */
  daily: boolean;
  /** Hour of the daily reminder, 0–23 (local time). */
  dailyHour: number;
  /** "3 payment messages are waiting." */
  review: boolean;
  /** Sunday evening "your week so far". */
  weekly: boolean;
  /** "A fresh month" on the budget month's first morning. */
  month: boolean;
};

export const DEFAULT_PREFS: NotificationPrefs = { daily: true, dailyHour: 20, review: true, weekly: true, month: true };

/** Hours offered for the daily reminder. */
export const DAILY_HOURS = [18, 19, 20, 21, 22] as const;

export type Channel = 'reminders' | 'summaries';

export type PlannedNotification = {
  /** Stable per slot, so a rebuilt plan replaces the old one. */
  id: string;
  channel: Channel;
  title: string;
  body: string;
  /** Where a tap goes (an Expo Router path). */
  url: string;
  at: Date;
};

export type PlanInput = {
  now: Date;
  prefs: NotificationPrefs;
  /** Payment messages waiting in Review (0 when SMS reading is off). */
  pendingReview: number;
  /** Something was added by hand today, so tonight's cash reminder isn't needed. */
  addedByHandToday: boolean;
  /** Spent since Monday 00:00 of this week, pesewas. */
  weekSpent: number;
  /** The category with the most spending this week, if any. */
  weekTop: string | null;
  /** Local midnight of the budget month whose first morning is still to come (this one before 8 am on its first day). */
  nextPeriodStart: Date;
  /** "December". */
  nextPeriodName: string;
  hasBudgets: boolean;
};

/** How many evenings of the cash reminder are queued ahead (they stop if the app isn't opened for two weeks). */
export const DAILY_AHEAD = 14;
/** Sundays queued ahead. */
export const WEEKLY_AHEAD = 3;
/** Review reminders fire at this hour… */
export const REVIEW_HOUR = 18;
/** …but never sooner than this after the plan is made, so it doesn't nag someone who just left the app. */
const REVIEW_MIN_GAP_MS = 2 * 60 * 60 * 1000;
/** Sunday summary hour. */
export const WEEKLY_HOUR = 19;
/** The week's figures are only quoted if they were read this close to the summary (from Saturday evening). */
const WEEKLY_FRESH_MS = 24 * 60 * 60 * 1000;
/** New month message hour. */
export const MONTH_HOUR = 8;

const at = (base: Date, dayOffset: number, hour: number) =>
  new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, 0, 0, 0);

const CASH_LINES = [
  'Spent any cash today? Add it while you remember.',
  'Quick check: anything paid in cash today?',
  'Any cash spending today? It takes a few seconds to add.',
  'Did cash change hands today? I’ll keep track of it for you.',
];

/** Monday 00:00 of the week containing `d`. */
export function weekStart(d: Date): Date {
  const sinceMonday = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday);
}

/** The next Sunday at WEEKLY_HOUR that is still ahead of `now` (today, if it's Sunday before then). */
function nextSunday(now: Date): Date {
  const daysAhead = (7 - now.getDay()) % 7;
  const candidate = at(now, daysAhead, WEEKLY_HOUR);
  return candidate > now ? candidate : at(now, daysAhead + 7, WEEKLY_HOUR);
}

export function planNotifications(input: PlanInput): PlannedNotification[] {
  const { now, prefs } = input;
  const plan: PlannedNotification[] = [];

  if (prefs.daily) {
    for (let d = 0; d < DAILY_AHEAD; d++) {
      const when = at(now, d, prefs.dailyHour);
      if (when <= now) continue;
      if (d === 0 && input.addedByHandToday) continue;
      // Vary the wording by date, so it doesn't read like the same alarm every night.
      const dayNumber = Math.floor(Date.UTC(when.getFullYear(), when.getMonth(), when.getDate()) / 86_400_000);
      plan.push({
        id: `daily-${d}`,
        channel: 'reminders',
        title: 'Pebble',
        body: CASH_LINES[dayNumber % CASH_LINES.length],
        url: '/add',
        at: when,
      });
    }
  }

  if (prefs.review && input.pendingReview > 0) {
    const earliest = new Date(now.getTime() + REVIEW_MIN_GAP_MS);
    let when = at(now, 0, REVIEW_HOUR);
    if (when < earliest) when = at(now, 1, REVIEW_HOUR);
    const n = input.pendingReview;
    plan.push({
      id: 'review',
      channel: 'reminders',
      title: 'Messages to review',
      body:
        n === 1
          ? 'A payment message is waiting for a quick look.'
          : `${n} payment messages are waiting for a quick look.`,
      url: '/review',
      at: when,
    });
  }

  if (prefs.weekly) {
    const first = nextSunday(now);
    for (let w = 0; w < WEEKLY_AHEAD; w++) {
      const when = at(first, w * 7, WEEKLY_HOUR);
      // Quote figures only when they were read in the same week, shortly before the summary.
      const fresh = w === 0 && when.getTime() - now.getTime() <= WEEKLY_FRESH_MS;
      let title = 'Your week with Pebble';
      let body = 'Tap to see where your money went this week.';
      if (fresh) {
        title = 'Your week so far';
        body =
          input.weekSpent > 0
            ? `${formatCedis(input.weekSpent)} spent since Monday${input.weekTop ? `, mostly on ${input.weekTop}` : ''}.`
            : 'Nothing spent since Monday, as far as I know. Tap to check everything’s in.';
      }
      plan.push({ id: `weekly-${w}`, channel: 'summaries', title, body, url: '/insights', at: when });
    }
  }

  if (prefs.month) {
    const when = at(input.nextPeriodStart, 0, MONTH_HOUR);
    if (when > now) {
      plan.push({
        id: 'month',
        channel: 'summaries',
        title: `Hello, ${input.nextPeriodName}`,
        body: input.hasBudgets
          ? 'A fresh month. Your budgets have started again.'
          : 'A fresh month. Want to set a budget for it?',
        url: input.hasBudgets ? '/budgets' : '/budget/new',
        at: when,
      });
    }
  }

  return plan.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Prefs from the settings table: everything is on unless turned off ('0'). */
export function prefsFromSettings(get: (key: string) => string | null): NotificationPrefs {
  const on = (k: string) => get(k) !== '0';
  const hour = Number(get('notif_daily_hour'));
  return {
    daily: on('notif_daily'),
    dailyHour: (DAILY_HOURS as readonly number[]).includes(hour) ? hour : DEFAULT_PREFS.dailyHour,
    review: on('notif_review'),
    weekly: on('notif_weekly'),
    month: on('notif_month'),
  };
}
