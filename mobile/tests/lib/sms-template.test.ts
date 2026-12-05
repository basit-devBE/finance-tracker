import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupTemplates, smsTemplate } from '../../src/lib/smsTemplate.ts';

// The owner's two sample formats, with made-up names and numbers.
const MTN_IN =
  'Payment received for GHS 10.00 from AKOSUA MENSAH  Current Balance: GHS 0.00 . Available Balance: GHS 0.00. Reference: 1. Transaction ID: 95311183223. TRANSACTION FEE: 0.00';
const TELECEL_OUT =
  '0000015555149036 Confirmed. GHS5.00 sent to 0241234567 - KWAME ASANTE on MTN MOBILE MONEY on 2026-12-04 at 09:21:41. Your Telecel Cash balance is GHS267.82. You were charged GHS0.00. Your E-levy charge is GHS0.00. Sending money from Telecel Cash to Telecel Cash remains FREE on the Telecel Play App. Download the App https://telecel.me/TelecelPlayApp and continue to enjoy the convenience.';

test('templates hide names, numbers, amounts, IDs and links but keep the wording', () => {
  assert.equal(
    smsTemplate(MTN_IN),
    'Payment received for GHS # from NAME Current Balance: GHS # . Available Balance: GHS #. Reference: REF. Transaction ID: ID. TRANSACTION FEE: #',
  );
  const t = smsTemplate(TELECEL_OUT);
  assert.ok(t.startsWith('ID Confirmed. GHS # sent to PHONE - NAME on MTN MOBILE MONEY on DATE at TIME. Your Telecel Cash balance is GHS #.'), t);
  assert.ok(t.includes('Download the App URL'), t);
  for (const secret of ['AKOSUA', 'MENSAH', 'KWAME', 'ASANTE', '0241234567', '267.82', '95311183223', 'telecel.me']) {
    assert.ok(!smsTemplate(MTN_IN).includes(secret) && !t.includes(secret), secret);
  }
});

test('Title Case names are masked too; same format groups together', () => {
  assert.equal(smsTemplate('Payment made for GHS 50.00 to Ama Owusu Boateng. Current Balance: GHS 1,234.50.'), 'Payment made for GHS # to NAME. Current Balance: GHS #.');
  const groups = groupTemplates([MTN_IN, MTN_IN.replace('AKOSUA MENSAH', 'YAW BOATENG').replace('10.00', '25.50'), TELECEL_OUT]);
  assert.deepEqual(groups.map((g) => g.count), [2, 1]);
});

test('free-text references and notes are hidden whole', () => {
  assert.equal(
    smsTemplate('Payment received for GHS 5.00 from YAW BOATENG Current Balance: GHS 9.00 . Reference: lunch money. Transaction ID: 123456789. TRANSACTION FEE: 0.00'),
    'Payment received for GHS # from NAME Current Balance: GHS # . Reference: REF. Transaction ID: ID. TRANSACTION FEE: #',
  );
  assert.ok(!smsTemplate('Your Telecel Cash balance is GHS 3.00. Ref: kofi').includes('kofi'));
  assert.ok(!smsTemplate('Message from sender: for mum. Your new balance: 5 GHS.').includes('mum'));
});

test('one-word and lower-case names after from/to are hidden too', () => {
  for (const [body, secret] of [
    ['Payment received for GHS 5.00 from Yaw Current Balance: GHS 9.00 .', 'Yaw'],
    ['0000015555149036 Confirmed. GHS5.00 sent to 0241234567 - AMA on MTN MOBILE MONEY on 2026-12-04 at 09:21:41.', 'AMA'],
    ['You have received GHS 5.00 from kofi. Your balance is GHS 9.00.', 'kofi'],
    ['Payment for GHS 10.00 to JUNIPAY .Current Balance: GHS 90.00.', 'JUNIPAY'],
  ]) {
    assert.ok(!smsTemplate(body).includes(secret), smsTemplate(body));
  }
  // Wording after "to" stays readable.
  assert.ok(smsTemplate('Your payment of GHS 5.00 to MTN AIRTIME has been completed').includes('to MTN AIRTIME'));
});
