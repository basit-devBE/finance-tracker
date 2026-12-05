import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { TextField } from '@/components/TextField';
import { createAccount, getAccount, removeAccount, updateAccount } from '@/db/accounts';
import { accountBalance } from '@/db/balances';
import { useDb } from '@/db/DbProvider';
import { balanceCheck, fixBalanceFromSms, type BalanceCheck } from '@/db/smsInbox';
import { DataError, type AccountKind, type Provider } from '@/db/types';
import { initialOf } from '@/lib/initial';
import { formatCedis, parseCedis } from '@/lib/money';
import { colors, palette, radius, space, type PaletteName } from '@/theme/tokens';

const KINDS: { kind: AccountKind; label: string }[] = [
  { kind: 'momo', label: 'Mobile money' },
  { kind: 'bank', label: 'Bank' },
  { kind: 'cash', label: 'Cash' },
  { kind: 'other', label: 'Other' },
];
const PROVIDERS: Record<AccountKind, { provider: Provider | null; label: string }[]> = {
  momo: [
    { provider: 'mtn', label: 'MTN' },
    { provider: 'telecel', label: 'Telecel' },
    { provider: 'at', label: 'AT' },
    { provider: null, label: 'Other' },
  ],
  bank: [
    { provider: 'gcb', label: 'GCB' },
    { provider: null, label: 'Other bank' },
  ],
  cash: [],
  other: [],
};
const COLORS = Object.keys(palette) as PaletteName[];

/** Show pesewas as an editable amount: 81240 → "812.40". */
const toText = (pesewas: number) => (pesewas / 100).toFixed(2);

