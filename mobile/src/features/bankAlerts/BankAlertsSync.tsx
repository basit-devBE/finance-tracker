import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useDb } from '@/db/DbProvider';

import { applyBankAlertsState } from './listener';

/**
 * Keeps the GCB notification listener in line with the feature flag and the user's switch, at
 * start and whenever the app comes back. Renders nothing. (Saving what it caught is Phase 2.)
 */
export function BankAlertsSync() {
  const db = useDb();
  useEffect(() => {
    void applyBankAlertsState(db);
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void applyBankAlertsState(db);
    });
    return () => app.remove();
  }, [db]);
  return null;
}
