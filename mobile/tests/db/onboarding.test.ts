import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listAccounts } from '../../src/db/accounts.ts';
import { allBalances } from '../../src/db/balances.ts';
import { completeOnboarding, isOnboardingDone, OnboardingError, validateDraftAccounts, type DraftAccount } from '../../src/db/onboarding.ts';
import { getSetting } from '../../src/db/settings.ts';
import { ACCOUNT_PRESETS } from '../../src/lib/accountPresets.ts';
import { c, freshDb } from '../helpers/nodeDb.ts';

const drafts = (overrides: Record<string, Partial<DraftAccount>> = {}): DraftAccount[] =>
  ACCOUNT_PRESETS.map((p) => ({
    key: p.key, name: p.name, kind: p.kind, provider: p.provider, initial: p.initial, color: p.color,
    enabled: p.enabled, balanceText: '', phoneText: '', ...overrides[p.key],
  }));

test('saves enabled accounts with balances, owner name and SMS choice, then marks done', async () => {
  const db = await freshDb();
  assert.equal(await isOnboardingDone(db), false);
  await completeOnboarding(db, {
    accounts: drafts({
      mtn: { balanceText: '812.40', phoneText: '+233 24 000 0000' },
      telecel: { balanceText: '267.82' },
      gcb: { balanceText: '3,140' },
      cash: { balanceText: '' },
    }),
    ownerName: '  Kwame   Asante ',
    smsOptIn: true,
  });
  const accounts = await listAccounts(db);
  assert.deepEqual(accounts.map((a) => a.name), ['MTN MoMo', 'Telecel Cash', 'GCB Bank', 'Cash']); // AT Money off
  assert.equal(accounts[0].phone_number, '0240000000');
  const balances = await allBalances(db);
  assert.deepEqual(accounts.map((a) => balances.get(a.id)), [c(812.4), c(267.82), c(3140), 0]);
  assert.equal(await getSetting(db, 'owner_name'), 'Kwame Asante');
  assert.equal(await getSetting(db, 'sms_opt_in'), '1');
  assert.equal(await isOnboardingDone(db), true);
});

test('"Not now" and no name: still completes, SMS opt-in off', async () => {
  const db = await freshDb();
  await completeOnboarding(db, { accounts: drafts(), ownerName: ' ', smsOptIn: false });
  assert.equal(await getSetting(db, 'owner_name'), null);
  assert.equal(await getSetting(db, 'sms_opt_in'), '0');
  assert.equal(await isOnboardingDone(db), true);
});

test('validation: at least one account, sensible amounts', () => {
  const none = drafts(Object.fromEntries(ACCOUNT_PRESETS.map((p) => [p.key, { enabled: false }])));
  assert.ok(validateDraftAccounts(none).accounts);
  const bad = validateDraftAccounts(drafts({ mtn: { balanceText: '12.345' }, gcb: { balanceText: 'abc' } }));
  assert.deepEqual(Object.keys(bad).sort(), ['gcb.balance', 'mtn.balance']);
  // A disabled account's bad text doesn't matter
  assert.deepEqual(validateDraftAccounts(drafts({ at: { balanceText: 'abc' } })), {});
});

test('an invalid phone number saves nothing and points at the field', async () => {
  const db = await freshDb();
  await assert.rejects(
    completeOnboarding(db, { accounts: drafts({ telecel: { phoneText: '12345' } }), ownerName: '', smsOptIn: false }),
    (e: unknown) => e instanceof OnboardingError && 'telecel.phone' in e.fieldErrors,
  );
  assert.equal((await listAccounts(db)).length, 0); // MTN (saved before Telecel) was rolled back
  assert.equal(await isOnboardingDone(db), false);
});

test('a double tap can’t create the accounts twice', async () => {
  const db = await freshDb();
  const input = { accounts: drafts(), ownerName: '', smsOptIn: false };
  await Promise.all([completeOnboarding(db, input), completeOnboarding(db, input)]);
  assert.equal((await listAccounts(db)).length, 4);
});

test('two accounts with the same name are caught before saving', async () => {
  const errs = validateDraftAccounts([
    ...drafts(),
    { key: 'custom1', name: ' cash ', kind: 'cash', provider: null, initial: 'C', color: 'mint', enabled: true, balanceText: '', phoneText: '' },
  ]);
  assert.equal(errs['custom1.name'], 'Two accounts can’t have the same name.');
  // A disabled duplicate doesn't matter.
  assert.deepEqual(validateDraftAccounts(drafts({ at: { name: 'MTN MoMo' } })), {});
});
