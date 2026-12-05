import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { ListRow } from '@/components/ListRow';
import { Pebble } from '@/components/Pebble';
import { listAccounts } from '@/db/accounts';
import { useDb } from '@/db/DbProvider';
import { getSetting, setSetting } from '@/db/settings';
import { smsStats, type SmsStats } from '@/db/sms';
import type { Account } from '@/db/types';
import { devLookBack, disableSms, enableSms, requestSmsPermission, smsAvailable, smsPermissionGranted, syncSms } from '@/features/sms/sync';
import { fullDateTime } from '@/lib/dates';
import { normalizeSender, providerForSender } from '@/lib/smsSenders';
import { colors, palette, radius, space } from '@/theme/tokens';

import { SmsReader, type NativeSim } from '../../../modules/sms-reader';

type State = {
  autoAdd: boolean;
  enabled: boolean;
  granted: boolean;
  lastScan: number | null;
  stats: SmsStats;
  sims: NativeSim[];
  wallets: Account[];
};

/** Settings → Read payment SMS (Phase 7: capture only; turning messages into entries comes next). */
export default function SmsSettingsScreen() {
  const db = useDb();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [senders, setSenders] = useState<{ address: string; count: number }[] | null>(null);

  const load = useCallback(async () => {
    const [autoAdd, enabled, granted, lastScan, stats, sims, accounts] = await Promise.all([
      getSetting(db, 'sms_auto_add'),
      getSetting(db, 'sms_enabled'),
      smsPermissionGranted(),
      getSetting(db, 'sms_last_scan_at'),
      smsStats(db),
      SmsReader && smsAvailable ? SmsReader.getSims().catch(() => []) : Promise.resolve([]),
      listAccounts(db),
    ]);
    if (__DEV__) {
      console.log(`[sms] settings: enabled=${enabled === '1'} granted=${granted} captured=${stats.total}`, {
        sims: sims.map((x) => `SIM ${x.slot + 1}: ${x.carrier || x.displayName}`),
        bySim: stats.bySim,
      });
    }
    setState({
      autoAdd: autoAdd === '1',
      enabled: enabled === '1',
      granted,
      lastScan: lastScan ? Number(lastScan) : null,
      stats,
      sims: [...sims].sort((a, b) => a.slot - b.slot),
      wallets: accounts.filter((a) => a.kind === 'momo'),
    });
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      load().catch((e) => console.error('SMS settings failed to load', e));
    }, [load]),
  );

  const turnOn = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await requestSmsPermission();
      if (result !== 'granted') {
        // Android 13+ may refuse sideloaded apps without showing a dialog at all, so offer the
        // App info route whenever it's refused there, not only for "don't ask again".
        setBlocked(result === 'blocked' || (Platform.OS === 'android' && Number(Platform.Version) >= 33));
        setNotice(
          result === 'blocked'
            ? 'Android is blocking the permission. Open App info, allow SMS, then come back.'
            : 'SMS reading stays off. You can turn it on any time.',
        );
        return;
      }
      await enableSms(db);
      const added = await syncSms(db);
      setNotice(added ? `Found ${added} payment message${added === 1 ? '' : 's'}.` : 'All set. New payment messages will be picked up.');
    } finally {
      setBusy(false);
      await load();
    }
  };

  const checkNow = async () => {
    setBusy(true);
    try {
      const added = await syncSms(db);
      setNotice(added ? `Found ${added} new message${added === 1 ? '' : 's'}.` : 'No new payment messages.');
    } finally {
      setBusy(false);
      await load();
    }
  };

  if (!smsAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title="Read payment SMS" />
        <View style={styles.unavailable}>
          <Pebble mood="okay" size={72} />
          <AppText variant="heading" style={styles.center}>
            Needs the full app
          </AppText>
          <AppText muted style={styles.center}>
            Reading MoMo messages uses a part of Android that Expo Go can’t reach. It works in the installed Finance
            Tracker app.
          </AppText>
        </View>
      </SafeAreaView>
    );
  }

  const on = !!state?.enabled && !!state?.granted;

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Read payment SMS" />
      <ScrollView contentContainerStyle={styles.content}>
        <Card>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Read MTN MoMo and Telecel Cash messages</AppText>
              <AppText variant="caption">
                Only messages from these senders are read. Everything else on your phone is never touched, and nothing
                leaves your phone.
              </AppText>
            </View>
            <Switch
              value={on}
              disabled={busy || !state}
              onValueChange={(v) => (v ? void turnOn() : void disableSms(db).then(load))}
              accessibilityLabel="Read payment SMS"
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
        {blocked ? (
          <View style={styles.help}>
            <AppText variant="label">
              If Android says “Restricted setting”: open App info, tap ⋮ (top right), choose “Allow restricted settings”,
              then turn on SMS under Permissions. Android does this for apps installed outside the Play Store.
            </AppText>
            <Button label="Open App info" variant="soft" size="sm" style={styles.start} onPress={() => void Linking.openSettings()} />
          </View>
        ) : null}

        {state && on ? (
          <>
            <Card>
              <View style={styles.switchRow}>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">Add payments automatically</AppText>
                  <AppText variant="caption">
                    New payments whose wallet and category are clear are added for you. Transfers between your own accounts,
                    possible repeats of something you added, and anything unclear still wait in Review.
                  </AppText>
                </View>
                <Switch
                  value={state.autoAdd}
                  onValueChange={(v) =>
                    void (async () => {
                      // From now on only: messages already waiting stay in Review.
                      if (v) await setSetting(db, 'sms_auto_add_at', String(Date.now()));
                      await setSetting(db, 'sms_auto_add', v ? '1' : '0');
                    })()
                      .catch((e) => {
                        console.error('Auto-add setting failed', e);
                        setNotice('Couldn’t change that setting. Please try again.');
                      })
                      .finally(() => void load())
                  }
                  accessibilityLabel="Add payments automatically"
                  trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
                  thumbColor={colors.card}
                />
              </View>
            </Card>
            <AppText variant="heading" accessibilityRole="header" style={styles.section}>
              Your SIMs
            </AppText>
            <Card>
              {state.sims.length === 0 ? (
                <ListRow title="Couldn’t read your SIMs" subtitle="Allow “Phone” permission so the app can tell your SIMs apart." />
              ) : (
                state.sims.map((sim, i) => {
                  const wallet = state.wallets.find((w) => w.sim_slot === sim.slot);
                  return (
                    <View key={sim.subscriptionId}>
                      {i > 0 ? <Divider /> : null}
                      <ListRow
                        title={`SIM ${sim.slot + 1} · ${sim.carrier || sim.displayName || 'Unknown network'}`}
                        subtitle={wallet ? `Messages go to ${wallet.name}` : 'No wallet set to this SIM. Tap to choose one.'}
                        onPress={() =>
                          wallet
                            ? router.push({ pathname: '/account/[id]', params: { id: String(wallet.id) } })
                            : router.push('/settings')
                        }
                      />
                    </View>
                  );
                })
              )}
            </Card>

            <AppText variant="heading" accessibilityRole="header" style={styles.section}>
              Captured so far
            </AppText>
            <Card>
              <ListRow
                title={`${state.stats.total} payment message${state.stats.total === 1 ? '' : 's'}`}
                subtitle={
                  state.stats.bySim.map((r) => `${r.simSlot == null ? 'SIM unknown' : `SIM ${r.simSlot + 1}`}: ${r.n}`).join(' · ') ||
                  'None yet'
                }
              />
              <Divider />
              <ListRow
                title="Last checked"
                value={state.lastScan ? fullDateTime(state.lastScan).split(' · ')[1] : 'Never'}
                subtitle={state.lastScan ? fullDateTime(state.lastScan).split(' · ')[0] : undefined}
              />
            </Card>
            <Button label="Check for new messages" variant="soft" loading={busy} onPress={() => void checkNow()} />
            {__DEV__ ? (
              <Button label="Test: message formats" variant="ghost" onPress={() => router.push('/settings/sms-formats')} />
            ) : null}
            {__DEV__ ? (
              <Button
                label="Test: read the last 7 days"
                variant="ghost"
                disabled={busy}
                onPress={async () => {
                  setBusy(true);
                  try {
                    const r = await devLookBack(db, 7);
                    const sims = Object.entries(r.perSim)
                      .map(([k, n]) => `${k}: ${n}`)
                      .join('\n');
                    setNotice(`Read ${r.read} payment messages (${r.added} new).${sims ? `\n${sims}` : ''}`);
                  } finally {
                    setBusy(false);
                    await load();
                  }
                }}
              />
            ) : null}
            <AppText variant="caption" style={styles.center}>
              Turning these messages into expenses and income comes in the next update. For now they’re saved safely.
            </AppText>

            {state.stats.latest.length ? (
              <>
                <AppText variant="heading" accessibilityRole="header" style={styles.section}>
                  Newest messages
                </AppText>
                {state.stats.latest.map((m) => (
                  <View key={m.id} style={styles.raw}>
                    <AppText variant="caption">
                      {m.sender} · {m.sim_slot == null ? 'SIM unknown' : `SIM ${m.sim_slot + 1}`} · {fullDateTime(m.received_at)}
                    </AppText>
                    <AppText variant="label">{m.body}</AppText>
                  </View>
                ))}
              </>
            ) : null}

            <AppText variant="heading" accessibilityRole="header" style={styles.section}>
              Senders on this phone
            </AppText>
            <AppText variant="caption">
              Business names that have texted you (never people’s numbers). Use it to check the MoMo sender names are
              right. No message text is read for this.
            </AppText>
            {senders ? (
              <Card>
                {senders.map((s, i) => {
                  const provider = providerForSender(s.address);
                  return (
                    <View key={normalizeSender(s.address) + i}>
                      {i > 0 ? <Divider /> : null}
                      <ListRow
                        title={s.address}
                        subtitle={provider ? `Read as ${provider === 'mtn' ? 'MTN MoMo' : 'Telecel Cash'}` : 'Ignored'}
                        value={String(s.count)}
                      />
                    </View>
                  );
                })}
              </Card>
            ) : (
              <Button
                label="Show senders"
                variant="soft"
                onPress={() =>
                  SmsReader?.listSenders()
                    .then(setSenders)
                    .catch((e) => console.error('Senders failed to load', e))
                }
              />
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  start: { alignSelf: 'flex-start' },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  unavailable: { alignItems: 'center', gap: space[3], padding: space[8] },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[5] },
  help: { gap: space[3], padding: space[4], borderRadius: radius.card, backgroundColor: palette.honey.tint },
  section: { marginTop: space[2] },
  raw: { gap: space[1], padding: space[4], borderRadius: radius.lg, backgroundColor: colors.canvas },
});
