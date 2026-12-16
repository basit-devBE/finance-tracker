import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { useDb } from '@/db/DbProvider';
import { applyBankAlertsState, bankAlertsAvailable, bankAlertsSwitchOn, setBankAlertsSwitch } from '@/features/bankAlerts/listener';
import { GCB_NOTIFICATIONS } from '@/lib/flags';
import { smsTemplate } from '@/lib/smsTemplate';
import { colors, radius, space } from '@/theme/tokens';

import { SmsReader, type NativeBankAlert } from '../../../modules/sms-reader';

/**
 * DEVELOPMENT ONLY (GCB notifications, Phase 1): switch the listener on, grant access, and see
 * what it caught, anonymised on the phone. Answers the go/no-go question: does the GCB
 * notification arrive with its full text? Nothing here is saved to the database or logged.
 */
export default function GcbAlertsTestScreen() {
  // Test builds only: a release build can't open it, even by link (financetracker://…).
  if (!__DEV__) return <Redirect href="/settings" />;
  return <GcbAlertsTest />;
}

type State = {
  switchOn: boolean;
  componentOn: boolean;
  access: boolean;
  missed: number;
  lastSeenAt: number;
  connected: boolean;
  queue: NativeBankAlert[];
};

function GcbAlertsTest() {
  const db = useDb();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!SmsReader) return;
    try {
      const [switchOn, componentOn, access, status, queue] = await Promise.all([
        bankAlertsSwitchOn(db),
        SmsReader.isListenerEnabled(),
        SmsReader.hasNotificationAccess(),
        SmsReader.bankAlertStatus(),
        SmsReader.peekBankQueue(),
      ]);
      setState({ switchOn, componentOn, access, missed: status.missed, lastSeenAt: status.lastSeenAt, connected: status.connected, queue });
      setError(null);
    } catch (e) {
      console.error('GCB listener status failed', e);
      setError('Couldn’t read the listener’s state.');
    }
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  useEffect(() => {
    // Back from Android's settings, or a new GCB notification while this screen is open.
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    const arrived = SmsReader?.addListener('onBankAlertArrived', () => void refresh());
    return () => {
      app.remove();
      arrived?.remove();
    };
  }, [refresh]);

  if (!SmsReader || !bankAlertsAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title="GCB notifications (test)" />
        <View style={styles.content}>
          <AppText variant="body">
            {SmsReader ? `The feature flag is "${GCB_NOTIFICATIONS}".` : 'Needs the installed Android app build.'}
          </AppText>
        </View>
      </SafeAreaView>
    );
  }

  /** Run an action, then refresh; any failure is shown, never left unhandled. */
  const act = async (what: string, action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (e) {
      console.error(`${what} failed`, e);
      setError(`${what} failed. Try again.`);
    } finally {
      setBusy(false);
    }
  };
  const openScreen = (open: () => Promise<boolean>) =>
    act('Opening Android settings', async () => {
      if (!(await open())) setError('This phone has no such settings screen. Look for “Notification access” in Android settings.');
    });

  const toggle = (on: boolean) => act('Changing the switch', () => setBankAlertsSwitch(db, on));

  const withText = state?.queue.filter((a) => !a.redacted && a.text) ?? [];
  const redacted = state?.queue.filter((a) => a.redacted).length ?? 0;
  // Android's "hidden" text in another language, or GCB text cut short: no digits, few words.
  const looksHidden = withText.some((a) => !/\d/.test(a.text!) && a.text!.split(/\s+/).length < 8);
  // Go/no-go: a GCB payment notification arrived with its whole text (ends with the date part).
  const fullText = withText.some((a) => /Transaction ID/i.test(a.text!) && /Date:/i.test(a.text!));

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="GCB notifications (test)" />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="label" muted>
          Developer view of the listener. Names, numbers, amounts and IDs are replaced. The queue empties as soon as
          Pebble saves what’s in it to Review, so it’s usually empty. Users set this up in Settings (under Labs while the flag is “labs”).
        </AppText>

        <Card>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="body">Listen for GCB notifications</AppText>
              <AppText variant="caption">Feature flag: {GCB_NOTIFICATIONS}</AppText>
            </View>
            <Switch
              value={state?.switchOn ?? false}
              disabled={busy || !state}
              onValueChange={(on) => void toggle(on)}
              trackColor={{ true: colors.ink }}
              accessibilityLabel="Listen for GCB notifications"
            />
          </View>
        </Card>

        {state ? (
          <Card>
            <View style={styles.facts}>
              <Fact label="Listener switched on" value={state.componentOn ? 'Yes' : 'No'} />
              <Fact label="Notification access" value={state.access ? 'Granted' : 'Not granted'} />
              <Fact label="Connected to Android" value={state.connected ? 'Yes' : 'No'} />
              <Fact label="Queued" value={`${state.queue.length}${redacted ? ` (${redacted} hidden by Android)` : ''}`} />
              <Fact label="Missed (queue full)" value={String(state.missed)} />
              <Fact label="Last GCB notification" value={state.lastSeenAt ? new Date(state.lastSeenAt).toLocaleString() : 'None yet'} />
              <Fact
                label="Full text arrived"
                value={fullText ? 'Yes' : redacted ? 'No: Android hid it' : looksHidden ? 'Unclear: check the text below' : 'Not seen yet'}
              />
            </View>
          </Card>
        ) : null}

        {state?.switchOn && !state.componentOn ? (
          <View style={styles.group}>
            <AppText variant="label">The switch is on but the listener isn’t. Try again:</AppText>
            <Button label="Switch the listener on" onPress={() => void act('Switching the listener on', () => applyBankAlertsState(db))} />
          </View>
        ) : null}

        {state?.switchOn && !state.access ? (
          <View style={styles.group}>
            <AppText variant="label">
              Give Pebble notification access. If Android says it’s a restricted setting: open App info, tap ⋮ (top right),
              then “Allow restricted settings”, and try again.
            </AppText>
            <Button label="Open notification access" onPress={() => void openScreen(() => SmsReader!.openNotificationAccess())} />
            <Button label="Open App info" variant="soft" onPress={() => void openScreen(() => SmsReader!.openAppInfo())} />
          </View>
        ) : null}

        <Button label="Refresh" variant="soft" onPress={() => void refresh()} />
        {state?.queue.length ? (
          <Button
            label="Clear the queue"
            variant="ghost"
            onPress={() => void act('Clearing the queue', () => SmsReader!.clearBankQueue())}
          />
        ) : null}

        {error ? (
          <AppText variant="label" color={colors.dangerText}>
            {error}
          </AppText>
        ) : null}

        {state?.queue.map((a, i) => (
          <View key={i} style={styles.row}>
            <AppText variant="caption">
              {new Date(a.when).toLocaleString()} · {a.package}
              {a.title ? ` · ${smsTemplate(a.title)}` : ''}
            </AppText>
            <AppText variant="label">{a.redacted ? 'Hidden by Android (sensitive content)' : smsTemplate(a.text ?? '')}</AppText>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <AppText variant="label" muted style={styles.flex}>
        {label}
      </AppText>
      <AppText variant="label">{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  group: { gap: space[2] },
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 64, paddingHorizontal: space[5], paddingVertical: space[3] },
  facts: { padding: space[5], gap: space[2] },
  fact: { flexDirection: 'row', gap: space[3] },
  row: { gap: 2, padding: space[3], borderRadius: radius.md, backgroundColor: colors.canvas },
});
