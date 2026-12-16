// GCB app notifications, Phase 2 (docs/plans/gcb-notifications.md §5, §6): parsing, saving,
// routing, self-transfers, and where they show up. All names, numbers and IDs are made up.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { accountBalance } from '../../src/db/balances.ts';
import { listCategories } from '../../src/db/categories.ts';
import type { Db } from '../../src/db/db.ts';
import { exportTransactionsCsv } from '../../src/db/exportCsv.ts';
import { notificationInputs } from '../../src/db/notifications.ts';
import { setSetting } from '../../src/db/settings.ts';
import { madeFromNotification, saveBankAlerts, saveCapturedSms, smsStats } from '../../src/db/sms.ts';
import { addFromSms, autoAddFromInbox, loadInbox, sameAsExisting } from '../../src/db/smsInbox.ts';
import { parseSms, type SmsParseResult } from '../../src/lib/smsParser.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

const gcbSent = (amount: string, to: string, number: string, name: string, id: string, date = '02-Dec-2026') =>
  `Dear KWAME ASANTE, GHS ${amount} was debited from your account 1234*****5678 and credited to ${to} number, ${number}, ${name}. Transaction ID: ${id}, Date: ${date}. No staff of GCB will call you for your OTP, PIN or Password details. Stay safe!`;

function parsed(body: string) {
  const r: SmsParseResult = parseSms('gcb', body);
  assert.equal(r.status, 'parsed', body);
  return r as Extract<SmsParseResult, { status: 'parsed' }>;
}

describe('GCB parser (plan §6)', () => {
  test('a transfer to MTN Mobile Money and to Telecel Cash', () => {
    const m = parsed(gcbSent('50.00', 'MTN Mobile Money', '0241234567', 'AKOSUA MENSAH', 'T1234567'));
    assert.deepEqual(
      [m.direction, m.amount, m.counterparty, m.counterpartyNumber, m.counterpartyNetwork, m.providerTxnId, m.hint, m.fee, m.feeStated, m.balanceAfter, m.occurredAt],
      ['out', c(50), 'Akosua Mensah', '0241234567', 'mtn', 'T1234567', 'other_network', 0, true, null, null],
    );
    const t = parsed(gcbSent('1,250.50', 'Telecel Cash', '233201234567', 'YAW BOATENG', 'T7654321'));
    assert.deepEqual([t.amount, t.counterparty, t.counterpartyNumber, t.counterpartyNetwork], [c(1250.5), 'Yaw Boateng', '0201234567', 'telecel']);
  });

  test('OTPs keep no text; notices are not money; an unknown payment is shown as unreadable', () => {
    assert.deepEqual(parseSms('gcb', 'Your GCB OTP is 482913. Do not share it with anyone.'), { status: 'not_money', secret: true });
    assert.deepEqual(parseSms('gcb', 'You have successfully logged in to the GCB Mobile App.'), { status: 'not_money' });
    assert.deepEqual(parseSms('gcb', 'Sensitive notification content hidden'), { status: 'not_money' });
    assert.deepEqual(parseSms('gcb', 'Your account 1234*****5678 has been credited with GHS 300.00.'), { status: 'unrecognised' });
    // The transfer's own safety line mentions OTP and PIN; that doesn't make it a secret.
    assert.equal(parseSms('gcb', gcbSent('5.00', 'MTN Mobile Money', '0241234567', 'AKOSUA MENSAH', 'T1111111')).status, 'parsed');
  });

  test('QA: unknown money formats with the safety line and a date are never taken for OTPs', () => {
    const safety = ' Date: 15-Dec-2026. No staff of GCB will call you for your OTP, PIN or Password details. Stay safe!';
    for (const body of [
      'GHC 20.00 was debited from your account 1234*****5678.',
      'Your account 1234*****5678 has been credited with GHC 300.00.',
      '300.00 GHS was credited to your account 1234*****5678.',
      'Your account was credited with GHS: 300.',
    ]) assert.deepEqual(parseSms('gcb', body + safety), { status: 'unrecognised' }, body);
  });

  test('QA: an OTP that names an amount still keeps no text', () => {
    assert.deepEqual(parseSms('gcb', 'Your OTP for the transfer of GHS 500.00 to AKOSUA MENSAH is 482913. Never share it.'), { status: 'not_money', secret: true });
    assert.deepEqual(parseSms('gcb', 'Use 4829 as your one-time password for GHS 1,200 at 10:42.'), { status: 'not_money', secret: true });
  });

  test('QA: a transaction ID with dashes is read whole; one cut short is not trusted', () => {
    assert.equal(parsed(gcbSent('5.00', 'MTN Mobile Money', '0241234567', 'AKOSUA MENSAH', 'T-2612-1')).providerTxnId, 'T-2612-1');
    assert.deepEqual(parseSms('gcb', gcbSent('5.00', 'MTN Mobile Money', '0241234567', 'AKOSUA MENSAH', 'T1')), { status: 'unrecognised' });
  });
});

