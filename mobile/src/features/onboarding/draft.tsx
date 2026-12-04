import { createContext, useContext, useState, type ReactNode } from 'react';

import type { DraftAccount } from '@/db/onboarding';
import { ACCOUNT_PRESETS } from '@/lib/accountPresets';

/**
 * Onboarding answers live here until the last step, so going Back never loses what was typed
 * and nothing is saved until the user finishes (completeOnboarding saves it all at once).
 */
type Draft = {
  accounts: DraftAccount[];
  setAccounts: (update: (prev: DraftAccount[]) => DraftAccount[]) => void;
  ownerName: string;
  setOwnerName: (name: string) => void;
  errors: Record<string, string>;
  setErrors: (errors: Record<string, string>) => void;
};

const DraftContext = createContext<Draft | null>(null);

const initialAccounts = (): DraftAccount[] =>
  ACCOUNT_PRESETS.map((p) => ({
    key: p.key,
    name: p.name,
    kind: p.kind,
    provider: p.provider,
    initial: p.initial,
    color: p.color,
    enabled: p.enabled,
    balanceText: '',
    phoneText: '',
  }));

export function OnboardingDraftProvider({ children }: { children: ReactNode }) {
  const [accounts, setAccountsState] = useState(initialAccounts);
  const [ownerName, setOwnerName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <DraftContext.Provider
      value={{ accounts, setAccounts: (u) => setAccountsState(u), ownerName, setOwnerName, errors, setErrors }}>
      {children}
    </DraftContext.Provider>
  );
}

export function useOnboardingDraft(): Draft {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error('useOnboardingDraft must be used inside the onboarding screens');
  return ctx;
}
