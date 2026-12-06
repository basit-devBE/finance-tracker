import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { accountBalance } from '../../src/db/balances.ts';
import { listCategories } from '../../src/db/categories.ts';
import type { Db } from '../../src/db/db.ts';
import { setSetting } from '../../src/db/settings.ts';
import { saveCapturedSms } from '../../src/db/sms.ts';
import { addFromSms, autoAddFromInbox, ignoreSms, loadInbox, sameAsExisting } from '../../src/db/smsInbox.ts';
import { createTransaction, getTransaction, updateTransaction } from '../../src/db/transactions.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

let db: Db;
let mtn: number, mtn2: number, telecel: number, gcb: number, cash: number;
let food: number, sending: number;
const OPENED = at(2026, 12, 1, 8);

beforeEach(async () => {
  db = await freshDb();
  mtn = (await createAccount(db, { name: 'MTN MoMo', kind: 'momo', provider: 'mtn', openingBalance: c(100), openingAt: OPENED, simSlot: 0, phoneNumber: '0241234567' })).id;
  mtn2 = (await createAccount(db, { name: 'MTN MoMo 2', kind: 'momo', provider: 'mtn', openingBalance: c(50), openingAt: OPENED, simSlot: 1 })).id;
  telecel = (await createAccount(db, { name: 'Telecel Cash', kind: 'momo', provider: 'telecel', openingBalance: c(300), openingAt: OPENED, phoneNumber: '0201234567' })).id;
  gcb = (await createAccount(db, { name: 'GCB Bank', kind: 'bank', provider: 'gcb', openingBalance: c(1000), openingAt: OPENED })).id;
  cash = (await createAccount(db, { name: 'Cash', kind: 'cash', openingBalance: 0, openingAt: OPENED })).id;
  const cats = await listCategories(db);
  food = cats.find((x) => x.name === 'Food')!.id;
  sending = cats.find((x) => x.system_key === 'sending')!.id;
  await setSetting(db, 'owner_name', 'Kwame Asante');
});

const mtnPaid = (amount: number, balance: number, id: string, to = 'AKOSUA MENSAH', ref = 'lunch') =>
  `Payment made for GHS ${amount.toFixed(2)} to ${to} Current Balance: GHS ${balance.toFixed(2)} . Available Balance: GHS ${balance.toFixed(2)}. Reference: ${ref}. Transaction ID: ${id}. Fee charged: GHS 0.50 Tax charged: 0.`;
// Saved as soon as it arrived (like the live receiver).
const save = (address: string, body: string, date: number, simSlot: number | null = null) =>
  saveCapturedSms(db, [{ address, body, date, simSlot }], date + 1000);

describe('which account (spec §3.9 step 2)', () => {
  test('by SIM; by balance when the SIM is unknown; ask when it can’t tell', async () => {
    await save('MobileMoney', mtnPaid(20, 29.5, '30000000001'), at(2026, 12, 2, 10), 1);
    // SIM unknown, but only MTN MoMo's balance fits (100 − 20 − 0.5 = 79.5).
    await save('MobileMoney', mtnPaid(20, 79.5, '30000000002'), at(2026, 12, 2, 11), null);
    // SIM unknown and fits neither.
    await save('MobileMoney', mtnPaid(5, 1.0, '30000000003'), at(2026, 12, 2, 12), null);
    const { items } = await loadInbox(db);
    assert.deepEqual(items.map((i) => i.accountId), [mtn2, mtn, null]);
    assert.deepEqual(items[2].candidates.map((a) => a.id).sort(), [mtn, mtn2].sort());
  });

  test('a wallet set to another SIM is never guessed; no wallet → no_account; before it was added → ignored', async () => {
    await db.run('UPDATE accounts SET archived_at = 1 WHERE id = ?', [mtn2]);
    await save('MobileMoney', mtnPaid(20, 9, '30000000004'), at(2026, 12, 2, 10), 1); // arrived on SIM 2
    await save('MobileMoney', mtnPaid(20, 9, '30000000005'), at(2026, 11, 20, 10), 0); // before MTN MoMo was added
    const inbox = await loadInbox(db);
    assert.deepEqual([inbox.items.length, inbox.noAccount], [0, 1]);
    const statuses = await db.all<{ review_status: string }>('SELECT review_status FROM sms_messages ORDER BY id');
    assert.deepEqual(statuses.map((s) => s.review_status), ['no_account', 'ignored']);
  });
});

