// Runs in its own process (node:test isolates files), so changing TZ here is safe.
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { daysInPeriod, daysToGo, periodFor } from '../../src/lib/period.ts';

test('a period containing a DST change still has the right number of days', () => {
  // US clocks go back on 1 Nov 2026; a 25-hour day must not become an extra or missing day.
  const p = periodFor(new Date(2026, 10, 15, 12), 1);
  assert.equal(daysInPeriod(p), 30);
  assert.equal(daysToGo(p, new Date(2026, 10, 15, 12)), 15);
  // Spring forward, 8 Mar 2026.
  assert.equal(daysInPeriod(periodFor(new Date(2026, 2, 20, 12), 1)), 31);
});
