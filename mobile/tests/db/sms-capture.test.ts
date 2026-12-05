import assert from 'node:assert/strict';
import { test } from 'node:test';

import { saveCapturedSms, smsStats } from '../../src/db/sms.ts';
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
  const row = await db.first<{ provider: string; parser_version: number; parse_status: string; review_status: string }>(
    "SELECT provider, parser_version, parse_status, review_status FROM sms_messages WHERE sender = 'MobileMoney'",
  );
  assert.deepEqual({ ...row }, { provider: 'mtn', parser_version: 0, parse_status: 'unrecognised', review_status: 'pending' });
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