describe('Review actions', () => {
  test('Add it: an SMS entry with its fees, the payee remembered for next time', async () => {
    await save('MobileMoney', mtnPaid(20, 79.5, '30000000010', 'AKOSUA MENSAH', 'For Ama'), at(2026, 12, 2, 10), 0);
    const [item] = (await loadInbox(db)).items;
    assert.deepEqual([item.suggestion.kind, item.suggestion.categoryId, item.suggestion.why, item.fee], ['expense', sending, { by: 'kind' }, c(0.5)]);
    const id = await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: item.fee, elevy: item.elevy });
    const t = await getTransaction(db, id);
    assert.deepEqual([t?.source, t?.payee, t?.amount, t?.fee, t?.note], ['sms', 'Akosua Mensah', c(20), c(0.5), 'For Ama']);
    assert.equal(await accountBalance(db, mtn), c(79.5)); // matches the message
    assert.equal((await loadInbox(db)).items.length, 0);
    // Next payment to the same person suggests Food.
    await save('MobileMoney', mtnPaid(10, 69, '30000000011', 'AKOSUA MENSAH', '1'), at(2026, 12, 3, 10), 0);
    const next = (await loadInbox(db)).items[0];
    assert.deepEqual([next.suggestion.categoryId, next.suggestion.why], [food, { by: 'payee', payee: 'Akosua Mensah' }]);
    await assert.rejects(addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: 0, elevy: 0 }));
  });

  test('a transfer to your own wallet is suggested, and its other half links itself', async () => {
    await save(
      'T-CASH',
      '0000015555140001 Confirmed. GHS50.00 sent to 0241234567 - KWAME ASANTE on MTN MOBILE MONEY on 2026-12-02 at 10:00:00. Your Telecel Cash balance is GHS249.50. You were charged GHS0.50. Your E-levy charge is GHS0.00. Reference: 1.',
      at(2026, 12, 2, 10),
    );
    const [item] = (await loadInbox(db)).items;
    assert.equal(item.selfTransfer, true);
    assert.deepEqual(item.suggestion, { kind: 'transfer', categoryId: null, fromAccountId: telecel, toAccountId: mtn, why: null });
    await addFromSms(db, item.sms.id, { accountId: telecel, kind: 'transfer', categoryId: null, otherAccountId: mtn, fee: item.fee, elevy: item.elevy });
    assert.deepEqual([await accountBalance(db, telecel), await accountBalance(db, mtn)], [c(249.5), c(150)]);

    // MTN's "received" SMS for the same transfer: matched automatically, nothing to review.
    await save(
      'MobileMoney',
      'Payment received for GHS 50.00 from KWAME ASANTE Current Balance: GHS 150.00 . Available Balance: GHS 150.00. Reference: KWAME ASANTE ,0201234567,1 from VODAFONE. Transaction ID: 30000000020. TRANSACTION FEE: 0.00',
      at(2026, 12, 2, 10, 1),
      0,
    );
    assert.equal((await loadInbox(db)).items.length, 0);
    const linked = await db.all<{ review_status: string; transaction_id: number }>('SELECT review_status, transaction_id FROM sms_messages ORDER BY id');
    assert.deepEqual(linked.map((r) => r.review_status), ['added', 'matched']);
    assert.equal(linked[0].transaction_id, linked[1].transaction_id);
    assert.equal(await accountBalance(db, mtn), c(150)); // not counted twice
  });

  test('a bank remembered after "This was a transfer" is suggested next time', async () => {
    const body = (id: string, amount: number, bal: number) =>
      `Payment received for GHS ${amount}.00 from YAW BOATENG Current Balance: GHS ${bal}.00 . Available Balance: GHS ${bal}.00. Reference: YAW BOATENG ,1234xxxxxx5678,GIPS Transfer from STANBIC Bank. Transaction ID: ${id}. TRANSACTION FEE: 0.00`;
    await save('MobileMoney', body('30000000030', 100, 200), at(2026, 12, 2, 10), 0);
    let [item] = (await loadInbox(db)).items;
    assert.equal(item.suggestion.kind, 'income'); // unknown bank: not assumed
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'transfer', categoryId: null, otherAccountId: gcb, fee: 0, elevy: 0 });
    await save('MobileMoney', body('30000000031', 50, 250), at(2026, 12, 5, 10), 0);
    [item] = (await loadInbox(db)).items;
    assert.deepEqual([item.suggestion.kind, item.suggestion.fromAccountId, item.suggestion.toAccountId], ['transfer', gcb, mtn]);
  });

  test('"Looks like you already added this" → Same one links it, takes its time and fees', async () => {
    const manual = await createTransaction(db, { kind: 'expense', amount: c(20), accountId: mtn, categoryId: food, occurredAt: at(2026, 12, 2, 9), note: 'Lunch' });
    await save('MobileMoney', mtnPaid(20, 79.5, '30000000040'), at(2026, 12, 2, 13, 5), 0);
    const [item] = (await loadInbox(db)).items;
    assert.deepEqual(item.match, { id: manual.id, label: 'Lunch' });
    await sameAsExisting(db, item.sms.id, manual.id, 'out', item.fee, item.elevy);
    await assert.rejects(sameAsExisting(db, item.sms.id, manual.id, 'out', 0, 0)); // a second tap does nothing
    const t = await getTransaction(db, manual.id);
    assert.deepEqual([t?.occurred_at, t?.fee], [at(2026, 12, 2, 13, 5), c(0.5)]);
    assert.equal((await loadInbox(db)).items.length, 0);
  });

  test('Telecel withdrawal: hidden fee worked out from the balance; cash out suggested as a transfer to Cash', async () => {
    await save(
      'T-CASH',
      '0000015555140002 Confirmed. You have withdrawn GHS100.00 from A12345 - KOFI ENTERPRISE on 2026-12-02 at 10:00:00. Your Telecel Cash balance is GHS199.00.',
      at(2026, 12, 2, 10),
    );
    const [item] = (await loadInbox(db)).items;
    assert.equal(item.fee, c(1)); // 300 − 100 − 199
    assert.deepEqual([item.suggestion.kind, item.suggestion.toAccountId], ['transfer', cash]);
    await addFromSms(db, item.sms.id, { accountId: telecel, kind: 'transfer', categoryId: null, otherAccountId: cash, fee: item.fee, elevy: 0 });
    assert.deepEqual([await accountBalance(db, telecel), await accountBalance(db, cash)], [c(199), c(100)]);
  });

  test('Ignore, and unreadable messages are listed separately', async () => {
    await save('MobileMoney', mtnPaid(20, 79.5, '30000000050'), at(2026, 12, 2, 10), 0);
    await save('MobileMoney', 'Your MoMo transaction of GHS 5.00 was reversed. Financial Transaction Id: 30000000051.', at(2026, 12, 2, 11), 0);
    let inbox = await loadInbox(db);
    assert.deepEqual([inbox.items.length, inbox.unreadable.length], [1, 1]);
    await ignoreSms(db, inbox.items[0].sms.id);
    inbox = await loadInbox(db);
    assert.deepEqual([inbox.items.length, inbox.unreadable.length], [0, 1]);
  });
});