let db: Db;
let mtn: number, telecel: number, gcb: number;
let food: number;
const OPENED = at(2026, 12, 1, 8);

beforeEach(async () => {
  db = await freshDb();
  mtn = (await createAccount(db, { name: 'MTN MoMo', kind: 'momo', provider: 'mtn', openingBalance: c(100), openingAt: OPENED, simSlot: 0, phoneNumber: '0241234567' })).id;
  telecel = (await createAccount(db, { name: 'Telecel Cash', kind: 'momo', provider: 'telecel', openingBalance: c(300), openingAt: OPENED, simSlot: 1, phoneNumber: '0201234567' })).id;
  gcb = (await createAccount(db, { name: 'GCB Bank', kind: 'bank', provider: 'gcb', openingBalance: c(1000), openingAt: OPENED })).id;
  food = (await listCategories(db)).find((x) => x.name === 'Food')!.id;
  await setSetting(db, 'owner_name', 'Kwame Asante');
});

const alert = (text: string, when: number) => saveBankAlerts(db, [{ text, when }], when + 1000);
const toFriend = (id: string, amount = '20.00') => gcbSent(amount, 'MTN Mobile Money', '0551234567', 'AKOSUA MENSAH', id);
const toOwnMtn = (id: string) => gcbSent('50.00', 'MTN Mobile Money', '0241234567', 'KWAME ASANTE', id);
const mtnFromGcb = (id: string, bal: string) =>
  `Payment received for GHS 50.00 from KWAME ASANTE Current Balance: GHS ${bal} . Available Balance: GHS ${bal}. Reference: KWAME ASANTE ,1234xxxxxx5678,GIPS Transfer from GCB Bank. Transaction ID: ${id}. TRANSACTION FEE: 0.00`;
const telecelFromGcb = (id: string) =>
  `${id} Confirmed. You have received GHS50.00 from ********5678-KWAME ASANTE on 2026-12-02 at 10:00:00. Your Telecel Cash balance is GHS350.00. Ref: GIPS Transfer`;

describe('saving GCB notifications', () => {
  test('stored as the GCB app’s, with no SIM; repeats and re-posts are dropped', async () => {
    const when = at(2026, 12, 2, 10);
    assert.equal(await alert(toFriend('T2000001'), when), 1);
    assert.equal(await alert(toFriend('T2000001'), when), 0); // the catch-up re-reads it
    assert.equal(await alert(toFriend('T2000001'), when + 3_600_000), 0); // re-posted an hour later
    assert.equal(await alert(toFriend('T2000001', '20.00').replace('Stay safe!', 'Stay safe.'), when), 0); // same transaction ID
    assert.equal(await saveBankAlerts(db, [{ text: '   ', when }]), 0);
    const rows = await db.all<{ sender: string; provider: string; channel: string; sim_slot: number | null; received_at: number; occurred_at: number; provider_txn_id: string }>(
      'SELECT sender, provider, channel, sim_slot, received_at, occurred_at, provider_txn_id FROM sms_messages',
    );
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ sender: 'GCB app', provider: 'gcb', channel: 'notification', sim_slot: null, received_at: when, occurred_at: when, provider_txn_id: 'T2000001' }]);
  });

  test('an OTP keeps no text; Settings → SMS counts and lists no GCB rows', async () => {
    await alert('Your GCB OTP is 482913. Do not share it with anyone.', at(2026, 12, 2, 9));
    await alert(toFriend('T2000002'), at(2026, 12, 2, 10));
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: 'Your MoMo PIN reset was successful.', date: at(2026, 12, 2, 11), simSlot: 0 }], at(2026, 12, 2, 11));
    const otp = await db.first<{ body: string | null; review_status: string }>("SELECT body, review_status FROM sms_messages WHERE provider = 'gcb' AND parse_status = 'not_money'");
    assert.deepEqual({ ...otp }, { body: null, review_status: 'ignored' });
    const stats = await smsStats(db);
    assert.equal(stats.total, 1);
    assert.deepEqual(stats.latest.map((l) => l.sender), ['MobileMoney']);
  });
});

