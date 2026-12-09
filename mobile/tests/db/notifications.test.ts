import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { upsertBudget } from '../../src/db/budgets.ts';
import { listCategories } from '../../src/db/categories.ts';
import type { Db } from '../../src/db/db.ts';
import { getNotificationPrefs, notificationInputs } from '../../src/db/notifications.ts';
import { setSetting } from '../../src/db/settings.ts';
import { createTransaction } from '../../src/db/transactions.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

let db: Db;
let acct: number;
let cat: Record<string, number>;
const D = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);
const now = D(2026, 12, 11, 21); // Friday evening

beforeEach(async () => {
  db = await freshDb();
  acct = (await createAccount(db, { name: 'Cash', kind: 'cash', openingBalance: c(500), openingAt: at(2026, 11, 1) })).id;
  cat = Object.fromEntries((await listCategories(db, { kind: 'expense' })).map((x) => [x.name, x.id]));
});

const spend = (category: string, cedis: number, when: number) =>
  createTransaction(db, { kind: 'expense', amount: c(cedis), accountId: acct, categoryId: cat[category], occurredAt: when });

test('week so far counts Monday onwards, names the biggest category', async () => {
  await spend('Food', 30, at(2026, 12, 6)); // last Sunday: not this week
  await spend('Food', 50, at(2026, 12, 8));
  await spend('Transport', 20, at(2026, 12, 9));
  await spend('Food', 25, at(2026, 12, 10));
  const i = await notificationInputs(db, now);
  assert.equal(i.weekSpent, c(95));
  assert.equal(i.weekTop, 'Food');
  assert.equal(i.addedByHandToday, false);
});

test('added by hand today', async () => {
  await spend('Food', 10, D(2026, 12, 11, 9).getTime());
  assert.equal((await notificationInputs(db, now)).addedByHandToday, true);
});

test('next budget month follows the start day; budgets flag', async () => {
  let i = await notificationInputs(db, now);
  assert.deepEqual(i.nextPeriodStart, new Date(2027, 0, 1));
  assert.equal(i.nextPeriodName, 'January');
  assert.equal(i.hasBudgets, false);

  await setSetting(db, 'month_start_day', '25');
  await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, now);
  i = await notificationInputs(db, now);
  assert.deepEqual(i.nextPeriodStart, new Date(2026, 11, 25));
  assert.equal(i.nextPeriodName, 'January'); // 25 Dec–24 Jan is named after January
  assert.equal(i.hasBudgets, true);
});

test('before 8 am on the first day, the hello is still for this month', async () => {
  let i = await notificationInputs(db, D(2026, 12, 1, 7));
  assert.deepEqual(i.nextPeriodStart, new Date(2026, 11, 1));
  assert.equal(i.nextPeriodName, 'December');
  i = await notificationInputs(db, D(2026, 12, 1, 9));
  assert.deepEqual(i.nextPeriodStart, new Date(2027, 0, 1));
});

test('a transfer or income typed in today does not count as spending added', async () => {
  const momo = (await createAccount(db, { name: 'MoMo', kind: 'momo', openingBalance: c(100), openingAt: at(2026, 11, 1) })).id;
  const today = D(2026, 12, 11, 9).getTime();
  await createTransaction(db, { kind: 'transfer', amount: c(20), accountId: acct, toAccountId: momo, occurredAt: today });
  const salary = (await listCategories(db, { kind: 'income' }))[0].id;
  await createTransaction(db, { kind: 'income', amount: c(900), accountId: acct, categoryId: salary, occurredAt: today });
  assert.equal((await notificationInputs(db, now)).addedByHandToday, false);
});

test('review count only when SMS reading is on', async () => {
  assert.equal((await notificationInputs(db, now)).pendingReview, 0);
});

test('prefs round-trip through settings', async () => {
  await setSetting(db, 'notif_review', '0');
  await setSetting(db, 'notif_daily_hour', '21');
  const p = await getNotificationPrefs(db);
  assert.equal(p.review, false);
  assert.equal(p.dailyHour, 21);
  assert.equal(p.daily, true);
});
