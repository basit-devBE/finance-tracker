import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAccount, getAccount, removeAccount, updateAccount } from '../../src/db/accounts.ts';
import { accountBalance, allBalances } from '../../src/db/balances.ts';
import { createCategory, getSystemCategory, listCategories, removeCategory, updateCategory } from '../../src/db/categories.ts';
import { createQueue, type Db } from '../../src/db/db.ts';
import {
  createTransaction,
  deleteTransaction,
  getTransaction,
  listTransactions,
  suggestedAccounts,
  updateTransaction,
} from '../../src/db/transactions.ts';
import { groupByDay, netEffect, txMeta, txTitle } from '../../src/lib/txDisplay.ts';
import { periodTotals } from '../../src/db/totals.ts';
import { DataError } from '../../src/db/types.ts';
import { at, c, freshDb, nodeDb } from '../helpers/nodeDb.ts';
import { openAndMigrate } from '../../src/db/migrate.ts';

let db: Db;
let mtn: number, telecel: number, gcb: number;
let food: number, salary: number, gift: number, received: number;
const OPENED = at(2026, 12, 1, 9);

beforeEach(async () => {
  db = await freshDb();
  mtn = (await createAccount(db, { name: 'MTN MoMo', kind: 'momo', provider: 'mtn', openingBalance: c(812.4), openingAt: OPENED, phoneNumber: '+233 24 000 0000' })).id;
  telecel = (await createAccount(db, { name: 'Telecel Cash', kind: 'momo', provider: 'telecel', openingBalance: c(267.82), openingAt: OPENED })).id;
  gcb = (await createAccount(db, { name: 'GCB Bank', kind: 'bank', provider: 'gcb', openingBalance: c(3140), openingAt: OPENED })).id;
  const cats = await listCategories(db);
  const id = (name: string) => cats.find((x) => x.name === name)!.id;
  food = id('Food');
  salary = id('Salary');
  gift = id('Gift');
  received = id('Received');
});

const expense = (o: Partial<Parameters<typeof createTransaction>[1]> = {}) =>
  createTransaction(db, { kind: 'expense', amount: c(86), accountId: gcb, categoryId: food, occurredAt: at(2026, 12, 18), ...o });

describe('validation', () => {
  const rejects = (p: Promise<unknown>, code: string) =>
    assert.rejects(p, (e: unknown) => e instanceof DataError && e.code === code);

  test('amount must be a positive whole number of pesewas', async () => {
    await rejects(expense({ amount: 0 }), 'invalid_amount');
    await rejects(expense({ amount: -5 }), 'invalid_amount');
    await rejects(expense({ amount: 8.5 }), 'invalid_amount');
  });
  test('category kind must match', () => rejects(expense({ categoryId: salary }), 'category_kind'));
  test('hidden adjustment categories are refused for normal entries', async () => {
    const adj = await getSystemCategory(db, 'adjustment_out');
    await rejects(expense({ categoryId: adj.id }), 'category_hidden');
  });
  test('transfers need two different accounts and no category', async () => {
    await rejects(createTransaction(db, { kind: 'transfer', amount: 100, accountId: mtn, toAccountId: mtn, occurredAt: 1 }), 'same_account');
    await rejects(createTransaction(db, { kind: 'transfer', amount: 100, accountId: mtn, categoryId: food, toAccountId: gcb, occurredAt: 1 }), 'transfer_category');
    await rejects(createTransaction(db, { kind: 'transfer', amount: 100, accountId: mtn, occurredAt: 1 }), 'to_account_missing');
  });
  test('archived accounts can’t take new entries', async () => {
    await expense({ accountId: telecel });
    assert.equal(await removeAccount(db, telecel), 'archived');
    await rejects(expense({ accountId: telecel }), 'account_archived');
  });
  test('negative fees are refused', () => rejects(expense({ fee: -1 }), 'invalid_fee'));
});

