import { Redirect } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { smsAvailable, smsPermissionGranted } from '@/features/sms/sync';
import { ALL_SENDERS, providerForSender } from '@/lib/smsSenders';
import { balanceChain, parseSms, type SmsParsed } from '@/lib/smsParser';
import { groupTemplates, type TemplateGroup } from '@/lib/smsTemplate';
import { colors, radius, space } from '@/theme/tokens';

import { SmsReader } from '../../../modules/sms-reader';

type Survey = { provider: string; total: number; groups: TemplateGroup[] }[];
type Coverage = { provider: string; total: number; parsed: number; notMoney: number; unrecognised: TemplateGroup[]; chain: string; off: TemplateGroup[] }[];

/**
 * DEVELOPMENT ONLY (Phase 8a): the formats of the owner's MoMo messages, anonymised on the phone
 * (names, numbers, amounts, IDs and links hidden), to build the parser from real formats.
 */
export default function SmsFormatsScreen() {
  // Test builds only: a release build can't open it, even by link (financetracker://…).
  if (!__DEV__) return <Redirect href="/settings/sms" />;
  return <SmsFormats />;
}

function SmsFormats() {
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<Coverage | null>(null);

  const run = async () => {
    if (!SmsReader || !smsAvailable) return setError('Needs the installed app build.');
    if (!(await smsPermissionGranted())) return setError('Turn on SMS reading first (Settings → Read payment SMS).');
    setBusy(true);
    setError(null);
    try {
      await SmsReader.setAllowList(ALL_SENDERS);
      const all = await SmsReader.readInbox(0, 10_000);
      const byProvider = new Map<string, string[]>();
      for (const m of all) {
        const p = providerForSender(m.address) === 'mtn' ? 'MTN MoMo' : 'Telecel Cash';
        byProvider.set(p, [...(byProvider.get(p) ?? []), m.body]);
      }
      const result: Survey = [...byProvider.entries()].map(([provider, bodies]) => ({
        provider,
        total: bodies.length,
        groups: groupTemplates(bodies),
      }));
      setSurvey(result);
      // Anonymised templates only, so they can be read from the dev server log.
      for (const p of result) {
        console.log(`[sms-formats] ${p.provider}: ${p.total} messages, ${p.groups.length} formats`);
        p.groups.forEach((g, i) => console.log(`[sms-formats] ${p.provider} #${i + 1} ×${g.count}: ${g.template}`));
      }
    } catch (e) {
      console.error('Format survey failed', e);
      setError('Couldn’t read the messages. Try again.');
    } finally {
      setBusy(false);
    }
  };

  /** Run the parser over every MoMo message on the phone (nothing saved) and report what it read. */
  const check = async () => {
    if (!SmsReader || !smsAvailable) return setError('Needs the installed app build.');
    if (!(await smsPermissionGranted())) return setError('Turn on SMS reading first (Settings → Read payment SMS).');
    setBusy(true);
    setError(null);
    try {
      await SmsReader.setAllowList(ALL_SENDERS);
      const all = await SmsReader.readInbox(0, 10_000);
      const result: Coverage = [];
      for (const provider of ['mtn', 'telecel'] as const) {
        const msgs = all.filter((m) => providerForSender(m.address) === provider);
        let parsed = 0;
        let notMoney = 0;
        const unknown: string[] = [];
        const name = provider === 'mtn' ? 'MTN MoMo' : 'Telecel Cash';
        // Chain per SIM: two wallets on one network keep separate balances.
        const bySim = new Map<string, { parsed: SmsParsed; at: number; body: string }[]>();
        for (const m of msgs) {
          const r = parseSms(provider, m.body);
          if (r.status === 'parsed') {
            parsed++;
            const k = String(m.simSlot ?? '?');
            bySim.set(k, [...(bySim.get(k) ?? []), { parsed: r, at: m.date, body: m.body }]);
          } else if (r.status === 'not_money') notMoney++;
          else unknown.push(m.body);
        }
        let checked = 0;
        let agree = 0;
        const offBodies: string[] = [];
        // Per message type: pairs, agree, off by a fee-sized amount, off by more (a gap).
        const byType = new Map<string, { n: number; ok: number; charge: number; gap: number }>();
        for (const items of bySim.values()) {
          const c = balanceChain(items);
          checked += c.checked;
          agree += c.agree;
          c.mismatches.forEach((i) => offBodies.push(items[i].body));
          for (const pair of c.pairs) {
            const p = items[pair.i].parsed;
            const k = `${p.hint} ${p.direction}`;
            const t = byType.get(k) ?? { n: 0, ok: 0, charge: 0, gap: 0 };
            t.n++;
            if (pair.ok) t.ok++;
            else if (pair.hiddenCharge) t.charge++;
            else t.gap++;
            byType.set(k, t);
          }
        }
        for (const [k, t] of [...byType.entries()].sort((a, b) => b[1].n - a[1].n)) {
          console.log(`[sms-chain] ${name} ${k}: ${t.n} · agree ${t.ok} · hidden charge ${t.charge} · gap ${t.gap}`);
        }
        result.push({
          provider: name,
          total: msgs.length,
          parsed,
          notMoney,
          unrecognised: groupTemplates(unknown),
          chain: `balance chain: ${agree} of ${checked} agree`,
          off: groupTemplates(offBodies),
        });
      }
      setCoverage(result);
      for (const p of result) {
        console.log(`[sms-parse] ${p.provider}: ${p.total} messages · ${p.parsed} read · ${p.notMoney} not money · ${p.total - p.parsed - p.notMoney} not understood · ${p.chain}`);
        p.unrecognised.forEach((g, i) => console.log(`[sms-parse] ${p.provider} unknown #${i + 1} ×${g.count}: ${g.template}`));
        p.off.forEach((g, i) => console.log(`[sms-parse] ${p.provider} chain-off #${i + 1} ×${g.count}: ${g.template}`));
      }
    } catch (e) {
      console.error('Parser check failed', e);
      setError('Couldn’t read the messages. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Message formats (test)" />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="label" muted>
          Groups your MoMo messages by format. Names, phone numbers, amounts, IDs and links are replaced (NAME, PHONE, #,
          ID, URL) on the phone before anything is shown or logged.
        </AppText>
        <Button label={survey ? 'Run again' : 'Survey my messages'} loading={busy} onPress={() => void run()} />
        <Button label="Check the parser" variant="soft" loading={busy} onPress={() => void check()} />
        {coverage?.map((p) => (
          <View key={p.provider} style={styles.group}>
            <AppText variant="heading">{p.provider}</AppText>
            <AppText variant="label">
              {p.total} messages · {p.parsed} read · {p.notMoney} not money · {p.total - p.parsed - p.notMoney} not understood
            </AppText>
            <AppText variant="label">{p.chain}</AppText>
            {p.unrecognised.map((g, i) => (
              <View key={i} style={styles.row}>
                <AppText variant="caption">
                  Not understood · {g.count}×
                </AppText>
                <AppText variant="label">{g.template}</AppText>
              </View>
            ))}
          </View>
        ))}
        {error ? (
          <AppText variant="label" color={colors.dangerText}>
            {error}
          </AppText>
        ) : null}
        {survey?.map((p) => (
          <View key={p.provider} style={styles.group}>
            <AppText variant="heading">
              {p.provider}: {p.total} messages, {p.groups.length} formats
            </AppText>
            {p.groups.map((g, i) => (
              <View key={i} style={styles.row}>
                <AppText variant="caption">
                  #{i + 1} · {g.count}×
                </AppText>
                <AppText variant="label">{g.template}</AppText>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  group: { gap: space[2] },
  row: { gap: 2, padding: space[3], borderRadius: radius.md, backgroundColor: colors.canvas },
});