describe('which GCB account (plan §6)', () => {
  test('one GCB account → it; two → ask; none → no_account', async () => {
    await alert(toFriend('T3000001'), at(2026, 12, 2, 10));
    let { items } = await loadInbox(db);
    assert.deepEqual([items.length, items[0].accountId, items[0].suggestion.kind], [1, gcb, 'expense']);
    assert.equal(items[0].sms.channel, 'notification');

    const gcb2 = (await createAccount(db, { name: 'GCB Savings', kind: 'bank', provider: 'gcb', openingBalance: 0, openingAt: OPENED })).id;
    await alert(toFriend('T3000002', '5.00'), at(2026, 12, 2, 11));
    ({ items } = await loadInbox(db));
    const second = items.find((i) => i.sms.provider_txn_id === 'T3000002')!;
    assert.equal(second.accountId, null);
    assert.deepEqual(second.candidates.map((a) => a.id).sort(), [gcb, gcb2].sort());

    await db.run('UPDATE accounts SET archived_at = 1 WHERE id IN (?, ?)', [gcb, gcb2]);
    await alert(toFriend('T3000003', '6.00'), at(2026, 12, 2, 12));
    const inbox = await loadInbox(db);
    assert.ok(inbox.noAccount >= 1);
    assert.ok(!inbox.items.some((i) => i.sms.provider_txn_id === 'T3000003'));
  });

  test('a GCB payment added from Review is a GCB entry, shown as from the GCB app', async () => {
    await alert(toFriend('T3000010'), at(2026, 12, 2, 10));
    const [item] = (await loadInbox(db)).items;
    const id = await addFromSms(db, item.sms.id, { accountId: gcb, kind: 'expense', categoryId: food, fee: item.fee, elevy: item.elevy });
    assert.equal(await accountBalance(db, gcb), c(980));
    assert.equal(await madeFromNotification(db, id), true);
    const { csv } = await exportTransactionsCsv(db);
    assert.match(csv, /gcb_app/);
  });
});

