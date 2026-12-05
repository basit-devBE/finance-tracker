import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { balanceChain, parseSms, parseSmsDate, type SmsParsed } from '../../src/lib/smsParser.ts';

/**
 * One example per real format from the owner's phone (Phase 8a survey), rebuilt with made-up
 * names, numbers and amounts.
 */
const ok = (provider: 'mtn' | 'telecel', body: string): SmsParsed => {
  const r = parseSms(provider, body);
  assert.equal(r.status, 'parsed', `expected parsed: ${body}`);
  return r as SmsParsed;
};
const c = (cedis: number) => Math.round(cedis * 100);

describe('MTN MoMo', () => {
  test('payment made to a person (with fee and tax)', () => {
    const r = ok('mtn', 'Payment made for GHS 50.00 to AKOSUA MENSAH Current Balance: GHS 762.40 . Available Balance: GHS 762.40. Reference: lunch. Transaction ID: 95311183223. Fee charged: GHS 0.50 Tax charged: 0.25. Download the MoMo App for a Faster & Easier Experience. Click here: https://bit.ly/x');
    assert.deepEqual(
      [r.direction, r.amount, r.fee, r.elevy, r.balanceAfter, r.counterparty, r.reference, r.providerTxnId, r.hint],
      ['out', c(50), c(0.5), c(0.25), c(762.4), 'Akosua Mensah', 'lunch', '95311183223', 'transfer'],
    );
  });
  test('payment made, older wording with phone in the name', () => {
    const r = ok('mtn', 'Payment made for GHS 20.00 to KWAME ASANTE 0241234567. Current Balance: GHS 100.00. Available Balance: GHS 100.00. Reference: 1. Transaction ID: 12345678901. Fee charged: GHS 0.00 TAX charged: GHS 0.00.');
    assert.deepEqual([r.counterparty, r.counterpartyNumber, r.balanceAfter], ['Kwame Asante', '0241234567', c(100)]);
  });
  test('payment to a merchant, bundle, bills, loan account', () => {
    const m = ok('mtn', 'Payment for GHS 10.00 to JUNIPAY .Current Balance: GHS 90.00. Transaction Id: 55512345678. Fee charged: GHS 0.00,Tax Charged 0.Download the MoMo App');
    assert.deepEqual([m.direction, m.amount, m.counterparty, m.balanceAfter, m.hint], ['out', c(10), 'Junipay', c(90), 'merchant']);
    assert.equal(ok('mtn', 'Payment for GHS 5.00 to MTN BUNDLE .Current Balance: GHS 85.00. Transaction Id: 55512345679. Fee charged: GHS 0.00,Tax Charged 0.').hint, 'bundle');
    assert.equal(ok('mtn', 'Payment for GHS 30.00 to Loan Account.Current Balance: GHS 55.00. Transaction Id: 55512345670. Fee charged: GHS 0.00,Tax Charged 0.').hint, 'loan_repay');
  });
  test('payment received from a person, from Telecel, from GCB', () => {
    const p = ok('mtn', 'Payment received for GHS 10.00 from YAW BOATENG Current Balance: GHS 10.00 . Available Balance: GHS 10.00. Reference: 1. Transaction ID: 95311183224. TRANSACTION FEE: 0.00');
    assert.deepEqual([p.direction, p.amount, p.counterparty, p.balanceAfter, p.hint], ['in', c(10), 'Yaw Boateng', c(10), 'transfer']);
    const t = ok('mtn', 'Payment received for GHS 40.00 from KWAME ASANTE Current Balance: GHS 50.00 . Available Balance: GHS 50.00. Reference: KWAME ASANTE ,0201234567,123 from VODAFONE. Transaction ID: 95311183225. TRANSACTION FEE: 0.00');
    assert.deepEqual([t.hint, t.counterpartyNetwork, t.counterpartyNumber], ['other_network', 'telecel', '0201234567']);
    const g = ok('mtn', 'Payment received for GHS 200.00 from KWAME ASANTE Current Balance: GHS 250.00 . Available Balance: GHS 250.00. Reference: KWAME ASANTE ,1234xxxxxx5678,GIPS Transfer from GCB Bank. Transaction ID: 95311183226. TRANSACTION FEE: 0.00');
    assert.deepEqual([g.hint, g.counterpartyNetwork], ['bank', 'gcb bank']);
    assert.equal(ok('mtn', 'Payment received for GHS 3.00 from Interest Payments Current Balance: GHS 9.00 . Available Balance: GHS 9.00. Reference: . Transaction ID: 95311183227. TRANSACTION FEE: 0.00').hint, 'interest');
  });
  test('cash out and cash in', () => {
    const o = ok('mtn', 'Cash Out made for GHS 100.00 to ABS 2 VENTURES. Current Balance: GHS 12.00 Financial Transaction Id: 66612345678. Cash-out fee is charged automatically from your MTN MoMo wallet. Please do not pay any fees to the merchant. Thank you for using MTN MobileMoney. Fee charged: GHS 1.00.');
    assert.deepEqual([o.direction, o.amount, o.fee, o.balanceAfter, o.hint, o.providerTxnId], ['out', c(100), c(1), c(12), 'cash_out', '66612345678']);
    const i = ok('mtn', 'Cash In received for GHS 50.00 from AMA OWUSU. Current Balance GHS 62.00 Available Balance GHS 62.00. Transaction ID: 66612345679. Fee charged: GHS 0.00. Cash in (Deposit) is a free transaction on MTN Mobile Money.');
    assert.deepEqual([i.direction, i.amount, i.balanceAfter, i.hint], ['in', c(50), c(62), 'cash_in']);
  });
  test('"Your payment of … has been completed": airtime, push to Telecel, bank', () => {
    const a = ok('mtn', 'Your payment of GHS 5.00 to MTN AIRTIME has been completed at 2026-12-04 09:21:41. Your new balance: GHS 57.00. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 77712345678. External Transaction Id: 88812345678.Download the MoMo App');
    assert.deepEqual([a.hint, a.amount, a.balanceAfter, a.elevy, a.providerTxnId, a.reference], ['airtime', c(5), c(57), 0, '77712345678', null]);
    assert.equal(a.occurredAt, new Date(2026, 11, 4, 9, 21, 41).getTime());
    const p = ok('mtn', 'Your payment of GHS 60.00 to TELECEL PUSH has been completed at 2026-12-04 10:00:00. Your new balance: GHS 2.00. Fee was GHS 0.60 Tax was GHS -. Reference: KWAME ASANTE,0201234567,1. Financial Transaction Id: 77712345679. External Transaction Id: 88812345679.');
    assert.deepEqual([p.hint, p.counterparty, p.counterpartyNumber, p.counterpartyNetwork, p.fee], ['other_network', 'Kwame Asante', '0201234567', 'telecel', c(0.6)]);
    assert.equal(ok('mtn', 'Your payment of GHS 100.00 to BANKPUSH has been completed at 2026-12-04 11:00:00. Your new balance: GHS 1.00. Fee was GHS 0.00 Tax was GHS -. Reference: KWAME ASANTE,1234567890,1. Financial Transaction Id: 77712345670. External Transaction Id: 88812345670.').hint, 'bank');
  });
  test('transfers, loans, merchant code, bank deposits, overdraft repayment', () => {
    const t = ok('mtn', 'You have transferred GHS 2.00 to YAW BOATENG from your mobile money account 233241234567 at 2026-12-04 12:00:00. Your new balance: 40.00 GHS. Message from sender: hi. Message to receiver: . Financial Transaction Id: 77712345671.');
    assert.deepEqual([t.direction, t.amount, t.balanceAfter, t.counterparty], ['out', c(2), c(40), 'Yaw Boateng']);
    assert.equal(ok('mtn', 'You have transferred GHS 30.00 to XTRACASH . from your mobile money account 233241234567 at 2026-12-04 12:00:00. Your new balance: 10.00 GHS. Message from sender: . Message to receiver: . Financial Transaction Id: 77712345672.').hint, 'loan_repay');
    const l = ok('mtn', 'You have received 100 GHS from XTRACASH . on your mobile money account at 2026-12-04 12:00:00. Message from sender: .Your new balance: 140.00 GHS. Financial Transaction Id: 77712345673.');
    assert.deepEqual([l.direction, l.hint, l.balanceAfter], ['in', 'loan', c(140)]);
    const m = ok('mtn', "Y'ello. You have Paid GHS 15.00 to Merchant 123456 on your mobile money account at 20261204120000. Message from sender: 1. Your new balance: GHS 25.00 . Fee was GHS 0.00 . Financial Transaction Id: 77712345674.");
    assert.deepEqual([m.direction, m.hint, m.balanceAfter], ['out', 'merchant', c(25)]);
    const bank = ok('mtn', 'Dear Customer,FRI:233241234567 OPSWALLET-PERSONAL/MSISDN. Stanbic Bank ova has sent GHS 500.00 to your account (FRI:12345678/MM) through operation TRANSFER. Your account balance is higher than 0. The time was 2026-12-04 12:00:00. Financial Transaction Id: 77712345675. External Transaction Id: 1. TRANSACTION FEE IS 0');
    assert.deepEqual([bank.direction, bank.hint, bank.amount, bank.counterparty, bank.counterpartyNetwork], ['in', 'bank', c(500), 'Stanbic Bank Ova', 'stanbic bank ova']);
    assert.equal(ok('mtn', 'An amount 12.50 GHS has been repaid from your account FRI:12345678/MM on 2026-12-04 12:00:00. Financial transaction id: 77712345676.').hint, 'loan_repay');
  });
  test('not money: promos, OTP, failures, echo receipts, loan notices, boost draws', () => {
    for (const body of [
      'Need cash now? Get a MoMo Loan in minutes and enjoy 500MB FREE data. Dial *170#, choose 5 - Loans',
      '<#> MoMo: This OTP gives access to your wallet. Anyone asking for this code is trying to fraudulently gain access to your funds.',
      'Your payment of GHS 5.00 to TELECEL PUSH has failed at 2026-12-04 09:21:41. Reference: -. Financial Transaction Id: 1234567. External Transaction Id: -. TRANSACTION FEE IS 0',
      'You have successfully purchased GHS 5.00 Airtime from MTNONLINEAIRTIMEVENDOR on 2026-12-04.Ref: 123456789.',
      'Payout of 100 GHS for loan id 123456 from XTRACASH has been successfully completed 2026-12-04 12:00:00. Loan transaction id: 1. Financial transaction id: 1234567.',
      'Your repayment of 30 GHS for loan id 123456 to XTRACASH has been successfully completed 2026-12-04 12:00:00.',
      "Y'ello loan repayment status is PENDING.",
      'Have you settled your MoMo Loan? Repay today to unlock higher limits and fresh loans. Dial *170#, choose 5 - Loans.',
      'Dear Customer! Payday is still a few days away. MoMo Boost puts an instant advance in your wallet. Open the MoMo App > Advance. T&Cs apply.',
      "Dear Customer, in line with BoG's agenda, MoMo limits have been reviewed. To view your wallet limits please click here: https://x.y",
      'Dear Customer, you have not performed any MoMo transaction within the last 3 months. You are encouraged to deposit, receive or transfer funds.',
    ]) {
      assert.equal(parseSms('mtn', body).status, 'not_money', body);
    }
  });
});

