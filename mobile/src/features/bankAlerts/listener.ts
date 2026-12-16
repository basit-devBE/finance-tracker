import { Platform } from 'react-native';

import type { Db } from '@/db/db';
import { getSetting, setSetting } from '@/db/settings';
import { BANK_ALERTS_SETTING, planListener } from '@/lib/bankAlerts';
import { GCB_NOTIFICATIONS, isOn } from '@/lib/flags';
import { SmsReader } from '../../../modules/sms-reader';

/**
 * GCB app notifications: the native listener's on/off state, kept in line with the feature flag
 * and the user's switch. Code for Pebble's own reminders lives in features/notifications.
 */

/** The listener exists only in the full Android build. The flag decides whether it's offered. */
export const bankAlertsAvailable = Platform.OS === 'android' && SmsReader != null && isOn(GCB_NOTIFICATIONS);

export async function bankAlertsSwitchOn(db: Db): Promise<boolean> {
  return (await getSetting(db, BANK_ALERTS_SETTING)) === '1';
}

let running: Promise<void> | null = null;
/** Asked again while a run was going (e.g. the switch changed mid-run): run once more after it. */
let again = false;

/**
 * Make the native listener match the flag and the switch: on only when both are on; otherwise
 * off with its queue emptied. Runs at app start, when the app comes back, and when the switch
 * changes. Overlapping calls collapse into one more run, so the newest switch always wins.
 * Never throws.
 */
export function applyBankAlertsState(db: Db): Promise<void> {
  if (Platform.OS !== 'android' || !SmsReader) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  const reader = SmsReader;
  const run = (async () => {
    await null; // always async, so `running` is set before the body can finish
    do {
      again = false;
      try {
        const switchOn = await bankAlertsSwitchOn(db);
        const plan = planListener(GCB_NOTIFICATIONS, switchOn, await reader.isListenerEnabled());
        if (plan.resetSwitch) await setSetting(db, BANK_ALERTS_SETTING, '0');
        if (plan.setEnabled != null) await reader.setListenerEnabled(plan.setEnabled);
        if (plan.clearQueue) await reader.clearBankQueue();
      } catch (e) {
        console.error('Updating the GCB notification listener failed', e);
      }
    } while (again);
  })();
  running = run;
  void run.finally(() => {
    running = null;
    // Asked for after the loop's last check but before this: run once more (QA).
    if (again) void applyBankAlertsState(db);
  });
  return run;
}

/** The user's switch. Turning it on doesn't grant access: Android's screen does that. */
export async function setBankAlertsSwitch(db: Db, on: boolean): Promise<void> {
  await setSetting(db, BANK_ALERTS_SETTING, on ? '1' : '0');
  await applyBankAlertsState(db);
}
