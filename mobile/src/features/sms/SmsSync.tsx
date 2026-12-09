import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useDb } from '@/db/DbProvider';
import { refreshNotifications } from '@/features/notifications/notifications';
import { SmsReader } from '../../../modules/sms-reader';

import { syncSms } from './sync';

/**
 * Keeps captured SMS up to date while the app runs: on start, whenever the app comes back to
 * the foreground, and as soon as the receiver reports a new payment SMS. Renders nothing.
 */
export function SmsSync() {
  const db = useDb();
  useEffect(() => {
    // After each sync the reminders are rebuilt, so "messages waiting" has the new count.
    // Always, not only when this call added something: overlapping syncs merge into one run
    // whose count goes to the first caller. Rebuilding is cheap and merges the same way.
    const sync = () => void syncSms(db).then(() => refreshNotifications(db));
    sync();
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') sync();
    });
    const arrived = SmsReader?.addListener('onSmsArrived', sync);
    return () => {
      app.remove();
      arrived?.remove();
    };
  }, [db]);
  return null;
}