describe('Telecel Cash', () => {
  test('sent to MTN (the owner’s sample, made-up name) and to Telecel', () => {
    const r = ok('telecel', '0000015555149036 Confirmed. GHS5.00 sent to 0241234567 - KWAME ASANTE on MTN MOBILE MONEY on 2026-12-04 at 09:21:41. Your Telecel Cash balance is GHS267.82. You were charged GHS0.00. Your E-levy charge is GHS0.00. Sending money from Telecel Cash to Telecel Cash remains FREE on the Telecel Play App. Download the App https://telecel.me/TelecelPlayApp and continue to enjoy the convenience. Reference: 1.');
    assert.deepEqual(
      [r.direction, r.amount, r.balanceAfter, r.counterparty, r.counterpartyNumber, r.counterpartyNetwork, r.providerTxnId, r.hint],
      ['out', c(5), c(267.82), 'Kwame Asante', '0241234567', 'mtn', '0000015555149036', 'other_network'],
    );
    assert.equal(r.occurredAt, new Date(2026, 11, 4, 9, 21, 41).getTime());
    const t = ok('telecel', '0000015555149037 Confirmed. GHS20.00 sent to 0201234567 - AMA OWUSU on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS247.82. You were charged GHS0.00. Your E-levy charge is GHS0.20. Do more with Telecel Cash! Reference: rent.');
    assert.deepEqual([t.counterpartyNetwork, t.hint, t.elevy, t.reference], ['telecel', 'transfer', c(0.2), 'rent']);
  });
  test('airtime, merchant, withdrawal, bundle, purchase', () => {
    const a = ok('telecel', '0000015555149038 Confirmed. You bought GHS2.00 of airtime for 0201234567 on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS245.82.');
    assert.deepEqual([a.hint, a.amount, a.balanceAfter, a.counterpartyNumber], ['airtime', c(2), c(245.82), '0201234567']);
    assert.equal(ok('telecel', '0000015555149039 Confirmed. GHS10.00 paid to 123456 - Airtime Purchase on 2026-12-04 at 10:00:00. Your new Telecel Cash balance is GHS235.82. You were charged GHS0.00. Your E-levy charge is GHS0.00. Reference: x.. Sendi k3k3!').hint, 'airtime');
    const w = ok('telecel', '0000015555149040 Confirmed. You have withdrawn GHS100.00 from A12345 - KOFI ENTERPRISE on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS135.82.');
    assert.deepEqual([w.hint, w.counterparty, w.balanceAfter, w.feeStated], ['cash_out', 'Kofi Enterprise', c(135.82), false]);
    const b = ok('telecel', '0000015555149041 confirmed. Your bundle purchase request of GHS5.00 on 2026-12-04 has been received at 10:00:00. Kindly wait for confirmation. Your new Telecel Cash balance is GHS130.82.');
    assert.deepEqual([b.hint, b.amount], ['bundle', c(5)]);
    assert.equal(ok('telecel', '0000015555149042 Confirmed. You have purchased COL123 from JuniPay (Shortcode 1234) for GHS10.00. Your account balance is now GHS120.82.').counterparty, 'Junipay');
  });
  test('received from MTN, from a bank, from a Telecel number, loans, deposits', () => {
    const m = ok('telecel', '0000015555149043 Confirmed. You have received GHS50.00 from MTN MOBILE MONEY with transaction reference: Transfer From: YAW BOATENG on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS170.82. Ref: food. Stay alert.');
    assert.deepEqual([m.direction, m.counterparty, m.counterpartyNetwork, m.hint], ['in', 'Yaw Boateng', 'mtn', 'other_network']);
    const g = ok('telecel', '0000015555149044 Confirmed. You have received GHS1.00 from ********5678-KWAME ASANTE on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS171.82. Ref: GIPS Transfer');
    assert.deepEqual([g.hint, g.counterparty, g.amount], ['bank', 'Kwame Asante', c(1)]);
    const p = ok('telecel', '0000015555149045 Confirmed. You have received GHS5.00 from 0201234567 - AMA OWUSU on 2026-12-04 at 10:00:00. Your Telecel Cash balance is GHS176.82. Reference: hi. Stay alert.');
    assert.deepEqual([p.counterpartyNumber, p.counterpartyNetwork], ['0201234567', 'telecel']);
    const l = ok('telecel', '0000015555149046 confirmed. You have received GHS100.00 Ready Loan, from CBG on 2026-12-04 at 10:00:00. Your new Telecel Cash balance is GHS276.82. Your Loan Processing Fee:GHS6.90');
    assert.deepEqual([l.hint, l.fee], ['loan', 0]); // the processing fee is paid with the loan, not now
    assert.equal(ok('telecel', '0000015555149047 confirmed. You have paid off GHS106.90 Ready Loan Repayment from CBG on 2026-12-05 at 10:00:00. Your new Telecel Cash balance is GHS169.92.').hint, 'loan_repay');
    assert.equal(ok('telecel', '0000015555149048 Confirmed. On 2026-12-05 at 10:00:00, a deposit of GHS20.00 was made to your account from KOFI ENTERPRISE. Your balance is GHS189.92. Stay alert.').hint, 'cash_in');
    assert.equal(ok('telecel', '0000015555149049 confirmed. You have received GHS3.00 as payment from Quick Pay on 2026-12-05 at 10:00:00. Your new Telecel Cash balance is GHS192.92. Stay alert.').counterparty, 'Quick Pay');
  });
  test('not money: balance enquiry, airtime received, failures, promos, statements', () => {
    for (const body of [
      '0000015555149050 Confirmed. Your Telecel Cash wallet balance is GHS 192.92 . Stay alert.',
      'Transaction ID: 0000015555149051 confirmed from 1. You have received airtime of GHS 2.00 from 0201234567 - AMA OWUSU on 2026-12-05 at 10:00:00.',
      'Transaction failed. You do not have enough money in your Telecel Cash account to perform this transaction. Your Telecel Cash balance is GHS 1.00.',
      'Free Data! Enjoy FREE 500MB data reward when you make payment of GHs 5 or more to any Merchant number.',
      'Date: 01/12/2026 10:00 Transaction ID: 123456789 Amount: GHS 5 Status: Completed Charge: 0',
    ]) {
      assert.equal(parseSms('telecel', body).status, 'not_money', body);
    }
  });
});

