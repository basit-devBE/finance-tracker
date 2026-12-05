import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reparseOldSms, saveCapturedSms, smsStats } from '../../src/db/sms.ts';
import { PARSER_VERSION } from '../../src/lib/smsParser.ts';
import { normalizeSender, providerForSender, smsFingerprint } from '../../src/lib/smsSenders.ts';
import { at, freshDb } from '../helpers/nodeDb.ts';

const body = 'Payment made for GHS 50.00 to AKOSUA MENSAH. Current Balance: GHS 762.40.';

test('only allow-listed senders are stored; repeats are dropped', async () => {
  const db = await freshDb();
  const t = at(2026, 12, 18, 9, 21);
  const added = await saveCapturedSms(db, [
    { address: 'MobileMoney', body, date: t, simSlot: 0 },
    { address: 'MobileMoney', body, date: t + 4000, simSlot: 0 }, // same message from the scan, seconds later
    { address: 'T-CASH', body: 'Confirmed. GHS5.00 sent to 024XXXXXXX', date: t, simSlot: 1 },
    { address: '0241234567', body: 'hello', date: t }, // a person: never stored
    { address: 'MTN', body: 'Get 2GB for GHS5', date: t }, // promo sender not on the list
  ]);
  assert.equal(added, 2);
  const stats = await smsStats(db);
  assert.equal(stats.total, 2);
  assert.deepEqual(stats.bySim.map((r) => [r.simSlot, r.n]), [[0, 1], [1, 1]]);
  const row = await db.first<{ provider: string; parser_version: number; parse_status: string; amount: number; direction: string }>(
    "SELECT provider, parser_version, parse_status, amount, direction FROM sms_messages WHERE sender = 'MobileMoney'",
  );
  assert.deepEqual({ ...row }, { provider: 'mtn', parser_version: PARSER_VERSION, parse_status: 'parsed', amount: 5000, direction: 'out' });
  // The same text a day later is still treated as the same message (36-hour window);
  // two days later it's a new one. Real MoMo texts differ anyway (transaction ID, balance).
  assert.equal(await saveCapturedSms(db, [{ address: 'MobileMoney', body, date: at(2026, 12, 19, 9) }]), 0);
  assert.equal(await saveCapturedSms(db, [{ address: 'MobileMoney', body, date: at(2026, 12, 20, 22) }]), 1);
});

test('sender matching and fingerprints', () => {
  assert.equal(normalizeSender('T-CASH'), 'tcash');
  assert.equal(providerForSender('t cash'), 'telecel'); // older "T Cash" spelling
  assert.equal(providerForSender('MTN'), null); // promos
  assert.equal(providerForSender('Telecel-FBB'), null);
  assert.equal(providerForSender('MOBILEMONEY'), 'mtn');
  assert.equal(providerForSender('Ecobank'), null);
  const a = smsFingerprint('MobileMoney', body, at(2026, 12, 18, 9));
  assert.equal(a, smsFingerprint('mobilemoney', body, at(2026, 12, 18, 23)));
  assert.notEqual(a, smsFingerprint('MobileMoney', body, at(2026, 12, 19, 0)));
  assert.notEqual(a, smsFingerprint('MobileMoney', `${body} `, at(2026, 12, 18, 9)));
});

test('the same message seen by the receiver and the scan either side of midnight is kept once', async () => {
  const db = await freshDb();
  const late = at(2026, 12, 18, 23, 59);
  assert.equal(await saveCapturedSms(db, [{ address: 'MobileMoney', body, date: late }]), 1);
  assert.equal(await saveCapturedSms(db, [{ address: 'MOBILEMONEY', body, date: late + 2 * 60_000 }]), 0);
  // Two days later the same text is a new payment.
  assert.equal(await saveCapturedSms(db, [{ address: 'MobileMoney', body, date: late + 40 * 3600_000 }]), 1);
});

test('promos are never offered, OTPs keep no text; old rows are re-read; ID clashes become duplicates', async () => {
  const db = await freshDb();
  const t = at(2026, 12, 18, 9);
  await saveCapturedSms(db, [
    { address: 'MobileMoney', body: 'Need cash now? Get a MoMo Loan in minutes. Dial *170#', date: t },
    { address: 'MobileMoney', body: '<#> MoMo: This OTP gives access to your wallet. 123456 to complete your login.', date: t },
  ]);
  const rows = await db.all<{ body: string | null; parse_status: string; review_status: string }>('SELECT body, parse_status, review_status FROM sms_messages ORDER BY id');
  // Promos keep their text (a later parser can still read it); OTPs keep none.
  assert.deepEqual(rows.map((r) => [r.body != null, r.parse_status, r.review_status]), [[true, 'not_money', 'ignored'], [false, 'not_money', 'ignored']]);
  await db.run('DELETE FROM sms_messages');

  // Rows saved by Phase 7 (parser 0) get read now; one shares a transaction ID with a newer row.
  const raw = (fp: string, body: string) =>
    db.run(
      `INSERT INTO sms_messages (sender, body, received_at, fingerprint, provider, parser_version, parse_status, review_status, created_at)
       VALUES ('MobileMoney', ?, ?, ?, 'mtn', 0, 'unrecognised', 'pending', ?)`,
      [body, t, fp, t],
    );
  const paid = 'Payment received for GHS 10.00 from YAW BOATENG Current Balance: GHS 10.00 . Available Balance: GHS 10.00. Reference: 1. Transaction ID: 95311183299. TRANSACTION FEE: 0.00';
  await raw('old-1', paid);
  await saveCapturedSms(db, [{ address: 'MobileMoney', body: paid.replace('Reference: 1', 'Reference: 2'), date: t + 90 * 3600_000 }]);
  assert.equal(await reparseOldSms(db), 1);
  const old = await db.first<{ parse_status: string; review_status: string; provider_txn_id: string | null; amount: number }>(
    "SELECT parse_status, review_status, provider_txn_id, amount FROM sms_messages WHERE fingerprint = 'old-1'",
  );
  assert.deepEqual({ ...old }, { parse_status: 'parsed', review_status: 'duplicate', provider_txn_id: null, amount: 1000 });
  assert.equal(await reparseOldSms(db), 0); // nothing left below the current version
});
