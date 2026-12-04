import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { budgetOverview, deleteBudget, ensureBudgetPeriods, upsertBudget, usualCategorySpend } from '../../src/db/budgets.ts';
import { listCategories } from '../../src/db/categories.ts';
import type { Db } from '../../src/db/db.ts';
import { setSetting } from '../../src/db/settings.ts';
import { createTransaction } from '../../src/db/transactions.ts';
import { DataError } from '../../src/db/types.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

let db: Db;
let acct: number;
let cat: Record<string, number>;
const D = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

beforeEach(async () => {
  db = await freshDb();
  acct = (await createAccount(db, { name: 'GCB Bank', kind: 'bank', openingBalance: c(5000), openingAt: at(2026, 1, 1) })).id;
  cat = Object.fromEntries((await listCategories(db, { kind: 'expense' })).map((x) => [x.name, x.id]));
});

const spend = (category: string, cedis: number, when: number) =>
  createTransaction(db, { kind: 'expense', amount: c(cedis), accountId: acct, categoryId: cat[category], occurredAt: when });

test('Home mockup: 18 Dec numbers reproduce from the spec rules', async () => {
  const created = D(2026, 11, 20);
  const plan: [string, number, number][] = [
    ['Food', 900, 612], ['Bills', 600, 520], ['Sending', 400, 252.4],
    ['Transport', 400, 286], ['Airtime & data', 200, 174], ['Fun', 300, 342],
  ];
  for (const [name, budget, spent] of plan) {
    await upsertBudget(db, { categoryId: cat[name], amount: c(budget) }, created);
    await spend(name, spent, at(2026, 12, 10));
  }
  const o = await budgetOverview(db, D(2026, 12, 18));
  assert.equal(o.periodName, 'December');
  assert.equal(o.plan, c(2800));
  assert.equal(o.spent, c(2186.4));
  assert.equal(o.left, c(613.6));
  assert.equal(o.daysToGo, 13);
  assert.equal(o.perDay, c(47)); // "About GH₵47 a day"
  assert.equal(o.mood, 'worried'); // Fun is over budget (the mockup showed happy; spec §5 note)
  const status = Object.fromEntries(o.lines.map((l) => [l.name, l.status]));
  assert.deepEqual(status, {
    Food: 'ok', 'Airtime & data': 'warning', Bills: 'warning', Sending: 'ok', Fun: 'over', Transport: 'ok',
  });
  assert.equal(o.lines.find((l) => l.name === 'Fun')!.left, c(-42));
});

test('unbudgeted spending still uses up the plan', async () => {
  await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 11, 20));
  await spend('Shopping', 100, at(2026, 12, 5));
  const o = await budgetOverview(db, D(2026, 12, 18));
  assert.equal(o.left, c(800));
});

test('no budgets: spent only, no plan, okay mood', async () => {
  await spend('Food', 50, at(2026, 12, 5));
  const o = await budgetOverview(db, D(2026, 12, 18));
  assert.deepEqual([o.hasBudgets, o.plan, o.left, o.perDay, o.mood, o.spent], [false, 0, null, null, 'okay', c(50)]);
});

