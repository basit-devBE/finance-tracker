import assert from 'node:assert/strict';
import { test } from 'node:test';

import { outsideNote, overTip, pebbleSay, saidText, type SayInput } from '../../src/lib/pebbleSay.ts';

const c = (cedis: number) => Math.round(cedis * 100);
const base: SayInput = {
  mood: 'okay', hasBudgets: true, hasTransactions: true, dayOfPeriod: 18, daysToGo: 13,
  spent: c(2186.4), plan: c(2800), left: c(613.6), perDay: c(47), lines: [],
};
const say = (o: Partial<SayInput>) => saidText(pebbleSay({ ...base, ...o }));

test('on track matches the Home mockup, amounts in bold', () => {
  const said = pebbleSay(base);
  assert.equal(saidText(said), 'You’re on track. GH₵613.60 left in the plan for the next 13 days.');
  assert.deepEqual(said.filter((p) => p.bold).map((p) => p.text), ['GH₵613.60']);
  assert.equal(say({ mood: 'happy' }), 'Nice and steady. GH₵613.60 left in the plan for the next 13 days.');
});

test('over, worried, fresh month, no budgets', () => {
  assert.equal(say({ mood: 'over', left: -c(124.5), daysToGo: 2 }), 'We’ve gone a little over: GH₵124.50 past the plan, with 2 days left. That’s okay, we can ease off.');
  assert.equal(say({ mood: 'over', left: -c(1), daysToGo: 0 }), 'We’ve gone a little over: GH₵1.00 past the plan, on the last day. That’s okay, we can ease off.');
  assert.equal(say({ mood: 'worried' }), 'We’re spending a bit fast. GH₵613.60 left in the plan for the next 13 days, about GH₵47 a day.');
  assert.equal(
    say({ mood: 'worried', perDay: null, daysToGo: 0, lines: [{ name: 'Fun', left: -c(42), status: 'over' }] }),
    'Fun has gone over. GH₵613.60 left in the plan for today, the last day.',
  );
  assert.equal(say({ dayOfPeriod: 2, spent: 0, left: c(2800) }), 'A fresh month. GH₵2,800.00 to plan with.');
  assert.equal(say({ hasBudgets: false, left: null }), 'Hi! Set a monthly budget and I’ll keep an eye on how it’s going.');
  assert.equal(say({ hasBudgets: false, hasTransactions: false, left: null }), 'Hi! I’m all set. Tap Add to record your first expense.');
  assert.equal(say({ daysToGo: 1 }), 'You’re on track. GH₵613.60 left in the plan until the month ends.');
});

test('over tip names the two biggest overspends', () => {
  const lines = [
    { name: 'Food', left: -c(28.5), status: 'over' as const },
    { name: 'Bills', left: c(80), status: 'ok' as const },
    { name: 'Fun', left: -c(96), status: 'over' as const },
  ];
  assert.deepEqual(overTip(lines, 'January'), {
    title: 'Most of it went on Fun and Food',
    body: 'Fun is GH₵96 over and Food is GH₵28.50 over. No stress, January is a fresh start.',
  });
  assert.equal(overTip([lines[1]], 'January'), null);
  assert.equal(overTip([lines[0]], 'January')?.title, 'Food is past its budget');
});

test('outside-budget note', () => {
  assert.equal(outsideNote([]), null);
  assert.deepEqual(outsideNote([{ name: 'Sending', spent: c(100) }]), { total: c(100), text: 'You spent GH₵100.00 on Sending, outside your budgets.' });
  assert.equal(outsideNote([{ name: 'Sending', spent: c(100) }, { name: 'Fees & charges', spent: c(1.5) }])?.text, 'You spent GH₵101.50 on Sending and Fees & charges, outside your budgets.');
  assert.equal(outsideNote([{ name: 'A', spent: 1 }, { name: 'B', spent: 1 }, { name: 'C', spent: 1 }])?.text, 'You spent GH₵0.03 on A, B and more, outside your budgets.');
});