describe('fees (spec §3.3)', () => {
  test('fee and E-levy become separate Fees & charges rows on the same account', async () => {
    const t = await createTransaction(db, { kind: 'expense', amount: c(500), accountId: mtn, categoryId: food, occurredAt: at(2026, 12, 18), fee: c(5), elevy: c(7.5) });
    const fees = await db.all<{ amount: number; account_id: number; category_id: number; note: string }>(
      'SELECT amount, account_id, category_id, note FROM transactions WHERE parent_id = ? ORDER BY note', [t.id]);
    const feesCat = await getSystemCategory(db, 'fees');
    assert.deepEqual(fees.map((f) => ({ ...f })), [
      { amount: c(7.5), account_id: mtn, category_id: feesCat.id, note: 'E-levy' },
      { amount: c(5), account_id: mtn, category_id: feesCat.id, note: 'Fee' },
    ]);
    const full = await getTransaction(db, t.id);
    assert.equal(full?.fee, c(5));
    assert.equal(full?.elevy, c(7.5));
  });
  test('zero fees create no rows', async () => {
    const t = await expense({ fee: 0, elevy: 0 });
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM transactions WHERE parent_id = ?', [t.id]))?.n, 0);
  });
  test('fees count as spending; lists fold them into the parent', async () => {
    await expense({ amount: c(100), fee: c(1.5) });
    const { spent } = await periodTotals(db, at(2026, 12, 1, 0), at(2027, 1, 1, 0));
    assert.equal(spent, c(101.5));
    const list = await listTransactions(db);
    assert.equal(list.length, 1);
    assert.equal(list[0].fee_total, c(1.5));
  });
  test('a transfer fee comes out of the source account and counts as spending', async () => {
    await createTransaction(db, { kind: 'transfer', amount: c(500), accountId: mtn, toAccountId: gcb, occurredAt: at(2026, 12, 18), fee: c(5) });
    assert.equal(await accountBalance(db, mtn), c(812.4 - 500 - 5));
    assert.equal(await accountBalance(db, gcb), c(3140 + 500));
    const { spent, income } = await periodTotals(db, at(2026, 12, 1, 0), at(2027, 1, 1, 0));
    assert.equal(spent, c(5));
    assert.equal(income, 0);
  });
});

describe('balances (spec §3.2)', () => {
  test('opening + income − expenses − fees ± transfers', async () => {
    await createTransaction(db, { kind: 'income', amount: c(10), accountId: mtn, categoryId: received, occurredAt: at(2026, 12, 17) });
    await createTransaction(db, { kind: 'expense', amount: c(50), accountId: mtn, categoryId: food, occurredAt: at(2026, 12, 17), fee: c(0.5) });
    await createTransaction(db, { kind: 'transfer', amount: c(100), accountId: gcb, toAccountId: mtn, occurredAt: at(2026, 12, 18) });
    assert.equal(await accountBalance(db, mtn), c(812.4 + 10 - 50 - 0.5 + 100));
    const all = await allBalances(db);
    assert.equal(all.get(gcb), c(3140 - 100));
    assert.equal(all.get(telecel), c(267.82));
  });
  test('entries dated before the account was added don’t change its balance, but do count as spending', async () => {
    await expense({ accountId: gcb, amount: c(20), occurredAt: at(2026, 11, 30) });
    assert.equal(await accountBalance(db, gcb), c(3140));
    const nov = await periodTotals(db, at(2026, 11, 1, 0), at(2026, 12, 1, 0));
    assert.equal(nov.spent, c(20));
  });
  test('a balance adjustment moves the balance once (not twice) and is not income', async () => {
    const adjIn = await getSystemCategory(db, 'adjustment_in');
    await createTransaction(db, { kind: 'income', amount: c(10), accountId: mtn, categoryId: adjIn.id, occurredAt: at(2026, 12, 18) }, Date.now(), { allowHidden: true });
    assert.equal(await accountBalance(db, mtn), c(822.4));
    const { income } = await periodTotals(db, at(2026, 12, 1, 0), at(2027, 1, 1, 0));
    assert.equal(income, 0);
  });
  test('balance as of a moment (for SMS balance checks)', async () => {
    await expense({ accountId: mtn, amount: c(5), occurredAt: at(2026, 12, 18, 9, 21) });
    await expense({ accountId: mtn, amount: c(7), occurredAt: at(2026, 12, 18, 15) });
    assert.equal(await accountBalance(db, mtn, at(2026, 12, 18, 9, 21)), c(807.4));
  });
});