describe('rollover (spec §3.6)', () => {
  test('leftover carries into the next month, capped at one month’s amount', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 9, 20));
    await spend('Food', 700, at(2026, 10, 10)); // Oct: 200 left
    // Nov: nothing spent → 900 + 200 left, but Dec carry is capped at 900
    const dec = await budgetOverview(db, D(2026, 12, 18));
    const food = dec.lines[0];
    assert.equal(food.carry, c(900));
    assert.equal(food.limit, c(1800));
    const rows = await db.all<{ carry: number }>('SELECT carry FROM budget_periods ORDER BY period_start');
    assert.deepEqual(rows.map((r) => r.carry), [0, 0, c(200), c(900)]); // Sep (created), Oct (Sep partly covered), Nov, Dec
  });

  test('no carry out of the period the budget was created in (QA blocker)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 11, 30));
    const dec = await budgetOverview(db, D(2026, 12, 18));
    assert.equal(dec.lines[0].carry, 0);
  });

  test('raising an amount later never rewrites past periods (QA blocker)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 1, 5));
    for (let m = 1; m <= 11; m++) await spend('Food', 900, at(2026, m, 10));
    await budgetOverview(db, D(2026, 11, 15)); // open all periods up to Nov
    await upsertBudget(db, { categoryId: cat.Food, amount: c(1500), rollover: true }, D(2026, 12, 18));
    const dec = await budgetOverview(db, D(2026, 12, 18));
    assert.equal(dec.lines[0].amount, c(1500));
    assert.equal(dec.lines[0].carry, 0); // Nov fully spent at its own 900
    assert.equal(dec.lines[0].limit, c(1500)); // not 8,700
  });

  test('grace window: an SMS confirmed on day 2 still counts in last month’s carry', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 10, 20));
    await budgetOverview(db, D(2026, 12, 1, 0)); // Dec opened at 00:05 on day 1: Nov leftover 900
    await spend('Food', 300, at(2026, 11, 30, 22)); // late Nov purchase confirmed on 2 Dec
    const day2 = await budgetOverview(db, D(2026, 12, 2));
    assert.equal(day2.lines[0].carry, c(600));
    await spend('Food', 100, at(2026, 11, 30, 23)); // confirmed after the grace window
    const day10 = await budgetOverview(db, D(2026, 12, 10));
    assert.equal(day10.lines[0].carry, c(600)); // frozen
  });

  test('rollover off means no carry', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 9, 1));
    assert.equal((await budgetOverview(db, D(2026, 12, 18))).lines[0].carry, 0);
  });

  test('opens at most 12 periods back after a long gap', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2024, 1, 1));
    await ensureBudgetPeriods(db, D(2026, 12, 18), 1);
    // The month it was created in, plus exactly 12 months up to now; nothing in between.
    const rows = await db.all<{ period_start: number }>('SELECT period_start FROM budget_periods ORDER BY period_start');
    assert.equal(rows.length, 1 + 12);
    assert.equal(rows[0].period_start, new Date(2024, 0, 1).getTime());
    assert.equal(rows[1].period_start, new Date(2026, 0, 1).getTime());
  });
});

test('payday month (start day 25)', async () => {
  await setSetting(db, 'month_start_day', '25');
  await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 11, 1));
  await spend('Food', 100, at(2026, 11, 24)); // previous period
  await spend('Food', 200, at(2026, 11, 26)); // this period
  const o = await budgetOverview(db, D(2026, 12, 18));
  assert.equal(o.periodName, 'December');
  assert.equal(o.spent, c(200));
  assert.equal(o.daysToGo, 6);
});

test('budget validation', async () => {
  const bad = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: unknown) => e instanceof DataError && e.code === code);
  await bad(upsertBudget(db, { categoryId: cat.Food, amount: 0 }), 'invalid_amount');
  await bad(upsertBudget(db, { categoryId: cat.Food, amount: 100, warnPct: 40 }), 'invalid_warn');
  const salary = (await listCategories(db, { kind: 'income' }))[0].id;
  await bad(upsertBudget(db, { categoryId: salary, amount: 100 }), 'invalid_category');
});

test('"You usually spend about…" uses the last 3 months with spending', async () => {
  await spend('Food', 820, at(2026, 9, 10));
  await spend('Food', 860, at(2026, 10, 10));
  await spend('Food', 840, at(2026, 11, 10));
  assert.equal(await usualCategorySpend(db, cat.Food, D(2026, 12, 18)), c(840));
  assert.equal(await usualCategorySpend(db, cat.Fun, D(2026, 12, 18)), null);
});

