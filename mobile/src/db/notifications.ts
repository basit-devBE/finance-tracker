import type { Db } from './db.ts';
import { hasAnyBudget } from './budgets.ts';
import { getMonthStartDay, getSetting } from './settings.ts';
import { inboxCount } from './smsInbox.ts';
import { periodTotals, spentByCategory } from './totals.ts';
import { nextPeriod, periodFor, periodName } from '../lib/period.ts';
import { BANK_ALERTS_SETTING } from '../lib/bankAlerts.ts';
import { GCB_NOTIFICATIONS, isOn } from '../lib/flags.ts';
import { MONTH_HOUR, prefsFromSettings, weekStart, type PlanInput } from '../lib/notificationPlan.ts';

const PREF_KEYS = ['notif_daily', 'notif_daily_hour', 'notif_review', 'notif_weekly', 'notif_month'];

export async function getNotificationPrefs(db: Db) {
  const values = new Map<string, string | null>();
  for (const k of PREF_KEYS) values.set(k, await getSetting(db, k));
  return prefsFromSettings((k) => values.get(k) ?? null);
}

/** Everything the reminder plan needs, read in one go (spec: see lib/notificationPlan.ts). */
export async function notificationInputs(db: Db, now: Date = new Date()): Promise<PlanInput> {
  const prefs = await getNotificationPrefs(db);
  const startDay = await getMonthStartDay(db);
  // The month whose "Hello" is still to come: this one until 8 am on its first day, then the next.
  const current = periodFor(now, startDay);
  const s = current.start;
  const helloDue = now < new Date(s.getFullYear(), s.getMonth(), s.getDate(), MONTH_HOUR);
  const next = helloDue ? current : nextPeriod(current, startDay);

  // Spending typed in by hand for today (not an SMS, not a fee row, not income or a transfer)
  // means tonight's cash check-in isn't needed.
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const byHand = await db.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM transactions
     WHERE source = 'manual' AND kind = 'expense' AND parent_id IS NULL AND occurred_at >= ? AND occurred_at < ?`,
    [today.getTime(), tomorrow.getTime()],
  );

  const monday = weekStart(now).getTime();
  const end = now.getTime() + 1;
  const { spent } = await periodTotals(db, monday, end);
  const top = (await spentByCategory(db, monday, end))[0];

  const smsOn = (await getSetting(db, 'sms_enabled')) === '1';
  const bankAlertsOn = isOn(GCB_NOTIFICATIONS) && (await getSetting(db, BANK_ALERTS_SETTING)) === '1';

  return {
    now,
    prefs,
    pendingReview: smsOn || bankAlertsOn ? await inboxCount(db) : 0,
    addedByHandToday: (byHand?.n ?? 0) > 0,
    weekSpent: spent,
    weekTop: top ? top.name : null,
    nextPeriodStart: next.start,
    nextPeriodName: periodName(next),
    hasBudgets: await hasAnyBudget(db),
  };
}
