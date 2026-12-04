import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  comparisonWindow,
  daysElapsed,
  daysInPeriod,
  daysToGo,
  nextPeriod,
  pace,
  periodFor,
  periodName,
  previousPeriod,
} from '../../src/lib/period.ts';

const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);
const ymd = (x: Date) => `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()} ${x.getHours()}:${x.getMinutes()}`;

describe('periodFor with start day 1 (calendar months)', () => {
  test('18 Dec → 1 Dec to 1 Jan', () => {
    const p = periodFor(d(2026, 12, 18), 1);
    assert.equal(ymd(p.start), '2026-12-1 0:0');
    assert.equal(ymd(p.end), '2027-1-1 0:0');
    assert.equal(periodName(p), 'December');
    assert.equal(daysInPeriod(p), 31);
  });
  test('first moment of the month belongs to that month', () => {
    assert.equal(ymd(periodFor(new Date(2026, 11, 1, 0, 0, 0), 1).start), '2026-12-1 0:0');
  });
  test('last moment of the month belongs to that month', () => {
    assert.equal(ymd(periodFor(new Date(2026, 10, 30, 23, 59, 59), 1).start), '2026-11-1 0:0');
  });
  test('February has 28 days in 2027', () => assert.equal(daysInPeriod(periodFor(d(2027, 2, 10), 1)), 28));
});

describe('periodFor with start day 25 (payday)', () => {
  test('18 Dec → 25 Nov to 25 Dec, named December', () => {
    const p = periodFor(d(2026, 12, 18), 25);
    assert.equal(ymd(p.start), '2026-11-25 0:0');
    assert.equal(ymd(p.end), '2026-12-25 0:0');
    assert.equal(periodName(p), 'December');
  });
  test('26 Dec → 25 Dec to 25 Jan, named January', () => {
    const p = periodFor(d(2026, 12, 26), 25);
    assert.equal(ymd(p.start), '2026-12-25 0:0');
    assert.equal(periodName(p), 'January');
  });
  test('5 Jan crosses the year boundary', () => {
    assert.equal(ymd(periodFor(d(2027, 1, 5), 25).start), '2026-12-25 0:0');
  });
});

test('start day must be 1–28', () => {
  for (const bad of [0, 29, 31, 1.5]) assert.throws(() => periodFor(d(2026, 12, 1), bad));
});

test('previous and next periods chain without gaps', () => {
  const p = periodFor(d(2026, 12, 18), 25);
  assert.equal(previousPeriod(p, 25).end.getTime(), p.start.getTime());
  assert.equal(nextPeriod(p, 25).start.getTime(), p.end.getTime());
});

describe('days and pace', () => {
  const dec = periodFor(d(2026, 12, 18), 1);
  test('18 Dec: day 18, 13 days to go (matches the Home mockup)', () => {
    assert.equal(daysElapsed(dec, d(2026, 12, 18)), 18);
    assert.equal(daysToGo(dec, d(2026, 12, 18)), 13);
  });
  test('first day: day 1, 30 to go', () => {
    assert.equal(daysElapsed(dec, d(2026, 12, 1, 0)), 1);
    assert.equal(daysToGo(dec, d(2026, 12, 1, 0)), 30);
  });
  test('last day: 0 to go ("Last day")', () => assert.equal(daysToGo(dec, d(2026, 12, 31, 23)), 0));
  test('pace on day 18 of 31', () => assert.equal(pace(dec, d(2026, 12, 18)), 18 / 31));
});

describe('comparisonWindow', () => {
  test('18 Dec compares with 1–18 Nov', () => {
    const w = comparisonWindow(periodFor(d(2026, 12, 18), 1), d(2026, 12, 18), 1);
    assert.equal(ymd(w.start), '2026-11-1 0:0');
    assert.equal(ymd(w.end), '2026-11-19 0:0');
  });
  test('31 Dec is capped at November’s 30 days (never spills into December)', () => {
    const w = comparisonWindow(periodFor(d(2026, 12, 31), 1), d(2026, 12, 31), 1);
    assert.equal(ymd(w.end), '2026-12-1 0:0');
  });
});

test('ordinal', async () => {
  const { ordinal } = await import('../../src/lib/period.ts');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '28th']);
});