export default function AccountScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const db = useDb();

  const [loaded, setLoaded] = useState(isNew);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('momo');
  const [provider, setProvider] = useState<Provider | null>(null);
  const [color, setColor] = useState<string>('violet');
  const [balanceText, setBalanceText] = useState('');
  const [phoneText, setPhoneText] = useState('');
  const [holderName, setHolderName] = useState('');
  const [simSlot, setSimSlot] = useState<0 | 1 | null>(null);
  const [openingAt, setOpeningAt] = useState<number | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [check, setCheck] = useState<BalanceCheck | null>(null);
  const [fixing, setFixing] = useState(false);

  useEffect(() => {
    if (isNew) return;
    const accountId = Number(id);
    Promise.all([getAccount(db, accountId), accountBalance(db, accountId), balanceCheck(db, accountId)])
      .then(([a, bal, chk]) => {
        setCheck(chk && chk.diff !== 0 ? chk : null);
        if (!a) return router.back();
        setName(a.name);
        setKind(a.kind);
        setProvider(a.provider);
        setColor(a.color);
        setBalanceText(toText(a.opening_balance));
        setPhoneText(a.phone_number ?? '');
        setHolderName(a.holder_name ?? '');
        setSimSlot(a.sim_slot);
        setOpeningAt(a.opening_at);
        setCurrent(bal);
        setLoaded(true);
      })
      .catch((e) => {
        console.error('Account failed to load', e);
        setLoadError(true);
      });
  }, [db, id, isNew]);

  const save = async () => {
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = 'Give the account a name.';
    const opening = balanceText.trim() === '' ? 0 : parseCedis(balanceText);
    if (opening == null) found.balance = 'Enter an amount like 812.40';
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const fields = {
        name,
        kind,
        provider: PROVIDERS[kind].length ? provider : null,
        color,
        openingBalance: opening!,
        phoneNumber: kind === 'momo' ? phoneText : null,
        holderName: kind === 'momo' || kind === 'bank' ? holderName : null,
        simSlot: kind === 'momo' ? simSlot : null,
        initial: initialOf(name),
      };
      if (isNew) await createAccount(db, fields);
      else await updateAccount(db, Number(id), fields);
      router.back();
    } catch (e) {
      if (e instanceof DataError && e.field) {
        const key =
          e.field === 'openingBalance' ? 'balance' : e.field === 'phoneNumber' ? 'phone' : e.field === 'simSlot' ? 'sim' : e.field;
        setErrors({ [key]: e.message });
      } else {
        console.error('Account failed to save', e);
        setErrors({ form: 'Couldn’t save. Please try again.' });
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    Alert.alert(
      `Remove ${name}?`,
      'If it has transactions it will be archived: hidden from pickers, but its history stays.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeAccount(db, Number(id));
              router.back();
            } catch (e) {
              console.error('Account failed to remove', e);
              setErrors({ form: 'Couldn’t remove this account. Please try again.' });
            }
          },
        },
      ],
    );
  };

  if (!loaded) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title={isNew ? 'New account' : 'Edit account'} />
        {loadError ? (
          <AppText muted style={styles.loadError}>
            Couldn’t open this account. Go back and try again.
          </AppText>
        ) : null}
      </SafeAreaView>
    );
  }

  const addedOn = openingAt ? new Date(openingAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title={isNew ? 'New account' : 'Edit account'} />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.head}>
            <AccountIcon initial={initialOf(name)} color={color} size={56} />
            {current != null ? (
              <View>
                <AppText variant="caption">Balance now</AppText>
                <AppText variant="title">{formatCedis(current)}</AppText>
              </View>
            ) : null}
          </View>

          {check ? (
            <View style={styles.differs}>
              <AppText variant="bodyStrong">Balance differs by {formatCedis(Math.abs(check.diff))}</AppText>
              <AppText variant="label" muted>
                Your SMS from {new Date(check.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} says{' '}
                {formatCedis(check.smsBalance)}; the app had {formatCedis(check.appBalance)} then. Usually a payment made
                in an app or with the SIM off.
              </AppText>
              <Button
                label="Fix it"
                size="sm"
                variant="soft"
                loading={fixing}
                style={styles.fix}
                onPress={async () => {
                  setFixing(true);
                  try {
                    await fixBalanceFromSms(db, Number(id));
                    setCheck(null);
                    setCurrent(await accountBalance(db, Number(id)));
                  } catch (e) {
                    console.error('Balance fix failed', e);
                    setErrors({ form: 'Couldn’t fix the balance. Please try again.' });
                  } finally {
                    setFixing(false);
                  }
                }}
              />
            </View>
          ) : null}

          <TextField label="Name" value={name} onChangeText={setName} placeholder="e.g. MTN MoMo" error={errors.name} />

          <Section label="Type">
            {KINDS.map((k) => (
              <Chip
                key={k.kind}
                label={k.label}
                selected={kind === k.kind}
                onPress={() => {
                  if (k.kind === kind) return; // re-tapping the current type must not wipe the network
                  setKind(k.kind);
                  setProvider(null);
                }}
              />
            ))}
          </Section>

          {PROVIDERS[kind].length ? (
            <Section label={kind === 'bank' ? 'Bank' : 'Network'}>
              {PROVIDERS[kind].map((p) => (
                <Chip key={p.label} label={p.label} selected={provider === p.provider} onPress={() => setProvider(p.provider)} />
              ))}
            </Section>
          ) : null}
          {errors.provider ? (
            <AppText variant="caption" color={colors.dangerText}>
              {errors.provider}
            </AppText>
          ) : null}

          <TextField
            label={isNew ? 'Balance now' : 'Starting balance'}
            prefix="GH₵"
            value={balanceText}
            onChangeText={setBalanceText}
            keyboardType="decimal-pad"
            placeholder="0.00"
            error={errors.balance}
            hint={isNew ? undefined : `What it held when you added it${addedOn ? ` (${addedOn})` : ''}. Later entries move it from there.`}
          />

          {kind === 'momo' ? (
            <View style={styles.section}>
              <AppText variant="caption" style={styles.sectionLabel}>
                Which SIM is this wallet on?
              </AppText>
              <View style={styles.chips}>
                {([0, 1] as const).map((slot) => (
                  <Chip key={slot} label={`SIM ${slot + 1}`} selected={simSlot === slot} onPress={() => setSimSlot(slot)} />
                ))}
                <Chip label="Not sure" selected={simSlot === null} onPress={() => setSimSlot(null)} />
              </View>
              <AppText variant="caption" color={errors.sim ? colors.dangerText : colors.muted} style={styles.sectionLabel}>
                {errors.sim ??
                  'Messages from two wallets on the same network look alike; the SIM they arrive on tells them apart. On a Pixel, SIM 1 is usually the physical SIM and SIM 2 the eSIM (see your phone’s Settings → Network & internet → SIMs).'}
              </AppText>
            </View>
          ) : null}

          {kind === 'momo' ? (
            <TextField
              label="Your number on this wallet (optional)"
              value={phoneText}
              onChangeText={setPhoneText}
              keyboardType="phone-pad"
              placeholder="024 000 0000"
              error={errors.phone}
              hint={errors.phone ? undefined : 'Helps spot money you send to yourself.'}
            />
          ) : null}
          {kind === 'momo' || kind === 'bank' ? (
            <TextField
              label="Name on this account (optional)"
              value={holderName}
              onChangeText={setHolderName}
              autoCapitalize="characters"
              placeholder="As it appears in messages"
            />
          ) : null}

          <Section label="Colour">
            {COLORS.map((c) => (
              <Chip
                key={c}
                selected={color === c}
                accessibilityLabel={`${c} colour`}
                onPress={() => setColor(c)}
                left={<View style={[styles.swatch, { backgroundColor: palette[c].solid }]} />}
              />
            ))}
          </Section>

          {errors.form ? (
            <AppText variant="label" color={colors.dangerText}>
              {errors.form}
            </AppText>
          ) : null}
          {!isNew ? <Button label="Remove account" variant="danger" onPress={remove} /> : null}
        </ScrollView>
        <View style={styles.bottom}>
          <Button label={isNew ? 'Add account' : 'Save'} size="lg" loading={saving} onPress={save} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="caption" style={styles.sectionLabel}>
        {label}
      </AppText>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  content: { paddingHorizontal: space[5], paddingBottom: space[8], gap: space[5] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  section: { gap: space[2] },
  sectionLabel: { marginLeft: space[1] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  swatch: { width: 20, height: 20, borderRadius: radius.full },
  loadError: { padding: space[6], textAlign: 'center' },
  differs: { gap: space[2], padding: space[4], borderRadius: radius.card, backgroundColor: palette.honey.tint },
  fix: { alignSelf: 'flex-start', backgroundColor: colors.card },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
});
