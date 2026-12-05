import { initialOf } from '../lib/initial.ts';
import { parseCedis } from '../lib/money.ts';
import { normalizeGhanaPhone } from '../lib/phone.ts';
import { createAccount, type NewAccount } from './accounts.ts';
import type { Db } from './db.ts';
import { getSetting, setSetting } from './settings.ts';
import { DataError, type AccountKind, type Provider } from './types.ts';

/** One account as typed on the onboarding screen (text fields still raw). */
export type DraftAccount = {
  key: string;
  name: string;
  kind: AccountKind;
  provider: Provider | null;
  initial: string;
  color: string;
  enabled: boolean;
  /** What the user typed; empty means 0. */
  balanceText: string;
  /**
   * Optional wallet number. The onboarding screen no longer asks for it (it lives on Edit
   * account to keep first launch calm), but the field and its validation stay so the save
   * path still handles numbers if a future step collects them.
   */
  phoneText: string;
};

export type OnboardingInput = {
  accounts: DraftAccount[];
  /** Name as it appears on MoMo messages, used to spot transfers to yourself. Optional. */
  ownerName: string;
  /** Tapped "Allow SMS access" (the actual Android permission is requested in Phase 7). */
  smsOptIn: boolean;
};

/** Field errors keyed by `${account.key}.balance` / `${account.key}.phone`, or `accounts`. */
export class OnboardingError extends Error {
  readonly fieldErrors: Record<string, string>;
  constructor(fieldErrors: Record<string, string>) {
    super('Some details need fixing.');
    this.name = 'OnboardingError';
    this.fieldErrors = fieldErrors;
  }
}

/** Check the accounts step without saving anything. Returns field errors (empty if fine). */
export function validateDraftAccounts(accounts: DraftAccount[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const enabled = accounts.filter((a) => a.enabled);
  if (enabled.length === 0) errors.accounts = 'Turn on at least one account.';
  const seen = new Set<string>();
  for (const a of enabled) {
    const lower = a.name.trim().toLowerCase();
    if (!lower) errors[`${a.key}.name`] = 'Give it a name.';
    else if (seen.has(lower)) errors[`${a.key}.name`] = 'Two accounts can’t have the same name.';
    seen.add(lower);
    if (a.balanceText.trim() !== '' && parseCedis(a.balanceText) == null) {
      errors[`${a.key}.balance`] = 'Enter an amount like 812.40';
    }
    if (a.phoneText.trim() !== '' && normalizeGhanaPhone(a.phoneText) == null) {
      errors[`${a.key}.phone`] = 'That doesn’t look like a Ghana phone number.';
    }
  }
  return errors;
}

export async function isOnboardingDone(db: Db): Promise<boolean> {
  return (await getSetting(db, 'onboarding_done')) === '1';
}

/**
 * Save everything from onboarding in ONE transaction: the enabled accounts (with today as
 * their opening moment), the owner's MoMo name, the SMS choice, and onboarding_done = 1.
 * If anything is invalid, nothing is saved.
 */
export async function completeOnboarding(db: Db, input: OnboardingInput, now: number = Date.now()): Promise<void> {
  const errors = validateDraftAccounts(input.accounts);
  if (Object.keys(errors).length) throw new OnboardingError(errors);

  await db.transaction(async (tx) => {
    if (await isOnboardingDone(tx)) return; // a double tap must not create accounts twice

    for (const a of input.accounts.filter((x) => x.enabled)) {
      const account: NewAccount = {
        name: a.name,
        kind: a.kind,
        provider: a.provider,
        // Custom accounts get their letter from the name they were given.
        initial: a.key.startsWith('custom') ? initialOf(a.name) : a.initial,
        color: a.color,
        openingBalance: a.balanceText.trim() === '' ? 0 : parseCedis(a.balanceText)!,
        openingAt: now,
        phoneNumber: a.phoneText,
      };
      try {
        await createAccount(tx, account, now);
      } catch (e) {
        if (e instanceof DataError && e.field === 'phoneNumber') {
          throw new OnboardingError({ [`${a.key}.phone`]: e.message });
        }
        if (e instanceof DataError && e.field === 'name') {
          throw new OnboardingError({ [`${a.key}.name`]: e.message });
        }
        throw e;
      }
    }

    const owner = input.ownerName.trim().replace(/\s+/g, ' ');
    if (owner) await setSetting(tx, 'owner_name', owner);
    await setSetting(tx, 'sms_opt_in', input.smsOptIn ? '1' : '0');
    await setSetting(tx, 'onboarding_done', '1');
  });
}
