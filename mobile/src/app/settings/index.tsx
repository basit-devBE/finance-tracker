import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Card, Divider } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { ListRow } from '@/components/ListRow';
import { listAccounts } from '@/db/accounts';
import { allBalances } from '@/db/balances';
import type { Db } from '@/db/db';
import { useDb } from '@/db/DbProvider';
import { resetDatabase } from '@/db/migrate';
import { getMonthStartDay, getSetting, setSetting } from '@/db/settings';
import { bankAlertsAvailable, bankAlertsSwitchOn } from '@/features/bankAlerts/listener';
import { canLock, unlockWithDevice } from '@/features/lock/AppLock';
import type { Account } from '@/db/types';
import { setupLabel, setupStep } from '@/lib/bankAlerts';
import { GCB_NOTIFICATIONS } from '@/lib/flags';
import { formatCedis } from '@/lib/money';
import { ordinal } from '@/lib/period';
import { colors, palette, space } from '@/theme/tokens';

import { SmsReader } from '../../../modules/sms-reader';

/** "On" / "Off" / "Finish setup" for the GCB row; null when it isn't offered. */
async function gcbRowValue(db: Db): Promise<string | null> {
  if (!bankAlertsAvailable || !SmsReader) return null;
  const [switchOn, componentOn, access, status] = await Promise.all([
    bankAlertsSwitchOn(db),
    SmsReader.isListenerEnabled(),
    SmsReader.hasNotificationAccess(),
    SmsReader.bankAlertStatus(),
  ]);
  return setupLabel(setupStep({ switchOn, componentOn, access, connected: status.connected }));
}

