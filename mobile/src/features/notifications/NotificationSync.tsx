import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useDb } from '@/db/DbProvider';
import type { Db } from '@/db/db';
import { isOnboardingDone } from '@/db/onboarding';
import { getSetting, setSetting } from '@/db/settings';

import { notificationsAvailable, refreshNotifications, requestNotificationPermission } from './notifications';

// Reminders are about coming back to the app, so while it's open they stay silent.
if (notificationsAvailable) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/** Paths a notification may open. Anything else is ignored. */
const ALLOWED = new Set(['/add', '/review', '/insights', '/budgets', '/budget/new']);

let asking: Promise<void> | null = null;

/**
 * Ask for notification permission once, after onboarding (reminders are on by default).
 * Turning them back on later happens in Settings → Notifications.
 */
export function askForNotificationsOnce(db: Db): Promise<void> {
  if (!notificationsAvailable) return Promise.resolve();
  // One at a time: two quick focus events must not prompt twice.
  asking ??= (async () => {
    if ((await getSetting(db, 'notif_asked')) === '1') return;
    if (!(await isOnboardingDone(db))) return;
    await setSetting(db, 'notif_asked', '1');
    await requestNotificationPermission();
    await refreshNotifications(db);
  })().finally(() => {
    asking = null;
  });
  return asking;
}

/**
 * Keeps the scheduled reminders in step with the data, and opens the right screen when one
 * is tapped. Renders nothing.
 */
export function NotificationSync() {
  const db = useDb();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!notificationsAvailable) return;
    void refreshNotifications(db);
    // Going to the background is the best moment: the plan then has the latest figures.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' || s === 'background') void refreshNotifications(db);
    });
    return () => sub.remove();
  }, [db]);

  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = response.notification.request.identifier + ':' + response.notification.date;
    if (handled.current === id) return;
    handled.current = id;
    const url = response.notification.request.content.data?.url;
    if (typeof url === 'string' && ALLOWED.has(url)) {
      // Let the navigator mount first on a cold start. navigate, not push: tapping the cash
      // check-in while already on Add mustn't stack a second Add screen.
      setTimeout(() => router.navigate(url as Href), 0);
    }
    // Clear it, or the next tap on a reused id (daily-0 is every evening's) would be ignored.
    Notifications.clearLastNotificationResponse();
  }, [response]);

  return null;
}
