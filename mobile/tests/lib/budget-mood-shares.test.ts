import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { budgetStatus, computeCarry, perDayAllowance, usualSpend } from '../../src/lib/budget.ts';
import { pebbleMood } from '../../src/lib/mood.ts';
import { percentShares } from '../../src/lib/shares.ts';

describe('budgetStatus', () => {
  test('ok / warning / over', () => {
    assert.equal(budgetStatus(70000, 90000, 80), 'ok');
    assert.equal(budgetStatus(72000, 90000, 80), 'warning'); // exactly 80%
    assert.equal(budgetStatus(90000, 90000, 80), 'warning'); // used up, not over
    assert.equal(budgetStatus(90001, 90000, 80), 'over');
  });
  test('no warning threshold', () => assert.equal(budgetStatus(89999, 90000, null), 'ok'));
  test('integer maths on awkward limits', () => {
    // 80% of 333 pesewas is 266.4; 266 is below, 267 is at/above.
    assert.equal(budgetStatus(266, 333, 80), 'ok');
    assert.equal(budgetStatus(267, 333, 80), 'warning');
  });
});

describe('computeCarry', () => {
  const base = { rollover: true, previous: { amount: 90000, carry: 0 }, previousSpent: 70000, previousCovered: true, amount: 90000 };
  test('leftover carries', () => assert.equal(computeCarry(base), 20000));
  test('rollover off → 0', () => assert.equal(computeCarry({ ...base, rollover: false }), 0));
  test('no previous row → 0', () => assert.equal(computeCarry({ ...base, previous: null }), 0));
  test('partly covered previous period → 0', () => assert.equal(computeCarry({ ...base, previousCovered: false }), 0));
  test('overspending never carries', () => assert.equal(computeCarry({ ...base, previousSpent: 120000 }), 0));
  test('carry compounds through the previous row', () =>
    assert.equal(computeCarry({ ...base, previous: { amount: 90000, carry: 20000 }, previousSpent: 90000 }), 20000));
  test('capped at one month’s amount', () =>
    assert.equal(computeCarry({ ...base, previous: { amount: 90000, carry: 90000 }, previousSpent: 0 }), 90000));
});

describe('perDayAllowance', () => {
  test('GH₵613.60 over 13 days → GH₵47', () => assert.equal(perDayAllowance(61360, 13), 4700));
  test('last day uses 1 day', () => assert.equal(perDayAllowance(5050, 0), 5000));
  test('nothing left → null', () => {
    assert.equal(perDayAllowance(0, 5), null);
    assert.equal(perDayAllowance(-100, 5), null);
  });
});

describe('usualSpend', () => {
  test('averages up to 3 periods with spending, nearest GH₵10', () =>
    assert.equal(usualSpend([82000, 0, 86000, 84000, 10000]), 84000));
  test('no history → null', () => assert.equal(usualSpend([0, 0]), null));
});

describe('pebbleMood (spec §3.7)', () => {
  const m = (o: Partial<Parameters<typeof pebbleMood>[0]>) =>
    pebbleMood({ hasBudgets: true, dayOfPeriod: 15, spent: 0, plan: 100000, pace: 0.5, anyBudgetOver: false, ...o });
  test('no budgets → okay', () => assert.equal(m({ hasBudgets: false, spent: 999999 }), 'okay'));
  test('first days with nothing spent → okay', () => assert.equal(m({ dayOfPeriod: 2, pace: 2 / 31 }), 'okay'));
  test('over the plan → over', () => assert.equal(m({ spent: 100001 }), 'over'));
  test('ahead of pace → worried', () => assert.equal(m({ spent: 61000 }), 'worried'));
  test('a single budget over → worried even when on pace', () => assert.equal(m({ spent: 50000, anyBudgetOver: true }), 'worried'));
  test('well behind pace → happy', () => assert.equal(m({ spent: 39000 }), 'happy'));
  test('on pace → okay', () => assert.equal(m({ spent: 50000 }), 'okay'));
  test('Home mockup numbers (18 Dec, 78% spent, Fun over) → worried, not happy', () =>
    assert.equal(pebbleMood({ hasBudgets: true, dayOfPeriod: 18, spent: 218640, plan: 280000, pace: 18 / 31, anyBudgetOver: true }), 'worried'));
});

describe('percentShares', () => {
  test('Insights mockup categories add up to exactly 100', () => {
    const shares = percentShares([61200, 52000, 34200, 28600, 25240, 17400]);
    assert.equal(shares.reduce((a, b) => a + b, 0), 100);
    assert.deepEqual(shares, [28, 24, 16, 13, 11, 8]);
  });
  test('three equal parts', () => assert.deepEqual(percentShares([1, 1, 1]), [34, 33, 33]));
  test('all zero', () => assert.deepEqual(percentShares([0, 0]), [0, 0]));
});