export default function SettingsScreen() {
  const db = useDb();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [balances, setBalances] = useState<Map<number, number>>(new Map());
  const [startDay, setStartDay] = useState(1);
  const [lockOn, setLockOn] = useState(false);
  const [lockNote, setLockNote] = useState<string | null>(null);
  const [gcbValue, setGcbValue] = useState<string | null>(null);

  // Reload whenever the screen comes back into view (after editing an account, etc.).
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      Promise.all([listAccounts(db), allBalances(db), getMonthStartDay(db), getSetting(db, 'app_lock')])
        .then(([a, b, d, lock]) => {
          if (!alive) return;
          setAccounts(a);
          setBalances(b);
          setStartDay(d);
          setLockOn(lock === '1');
        })
        .catch((e) => console.error('Settings failed to load', e));
      gcbRowValue(db)
        .then((v) => {
          if (alive) setGcbValue(v);
        })
        .catch((e) => console.error('GCB notification status failed', e));
      return () => {
        alive = false;
      };
    }, [db]),
  );

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Settings" />
      <ScrollView contentContainerStyle={styles.content}>
        <Group label="Accounts">
          {accounts.map((a, i) => (
            <View key={a.id}>
              {i > 0 ? <Divider /> : null}
              <ListRow
                title={a.name}
                subtitle={
                  a.sim_slot != null
                    ? `SIM ${a.sim_slot + 1}`
                    : a.kind === 'momo' && a.provider && accounts.filter((b) => b.kind === 'momo' && b.provider === a.provider).length > 1
                      ? 'Pick a SIM so messages go to the right wallet'
                      : undefined
                }
                left={<AccountIcon initial={a.initial} color={a.color} size={32} />}
                value={formatCedis(balances.get(a.id) ?? 0)}
                onPress={() => router.push({ pathname: '/account/[id]', params: { id: String(a.id) } })}
              />
            </View>
          ))}
          {accounts.length > 0 ? <Divider /> : null}
          <ListRow
            title="Add account"
            left={
              <View style={styles.plus}>
                <Icon name="plus" size={18} />
              </View>
            }
            onPress={() => router.push({ pathname: '/account/[id]', params: { id: 'new' } })}
          />
        </Group>

        <Group label="Safety">
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="body">Lock with fingerprint</AppText>
              <AppText variant="caption">
                {lockNote ?? 'Asks for your fingerprint (or phone PIN) when the app opens, and after a minute away.'}
              </AppText>
            </View>
            <Switch
              value={lockOn}
              accessibilityLabel="Lock with fingerprint"
              trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
              thumbColor={colors.card}
              onValueChange={async (on) => {
                setLockNote(null);
                try {
                  if (on) {
                    if (!(await canLock())) {
                      setLockNote('Set up a fingerprint or screen lock in your phone’s Settings first.');
                      return;
                    }
                    // Prove it works before relying on it, so the owner can't lock themselves out.
                    if (!(await unlockWithDevice('Confirm it’s you to turn on the lock'))) return;
                  }
                  await setSetting(db, 'app_lock', on ? '1' : '0');
                  setLockOn(on);
                } catch (e) {
                  console.error('Lock setting failed', e);
                  setLockNote('Couldn’t change the lock. Please try again.');
                }
              }}
            />
          </View>
          <Divider />
          <ListRow
            title="Backup & export"
            subtitle="Save a backup file, restore, or export to a spreadsheet"
            onPress={() => router.push('/settings/backup')}
          />
        </Group>

        <Group label="Payments">
          <ListRow
            title="Read payment SMS"
            subtitle="MTN MoMo and Telecel Cash"
            onPress={() => router.push('/settings/sms')}
          />
          {bankAlertsAvailable && GCB_NOTIFICATIONS === 'on' ? (
            <>
              <Divider />
              <ListRow
                title="Read GCB app notifications"
                subtitle="Transfers made in the GCB app"
                value={gcbValue ?? undefined}
                onPress={() => router.push('/settings/gcb-alerts')}
              />
            </>
          ) : null}
        </Group>

        <Group label="Reminders">
          <ListRow
            title="Notifications"
            subtitle="Cash check-ins, messages to review, weekly and monthly summaries"
            onPress={() => router.push('/settings/notifications')}
          />
        </Group>

        <Group label="Budget">
          <ListRow title="Month starts on" value={ordinal(startDay)} onPress={() => router.push('/settings/start-day')} />
        </Group>

        {__DEV__ ? (
          <Group label="Developer (test builds only)">
            {bankAlertsAvailable ? (
              <ListRow
                title="GCB notifications (test)"
                subtitle="Phase 1: listener, access and what it caught"
                onPress={() => router.push('/settings/gcb-alerts-test')}
              />
            ) : null}
            <ListRow
              title="Reset app data"
              subtitle="Deletes everything and starts again from onboarding"
              onPress={() =>
                Alert.alert('Reset app data?', 'All accounts and settings on this phone will be deleted.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Reset',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        await resetDatabase(db);
                        // Go back to the tabs and let them redirect (they re-check onboarding on
                        // focus). Welcome then replaces the tabs, so it's the only screen left and
                        // the Android back gesture can't reveal the old Home.
                        if (router.canDismiss()) router.dismissAll();
                        else router.replace('/onboarding/welcome');
                      } catch (e) {
                        console.error('Reset failed', e);
                      }
                    },
                  },
                ])
              }
            />
          </Group>
        ) : null}

        {bankAlertsAvailable && GCB_NOTIFICATIONS === 'labs' ? (
          <Group label="Labs (experimental)">
            <ListRow
              title="GCB app notifications"
              subtitle="Read transfers made in the GCB app, which sends no SMS for them"
              value={gcbValue ?? undefined}
              onPress={() => router.push('/settings/gcb-alerts')}
            />
          </Group>
        ) : null}

        <Group label="Coming in later updates">
          <ListRow title="Automatic backup to Google Drive" />
        </Group>
      </ScrollView>
    </SafeAreaView>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <AppText variant="label" muted accessibilityRole="header" style={styles.groupLabel}>
        {label}
      </AppText>
      <Card>{children}</Card>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[6] },
  group: { gap: space[2] },
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 64, paddingHorizontal: space[5], paddingVertical: space[3] },
  groupLabel: { marginLeft: space[1] },
  plus: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
});