test('dates: dashes, slashes (day first), ISO, AM/PM; nonsense is null', () => {
  assert.equal(parseSmsDate('on 2026-12-04 at 09:21:41.'), new Date(2026, 11, 4, 9, 21, 41).getTime());
  assert.equal(parseSmsDate('at 04/12/2026 2:05 PM.'), new Date(2026, 11, 4, 14, 5).getTime());
  assert.equal(parseSmsDate('on 2026-12-04T09:21:41.123Z from'), Date.parse('2026-12-04T09:21:41.123Z'));
  assert.equal(parseSmsDate('no date here'), null);
  assert.equal(parseSmsDate('on 2026-13-40 at 99:99'), null);
});

test('an unknown money-looking message is unrecognised (shown in Review to add by hand)', () => {
  assert.equal(parseSms('mtn', 'Your MoMo transaction of GHS 5.00 was reversed. Financial Transaction Id: 123456789.').status, 'unrecognised');
});

test('balance chain: consecutive balances agree when amounts and fees are read right', () => {
  const msg = (body: string, at: number) => ({ parsed: ok('mtn', body), at });
  const chain = balanceChain([
    msg('Payment received for GHS 100.00 from YAW BOATENG Current Balance: GHS 100.00 . Available Balance: GHS 100.00. Reference: 1. Transaction ID: 10000000001. TRANSACTION FEE: 0.00', 1),
    msg('Payment made for GHS 50.00 to AMA OWUSU Current Balance: GHS 49.25 . Available Balance: GHS 49.25. Reference: 1. Transaction ID: 10000000002. Fee charged: GHS 0.50 Tax charged: 0.25.', 2),
    msg('Cash Out made for GHS 40.00 to KOFI ENTERPRISE. Current Balance: GHS 8.85 Financial Transaction Id: 10000000003. Fee charged: GHS 0.40.', 3),
    msg('Payment made for GHS 5.00 to AMA OWUSU Current Balance: GHS 1.00 . Available Balance: GHS 1.00. Reference: 1. Transaction ID: 10000000004. Fee charged: GHS 0.00 Tax charged: 0.', 4), // a gap
  ]);
  assert.deepEqual([chain.checked, chain.agree, chain.mismatches], [3, 2, [3]]);
  assert.equal(chain.pairs[2].hiddenCharge, false); // GH₵2.85 off on a GH₵5 payment: a gap, not a fee
  const fee = balanceChain([
    msg('Payment received for GHS 100.00 from YAW BOATENG Current Balance: GHS 100.00 . Available Balance: GHS 100.00. Reference: 1. Transaction ID: 10000000001. TRANSACTION FEE: 0.00', 1),
    // Withdrawal of 50 with an unmentioned 0.75 charge.
    msg('Cash Out made for GHS 50.00 to KOFI ENTERPRISE. Current Balance: GHS 49.25 Financial Transaction Id: 10000000003. Fee charged: GHS 0.00.', 2),
  ]);
  assert.deepEqual(fee.pairs.map((x) => [x.ok, x.hiddenCharge]), [[false, true]]);
  // A message without a balance (overdraft repaid) still moves the running balance.
  const gapless = balanceChain([
    msg('Payment received for GHS 100.00 from YAW BOATENG Current Balance: GHS 100.00 . Available Balance: GHS 100.00. Reference: 1. Transaction ID: 10000000001. TRANSACTION FEE: 0.00', 1),
    msg('An amount 30.00 GHS has been repaid from your account FRI:12345678/MM on 2026-12-04 12:00:00. Financial transaction id: 10000000005.', 2),
    msg('Payment made for GHS 20.00 to AMA OWUSU Current Balance: GHS 50.00 . Available Balance: GHS 50.00. Reference: 1. Transaction ID: 10000000006. Fee charged: GHS 0.00 Tax charged: 0.', 3),
  ]);
  assert.deepEqual([gapless.checked, gapless.agree], [1, 1]);
});

