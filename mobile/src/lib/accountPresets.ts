import type { AccountKind, Provider } from '../db/types.ts';

/** Accounts offered on the "Where do you keep your money?" screen (mockup setup-accounts). */
export type AccountPreset = {
  key: string;
  name: string;
  kind: AccountKind;
  provider: Provider | null;
  initial: string;
  color: 'honey' | 'coral' | 'sky' | 'lime' | 'violet' | 'mint';
  /** Switched on by default. */
  enabled: boolean;
  /** Show the "your number on this wallet" field (used to spot transfers to yourself). */
  hasPhone: boolean;
};

export const ACCOUNT_PRESETS: readonly AccountPreset[] = [
  { key: 'mtn', name: 'MTN MoMo', kind: 'momo', provider: 'mtn', initial: 'M', color: 'honey', enabled: true, hasPhone: true },
  { key: 'telecel', name: 'Telecel Cash', kind: 'momo', provider: 'telecel', initial: 'T', color: 'coral', enabled: true, hasPhone: true },
  { key: 'gcb', name: 'GCB Bank', kind: 'bank', provider: 'gcb', initial: 'G', color: 'sky', enabled: true, hasPhone: false },
  { key: 'cash', name: 'Cash', kind: 'cash', provider: null, initial: 'C', color: 'lime', enabled: true, hasPhone: false },
  { key: 'at', name: 'AT Money', kind: 'momo', provider: 'at', initial: 'A', color: 'violet', enabled: false, hasPhone: true },
];
