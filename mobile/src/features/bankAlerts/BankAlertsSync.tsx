import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useDb } from '@/db/DbProvider';
import { SmsReader } from '../../../modules/sms-reader';

import { applyBankAlertsState } from './listener';
import { syncBankAlerts } from './sync';

/**
 * Keeps the GCB notification listener in line with the feature flag and the user's switch, and
 * moves what it caught into the inbox: at start, whenever the app comes back, and as soon as a
 * GCB notification arrives. Renders nothing.
 */
export function BankAlertsSync() {
  const db = useDb();
  useEffect(() => {
    const run = () => {
      // The listener state first: a flag-off build clears the queue before anything is saved.
      void applyBankAlertsState(db).then(() => syncBankAlerts(db));
    };
    run();
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    const arrived = SmsReader?.addListener('onBankAlertArrived', () => void syncBankAlerts(db));
    return () => {
      app.remove();
      arrived?.remove();
    };
  }, [db]);
  return null;
}