describe('editing in place (spec §3.11)', () => {
  test('changing the account moves fee rows too (trigger)', async () => {
    const t = await expense({ accountId: mtn, fee: c(1) });
    await updateTransaction(db, t.id, { accountId: telecel });
    const fee = await db.first<{ account_id: number }>('SELECT account_id FROM transactions WHERE parent_id = ?', [t.id]);
    assert.equal(fee?.account_id, telecel);
    assert.equal(await accountBalance(db, mtn), c(812.4));
  });
  test('changing the date moves fee rows too', async () => {
    const t = await expense({ fee: c(1) });
    await updateTransaction(db, t.id, { occurredAt: at(2026, 12, 2) });
    const fee = await db.first<{ occurred_at: number }>('SELECT occurred_at FROM transactions WHERE parent_id = ?', [t.id]);
    assert.equal(fee?.occurred_at, at(2026, 12, 2));
  });
  test('fees can be changed and removed', async () => {
    const t = await expense({ fee: c(1) });
    await updateTransaction(db, t.id, { fee: c(2), elevy: c(0.5) });
    assert.deepEqual([(await getTransaction(db, t.id))?.fee, (await getTransaction(db, t.id))?.elevy], [c(2), c(0.5)]);
    await updateTransaction(db, t.id, { fee: 0 });
    assert.equal((await getTransaction(db, t.id))?.fee, 0);
  });
  test('"This was a transfer": converting keeps the same id', async () => {
    const t = await expense({ accountId: telecel, amount: c(500), payee: 'Kwame' });
    const converted = await updateTransaction(db, t.id, { kind: 'transfer', toAccountId: mtn });
    assert.equal(converted.id, t.id);
    assert.equal(converted.category_id, null);
    assert.equal(await accountBalance(db, mtn), c(812.4 + 500));
    assert.equal((await periodTotals(db, at(2026, 12, 1, 0), at(2027, 1, 1, 0))).spent, 0);
  });
  test('fee rows can’t be edited or deleted on their own', async () => {
    const t = await expense({ fee: c(1) });
    const fee = await db.first<{ id: number }>('SELECT id FROM transactions WHERE parent_id = ?', [t.id]);
    await assert.rejects(updateTransaction(db, fee!.id, { amount: 1 }), (e: unknown) => e instanceof DataError && e.code === 'fee_row');
    await assert.rejects(deleteTransaction(db, fee!.id), (e: unknown) => e instanceof DataError && e.code === 'fee_row');
  });
});

describe('deleting', () => {
  test('removes fee rows and marks linked SMS as deleted', async () => {
    const t = await expense({ accountId: mtn, fee: c(1), source: 'sms' });
    await db.run(
      `INSERT INTO sms_messages (sender, body, received_at, fingerprint, parser_version, parse_status, review_status, transaction_id, created_at)
       VALUES ('MobileMoney', 'x', 1, 'fp1', 1, 'parsed', 'added', ?, 1)`, [t.id]);
    await deleteTransaction(db, t.id);
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM transactions'))?.n, 0);
    const sms = await db.first<{ review_status: string; transaction_id: number | null }>('SELECT review_status, transaction_id FROM sms_messages');
    assert.deepEqual({ ...sms }, { review_status: 'deleted', transaction_id: null });
  });
  test('the database refuses to orphan an added SMS (delete order matters)', async () => {
    const t = await expense({ source: 'sms' });
    await db.run(
      `INSERT INTO sms_messages (sender, body, received_at, fingerprint, parser_version, parse_status, review_status, transaction_id, created_at)
       VALUES ('MobileMoney', 'x', 1, 'fp2', 1, 'parsed', 'added', ?, 1)`, [t.id]);
    await assert.rejects(db.run('DELETE FROM transactions WHERE id = ?', [t.id]));
  });
  test('accounts with history are archived, empty ones deleted', async () => {
    await expense({ accountId: gcb });
    assert.equal(await removeAccount(db, gcb), 'archived');
    assert.equal(await removeAccount(db, telecel), 'deleted');
  });
  test('categories: unused deleted, used archived (and its budget removed), system refused', async () => {
    const tmp = await createCategory(db, { name: 'Books', emoji: '📚', color: 'sky', kind: 'expense' });
    assert.equal(await removeCategory(db, tmp.id), 'deleted');
    await expense({ categoryId: food });
    await db.run('INSERT INTO budgets (category_id, amount, created_at, updated_at) VALUES (?, 100, 0, 0)', [food]);
    assert.equal(await removeCategory(db, food), 'archived');
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM budgets'))?.n, 0);
    const fees = await getSystemCategory(db, 'fees');
    await assert.rejects(removeCategory(db, fees.id), (e: unknown) => e instanceof DataError && e.code === 'system_category');
  });
});

