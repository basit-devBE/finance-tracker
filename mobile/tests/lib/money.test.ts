import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatCedis, formatWholeCedis, parseCedis } from '../../src/lib/money.ts';
import { normalizeGhanaPhone } from '../../src/lib/phone.ts';

describe('parseCedis', () => {
  const ok: [string, number][] = [
    ['86', 8600],
    ['86.5', 8650],
    ['86.50', 8650],
    ['0.05', 5],
    ['1,234.50', 123450],
    ['  12 ', 1200],
    ['5.', 500],
  ];
  for (const [input, want] of ok) test(`"${input}" → ${want}`, () => assert.equal(parseCedis(input), want));

  test('"12,345" is a valid thousands separator', () => assert.equal(parseCedis('12,345'), 1234500));

  for (const bad of ['', ' ', '-5', '1.234', 'abc', '1e3', '.5', '12.5.1', '1,2,3', '12,34', ',123']) {
    test(`rejects "${bad}"`, () => assert.equal(parseCedis(bad), null));
  }

  test('no floating-point drift (0.1 + 0.2 style)', () => {
    assert.equal(parseCedis('0.29'), 29);
    assert.equal(parseCedis('1.15'), 115);
  });
});

describe('formatCedis', () => {
  test('groups thousands and keeps two decimals', () => {
    assert.equal(formatCedis(218640), 'GH₵2,186.40');
    assert.equal(formatCedis(5), 'GH₵0.05');
    assert.equal(formatCedis(0), 'GH₵0.00');
    assert.equal(formatCedis(123456789), 'GH₵1,234,567.89');
  });
  test('signs use a true minus', () => {
    assert.equal(formatCedis(-500), '−GH₵5.00');
    assert.equal(formatCedis(1000, { signed: true }), '+GH₵10.00');
    assert.equal(formatCedis(0, { signed: true }), 'GH₵0.00');
  });
  test('without symbol', () => assert.equal(formatCedis(8600, { symbol: false }), '86.00'));
  test('refuses non-integers', () => assert.throws(() => formatCedis(1.5)));
  test('whole cedis round down', () => {
    assert.equal(formatWholeCedis(4799), 'GH₵47');
    assert.equal(formatWholeCedis(61360), 'GH₵613');
  });
});

describe('normalizeGhanaPhone', () => {
  for (const input of ['0240000000', '+233 24 000 0000', '233240000000', '024-000-0000', '240000000']) {
    test(`"${input}"`, () => assert.equal(normalizeGhanaPhone(input), '0240000000'));
  }
  for (const bad of ['', '12345', '+44 20 7946 0000', '02400000001']) {
    test(`rejects "${bad}"`, () => assert.equal(normalizeGhanaPhone(bad), null));
  }
});

test('formatCedisShort drops only a whole ".00"', async () => {
  const { formatCedisShort } = await import('../../src/lib/money.ts');
  assert.equal(formatCedisShort(90000), 'GH₵900');
  assert.equal(formatCedisShort(14760, { symbol: false }), '147.60');
  assert.equal(formatCedisShort(-280000), '−GH₵2,800');
});
