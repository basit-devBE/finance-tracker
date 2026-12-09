import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DAILY_AHEAD,
  DEFAULT_PREFS,
  planNotifications,
  prefsFromSettings,
  weekStart,
  type PlanInput,
} from '../../src/lib/notificationPlan.ts';

const c = (cedis: number) => Math.round(cedis * 100);
const D = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

// Wednesday 9 Dec 2026, noon.
const base: PlanInput = {
  now: D(2026, 12, 9),
  prefs: DEFAULT_PREFS,
  pendingReview: 0,
  addedByHandToday: false,
  weekSpent: c(420),
  weekTop: 'Food',
  nextPeriodStart: new Date(2027, 0, 1),
  nextPeriodName: 'January',
  hasBudgets: true,
};
const plan = (o: Partial<PlanInput> = {}) => planNotifications({ ...base, ...o });
const ofKind = (o: Partial<PlanInput>, prefix: string) => plan(o).filter((n) => n.id.startsWith(prefix));

test('cash check-in: every evening at the chosen hour, two weeks ahead, varied wording', () => {
  const daily = ofKind({}, 'daily-');
  assert.equal(daily.length, DAILY_AHEAD);
  assert.deepEqual(daily[0].at, D(2026, 12, 9, 20));
  assert.deepEqual(daily[13].at, D(2026, 12, 22, 20));
  assert.ok(daily.every((n) => n.url === '/add' && n.channel === 'reminders'));
  assert.ok(new Set(daily.slice(0, 4).map((n) => n.body)).size > 1);

  const late = ofKind({ prefs: { ...DEFAULT_PREFS, dailyHour: 21 } }, 'daily-');
  assert.deepEqual(late[0].at, D(2026, 12, 9, 21));
});

test('cash check-in skips tonight if something was added by hand, or if the hour has passed', () => {
  assert.deepEqual(ofKind({ addedByHandToday: true }, 'daily-')[0].at, D(2026, 12, 10, 20));
  const afterHour = ofKind({ now: D(2026, 12, 9, 20, 30) }, 'daily-');
  assert.deepEqual(afterHour[0].at, D(2026, 12, 10, 20));
  assert.equal(afterHour.length, DAILY_AHEAD - 1);
});

test('messages to review: 6 pm, at least two hours away, counted', () => {
  assert.equal(ofKind({}, 'review').length, 0);
  const one = ofKind({ pendingReview: 1 }, 'review')[0];
  assert.deepEqual(one.at, D(2026, 12, 9, 18));
  assert.equal(one.body, 'A payment message is waiting for a quick look.');
  assert.equal(one.url, '/review');
  assert.equal(ofKind({ pendingReview: 3 }, 'review')[0].body, '3 payment messages are waiting for a quick look.');
  // 4:30 pm is too close to 6 pm: tomorrow instead.
  assert.deepEqual(ofKind({ pendingReview: 2, now: D(2026, 12, 9, 16, 30) }, 'review')[0].at, D(2026, 12, 10, 18));
});

test('weekly: next three Sundays at 7 pm; figures only when read close to the summary', () => {
  const wed = ofKind({}, 'weekly-');
  assert.deepEqual(wed.map((n) => n.at), [D(2026, 12, 13, 19), D(2026, 12, 20, 19), D(2026, 12, 27, 19)]);
  assert.equal(wed[0].title, 'Your week with Pebble'); // read on Wednesday: too early to quote
  assert.ok(wed.every((n) => n.url === '/insights'));

  // Friday evening is still too early (two days could be missing); Saturday evening is close enough.
  assert.equal(ofKind({ now: D(2026, 12, 11, 21) }, 'weekly-')[0].title, 'Your week with Pebble');
  const sat = ofKind({ now: D(2026, 12, 12, 19, 30) }, 'weekly-');
  assert.equal(sat[0].title, 'Your week so far');
  assert.equal(sat[0].body, 'GH₵420.00 spent since Monday, mostly on Food.');
  assert.equal(sat[1].title, 'Your week with Pebble');

  const none = ofKind({ now: D(2026, 12, 13, 10), weekSpent: 0, weekTop: null }, 'weekly-')[0];
  assert.deepEqual(none.at, D(2026, 12, 13, 19)); // Sunday morning: tonight
  assert.equal(none.body, 'Nothing spent since Monday, as far as I know. Tap to check everything’s in.');

  // Sunday after 7 pm: next Sunday, general wording.
  const sunLate = ofKind({ now: D(2026, 12, 13, 19, 30) }, 'weekly-')[0];
  assert.deepEqual(sunLate.at, D(2026, 12, 20, 19));
  assert.equal(sunLate.title, 'Your week with Pebble');
});

test('new month: 8 am on the first day, depends on budgets', () => {
  const m = ofKind({}, 'month')[0];
  assert.deepEqual(m.at, D(2027, 1, 1, 8));
  assert.equal(m.title, 'Hello, January');
  assert.equal(m.url, '/budgets');
  const noBudgets = ofKind({ hasBudgets: false }, 'month')[0];
  assert.equal(noBudgets.body, 'A fresh month. Want to set a budget for it?');
  assert.equal(noBudgets.url, '/budget/new');
});

test('turned-off kinds are left out; plan is in time order', () => {
  const p = plan({ pendingReview: 2, prefs: { ...DEFAULT_PREFS, daily: false, weekly: false } });
  assert.deepEqual(p.map((n) => n.id), ['review', 'month']);
  const all = plan({ pendingReview: 2 });
  assert.ok(all.every((n, i) => i === 0 || all[i - 1].at <= n.at));
  assert.ok(all.every((n) => n.at > base.now));
  assert.equal(new Set(all.map((n) => n.id)).size, all.length);
});

test('prefs: on unless turned off; unknown hours fall back to 8 pm', () => {
  assert.deepEqual(prefsFromSettings(() => null), DEFAULT_PREFS);
  const s: Record<string, string> = { notif_daily: '0', notif_daily_hour: '19', notif_weekly: '1' };
  assert.deepEqual(prefsFromSettings((k) => s[k] ?? null), { ...DEFAULT_PREFS, daily: false, dailyHour: 19 });
  assert.equal(prefsFromSettings((k) => (k === 'notif_daily_hour' ? '3' : null)).dailyHour, 20);
});

test('weekStart is Monday midnight, Sunday belongs to the week before', () => {
  assert.deepEqual(weekStart(D(2026, 12, 9)), new Date(2026, 11, 7));
  assert.deepEqual(weekStart(D(2026, 12, 13, 23)), new Date(2026, 11, 7));
  assert.deepEqual(weekStart(D(2026, 12, 14, 0)), new Date(2026, 11, 14));
});