describe('balance check and auto-add', () => {
  test('the balance follows the SMS automatically, as a hidden adjustment that isn’t spending', async () => {
    // The app thinks MTN MoMo has 100; the message says 79.50 after a 20 + 0.50 payment → agrees.
    await save('MobileMoney', mtnPaid(20, 79.5, '40000000001'), at(2026, 12, 2, 10), 0);
    let [item] = (await loadInbox(db)).items;
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: item.fee, elevy: 0 });
    const { balanceCheck, fixBalanceFromSms } = await import('../../src/db/smsInbox.ts');
    assert.equal((await balanceCheck(db, mtn))?.diff, 0);

    // A payment made in the app with the SIM off was never seen: the next SMS says 10 less.
    await save('MobileMoney', mtnPaid(5, 64, '40000000002'), at(2026, 12, 3, 10), 0);
    [item] = (await loadInbox(db)).items;
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: item.fee, elevy: 0 });
    // The balance follows the SMS by itself (owner's choice): no Fix it needed.
    assert.equal((await balanceCheck(db, mtn))?.diff, 0);
    assert.equal(await accountBalance(db, mtn), c(64));
    const adj = await db.first<{ amount: number; note: string }>(
      "SELECT t.amount, t.note FROM transactions t JOIN categories c ON c.id = t.category_id WHERE c.system_key = 'adjustment_out'",
    );
    assert.deepEqual({ ...adj }, { amount: c(10), note: 'Balance updated to match your MTN MoMo SMS' });
    assert.equal(await fixBalanceFromSms(db, mtn), 0); // nothing left to fix
    const { periodTotals } = await import('../../src/db/totals.ts');
    const { spent } = await periodTotals(db, at(2026, 12, 1, 0), at(2027, 1, 1, 0));
    assert.equal(spent, c(20 + 0.5 + 5 + 0.5)); // the fix isn't counted as spending
  });

  test('auto-add: only new, decided messages; transfers, matches and old ones still go to Review', async () => {
    await setSetting(db, 'sms_auto_add', '1');
    await setSetting(db, 'sms_auto_add_at', String(at(2026, 12, 2, 0)));
    await save('MobileMoney', mtnPaid(20, 79.5, '40000000010'), at(2026, 12, 1, 10), 0); // before SMS was on
    await save('MobileMoney', mtnPaid(10, 69, '40000000011'), at(2026, 12, 2, 10), 0); // auto
    await save(
      'T-CASH',
      '0000015555140010 Confirmed. GHS50.00 sent to 0241234567 - KWAME ASANTE on MTN MOBILE MONEY on 2026-12-02 at 11:00:00. Your Telecel Cash balance is GHS250.00. You were charged GHS0.00. Your E-levy charge is GHS0.00.',
      at(2026, 12, 2, 11),
    ); // a transfer to yourself: Review
    // Found by a catch-up scan days later: Review, even though it's after the switch.
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnPaid(3, 66, '40000000012'), date: at(2026, 12, 3, 10), simSlot: 0 }], at(2026, 12, 6, 10));
    const { autoAddFromInbox } = await import('../../src/db/smsInbox.ts');
    assert.equal(await autoAddFromInbox(db), 1);
    const { items } = await loadInbox(db);
    assert.deepEqual(items.map((i) => i.sms.provider_txn_id).sort(), ['0000015555140010', '40000000010', '40000000012']);
    const auto = await db.first<{ review_status: string }>("SELECT review_status FROM sms_messages WHERE provider_txn_id = '40000000011'");
    assert.equal(auto?.review_status, 'added');
  });
});

