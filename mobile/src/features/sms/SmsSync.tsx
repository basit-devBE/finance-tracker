import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useDb } from '@/db/DbProvider';
import { SmsReader } from '../../../modules/sms-reader';

import { syncSms } from './sync';

/**
 * Keeps captured SMS up to date while the app runs: on start, whenever the app comes back to
 * the foreground, and as soon as the receiver reports a new payment SMS. Renders nothing.
 */
export function SmsSync() {
  const db = useDb();
  useEffect(() => {
    void syncSms(db);
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void syncSms(db);
    });
    const arrived = SmsReader?.addListener('onSmsArrived', () => void syncSms(db));
    return () => {
      app.remove();
      arrived?.remove();
    };
  }, [db]);
  return null;
}
