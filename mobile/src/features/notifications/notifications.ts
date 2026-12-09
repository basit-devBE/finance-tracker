import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform } from 'react-native';

import type { Db } from '@/db/db';
import { notificationInputs } from '@/db/notifications';
import { isOnboardingDone } from '@/db/onboarding';
import { planNotifications, type Channel } from '@/lib/notificationPlan';

/**
 * Reminders live entirely on the phone: they're scheduled locally, with no push server and
 * nothing sent anywhere. Android only, like SMS reading.
 */
export const notificationsAvailable = Platform.OS === 'android';

/**
 * Summaries quote amounts, so they're SECRET: Android leaves them off the lock screen entirely,
 * whatever the phone's lock-screen setting. Reminders carry no amounts or names (PRIVATE).
 * A channel can't be changed once created: a new visibility needs a new channel id.
 */
const CHANNELS: Record<Channel, { name: string; description: string; lockscreen: AndroidNotificationVisibility }> = {
  reminders: {
    name: 'Reminders',
    description: 'Cash spending check-ins and payment messages waiting for review',
    lockscreen: AndroidNotificationVisibility.PRIVATE,
  },
  summaries: {
    name: 'Summaries',
    description: 'Your week so far, and the start of each budget month',
    lockscreen: AndroidNotificationVisibility.SECRET,
  },
};

let channelsReady: Promise<void> | null = null;

/** Create the channels (Android 13+ won't show the permission prompt until one exists). */
export function ensureChannels(): Promise<void> {
  if (!notificationsAvailable) return Promise.resolve();
  channelsReady ??= (async () => {
    for (const [id, c] of Object.entries(CHANNELS)) {
      await Notifications.setNotificationChannelAsync(id, {
        name: c.name,
        description: c.description,
        importance: AndroidImportance.DEFAULT,
        lockscreenVisibility: c.lockscreen,
      });
    }
  })().catch((e) => {
    channelsReady = null;
    throw e;
  });
  return channelsReady;
}

export async function notificationPermission(): Promise<'granted' | 'denied' | 'blocked'> {
  if (!notificationsAvailable) return 'denied';
  const p = await Notifications.getPermissionsAsync();
  if (p.granted) return 'granted';
  return p.canAskAgain ? 'denied' : 'blocked';
}

/** Ask for permission (shows Android's prompt when it still can). */
export async function requestNotificationPermission(): Promise<'granted' | 'denied' | 'blocked'> {
  if (!notificationsAvailable) return 'denied';
  await ensureChannels();
  const p = await Notifications.requestPermissionsAsync();
  if (p.granted) return 'granted';
  return p.canAskAgain ? 'denied' : 'blocked';
}

let running: Promise<void> | null = null;
let again = false;

/**
 * Rebuild every scheduled reminder from the current data. Cheap, so it runs on app start,
 * when the app comes back or goes to the background, and after each SMS sync. Overlapping
 * calls collapse into one more run, like syncSms.
 */
export function refreshNotifications(db: Db): Promise<void> {
  if (!notificationsAvailable) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  const run = (async () => {
    await null;
    try {
      // Nothing until onboarding is done (Android 12 and older grant permission at install).
      if ((await notificationPermission()) !== 'granted' || !(await isOnboardingDone(db))) {
        await Notifications.cancelAllScheduledNotificationsAsync();
        return;
      }
      await ensureChannels();
      const plan = planNotifications(await notificationInputs(db));
      await Notifications.cancelAllScheduledNotificationsAsync();
      for (const n of plan) {
        await Notifications.scheduleNotificationAsync({
          identifier: n.id,
          content: { title: n.title, body: n.body, data: { url: n.url } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: n.at, channelId: n.channel },
        });
      }
      if (__DEV__) console.log(`[notifications] scheduled ${plan.length}`, plan.map((n) => `${n.id} ${n.at.toISOString()}`));
    } catch (e) {
      console.error('Scheduling reminders failed', e);
    }
  })();
  running = run;
  void run.finally(() => {
    running = null;
    if (again) {
      again = false;
      void refreshNotifications(db);
    }
  });
  return run;
}

/** DEVELOPMENT ONLY: show one reminder now, to check how it looks. */
export async function devShowSample(): Promise<void> {
  await ensureChannels();
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Pebble', body: 'Spent any cash today? Add it while you remember.', data: { url: '/add' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: 'reminders' },
  });
}
