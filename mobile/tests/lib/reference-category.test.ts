import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { categoryFromReference, noteFromReference, type RefCategory } from '../../src/lib/referenceCategory.ts';

// The starter categories (seed.ts), plus one the user made.
const cats: RefCategory[] = [
  { id: 1, name: 'Food', kind: 'expense', system_key: null },
  { id: 2, name: 'Transport', kind: 'expense', system_key: null },
  { id: 3, name: 'Airtime & data', kind: 'expense', system_key: null },
  { id: 4, name: 'Bills', kind: 'expense', system_key: null },
  { id: 5, name: 'Sending', kind: 'expense', system_key: 'sending' },
  { id: 6, name: 'Fun', kind: 'expense', system_key: null },
  { id: 7, name: 'Fees & charges', kind: 'expense', system_key: 'fees' },
  { id: 8, name: 'Shopping', kind: 'expense', system_key: null },
  { id: 9, name: 'Health', kind: 'expense', system_key: null },
  { id: 10, name: 'Salary', kind: 'income', system_key: null },
  { id: 11, name: 'Received', kind: 'income', system_key: 'received' },
  { id: 12, name: 'Gift', kind: 'income', system_key: null },
  { id: 13, name: 'Other income', kind: 'income', system_key: null },
  { id: 14, name: 'Church', kind: 'expense', system_key: null },
];
const out = (ref: string | null) => categoryFromReference(ref, 'expense', cats)?.categoryId ?? null;
const inc = (ref: string | null) => categoryFromReference(ref, 'income', cats)?.categoryId ?? null;

describe('category from a MoMo reference', () => {
  test('a category’s own name, any case, plural, inside a phrase', () => {
    assert.equal(out('food'), 1);
    assert.equal(out('FOOD!'), 1);
    assert.equal(out('foods'), 1);
    assert.equal(out('for food'), 1);
    assert.equal(out('transport money'), 2);
    assert.equal(out('data'), 3);
    assert.equal(out('church offering'), 14); // the user's own category
  });

  test('everyday words for the starter categories', () => {
    assert.equal(out('waakye'), 1);
    assert.equal(out('chop money'), 1);
    assert.equal(out('Lunch'), 1);
    assert.equal(out('trotro fare'), 2);
    assert.equal(out('bolt'), 2);
    assert.equal(out('fuel'), 2);
    assert.equal(out('bundle'), 3);
    assert.equal(out('ECG prepaid'), 4);
    assert.equal(out('rent'), 4);
    assert.equal(out('pharmacy'), 9);
    assert.equal(out('new shoes'), 8);
  });

  test('says which word matched', () => {
    assert.deepEqual(categoryFromReference('Trotro fare', 'expense', cats), { categoryId: 2, word: 'trotro' });
  });

  test('no guess when it names two categories, or none', () => {
    assert.equal(out('food and transport'), null);
    assert.equal(out('lunch and fuel'), null);
    assert.equal(out('food lunch waakye'), 1); // all the same category: fine
    assert.equal(out('for Ama'), null);
    assert.equal(out('school fees'), null); // not "Fees & charges" (MoMo charges)
  });

  test('filler and names lists are ignored', () => {
    for (const r of ['1', '-', '00', 'momo', 'Payment', 'sent', 'gh 50', 'na', null, '', 'Bank charges, Accra, branch 12'])
      assert.equal(out(r), null, String(r));
    assert.equal(out('x'.repeat(40) + ' food ' + 'y'.repeat(20)), null); // too long to be typed
  });

  test('money in: only income category names, no everyday words', () => {
    assert.equal(inc('salary'), 10);
    assert.equal(inc('Birthday gift'), 12);
    assert.equal(inc('food'), null);
    assert.equal(inc('income'), null); // "Other income" isn't named by a filler word
  });

  test('a renamed starter category loses its everyday words, keeps its new name', () => {
    const renamed = cats.map((c) => (c.id === 1 ? { ...c, name: 'Eating' } : c));
    assert.equal(categoryFromReference('waakye', 'expense', renamed), null);
    assert.equal(categoryFromReference('eating', 'expense', renamed)?.categoryId, 1);
  });

  test('everyday food that sounds like a bill or a shop isn’t misfiled', () => {
    assert.equal(out('light soup'), 1);
    assert.equal(out('pure water'), null);
    assert.equal(out('sachet water'), null);
    assert.equal(out('lab fees'), null);
    assert.equal(out('bag'), null);
    assert.equal(out('light bill'), 4);
    assert.equal(out('ECG light'), 4);
  });

  test('the typed part of cross-network and bank references counts', () => {
    assert.equal(out('KWAME ASANTE ,0201234567,food from VODAFONE'), 1);
    assert.equal(out('AKOSUA MENSAH,0241234567,trotro'), 2);
    assert.equal(out('AKOSUA MENSAH ,1234xxxx5678,GIPS Transfer from GCB Bank'), null);
    assert.equal(out('KWAME ASANTE ,0201234567,123 from VODAFONE'), null);
    assert.equal(inc('KWAME ASANTE ,0201234567,Salary from Fidelity Bank'), 10);
  });

  test('a user’s own category that names the reference better wins', () => {
    const withMine = [...cats, { id: 20, name: 'Data bundle', kind: 'expense' as const, system_key: null }];
    assert.equal(categoryFromReference('data bundle', 'expense', withMine)?.categoryId, 20);
    assert.equal(categoryFromReference('for data', 'expense', withMine), null); // a tie: no guess
  });

  test('what’s kept as the note', () => {
    assert.equal(noteFromReference('lunch'), 'lunch');
    assert.equal(noteFromReference('For Ama'), 'For Ama');
    assert.equal(noteFromReference('0123456789'), '0123456789'); // a meter or student ID
    assert.equal(noteFromReference('KWAME ASANTE ,0201234567,food from VODAFONE'), 'food');
    for (const r of ['1', '-', 'momo', 'payment', null, '123', 'NAME ,0201234567,123 from VODAFONE']) assert.equal(noteFromReference(r), null, String(r));
  });
});