describe('sending to your own wallet ends up as one transfer (plan §9)', () => {
  test('GCB first, then MTN’s “received” SMS', async () => {
    await alert(toOwnMtn('T4000001'), at(2026, 12, 2, 10));
    const [item] = (await loadInbox(db)).items;
    assert.equal(item.selfTransfer, true);
    assert.deepEqual([item.suggestion.kind, item.suggestion.fromAccountId, item.suggestion.toAccountId], ['transfer', gcb, mtn]);
    await addFromSms(db, item.sms.id, { accountId: gcb, kind: 'transfer', categoryId: null, otherAccountId: mtn, fee: item.fee, elevy: item.elevy });
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000001', '150.00'), date: at(2026, 12, 2, 10, 1), simSlot: 0 }], at(2026, 12, 2, 10, 1));
    assert.equal((await loadInbox(db)).items.length, 0);
    await oneTransfer();
  });

  test('MTN’s SMS first, then GCB', async () => {
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000002', '150.00'), date: at(2026, 12, 2, 10), simSlot: 0 }], at(2026, 12, 2, 10));
    const [item] = (await loadInbox(db)).items;
    assert.equal(item.selfTransfer, true);
    assert.deepEqual([item.suggestion.kind, item.suggestion.fromAccountId, item.suggestion.toAccountId], ['transfer', gcb, mtn]);
    await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'transfer', categoryId: null, otherAccountId: gcb, fee: item.fee, elevy: item.elevy });
    await alert(toOwnMtn('T4000002'), at(2026, 12, 2, 10, 1));
    assert.equal((await loadInbox(db)).items.length, 0);
    await oneTransfer();
  });

  test('MTN’s SMS first and added as income: the GCB half offers to turn it into the transfer', async () => {
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000003', '150.00'), date: at(2026, 12, 2, 10), simSlot: 0 }], at(2026, 12, 2, 10));
    const [first] = (await loadInbox(db)).items;
    const income = (await listCategories(db)).find((x) => x.kind === 'income')!.id;
    await addFromSms(db, first.sms.id, { accountId: mtn, kind: 'income', categoryId: income, fee: 0, elevy: 0 });
    await alert(toOwnMtn('T4000003'), at(2026, 12, 2, 10, 1));
    const { items } = await loadInbox(db);
    assert.equal(items.length, 1);
    // Not a new entry by itself: Review asks first.
    assert.equal(await accountBalance(db, gcb), c(1000));
    const [i] = items;
    assert.equal(i.selfTransfer, true);
    assert.deepEqual(i.match?.asTransfer, { fromAccountId: gcb, toAccountId: mtn });
    assert.equal(await autoAddFromInbox(db), 0); // never by itself
    await sameAsExisting(db, i.sms.id, i.match!.id, 'out', i.fee, i.elevy, i.match!.asTransfer);
    const t = (await db.first<{ kind: string; account_id: number; to_account_id: number; category_id: number | null }>(
      'SELECT kind, account_id, to_account_id, category_id FROM transactions WHERE parent_id IS NULL',
    ))!;
    assert.deepEqual({ ...t }, { kind: 'transfer', account_id: gcb, to_account_id: mtn, category_id: null });
    await oneTransfer();
  });

  test('Telecel’s “received” SMS (no bank named) pairs with GCB in either order', async () => {
    await alert(gcbSent('50.00', 'Telecel Cash', '0201234567', 'KWAME ASANTE', 'T4000004'), at(2026, 12, 2, 10));
    const [item] = (await loadInbox(db)).items;
    assert.deepEqual([item.suggestion.kind, item.suggestion.fromAccountId, item.suggestion.toAccountId], ['transfer', gcb, telecel]);
    await addFromSms(db, item.sms.id, { accountId: gcb, kind: 'transfer', categoryId: null, otherAccountId: telecel, fee: 0, elevy: 0 });
    await saveCapturedSms(db, [{ address: 'T-CASH', body: telecelFromGcb('0000015555141001'), date: at(2026, 12, 2, 10, 1), simSlot: 1 }], at(2026, 12, 2, 10, 1));
    assert.equal((await loadInbox(db)).items.length, 0);
    assert.deepEqual([await accountBalance(db, gcb), await accountBalance(db, telecel)], [c(950), c(350)]);

    // The other order, on a fresh day.
    await saveCapturedSms(db, [{ address: 'T-CASH', body: telecelFromGcb('0000015555141002').replace('2026-12-02', '2026-12-04').replace('GHS350.00', 'GHS400.00'), date: at(2026, 12, 4, 10), simSlot: 1 }], at(2026, 12, 4, 10));
    const [tc] = (await loadInbox(db)).items;
    assert.deepEqual([tc.suggestion.kind, tc.suggestion.fromAccountId, tc.suggestion.toAccountId], ['transfer', gcb, telecel]);
    await addFromSms(db, tc.sms.id, { accountId: telecel, kind: 'transfer', categoryId: null, otherAccountId: gcb, fee: 0, elevy: 0 });
    await alert(gcbSent('50.00', 'Telecel Cash', '0201234567', 'KWAME ASANTE', 'T4000005', '04-Dec-2026'), at(2026, 12, 4, 10, 1));
    assert.equal((await loadInbox(db)).items.length, 0);
    assert.deepEqual([await accountBalance(db, gcb), await accountBalance(db, telecel)], [c(900), c(400)]);
  });

  test('QA: a friend’s money the same day is never offered as the other half', async () => {
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: 'Payment received for GHS 50.00 from AKOSUA MENSAH Current Balance: GHS 150.00 . Available Balance: GHS 150.00. Reference: lunch. Transaction ID: 50000000009. TRANSACTION FEE: 0.00', date: at(2026, 12, 1, 18), simSlot: 0 }], at(2026, 12, 1, 18));
    const [first] = (await loadInbox(db)).items;
    const income = (await listCategories(db)).find((x) => x.kind === 'income')!.id;
    await addFromSms(db, first.sms.id, { accountId: mtn, kind: 'income', categoryId: income, fee: 0, elevy: 0 });
    await alert(toOwnMtn('T4000009'), at(2026, 12, 2, 10));
    const [i] = (await loadInbox(db)).items;
    assert.equal(i.selfTransfer, true);
    assert.equal(i.match, null);
  });

  test('QA: both halves waiting and added one after the other → one transfer', async () => {
    await alert(toOwnMtn('T4000010'), at(2026, 12, 2, 10));
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000010', '150.00'), date: at(2026, 12, 2, 10, 1), simSlot: 0 }], at(2026, 12, 2, 10, 1));
    const items = (await loadInbox(db)).items; // read once, like "Add all"
    assert.equal(items.length, 2);
    for (const i of items) {
      const s = i.suggestion;
      const other = i.sms.direction === 'out' ? s.toAccountId! : s.fromAccountId!;
      await addFromSms(db, i.sms.id, { accountId: i.accountId!, kind: 'transfer', categoryId: null, otherAccountId: other, fee: i.fee, elevy: i.elevy });
    }
    await oneTransfer();
  });

  test('QA: your own name is never learnt as one account', async () => {
    // GCB → own Telecel, then the MTN "from GCB Bank" SMS: still GCB → MTN.
    await alert(gcbSent('50.00', 'Telecel Cash', '0201234567', 'KWAME ASANTE', 'T4000011'), at(2026, 12, 2, 10));
    const [a] = (await loadInbox(db)).items;
    await addFromSms(db, a.sms.id, { accountId: gcb, kind: 'transfer', categoryId: null, otherAccountId: telecel, fee: 0, elevy: 0 });
    const learnt = await db.all<{ counterparty_key: string }>('SELECT counterparty_key FROM counterparty_accounts');
    assert.ok(!learnt.some((l) => l.counterparty_key === 'kwame asante'));
    // Even one learnt by an older version is ignored.
    await db.run("INSERT INTO counterparty_accounts (counterparty_key, account_id) VALUES ('kwame asante', ?)", [telecel]);
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000011', '150.00'), date: at(2026, 12, 3, 10), simSlot: 0 }], at(2026, 12, 3, 10));
    const [b] = (await loadInbox(db)).items;
    assert.deepEqual([b.suggestion.kind, b.suggestion.fromAccountId, b.suggestion.toAccountId], ['transfer', gcb, mtn]);
  });

  test('QA: an entry made from the MTN SMS and matched by GCB isn’t “from the GCB app”', async () => {
    await saveCapturedSms(db, [{ address: 'MobileMoney', body: mtnFromGcb('50000000012', '150.00'), date: at(2026, 12, 2, 10), simSlot: 0 }], at(2026, 12, 2, 10));
    const [item] = (await loadInbox(db)).items;
    const id = await addFromSms(db, item.sms.id, { accountId: mtn, kind: 'transfer', categoryId: null, otherAccountId: gcb, fee: 0, elevy: 0 });
    await alert(toOwnMtn('T4000012'), at(2026, 12, 2, 10, 1));
    await loadInbox(db);
    assert.equal(await madeFromNotification(db, id), false);
    assert.doesNotMatch((await exportTransactionsCsv(db)).csv, /gcb_app/);
  });

  async function oneTransfer() {
    const rows = await db.all<{ review_status: string; transaction_id: number }>('SELECT review_status, transaction_id FROM sms_messages ORDER BY id');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].transaction_id, rows[1].transaction_id);
    assert.deepEqual(rows.map((r) => r.review_status).sort(), ['added', 'matched']);
    assert.deepEqual([await accountBalance(db, gcb), await accountBalance(db, mtn)], [c(950), c(150)]);
  }
});

describe('reminders and auto-add', () => {
  test('“messages to review” counts with only GCB notifications on', async () => {
    await alert(toFriend('T5000001'), at(2026, 12, 2, 10));
    assert.equal((await notificationInputs(db, new Date(at(2026, 12, 2, 12)))).pendingReview, 0);
    await setSetting(db, 'bank_alerts_enabled', '1');
    assert.equal((await notificationInputs(db, new Date(at(2026, 12, 2, 12)))).pendingReview, 1);
  });

  test('auto-add treats a decided GCB payment like an SMS one', async () => {
    await setSetting(db, 'sms_auto_add', '1');
    await setSetting(db, 'sms_auto_add_at', String(at(2026, 12, 2, 0)));
    await alert(toFriend('T5000002'), at(2026, 12, 2, 10));
    await alert(toOwnMtn('T5000003'), at(2026, 12, 2, 11)); // a transfer to yourself: Review
    assert.equal(await autoAddFromInbox(db), 1);
    const { items } = await loadInbox(db);
    assert.deepEqual(items.map((i) => i.sms.provider_txn_id), ['T5000003']);
  });
});
