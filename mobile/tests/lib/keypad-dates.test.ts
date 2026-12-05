import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayLabel, monthGrid, onDay, shortDayLabel } from '../../src/lib/dates.ts';
import { displayTyped, pressKey, typedFromPesewas, type PadKey } from '../../src/lib/keypad.ts';
import { parseCedis } from '../../src/lib/money.ts';

const type = (keys: string, start = '') =>
  [...keys].reduce((t, k) => pressKey(t, (k === '<' ? 'back' : k) as PadKey), start);

test('keypad: digits, one dot, two decimals, no leading zeros', () => {
  assert.equal(type('86'), '86');
  assert.equal(type('0005'), '5');
  assert.equal(type('.5'), '0.5');
  assert.equal(type('1.2.3'), '1.23');
  assert.equal(type('1.234'), '1.23');
  assert.equal(type('12<'), '1');
  assert.equal(type('<'), '');
  assert.equal(type('123456789'), '12345678'); // capped
  assert.equal(type('0.'), '0.');
});

test('keypad text always parses to the amount shown', () => {
  for (const keys of ['86', '86.', '86.5', '0.05', '12345678.99']) {
    assert.notEqual(parseCedis(type(keys)), null, keys);
  }
  assert.equal(parseCedis(type('86.5')), 8650);
  assert.equal(parseCedis(type('0')), 0); // zero is caught by "Enter an amount"
});

test('keypad display and editing round-trip', () => {
  assert.equal(displayTyped(''), '0');
  assert.equal(displayTyped('1234.5'), '1,234.5');
  assert.equal(displayTyped('1234567.'), '1,234,567.');
  assert.equal(typedFromPesewas(8600), '86');
  assert.equal(typedFromPesewas(8650), '86.50');
  assert.equal(typedFromPesewas(5), '0.05');
  for (const p of [1, 99, 100, 8650, 123456789]) assert.equal(parseCedis(typedFromPesewas(p)), p);
});

test('day labels', () => {
  const now = new Date(2026, 11, 18, 9, 0);
  assert.equal(dayLabel(new Date(2026, 11, 18), now), 'Today');
  assert.equal(dayLabel(new Date(2026, 11, 17), now), 'Yesterday');
  assert.equal(dayLabel(new Date(2026, 11, 16), now), 'Wednesday, 16 Dec');
  assert.equal(dayLabel(new Date(2025, 11, 31), now), 'Wednesday, 31 Dec 2025');
  assert.equal(dayLabel(new Date(2026, 11, 31), new Date(2027, 0, 1)), 'Yesterday'); // across a year
  assert.equal(shortDayLabel(new Date(2026, 11, 16), now), '16 Dec');
});

test('moving to another day keeps the time of day', () => {
  const t = new Date(2026, 11, 18, 9, 21, 41).getTime();
  const moved = new Date(onDay(t, new Date(2026, 10, 30)));
  assert.deepEqual([moved.getFullYear(), moved.getMonth(), moved.getDate(), moved.getHours(), moved.getMinutes()], [2026, 10, 30, 9, 21]);
});

test('month grid starts on Monday and pads with blanks', () => {
  const dec = monthGrid(2026, 11); // 1 Dec 2026 is a Tuesday
  assert.equal(dec[0][0], null);
  assert.equal(dec[0][1]?.getDate(), 1);
  assert.ok(dec.every((w) => w.length === 7));
  assert.equal(dec.flat().filter(Boolean).length, 31);
  const feb = monthGrid(2027, 1); // 1 Feb 2027 is a Monday
  assert.equal(feb[0][0]?.getDate(), 1);
  assert.equal(feb.length, 4);
});