describe('lists and learning', () => {
  test('newest first, search by payee/note/category, filters', async () => {
    await expense({ payee: 'KFC Osu', occurredAt: at(2026, 12, 18, 13) });
    await expense({ note: 'Trotro to work', occurredAt: at(2026, 12, 18, 8) });
    await createTransaction(db, { kind: 'income', amount: c(10), accountId: mtn, categoryId: received, payee: 'Kwame Asante', occurredAt: at(2026, 12, 17) });
    const all = await listTransactions(db);
    assert.deepEqual(all.map((t) => t.payee ?? t.note), ['KFC Osu', 'Trotro to work', 'Kwame Asante']);
    assert.equal((await listTransactions(db, { search: 'kfc' })).length, 1);
    assert.equal((await listTransactions(db, { search: 'food' })).length, 2);
    assert.equal((await listTransactions(db, { kind: 'income' })).length, 1);
    assert.equal((await listTransactions(db, { accountId: mtn })).length, 1);
    assert.equal((await listTransactions(db, { search: '100%' })).length, 0); // % is literal, not a wildcard
  });
  test('payee rules are remembered per kind', async () => {
    await createTransaction(db, { kind: 'expense', amount: 100, accountId: mtn, categoryId: food, payee: ' Akosua Mensah ', occurredAt: 1 });
    await createTransaction(db, { kind: 'income', amount: 100, accountId: mtn, categoryId: gift, payee: 'Akosua Mensah', occurredAt: 1 });
    const rules = await db.all<{ payee_key: string; kind: string; category_id: number }>('SELECT payee_key, kind, category_id FROM payee_rules ORDER BY kind');
    assert.deepEqual(rules.map((r) => ({ ...r })), [
      { payee_key: 'akosua mensah', kind: 'expense', category_id: food },
      { payee_key: 'akosua mensah', kind: 'income', category_id: gift },
    ]);
  });
  test('phone numbers are stored normalised; bad ones refused', async () => {
    const acc = await db.first<{ phone_number: string }>('SELECT phone_number FROM accounts WHERE id = ?', [mtn]);
    assert.equal(acc?.phone_number, '0240000000');
    await assert.rejects(createAccount(db, { name: 'X', kind: 'momo', openingBalance: 0, phoneNumber: '123' }), (e: unknown) => e instanceof DataError && e.code === 'invalid_phone');
  });
  test('two wallets on one provider (e.g. two MTN numbers), told apart by SIM and name', async () => {
    const code = (c: string) => (e: unknown) => e instanceof DataError && e.code === c;
    await updateAccount(db, mtn, { simSlot: 0 });
    const mtn2 = await createAccount(db, { name: 'MTN MoMo 2', kind: 'momo', provider: 'mtn', openingBalance: 0, simSlot: 1 });
    assert.equal(mtn2.sim_slot, 1);
    // One wallet per SIM; names unique ignoring case; SIM only for mobile money.
    await assert.rejects(updateAccount(db, telecel, { simSlot: 1 }), code('sim_taken'));
    await assert.rejects(createAccount(db, { name: 'mtn momo', kind: 'momo', provider: 'mtn', openingBalance: 0 }), code('duplicate_name'));
    await assert.rejects(updateAccount(db, mtn2.id, { name: 'Telecel Cash' }), code('duplicate_name'));
    const bank = await createAccount(db, { name: 'Ecobank', kind: 'bank', openingBalance: 0, simSlot: 0 });
    assert.equal(bank.sim_slot, null);
    // Switching a wallet to another kind clears its SIM; an archived wallet frees its SIM and name.
    await updateAccount(db, mtn2.id, { kind: 'other' });
    assert.equal((await getAccount(db, mtn2.id))?.sim_slot, null);
    await updateAccount(db, mtn2.id, { kind: 'momo', simSlot: 1 });
    await createTransaction(db, { kind: 'income', amount: 100, accountId: mtn2.id, categoryId: gift, occurredAt: at(2026, 12, 2) });
    assert.equal(await removeAccount(db, mtn2.id), 'archived');
    await createAccount(db, { name: 'MTN MoMo 2', kind: 'momo', provider: 'mtn', openingBalance: 0, simSlot: 1 });
  });
});

