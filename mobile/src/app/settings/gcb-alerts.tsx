import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Pebble } from '@/components/Pebble';
import { listAccounts } from '@/db/accounts';
import { useDb } from '@/db/DbProvider';
import { getSetting, setSetting } from '@/db/settings';
import { applyBankAlertsState, bankAlertsAvailable, bankAlertsSwitchOn, setBankAlertsSwitch } from '@/features/bankAlerts/listener';
import { syncBankAlerts } from '@/features/bankAlerts/sync';
import { BANK_ALERTS_HIDDEN_SETTING, BANK_ALERTS_SETTING, setupStep, type SetupStep } from '@/lib/bankAlerts';
import { fullDateTime } from '@/lib/dates';
import { GCB_NOTIFICATIONS } from '@/lib/flags';
import { colors, palette, radius, space } from '@/theme/tokens';

import { SmsReader } from '../../../modules/sms-reader';

type State = {
  step: SetupStep;
  /** Android's grant, which it keeps even after Pebble hides its listener. */
  access: boolean;
  missed: number;
  hidden: number;
  lastSeenAt: number;
  hasGcbAccount: boolean;
};

/** Before Android's own (scarier) warning. Plan §7. */
const ACCESS_NOTE =
  'Android will warn that Pebble can read all your notifications. Pebble keeps only the GCB app’s and ignores every other one on the spot. Nothing leaves your phone.';
const OPEN_FAILED = 'Couldn’t open it. In Android settings, search for “Notification access” and turn on Pebble.';

/**
 * Settings → GCB app notifications (Labs while the flag is `labs`). Setup is three steps the
 * user can follow alone: our switch, Android's notification access (with the "restricted
 * setting" detour for apps installed from a browser), and Android connecting the listener.
 */
