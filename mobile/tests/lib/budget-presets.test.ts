import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetPresets } from '../../src/lib/budgetPresets.ts';

test('presets sit around the usual spend', () => {
  assert.deepEqual(budgetPresets(84000), [700, 800, 900, 1000]); // mockup
  assert.deepEqual(budgetPresets(17400), [100, 150, 200, 250]); // small amounts step by 50
  assert.deepEqual(budgetPresets(1000), [50, 100, 150]); // never zero or negative
  assert.deepEqual(budgetPresets(null), [200, 500, 1000, 2000]);
});