describe('QA round: nothing lost, nothing counted twice', () => {
  test('a payment of the same amount as a transfer is never linked to it (asked instead)', async () => {
    // MTN → Telecel transfer of 50, recorded from Telecel's "received" SMS.
    await save(
      'T-CASH',
      '0000015555140020 Confirmed. You have received GHS50.00 from MTN MOBILE MONEY with transaction reference: Transfer From: KWAME ASANTE on 2026-12-02 at 09:00:00. Your Telecel Cash balance is GHS350.00. Ref: 1.',
      at(2026, 12, 2, 9),
    );
    let [item] = (await loadInbox(db)).items;
    // Two MTN wallets: "from Kwame Asante on MTN" could be either, so it isn't guessed.
    assert.equal(item.suggestion.kind, 'income');
    await addFromSms(db, item.sms.id, { accountId: telecel, kind: 'transfer', categoryId: null, otherAccountId: mtn, fee: 0, elevy: 0 });
    // Same day, MTN pays KFC 50: must stay in Review (a possible match at most), not vanish.
    await save('MobileMoney', mtnPaid(50, 49.5, '50000000001', 'KFC OSU'), at(2026, 12, 2, 13), 0);
    [item] = (await loadInbox(db)).items;
    assert.equal(item.sms.counterparty, 'KFC Osu');
    assert.notEqual(item.match, null); // offered as "Same one?", the user decides
    assert.equal((await db.first<{ review_status: string }>("SELECT review_status FROM sms_messages WHERE provider_txn_id = '50000000001'"))?.review_status, 'pending');
  });

  test('the other half links across midnight', async () => {
    await createTransaction(db, { kind: 'transfer', amount: c(30), accountId: telecel, toAccountId: mtn, occurredAt: at(2026, 12, 3, 0, 1) });
    await save(
      'T-CASH',
      '0000015555140021 Confirmed. GHS30.00 sent to 0241234567 - KWAME ASANTE on MTN MOBILE MONEY on 2026-12-02 at 23:59:00. Your Telecel Cash balance is GHS270.00. You were charged GHS0.00. Your E-levy charge is GHS0.00.',
      at(2026, 12, 2, 23, 59),
    );
    assert.equal((await loadInbox(db)).items.length, 0);
    assert.equal((await db.first<{ review_status: string }>('SELECT review_status FROM sms_messages'))?.review_status, 'matched');
  });

  test('no balance fix while an earlier message still waits in Review', async () => {
    const { balanceCheck } = await import('../../src/db/smsInbox.ts');
    await db.run('UPDATE accounts SET sim_slot = NULL WHERE id IN (?, ?)', [mtn, mtn2]);
    await save('MobileMoney', mtnPaid(20, 5, '50000000010'), at(2026, 12, 2, 10), null); // fits neither: waits
    await save('MobileMoney', mtnPaid(10, 89.5, '50000000011'), at(2026, 12, 2, 11), null); // fits MTN MoMo
    const inbox = await loadInbox(db);
    const second = inbox.items.find((x) => x.sms.provider_txn_id === '50000000011')!;
    assert.equal(second.accountId, mtn);
    await addFromSms(db, second.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: second.fee, elevy: 0 });
    assert.equal(await balanceCheck(db, mtn), null);
  });

  test('picking the wallet re-runs the checks; old unplaceable messages stay out of Review', async () => {
    const { evaluateForAccount } = await import('../../src/db/smsInbox.ts');
    await db.run('UPDATE accounts SET sim_slot = NULL WHERE id IN (?, ?)', [mtn, mtn2]);
    await save('MobileMoney', mtnPaid(20, 5, '50000000020'), at(2026, 11, 20, 10), null); // before both wallets
    const manual = await createTransaction(db, { kind: 'expense', amount: c(7), accountId: mtn2, categoryId: food, occurredAt: at(2026, 12, 2, 9) });
    await save('MobileMoney', mtnPaid(7, 1, '50000000021'), at(2026, 12, 2, 10), null);
    const { items } = await loadInbox(db);
    assert.equal(items.length, 1);
    assert.equal(items[0].accountId, null);
    const r = await evaluateForAccount(db, items[0].sms.id, mtn2);
    assert.equal(r?.match?.id, manual.id);
  });

  test('overlapping inbox runs share one run', async () => {
    await save('MobileMoney', mtnPaid(20, 79.5, '50000000030'), at(2026, 12, 2, 10), 0);
    const [a, b] = await Promise.all([loadInbox(db), loadInbox(db)]);
    assert.equal(a, b);
  });
});