test('a failed write rolls back everything in it', async () => {
  // Second fee insert fails mid-transaction → the parent must not survive either.
  await db.exec("UPDATE categories SET system_key = NULL WHERE system_key = 'fees'");
  await assert.rejects(expense({ fee: c(1) }));
  assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM transactions'))?.n, 0);
});

test('concurrent writes are serialised, not interleaved', async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => expense({ amount: 100 + i })));
  assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM transactions'))?.n, 20);
});

describe('QA round 1 regressions', () => {
  const code = (c2: string) => (e: unknown) => e instanceof DataError && e.code === c2;

  test('archived categories are refused for new entries (should-fix 5)', async () => {
    const fun = (await listCategories(db)).find((x) => x.name === 'Fun')!.id;
    await expense({ categoryId: fun });
    assert.equal(await removeCategory(db, fun), 'archived');
    await assert.rejects(expense({ categoryId: fun }), code('category_archived'));
  });

  test('old entries on an archived account or category can still be edited (should-fix 5)', async () => {
    const t = await expense({ accountId: telecel, payee: 'Akosua' });
    await removeAccount(db, telecel);
    await removeCategory(db, food);
    const edited = await updateTransaction(db, t.id, { note: 'Lunch money' });
    assert.equal(edited.note, 'Lunch money');
    // …but moving it ONTO an archived account is refused
    const transport = (await listCategories(db)).find((x) => x.name === 'Transport')!.id;
    const t2 = await expense({ accountId: gcb, categoryId: transport });
    await assert.rejects(updateTransaction(db, t2.id, { accountId: telecel }), code('account_archived'));
  });

  test('archiving a category forgets its payee rules', async () => {
    await expense({ payee: 'KFC Osu' });
    await removeCategory(db, food);
    assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM payee_rules'))?.n, 0);
  });

  test('filtering by Fees & charges finds payments that carried fees', async () => {
    const feesCat = await getSystemCategory(db, 'fees');
    await expense({ payee: 'With fee', fee: c(1) });
    await expense({ payee: 'No fee' });
    const list = await listTransactions(db, { categoryId: feesCat.id });
    assert.deepEqual(list.map((t) => t.payee), ['With fee']);
  });

  test('editing the opening balance and date changes the balance', async () => {
    await expense({ accountId: gcb, amount: c(40), occurredAt: at(2026, 12, 5) });
    assert.equal(await accountBalance(db, gcb), c(3100));
    await updateAccount(db, gcb, { openingBalance: c(3000), openingAt: at(2026, 12, 10) });
    assert.equal(await accountBalance(db, gcb), c(3000)); // the 5 Dec expense is now before opening
  });

  test('removing a missing account is an error, not "deleted"', () =>
    assert.rejects(removeAccount(db, 9999), code('not_found')));

  test('reads wait for an open transaction instead of seeing uncommitted rows (should-fix 4)', async () => {
    const seen: number[] = [];
    const tx = db.transaction(async (t) => {
      await t.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['probe', '1']);
      await new Promise((r) => setTimeout(r, 20));
      await t.run('DELETE FROM settings WHERE key = ?', ['probe']);
    });
    const read = db.first<{ n: number }>("SELECT COUNT(*) n FROM settings WHERE key = 'probe'").then((r) => seen.push(r!.n));
    await Promise.all([tx, read]);
    assert.deepEqual(seen, [0]);
  });

  test('a write outside a transaction can’t be swallowed by someone else’s rollback (should-fix 4)', async () => {
    const failing = db.transaction(async (t) => {
      await t.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['a', '1']);
      await new Promise((r) => setTimeout(r, 20));
      throw new Error('boom');
    });
    const standalone = db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['b', '1']);
    await assert.rejects(failing);
    await standalone;
    const keys = await db.all<{ key: string }>("SELECT key FROM settings WHERE key IN ('a', 'b')");
    assert.deepEqual(keys.map((k) => k.key), ['b']);
  });

  test('calling the OUTER db inside a transaction is reported (should-fix 3)', async () => {
    const warnings: string[] = [];
    const db2 = nodeDb(':memory:', createQueue(30, (m) => warnings.push(m)));
    await openAndMigrate(db2);
    void db2.transaction(() => db2.first('SELECT 1')); // deadlocks by design: never awaited
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /tx handle/);
  });
});

