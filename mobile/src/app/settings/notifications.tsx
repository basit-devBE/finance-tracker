import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { ListRow } from '@/components/ListRow';
import { useDb } from '@/db/DbProvider';
import { getNotificationPrefs } from '@/db/notifications';
import { setSetting } from '@/db/settings';
import {
  devShowSample,
  notificationPermission,
  notificationsAvailable,
  refreshNotifications,
  requestNotificationPermission,
} from '@/features/notifications/notifications';
import { DAILY_HOURS, DEFAULT_PREFS, type NotificationPrefs } from '@/lib/notificationPlan';
import { colors, palette, space } from '@/theme/tokens';

type Permission = 'granted' | 'denied' | 'blocked';

const KEYS: Record<Exclude<keyof NotificationPrefs, 'dailyHour'>, string> = {
  daily: 'notif_daily',
  review: 'notif_review',
  weekly: 'notif_weekly',
  month: 'notif_month',
};

/** 20 → "8 pm". */
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

export default function NotificationsScreen() {
  const db = useDb();
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [permission, setPermission] = useState<Permission | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Re-read on focus: the user may have just allowed notifications in Android's settings.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      Promise.all([getNotificationPrefs(db), notificationPermission()])
        .then(([p, perm]) => {
          if (!alive) return;
          setPrefs(p);
          setPermission(perm);
        })
        .catch((e) => console.error('Notification settings failed to load', e));
      return () => {
        alive = false;
      };
    }, [db]),
  );

  const save = async (key: string, value: string, next: NotificationPrefs) => {
    const before = prefs;
    setPrefs(next);
    setError(null);
    try {
      await setSetting(db, key, value);
      await refreshNotifications(db);
    } catch (e) {
      console.error('Notification setting failed', e);
      setPrefs(before);
      setError('Couldn’t save. Please try again.');
    }
  };

  const allow = async () => {
    setError(null);
    try {
      if (permission === 'blocked') {
        await Linking.openSettings();
        return;
      }
      const res = await requestNotificationPermission();
      setPermission(res);
      if (res === 'granted') await refreshNotifications(db);
    } catch (e) {
      console.error('Notification permission failed', e);
      setError('Couldn’t ask for permission. Please try again.');
    }
  };

  const off = permission !== 'granted';

  const toggle = (k: keyof typeof KEYS, title: string, subtitle: string) => (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <AppText variant="body">{title}</AppText>
        <AppText variant="caption">{subtitle}</AppText>
      </View>
      <Switch
        value={prefs[k]}
        disabled={off}
        accessibilityLabel={title}
        accessibilityHint={subtitle}
        trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
        thumbColor={colors.card}
        onValueChange={(on) => save(KEYS[k], on ? '1' : '0', { ...prefs, [k]: on })}
      />
    </View>
  );

  if (!notificationsAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title="Notifications" />
        <View style={styles.content}>
          <AppText muted>Reminders work on Android phones only.</AppText>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Notifications" />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText muted>
          Gentle reminders from Pebble. They’re made on your phone, and nothing is sent anywhere. Summaries with
          amounts never show on the lock screen. Times are approximate: Android may hold a reminder back a few
          minutes to save battery.
        </AppText>

        {permission && off ? (
          <Card>
            <View style={styles.notice}>
              <AppText variant="body">Notifications are off</AppText>
              <AppText variant="caption">
                {permission === 'blocked'
                  ? 'Android won’t ask again. Turn on notifications for this app in its settings.'
                  : 'Allow notifications so Pebble can remind you.'}
              </AppText>
              <Button
                label={permission === 'blocked' ? 'Open app settings' : 'Allow notifications'}
                onPress={allow}
              />
            </View>
          </Card>
        ) : null}

        <View style={[styles.group, off && styles.dim]}>
          <AppText variant="label" muted accessibilityRole="header" style={styles.groupLabel}>
            Reminders
          </AppText>
          <Card>
            {toggle('daily', 'Cash check-in', 'An evening nudge to add cash spending. Skipped if you’ve already added spending for today.')}
            {prefs.daily && !off ? (
              <View style={styles.hours}>
                {DAILY_HOURS.map((h) => (
                  <Chip
                    key={h}
                    label={hourLabel(h)}
                    selected={prefs.dailyHour === h}
                    onPress={() => void save('notif_daily_hour', String(h), { ...prefs, dailyHour: h })}
                    accessibilityLabel={`Remind me at ${hourLabel(h)}`}
                  />
                ))}
              </View>
            ) : null}
            <Divider />
            {toggle('review', 'Messages to review', 'Around 6 pm, if payment messages are waiting for you.')}
          </Card>
        </View>

        <View style={[styles.group, off && styles.dim]}>
          <AppText variant="label" muted accessibilityRole="header" style={styles.groupLabel}>
            Summaries
          </AppText>
          <Card>
            {toggle('weekly', 'Your week', 'Sunday evening: a look at your week.')}
            <Divider />
            {toggle('month', 'New month', 'The morning your budget month starts.')}
          </Card>
        </View>

        {error ? (
          <AppText variant="label" color={colors.dangerText} accessibilityLiveRegion="polite">
            {error}
          </AppText>
        ) : null}

        <AppText variant="caption">
          You can also mute a kind of reminder in Android’s settings. Payment alerts and budget warnings are coming in
          the next updates.
        </AppText>

        {__DEV__ ? (
          <Card>
            <ListRow title="Show a sample in 5 seconds" subtitle="Test builds only" onPress={() => void devShowSample()} />
          </Card>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[6] },
  group: { gap: space[2] },
  groupLabel: { marginLeft: space[1] },
  dim: { opacity: 0.5 },
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 64, paddingHorizontal: space[5], paddingVertical: space[3] },
  hours: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], paddingHorizontal: space[5], paddingBottom: space[4] },
  notice: { padding: space[5], gap: space[3] },
});