describe('QA second pass', () => {
  test('picking a wallet never links by itself: a transfer half is offered as "Same one?"', async () => {
    const { evaluateForAccount } = await import('../../src/db/smsInbox.ts');
    await db.run('UPDATE accounts SET sim_slot = NULL WHERE id IN (?, ?)', [mtn, mtn2]);
    const tr = await createTransaction(db, { kind: 'transfer', amount: c(30), accountId: telecel, toAccountId: mtn2, occurredAt: at(2026, 12, 2, 9) });
    await db.run('INSERT INTO counterparty_accounts (counterparty_key, account_id) VALUES (?, ?)', ['kofi boateng', telecel]);
    await save('MobileMoney', 'Payment received for GHS 30.00 from KOFI BOATENG Current Balance: GHS 1.00 . Available Balance: GHS 1.00. Reference: 1. Transaction ID: 60000000001. TRANSACTION FEE: 0.00', at(2026, 12, 2, 9, 1), null);
    const [item] = (await loadInbox(db)).items;
    assert.equal(item.accountId, null);
    const r = await evaluateForAccount(db, item.sms.id, mtn2);
    assert.equal(r?.match?.id, tr.id);
    assert.equal((await db.first<{ review_status: string }>('SELECT review_status FROM sms_messages'))?.review_status, 'pending');
  });

  test('an untracked line on another SIM never blocks the balance check', async () => {
    const { balanceCheck } = await import('../../src/db/smsInbox.ts');
    await db.run('UPDATE accounts SET archived_at = 1 WHERE id = ?', [mtn2]);
    await save('MobileMoney', mtnPaid(5, 1, '60000000010'), at(2026, 12, 2, 9), 1); // SIM 2: no wallet
    await save('MobileMoney', mtnPaid(20, 60, '60000000011'), at(2026, 12, 2, 10), 0);
    const item = (await loadInbox(db)).items[0];
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: item.fee, elevy: 0 });
    // Not blocked by the untracked line: the balance followed the SMS.
    assert.equal((await balanceCheck(db, mtn))?.diff, 0);
    assert.equal(await accountBalance(db, mtn), c(60));
  });

  test('an inbox run started before a change never answers a caller after it', async () => {
    await save('MobileMoney', mtnPaid(20, 79.5, '60000000020'), at(2026, 12, 2, 10), 0);
    const first = loadInbox(db);
    await save('MobileMoney', mtnPaid(10, 69, '60000000021'), at(2026, 12, 2, 11), 0); // a new message meanwhile
    const second = loadInbox(db);
    assert.notEqual(first, second);
    assert.equal((await second).items.length, 2);
  });
});

