import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { planListener, setupLabel, setupStep } from '../../src/lib/bankAlerts.ts';
import { GCB_NOTIFICATIONS, isOn } from '../../src/lib/flags.ts';
import { smsTemplate } from '../../src/lib/smsTemplate.ts';

test('flag states: only off is off', () => {
  assert.equal(isOn('off'), false);
  assert.equal(isOn('labs'), true);
  assert.equal(isOn('on'), true);
  assert.ok(['off', 'labs', 'on'].includes(GCB_NOTIFICATIONS));
});

test('the native copy of the flag agrees with flags.ts', () => {
  const kt = readFileSync(
    new URL('../../modules/sms-reader/android/src/main/java/expo/modules/smsreader/BankAlertStore.kt', import.meta.url),
    'utf8',
  );
  const native = /const val FEATURE_ON = (true|false)/.exec(kt)?.[1];
  assert.equal(native, String(isOn(GCB_NOTIFICATIONS)), 'Set FEATURE_ON in BankAlertStore.kt to match GCB_NOTIFICATIONS');
});

test('listener on only when the flag and the switch are both on', () => {
  // Wanted and already on: leave it.
  assert.deepEqual(planListener('labs', true, true), { setEnabled: null, clearQueue: false, resetSwitch: false });
  assert.deepEqual(planListener('on', true, true), { setEnabled: null, clearQueue: false, resetSwitch: false });
  // Wanted, still off: switch it on, keep the queue.
  assert.deepEqual(planListener('labs', true, false), { setEnabled: true, clearQueue: false, resetSwitch: false });
});

test('flag off switches off what an earlier build switched on, empties the queue and resets the switch', () => {
  assert.deepEqual(planListener('off', true, true), { setEnabled: false, clearQueue: true, resetSwitch: true });
  assert.deepEqual(planListener('off', false, true), { setEnabled: false, clearQueue: true, resetSwitch: false });
  // Already off: nothing to switch, still nothing kept, and a later build won't listen by itself.
  assert.deepEqual(planListener('off', true, false), { setEnabled: null, clearQueue: true, resetSwitch: true });
});

test('switch off turns the listener off and empties the queue', () => {
  assert.deepEqual(planListener('labs', false, true), { setEnabled: false, clearQueue: true, resetSwitch: false });
  assert.deepEqual(planListener('on', false, false), { setEnabled: null, clearQueue: true, resetSwitch: false });
});

test('a GCB transfer notification is shown anonymised (made-up details)', () => {
  const text =
    'Dear JOHN KOFI DOE, GHS 20.00 was debited from your account 101*******123 and credited to MTN Mobile Money number, ' +
    '0241234567, AMA MENSAH. Transaction ID: T261215150000000000, Date: 15-Dec-2026. No staff of GCB will call you ' +
    'for your OTP, PIN or Password details. Stay safe!';
  const t = smsTemplate(text);
  for (const secret of ['JOHN', 'KOFI', 'DOE', 'AMA', 'MENSAH', '0241234567', '20.00', '123', '261215150000000000', '2026']) {
    assert.ok(!t.includes(secret), `"${secret}" should be hidden in: ${t}`);
  }
  // The wording stays readable, so formats can be compared.
  assert.match(t, /^Dear NAME, GHS # was debited from your account/);
  assert.match(t, /credited to MTN Mobile Money number, PHONE, NAME\. Transaction ID:/);
});

test('"number" is wording after "to", but never unmasks a name in a capitalised run', () => {
  assert.ok(!smsTemplate('Sent to Mobile Number KOFI MENSAH').includes('KOFI'));
  assert.ok(!smsTemplate('Your Mobile Number KOFI was updated').includes('KOFI'));
});

test('setup steps: switch, listener, Android access, connection (plan §7)', () => {
  const s = (switchOn: boolean, componentOn: boolean, access: boolean, connected: boolean) => setupStep({ switchOn, componentOn, access, connected });
  assert.equal(s(false, true, true, true), 'off'); // access left from before doesn't count as on
  assert.equal(s(true, false, true, true), 'listener');
  assert.equal(s(true, true, false, false), 'access');
  assert.equal(s(true, true, true, false), 'connecting');
  assert.equal(s(true, true, true, true), 'listening');
  assert.deepEqual(
    (['off', 'listener', 'access', 'connecting', 'listening'] as const).map(setupLabel),
    ['Off', 'Finish setup', 'Finish setup', 'On', 'On'],
  );
});