export default function GcbAlertsScreen() {
  const db = useDb();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Sent to Android's access screen once already (or asked): show the restricted-setting steps.
  const [showRestricted, setShowRestricted] = useState(false);
  // Only the newest load may set the state (an older, slower one would show a stale step).
  const loads = useRef(0);

  const load = useCallback(async () => {
    if (!SmsReader || !bankAlertsAvailable) return;
    const seq = ++loads.current;
    const [switchOn, componentOn, access, status, hidden, accounts] = await Promise.all([
      bankAlertsSwitchOn(db),
      SmsReader.isListenerEnabled(),
      SmsReader.hasNotificationAccess(),
      SmsReader.bankAlertStatus(),
      getSetting(db, BANK_ALERTS_HIDDEN_SETTING),
      listAccounts(db),
    ]);
    if (seq !== loads.current) return;
    setState({
      step: setupStep({ switchOn, componentOn, access, connected: status.connected }),
      access,
      missed: status.missed,
      hidden: Number(hidden) || 0,
      lastSeenAt: status.lastSeenAt,
      // As routing finds them: a bank account with GCB as its bank.
      hasGcbAccount: accounts.some((a) => a.kind === 'bank' && a.provider === 'gcb' && a.archived_at == null),
    });
  }, [db]);

  const refresh = useCallback(() => {
    load().catch((e) => {
      console.error('GCB notification settings failed to load', e);
      setNotice('Couldn’t check the setup. Please try again.');
    });
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  useEffect(() => {
    // Back from Android's settings (access granted?), or a GCB notification arrived.
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number) => timers.push(setTimeout(refresh, ms));
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') later(300); // after BankAlertsSync has applied the switch
    });
    const arrived = SmsReader?.addListener('onBankAlertArrived', () => later(500));
    return () => {
      timers.forEach(clearTimeout);
      app.remove();
      arrived?.remove();
    };
  }, [refresh]);

  // Android connects the listener on its own time and tells nobody: check every 2 s for 30 s (QA).
  const step = state?.step ?? 'off';
  useEffect(() => {
    if (step !== 'connecting') return;
    let n = 0;
    const timer = setInterval(() => {
      if (++n > 15) clearInterval(timer);
      else refresh();
    }, 2000);
    return () => clearInterval(timer);
  }, [step, refresh]);

  if (!SmsReader || !bankAlertsAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title="GCB app notifications" />
        <View style={styles.unavailable}>
          <Pebble mood="okay" size={72} />
          <AppText muted style={styles.center}>
            Reading GCB notifications needs the installed Android app.
          </AppText>
        </View>
      </SafeAreaView>
    );
  }
  const reader = SmsReader;

  /** Run an action; any failure is shown, never left unhandled. */
  const act = async (what: string, action: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      console.error(`${what} failed`, e);
      setNotice(`${what} didn’t work. Please try again.`);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const openAccess = () =>
    act('Opening Android settings', async () => {
      setShowRestricted(true);
      if (!(await reader.openNotificationAccess())) setNotice(OPEN_FAILED);
    });
  const openAppInfo = () =>
    act('Opening App info', async () => {
      if (!(await reader.openAppInfo())) setNotice('Couldn’t open it. Find Pebble under Settings → Apps.');
    });

  const turnOn = () =>
    Alert.alert(
      'Read GCB app notifications?',
      state?.access
        ? 'Pebble still has the notification access you gave it before, so it starts reading GCB notifications right away. It keeps only the GCB app’s, and nothing leaves your phone.'
        : ACCESS_NOTE,
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Continue',
          onPress: () =>
            void act('Turning it on', async () => {
              await setSetting(db, BANK_ALERTS_HIDDEN_SETTING, '0'); // counts start again
              await setBankAlertsSwitch(db, true); // the listener first, so Android lists Pebble
              if (!(await reader.hasNotificationAccess())) {
                setShowRestricted(true);
                if (!(await reader.openNotificationAccess())) setNotice(OPEN_FAILED);
              } else {
                await syncBankAlerts(db);
              }
            }),
        },
      ],
    );

  /**
   * Take back Android's access. Pebble is in Android's list only while its listener is switched
   * on, so it's switched on for the visit (the switch itself is already off) and hidden again
   * when you come back (BankAlertsSync), which also empties anything queued meanwhile.
   */
  const removeAccess = async () => {
    await setSetting(db, BANK_ALERTS_SETTING, '0');
    if (!(await reader.isListenerEnabled())) await reader.setListenerEnabled(true);
    if (!(await reader.openNotificationAccess())) {
      await applyBankAlertsState(db);
      setNotice('Couldn’t open it. In Android settings, find “Notification access” and turn off Pebble.');
    }
  };

  // Android keeps the access grant after Pebble hides its listener, and Pebble can't be found in
  // that list once hidden. So turning off offers Android's screen first (plan §3.1).
  const turnOff = () => {
    const turnOffOnly = { text: 'Turn off', onPress: () => void act('Turning it off', () => setBankAlertsSwitch(db, false)) };
    if (!state?.access) {
      Alert.alert('Stop reading GCB notifications?', 'Entries already added stay.', [{ text: 'Cancel', style: 'cancel' }, turnOffOnly]);
      return;
    }
    Alert.alert(
      'Stop reading GCB notifications?',
      'Entries already added stay. “Turn off” alone keeps the access Android gave Pebble. To take it back too, choose “Remove access” and turn Pebble off on Android’s screen.',
      [{ text: 'Cancel', style: 'cancel' }, turnOffOnly, { text: 'Remove access', onPress: () => void act('Turning it off', removeAccess) }],
    );
  };

  const on = step !== 'off';

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="GCB app notifications" />
      <ScrollView contentContainerStyle={styles.content}>
        {GCB_NOTIFICATIONS === 'labs' ? (
          <View style={styles.labs}>
            <AppText variant="label">
              Experimental. GCB doesn’t text you when you send money from its app, so Pebble can read the app’s notification
              instead. Check what it adds in Review.
            </AppText>
          </View>
        ) : null}

        <Card>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Read GCB app notifications</AppText>
              <AppText variant="caption">
                Transfers you make in the GCB app go to Review, like MoMo texts. Only the GCB app’s notifications are read;
                every other app’s are ignored on the spot, and nothing leaves your phone.
              </AppText>
            </View>
            <Switch
              value={on}
              disabled={busy || !state}
              onValueChange={(v) => (v ? turnOn() : turnOff())}
              accessibilityLabel="Read GCB app notifications"
              trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
              thumbColor={colors.card}
            />
          </View>
        </Card>

        {notice ? (
          <AppText variant="label" muted style={styles.center} accessibilityLiveRegion="polite">
            {notice}
          </AppText>
        ) : null}

        {state && step === 'off' && state.access ? (
          <View style={styles.help}>
            <AppText variant="label">
              Android still lets Pebble read notifications (from when this was on). Pebble isn’t reading any, but you can take
              that access back.
            </AppText>
            <Button label="Remove access" variant="soft" size="sm" style={styles.start} disabled={busy} onPress={() => void act('Opening Android settings', removeAccess)} />
          </View>
        ) : null}

        {step === 'listener' ? (
          <View style={styles.help}>
            <AppText variant="label">Pebble couldn’t switch its listener on. Try again:</AppText>
            <Button label="Try again" size="sm" style={styles.start} disabled={busy} onPress={() =>
                void act('Switching it on', async () => {
                  await applyBankAlertsState(db);
                  if (!(await reader.isListenerEnabled())) setNotice('It still didn’t switch on. Turn the switch off, then on again.');
                })
              }
            />
          </View>
        ) : null}

        {step === 'access' ? (
          <View style={styles.help}>
            <AppText variant="bodyStrong">One more step: notification access</AppText>
            <AppText variant="label">{ACCESS_NOTE}</AppText>
            <AppText variant="label">
              On Android’s screen, turn on “Allow notification access” (or Pebble, if you see a list of apps), then come back
              here.
            </AppText>
            <Button label="Open notification access" size="sm" style={styles.start} disabled={busy} onPress={() => void openAccess()} />
            {showRestricted ? (
              <>
                <AppText variant="label" style={styles.gap}>
                  Is the switch greyed out, or does Android say “Restricted setting”? Android does this for apps installed
                  from a browser. To allow it:
                </AppText>
                <AppText variant="label">1. On Android’s screen, tap the greyed-out switch once. When it says “Restricted setting”, tap OK.</AppText>
                <AppText variant="label">2. Open App info for Pebble (button below).</AppText>
                <AppText variant="label">3. Tap ⋮ (top right), then “Allow restricted settings”, and confirm if Android asks.</AppText>
                <AppText variant="label">4. Come back here and tap “Open notification access” again.</AppText>
                <Button label="Open App info" variant="soft" size="sm" style={styles.start} disabled={busy} onPress={() => void openAppInfo()} />
              </>
            ) : (
              <Button label="Switch greyed out?" variant="ghost" size="sm" style={styles.start} onPress={() => setShowRestricted(true)} />
            )}
          </View>
        ) : null}

        {step === 'connecting' ? (
          <View style={styles.help}>
            <AppText variant="label">
              Access is on. Android is connecting Pebble; this usually takes a moment. If it stays like this, check that
              battery saving isn’t stopping Pebble (App info → Battery → Unrestricted), then turn the switch off and on again.
            </AppText>
          </View>
        ) : null}

        {state && (step === 'listening' || step === 'connecting') ? (
          <>
            {!state.hasGcbAccount ? (
              <View style={styles.help}>
                <AppText variant="label">
                  These transfers need a GCB account: add one (type Bank, bank GCB), or set GCB as the bank of the account you
                  already have.
                </AppText>
                <Button
                  label="Add an account"
                  variant="soft"
                  size="sm"
                  style={styles.start}
                  onPress={() => router.push({ pathname: '/account/[id]', params: { id: 'new' } })}
                />
              </View>
            ) : null}
            <Card>
              <View style={styles.facts}>
                <Fact label="Status" value={step === 'listening' ? 'Listening' : 'Connecting…'} />
                <Fact label="Last GCB notification" value={state.lastSeenAt ? fullDateTime(state.lastSeenAt) : 'None yet'} />
                {state.missed ? <Fact label="Missed" value={`${state.missed} (too many waiting while Pebble was closed)`} /> : null}
                {state.hidden ? <Fact label="Hidden by Android" value={`${state.hidden} (couldn’t be read)`} /> : null}
              </View>
            </Card>
            <AppText variant="caption">
              Pebble reads GCB notifications as they arrive. One you swipe away while Pebble isn’t listening (switched off, or
              stopped by the phone to save battery) can’t be read later, so check “Last GCB notification” if one seems missing.
              Android hides some notifications it thinks are sensitive, like codes; those can’t be read either.
            </AppText>
          </>
        ) : null}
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
      <AppText variant="label" style={styles.value}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  unavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[3], padding: space[8] },
  center: { textAlign: 'center' },
  flex: { flex: 1 },
  value: { flexShrink: 1, textAlign: 'right' },
  start: { alignSelf: 'flex-start' },
  gap: { marginTop: space[2] },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 64, paddingHorizontal: space[5], paddingVertical: space[3] },
  labs: { padding: space[4], borderRadius: radius.md, backgroundColor: palette.honey.tint },
  help: { gap: space[2], padding: space[4], borderRadius: radius.md, backgroundColor: colors.canvas },
  facts: { padding: space[5], gap: space[2] },
  fact: { flexDirection: 'row', gap: space[3] },
});
