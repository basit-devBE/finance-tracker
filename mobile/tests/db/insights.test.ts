import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { listCategories } from '../../src/db/categories.ts';
import { insightsFor } from '../../src/db/insights.ts';
import { createTransaction } from '../../src/db/transactions.ts';
import { compactCedis, comparisonSay } from '../../src/lib/insightSay.ts';
import { saidText } from '../../src/lib/pebbleSay.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

test('insights for this month and earlier months (spec §3.8)', async () => {
  const db = await freshDb();
  const acc = (await createAccount(db, { name: 'GCB', kind: 'bank', openingBalance: 0, openingAt: at(2026, 9, 1) })).id;
  const mtn = (await createAccount(db, { name: 'MTN', kind: 'momo', openingBalance: 0, openingAt: at(2026, 9, 1) })).id;
  const cats = await listCategories(db);
  const id = (n: string) => cats.find((x) => x.name === n)!.id;
  const spend = (amount: number, cat: string, when: number, fee = 0) =>
    createTransaction(db, { kind: 'expense', amount: c(amount), accountId: acc, categoryId: id(cat), occurredAt: when, fee: c(fee) });

  await spend(300, 'Food', at(2026, 11, 3));
  await spend(200, 'Bills', at(2026, 11, 25)); // after day 18: not in the "first 18 days"
  await spend(100, 'Food', at(2026, 12, 2));
  await spend(50, 'Transport', at(2026, 12, 10), 1);
  await createTransaction(db, { kind: 'income', amount: c(2500), accountId: acc, categoryId: id('Salary'), occurredAt: at(2026, 12, 1) });
  await createTransaction(db, { kind: 'transfer', amount: c(400), accountId: acc, toAccountId: mtn, occurredAt: at(2026, 12, 5) });

  const now = new Date(at(2026, 12, 18, 12));
  const dec = await insightsFor(db, 0, now);
  assert.equal(dec.name, 'December');
  assert.deepEqual([dec.spent, dec.income, dec.kept], [c(151), c(2500), c(2349)]); // transfer ignored, fee counted
  assert.deepEqual(dec.categories.map((x) => [x.name, x.spent, x.share]), [
    ['Food', c(100), 66],
    ['Transport', c(50), 33],
    ['Fees & charges', c(1), 1],
  ]);
  assert.equal(dec.categories.reduce((s, x) => s + x.share, 0), 100);
  assert.deepEqual(dec.months.map((m) => m.name), ['July', 'August', 'September', 'October', 'November', 'December']);
  assert.deepEqual(dec.months.slice(-2).map((m) => [m.spent, m.selected]), [[c(500), false], [c(151), true]]);
  assert.deepEqual(dec.comparison, { spent: c(151), previous: c(300), previousName: 'November', partial: true });
  assert.equal(dec.canGoBack, true);

  const nov = await insightsFor(db, 1, now);
  assert.equal(nov.name, 'November');
  assert.equal(nov.canGoBack, false); // nothing before November
  assert.equal(nov.comparison, null); // October had no spending
  assert.equal(nov.months.at(-1)?.name, 'November');
});

test('comparison wording and compact labels', () => {
  const base = { previousName: 'November', partial: true };
  assert.equal(saidText(comparisonSay({ ...base, spent: c(2186), previous: c(2400) })), 'You’ve spent GH₵214 less than this time in November. Nice.');
  assert.equal(saidText(comparisonSay({ ...base, spent: c(500), previous: c(380) })), 'You’ve spent GH₵120 more than this time in November. Still time to ease off.');
  assert.equal(saidText(comparisonSay({ ...base, partial: false, spent: c(500), previous: c(380) })), 'You spent GH₵120 more than in November.');
  assert.equal(saidText(comparisonSay({ ...base, spent: c(1003), previous: c(1000) })), 'About the same as this time in November.');
  assert.deepEqual([compactCedis(c(860)), compactCedis(c(2940)), compactCedis(c(12400)), compactCedis(0)], ['860', '2.9k', '12k', '0']);
});