describe('category from the reference (spec §3.9)', () => {
  let transport: number;
  beforeEach(async () => {
    transport = (await listCategories(db)).find((x) => x.name === 'Transport')!.id;
  });

  test('the reference wins over what was used for that person before', async () => {
    // Akosua is usually Sending (picked by hand before).
    await createTransaction(db, { kind: 'expense', amount: c(5), accountId: mtn, categoryId: sending, occurredAt: at(2026, 12, 2, 8), payee: 'Akosua Mensah' });
    await save('MobileMoney', mtnPaid(20, 74.5, '30000000101', 'AKOSUA MENSAH', 'trotro fare'), at(2026, 12, 2, 10), 0);
    const [item] = (await loadInbox(db)).items;
    assert.deepEqual([item.suggestion.categoryId, item.suggestion.why], [transport, { by: 'reference', word: 'trotro' }]);
  });

  test('a category kept from the reference isn’t remembered for the person; one changed by hand is', async () => {
    await createTransaction(db, { kind: 'expense', amount: c(5), accountId: mtn, categoryId: sending, occurredAt: at(2026, 12, 2, 8), payee: 'Akosua Mensah' });
    await save('MobileMoney', mtnPaid(20, 74.5, '30000000102', 'AKOSUA MENSAH', 'food'), at(2026, 12, 2, 10), 0);
    let [item] = (await loadInbox(db)).items;
    assert.equal(item.suggestion.categoryId, food);
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: food, fee: item.fee, elevy: item.elevy, learnPayee: false });

    // Next one with no useful reference: still her usual Sending.
    await save('MobileMoney', mtnPaid(10, 64, '30000000103', 'AKOSUA MENSAH', '1'), at(2026, 12, 3, 10), 0);
    [item] = (await loadInbox(db)).items;
    assert.deepEqual([item.suggestion.categoryId, item.suggestion.why?.by], [sending, 'payee']);
    // Changed by hand to Transport: that is remembered.
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: transport, fee: item.fee, elevy: item.elevy });
    await save('MobileMoney', mtnPaid(10, 53.5, '30000000104', 'AKOSUA MENSAH', '-'), at(2026, 12, 4, 10), 0);
    assert.equal((await loadInbox(db)).items[0].suggestion.categoryId, transport);
  });

  test('editing an entry’s amount doesn’t teach its category; changing the category does', async () => {
    const t = await createTransaction(db, { kind: 'expense', amount: c(5), accountId: mtn, categoryId: food, occurredAt: at(2026, 12, 2, 8), payee: 'Akosua Mensah', learnPayee: false });
    await updateTransaction(db, t.id, { amount: c(6), categoryId: food });
    await updateTransaction(db, t.id, { occurredAt: at(2026, 12, 2, 9), accountId: telecel });
    await save('MobileMoney', mtnPaid(10, 83.5, '30000000105', 'AKOSUA MENSAH', '1'), at(2026, 12, 3, 10), 0);
    assert.equal((await loadInbox(db)).items[0].suggestion.why?.by, 'kind');
    await updateTransaction(db, t.id, { categoryId: transport });
    assert.equal((await loadInbox(db)).items[0].suggestion.categoryId, transport);
  });

  test('filler references aren’t kept as the note', async () => {
    await save('MobileMoney', mtnPaid(20, 79.5, '30000000106', 'AKOSUA MENSAH', '1'), at(2026, 12, 2, 10), 0);
    const [item] = (await loadInbox(db)).items;
    const id = await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'expense', categoryId: sending, fee: item.fee, elevy: item.elevy });
    assert.equal((await getTransaction(db, id))?.note, null);
  });

  test('auto-add files a live “food” payment under Food without teaching the person', async () => {
    await createTransaction(db, { kind: 'expense', amount: c(5), accountId: mtn, categoryId: sending, occurredAt: at(2026, 12, 2, 8), payee: 'Akosua Mensah' });
    await setSetting(db, 'sms_auto_add', '1');
    await setSetting(db, 'sms_auto_add_at', String(at(2026, 12, 2, 9)));
    await save('MobileMoney', mtnPaid(20, 74.5, '30000000107', 'AKOSUA MENSAH', 'waakye'), at(2026, 12, 2, 10), 0);
    assert.equal(await autoAddFromInbox(db), 1);
    const row = await db.first<{ category_id: number }>("SELECT category_id FROM transactions WHERE source = 'sms'");
    assert.equal(row?.category_id, food);
    await save('MobileMoney', mtnPaid(10, 64, '30000000108', 'AKOSUA MENSAH', '1'), at(2026, 12, 3, 10), 0);
    // Not auto-added again (auto-add only runs after a sync): waiting in Review, still her usual Sending.
    const [next] = (await loadInbox(db)).items;
    assert.deepEqual([next.suggestion.categoryId, next.suggestion.why?.by], [sending, 'payee']);
  });
});