describe('QA round 1 regressions', () => {
  test('changing the start day after budgets exist keeps them visible (blocker)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 10, 1));
    await budgetOverview(db, D(2026, 12, 1)); // rows keyed to day 1
    await setSetting(db, 'month_start_day', '25');
    await spend('Food', 100, at(2026, 12, 10));
    const o = await budgetOverview(db, D(2026, 12, 18));
    assert.equal(o.hasBudgets, true);
    assert.equal(o.plan, c(900)); // carry resets after a start-day change
    assert.equal(o.lines[0].spent, c(100));
    assert.equal(o.periodName, 'December');
  });

  test('start day changed after a month the app never opened: carry still resets (QA round 2)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 9, 20));
    await budgetOverview(db, D(2026, 10, 15)); // rows: Sep, Oct (day 1). November never opened.
    await setSetting(db, 'month_start_day', '25');
    const o = await budgetOverview(db, D(2026, 12, 18)); // period 25 Nov – 24 Dec
    assert.equal(o.lines[0].carry, 0);
    const starts = await db.all<{ period_start: number }>('SELECT period_start FROM budget_periods ORDER BY period_start');
    assert.deepEqual(starts.map((r) => new Date(r.period_start).getDate()), [1, 1, 25]); // no overlapping 25 Oct row
  });

  test('phone clock moved back: the current period still has its budget', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 10, 1));
    await budgetOverview(db, D(2027, 2, 10)); // clock was wrong, in the future
    const o = await budgetOverview(db, D(2026, 12, 18));
    assert.equal(o.hasBudgets, true);
    assert.equal(o.plan, c(900));
  });

  test('missed months keep their OLD amount when the budget is changed later (should-fix 2)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 9, 1)); // only Sep opened
    await upsertBudget(db, { categoryId: cat.Food, amount: c(1500), rollover: true }, D(2026, 12, 10));
    const rows = await db.all<{ amount: number; carry: number }>('SELECT amount, carry FROM budget_periods ORDER BY period_start');
    assert.deepEqual(rows.map((r) => [r.amount, r.carry]), [
      [c(900), 0], [c(900), 0], [c(900), 0], [c(1500), 0], // Sep, Oct, Nov at 900, no rollover then
    ]);
    assert.equal((await budgetOverview(db, D(2026, 12, 18))).plan, c(1500));
  });

  test('turning rollover on in the first 3 days carries last month’s leftover (capped)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 10, 1));
    await budgetOverview(db, D(2026, 11, 15));
    await spend('Food', 600, at(2026, 11, 10));
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 12, 2));
    assert.equal((await budgetOverview(db, D(2026, 12, 18))).lines[0].carry, c(300));
  });

  test('rollover off during the grace window keeps carry at 0', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 10, 1));
    await budgetOverview(db, D(2026, 11, 15));
    assert.equal((await budgetOverview(db, D(2026, 12, 2))).lines[0].carry, 0);
  });

  test('editing only the amount keeps rollover and warning settings (should-fix 6)', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true, warnPct: null }, D(2026, 12, 1));
    const b = await upsertBudget(db, { categoryId: cat.Food, amount: c(1000) }, D(2026, 12, 5));
    assert.deepEqual([b.amount, b.rollover, b.warn_pct], [c(1000), 1, null]);
  });

  test('a budget created on the first day of a month covers that month', async () => {
    await upsertBudget(db, { categoryId: cat.Food, amount: c(900), rollover: true }, D(2026, 11, 1, 9));
    await spend('Food', 700, at(2026, 11, 20));
    assert.equal((await budgetOverview(db, D(2026, 12, 18))).lines[0].carry, c(200));
  });

  test('deleting a budget or its category removes its period rows', async () => {
    const b = await upsertBudget(db, { categoryId: cat.Food, amount: c(900) }, D(2026, 12, 1));
    await deleteBudget(db, b.id);
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM budget_periods'))?.n, 0);
    await upsertBudget(db, { categoryId: cat.Health, amount: c(100) }, D(2026, 12, 1));
    await db.run('DELETE FROM categories WHERE id = ?', [cat.Health]);
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM budget_periods'))?.n, 0);
  });
});