describe('QA round: money correctness and free text', () => {
  test('MoMo Boost draw is money in; with the repayment the balance chain holds', () => {
    const draw = ok('mtn', 'You have used 15 GHS on FRI:12345678/MM with access fee 1 GHS on 2026-12-04 12:00:00 from MoMo Boost. Your available overdraft balance is 85 GHS. Financial transaction id: 20000000001.');
    assert.deepEqual([draw.direction, draw.amount, draw.hint, draw.counterparty, draw.balanceAfter], ['in', c(15), 'loan', 'MoMo Boost', null]);
    assert.equal(ok('mtn', 'GHS 15.00 has been used on FRI:12345678/MM with access fee GHS 1.00 on 2026-12-04T12:00:00.000Z from MoMoBoost. Available balance 85, Financial Transaction ID 20000000002').direction, 'in');
    const m = (body: string, at: number) => ({ parsed: ok('mtn', body), at });
    const chain = balanceChain([
      m('Payment received for GHS 5.00 from YAW BOATENG Current Balance: GHS 5.00 . Available Balance: GHS 5.00. Reference: 1. Transaction ID: 20000000003. TRANSACTION FEE: 0.00', 1),
      m('You have used 15 GHS on FRI:12345678/MM with access fee 1 GHS on 2026-12-04 12:00:00 from MoMo Boost. Your available overdraft balance is 85 GHS. Financial transaction id: 20000000004.', 2),
      m('Payment made for GHS 20.00 to AMA OWUSU Current Balance: GHS 0.00 . Available Balance: GHS 0.00. Reference: 1. Transaction ID: 20000000005. Fee charged: GHS 0.00 Tax charged: 0.', 3),
      m('Payment received for GHS 50.00 from YAW BOATENG Current Balance: GHS 50.00 . Available Balance: GHS 50.00. Reference: 1. Transaction ID: 20000000006. TRANSACTION FEE: 0.00', 4),
      m('An amount 16 GHS has been repaid from your account FRI:12345678/MM on 2026-12-04 13:00:00. Financial transaction id: 20000000007.', 5),
      m('Payment made for GHS 4.00 to AMA OWUSU Current Balance: GHS 30.00 . Available Balance: GHS 30.00. Reference: 1. Transaction ID: 20000000008. Fee charged: GHS 0.00 Tax charged: 0.', 6),
    ]);
    assert.deepEqual([chain.checked, chain.agree], [3, 3]);
  });
  test('a real payment that also warns about OTPs, or whose reference says "failed", still counts', () => {
    assert.equal(parseSms('mtn', 'Payment received for GHS 10.00 from YAW BOATENG Current Balance: GHS 10.00 . Available Balance: GHS 10.00. Reference: 1. Transaction ID: 20000000009. TRANSACTION FEE: 0.00. Never share your PIN or OTP with anyone.').status, 'parsed');
    assert.equal(parseSms('telecel', '0000015555149060 Confirmed. You have received GHS5.00 from 0201234567 - AMA OWUSU on 2026-12-05 at 10:00:00. Your Telecel Cash balance is GHS9.00. Reference: my momo failed. Stay alert.').status, 'parsed');
    const otp = parseSms('mtn', '<#> MoMo: This OTP gives access to your wallet. 123456 to complete your login.');
    assert.deepEqual(otp, { status: 'not_money', secret: true });
    assert.equal(parseSms('telecel', 'Transaction failed. Your bundle purchase request of GHS5.00 could not be completed. Your Telecel Cash balance is GHS1.00.').status, 'not_money');
  });
  test('networks and numbers come only from the system tail, never from typed text', () => {
    const typed = ok('mtn', 'Payment received for GHS 10.00 from YAW BOATENG Current Balance: GHS 10.00 . Available Balance: GHS 10.00. Reference: lunch at vodafone call 0559999999. Transaction ID: 20000000010. TRANSACTION FEE: 0.00');
    assert.deepEqual([typed.hint, typed.counterpartyNetwork, typed.counterpartyNumber], ['transfer', null, null]);
    const bank = ok('mtn', 'Payment received for GHS 10.00 from YAW BOATENG Current Balance: GHS 10.00 . Available Balance: GHS 10.00. Reference: money from my bank. Transaction ID: 20000000011. TRANSACTION FEE: 0.00');
    assert.equal(bank.hint, 'transfer');
  });
  test('Telecel sent to a bank; unreadable balance is null; names with hyphens', () => {
    const b = ok('telecel', '0000015555149061 Confirmed. GHS100.00 sent to 1234567890 - KWAME ASANTE on GCB BANK on 2026-12-05 at 10:00:00. Your Telecel Cash balance is GHS9.00. You were charged GHS1.00. Your E-levy charge is GHS0.00.');
    assert.deepEqual([b.hint, b.counterpartyNetwork, b.counterpartyNumber], ['bank', 'gcb bank', null]);
    assert.equal(ok('mtn', 'Payment made for GHS 5.00 to AMA OWUSU-ANSAH Current Balance: GHS - . Available Balance: GHS 0.00. Reference: 1. Transaction ID: 20000000012. Fee charged: GHS 0.00 Tax charged: 0.').balanceAfter, null);
    assert.equal(ok('mtn', 'Payment made for GHS 5.00 to AMA OWUSU-ANSAH Current Balance: GHS 1.00 . Available Balance: GHS 1.00. Reference: 1. Transaction ID: 20000000013. Fee charged: GHS 0.00 Tax charged: 0.').counterparty, 'Ama Owusu-Ansah');
  });
});