describe('Add screen helpers', () => {
  test('suggested accounts follow the newest manual entry of that kind', async () => {
    assert.deepEqual(await suggestedAccounts(db, 'expense'), { from: mtn, to: null }); // first account
    assert.deepEqual(await suggestedAccounts(db, 'transfer'), { from: mtn, to: telecel });
    await expense({ accountId: gcb });
    await createTransaction(db, { kind: 'transfer', amount: 100, accountId: telecel, toAccountId: gcb, occurredAt: at(2026, 12, 2) });
    assert.equal((await suggestedAccounts(db, 'expense')).from, gcb);
    assert.equal((await suggestedAccounts(db, 'income')).from, mtn); // nothing yet for income
    assert.deepEqual(await suggestedAccounts(db, 'transfer'), { from: telecel, to: gcb });
    await removeAccount(db, gcb); // archived (it has entries)
    assert.equal((await suggestedAccounts(db, 'expense')).from, mtn);
    assert.deepEqual(await suggestedAccounts(db, 'transfer'), { from: telecel, to: mtn });
  });

  test('list rows: titles, meta, net effect and day groups', async () => {
    const lunch = await expense({ note: 'KFC Osu', fee: c(1), occurredAt: at(2026, 12, 18, 13) });
    await createTransaction(db, { kind: 'income', amount: c(10), accountId: mtn, categoryId: gift, occurredAt: at(2026, 12, 18, 9) });
    await createTransaction(db, { kind: 'transfer', amount: c(500), accountId: mtn, toAccountId: gcb, fee: c(5), occurredAt: at(2026, 12, 17, 8) });
    const rows = await listTransactions(db);
    const names = new Map([[mtn, 'MTN MoMo'], [gcb, 'GCB Bank']]);
    assert.deepEqual(rows.map((r) => txTitle(r, names)), ['KFC Osu', 'Gift', 'Transfer']);
    assert.deepEqual(rows.map((r) => txMeta(r, names)), ['Food · GCB Bank', 'MTN MoMo', 'MTN MoMo → GCB Bank']);
    assert.deepEqual(rows.map(netEffect), [-c(87), c(10), -c(5)]);
    const days = groupByDay(rows, new Date(at(2026, 12, 18, 20)));
    assert.deepEqual(days.map((d) => [d.title, d.net, d.data.length]), [['Today', -c(77), 2], ['Yesterday', -c(5), 1]]);
    assert.equal(days[0].data[0].id, lunch.id);
  });
});

test('category names are unique per kind, ignoring case', async () => {
  const dup = (e: unknown) => e instanceof DataError && e.code === 'duplicate_name';
  await assert.rejects(createCategory(db, { name: ' food ', emoji: '🍗', color: 'honey', kind: 'expense' }), dup);
  const church = await createCategory(db, { name: 'Church', emoji: '⛪', color: 'honey', kind: 'expense' });
  await assert.rejects(updateCategory(db, church.id, { name: 'FUN' }), dup);
  await updateCategory(db, church.id, { name: 'church' }); // its own name, new case: fine
  // Same name under the other kind is fine; so is reusing an archived category's name.
  await createCategory(db, { name: 'Church', emoji: '⛪', color: 'honey', kind: 'income' });
  await expense({ categoryId: church.id });
  assert.equal(await removeCategory(db, church.id), 'archived');
  await createCategory(db, { name: 'Church', emoji: '⛪', color: 'honey', kind: 'expense' });
});
