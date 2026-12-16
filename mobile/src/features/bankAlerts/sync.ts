import { Platform } from 'react-native';

import type { Db } from '@/db/db';
import { reparseOldSms, saveBankAlerts } from '@/db/sms';
import { autoAddFromInbox, loadInbox } from '@/db/smsInbox';
import { getSetting, setSetting } from '@/db/settings';
import { refreshNotifications } from '@/features/notifications/notifications';
import { BANK_ALERTS_HIDDEN_SETTING } from '@/lib/bankAlerts';
import { GCB_NOTIFICATIONS, isOn } from '@/lib/flags';
import { SmsReader } from '../../../modules/sms-reader';

import { bankAlertsSwitchOn } from './listener';

let running: Promise<number> | null = null;
/** Asked for while a run was going (e.g. a notification arrived mid-save): run once more. */
let again = false;

/**
 * Move GCB app notifications from the native queue into the inbox (plan §4.1). Its own gate,
 * apart from SMS: the feature flag and the user's switch. Safe to call often; overlapping calls
 * collapse into one more run. Returns how many new ones were saved.
 */
export function syncBankAlerts(db: Db): Promise<number> {
  if (Platform.OS !== 'android' || !SmsReader || !isOn(GCB_NOTIFICATIONS)) return Promise.resolve(0);
  if (running) {
    again = true;
    return running;
  }
  const reader = SmsReader;
  const run = (async () => {
    await null; // always async, so `running` is set before the body can finish
    try {
      if (!(await bankAlertsSwitchOn(db)) || !(await reader.hasNotificationAccess())) return 0;
      await reparseOldSms(db); // also done by the SMS sync, but that may be off
      const queued = await reader.peekBankQueue();
      if (!queued.length) return 0;
      // Notifications Android hid ("sensitive content", most likely OTPs) carry no text. Not
      // shown in Review (an OTP at every login would fill it), but counted for the settings screen.
      const withText = queued.filter((a) => !a.redacted && a.text);
      const hidden = queued.length - withText.length;
      const added = await saveBankAlerts(
        db,
        withText.map((a) => ({ text: a.text!, when: a.when })),
      );
      if (hidden) {
        const before = Number(await getSetting(db, BANK_ALERTS_HIDDEN_SETTING)) || 0;
        await setSetting(db, BANK_ALERTS_HIDDEN_SETTING, String(before + hidden));
      }
      // Only now drop them from the native queue: if saving failed they're still there.
      await reader.ackBankQueue(Math.max(...queued.map((a) => a.id)));
      if (__DEV__) console.log(`[gcb] sync: queued ${queued.length}, new ${added}`); // counts only, never text
      if (added) {
        const auto = await autoAddFromInbox(db);
        if (auto === 0 && (await getSetting(db, 'sms_auto_add')) !== '1') await loadInbox(db);
      }
      return added;
    } catch (e) {
      console.error('GCB notification sync failed', e);
      return 0;
    }
  })();
  running = run;
  void run.finally(() => {
    running = null;
    if (again) {
      again = false;
      void syncBankAlerts(db);
    } else {
      void refreshNotifications(db);
    }
  });
  return run;
}
