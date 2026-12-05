import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Keypad } from '@/components/Keypad';
import { Sheet } from '@/components/Sheet';
import { listAccounts } from '@/db/accounts';
import { listCategories } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { createTransaction, getTransaction, suggestedAccounts, updateTransaction } from '@/db/transactions';
import { DataError, type Account, type Category, type TxKind } from '@/db/types';
import { DateSheet } from '@/features/transactions/DateSheet';
import { onDay, shortDayLabel, startOfDay } from '@/lib/dates';
import { displayTyped, pressKey, typedFromPesewas } from '@/lib/keypad';
import { formatCedis, parseCedis } from '@/lib/money';
import { colors, fonts, fontSize, radius, shadow, space } from '@/theme/tokens';

const KINDS: { kind: TxKind; label: string }[] = [
  { kind: 'expense', label: 'Expense' },
  { kind: 'income', label: 'Income' },
  { kind: 'transfer', label: 'Transfer' },
];

const isKind = (k: unknown): k is TxKind => k === 'expense' || k === 'income' || k === 'transfer';

/**
 * Add or edit an expense, income or transfer (mockups add + transfer).
 * `/add?kind=income` opens on a tab; `/add?id=12` edits an existing entry in place.
 */
export default function AddScreen() {
  const params = useLocalSearchParams<{ kind?: string; id?: string }>();
  const editId = params.id ? Number(params.id) : null;
  const db = useDb();

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // Read once: the screen opens on this tab, and params don't change while it's open.
  const [initialKind] = useState<TxKind>(isKind(params.kind) ? params.kind : 'expense');
  const [kind, setKind] = useState<TxKind>(initialKind);
  const [amountText, setAmountText] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [toAccountId, setToAccountId] = useState<number | null>(null);
  const [occurredAt, setOccurredAt] = useState(() => Date.now());
  const [note, setNote] = useState('');
  const [fee, setFee] = useState(0);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<'date' | 'fee' | 'from' | 'to' | null>(null);
  const [keyboardUp, setKeyboardUp] = useState(false);
  // What was picked under each kind, so flipping Expense → Transfer → Expense doesn't lose it.
  const picks = useRef(new Map<TxKind, { from: number | null; to: number | null; category: number | null }>());
  // The kind the user is on now; a slow suggestion for a kind they've left is ignored.
  const kindNow = useRef<TxKind>(initialKind);
  // The edited entry's own (possibly archived) accounts; others must be active to be picked.
  const [ownAccounts, setOwnAccounts] = useState<{ from: number | null; to: number | null }>({ from: null, to: null });

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [accs, cats, existing] = await Promise.all([
        listAccounts(db, { includeArchived: true }),
        listCategories(db, { includeArchived: true }),
        editId != null ? getTransaction(db, editId) : Promise.resolve(null),
      ]);
      if (!alive) return;
      if (editId != null) {
        if (!existing || existing.parent_id != null) return router.back();
        setKind(existing.kind);
        setAmountText(typedFromPesewas(existing.amount));
        setCategoryId(existing.category_id);
        setAccountId(existing.account_id);
        setToAccountId(existing.to_account_id);
        setOccurredAt(existing.occurred_at);
        setNote(existing.note ?? ''); // the payee (from SMS) is kept as it is
        setFee(existing.fee);
        kindNow.current = existing.kind;
        setOwnAccounts({ from: existing.account_id, to: existing.to_account_id });
        // Keep archived items only if this entry already uses them.
        setAccounts(accs.filter((a) => a.archived_at == null || a.id === existing.account_id || a.id === existing.to_account_id));
        setCategories(cats.filter((c) => (c.archived_at == null && !c.hidden) || c.id === existing.category_id));
      } else {
        const s = await suggestedAccounts(db, initialKind);
        if (!alive) return;
        setAccountId(s.from);
        setToAccountId(s.to);
        setAccounts(accs.filter((a) => a.archived_at == null));
        setCategories(cats.filter((c) => c.archived_at == null && !c.hidden));
      }
      setLoaded(true);
    })().catch((e) => {
      console.error('Add screen failed to load', e);
      if (alive) setLoadError(true);
    });
    return () => {
      alive = false;
    };
  }, [db, editId, initialKind]);

  const switchKind = async (next: TxKind) => {
    if (next === kind) return;
    setError(null);
    picks.current.set(kind, { from: accountId, to: toAccountId, category: categoryId });
    kindNow.current = next;
    setKind(next);
    // Editing: the fee stays (spec §3.3: fee rows stay with an entry whose kind changes).
    // A new income starts without one.
    if (editId == null && next === 'income') setFee(0);
    const back = picks.current.get(next);
    // Categories belong to one kind: bring back this kind's earlier pick, if any.
    setCategoryId(back?.category ?? null);
    if (back) {
      setAccountId(back.from ?? accountId);
      if (next === 'transfer') setToAccountId(back.to);
      return;
    }
    if (editId != null) {
      if (next === 'transfer' && toAccountId == null) {
        setToAccountId(accounts.find((a) => a.id !== accountId && a.archived_at == null)?.id ?? null);
      }
      return;
    }
    const s = await suggestedAccounts(db, next).catch(() => ({ from: accountId, to: null }));
    if (kindNow.current !== next || picks.current.has(next)) return; // the user has moved on
    setAccountId(s.from ?? accountId);
    if (next === 'transfer') setToAccountId(s.to);
  };

  const save = async () => {
    const amount = parseCedis(amountText || '0');
    if (!amount) return setError('Enter an amount above zero.');
    if (kind !== 'transfer' && categoryId == null) return setError('Pick a category.');
    if (accountId == null) return setError(kind === 'transfer' ? 'Pick where the money came from.' : 'Pick an account.');
    if (kind === 'transfer' && toAccountId == null) return setError('Pick where the money went.');
    setError(null);
    setSaving(true);
    try {
      const fields = {
        kind,
        amount,
        accountId,
        toAccountId: kind === 'transfer' ? toAccountId : null,
        categoryId: kind === 'transfer' ? null : categoryId,
        occurredAt,
        note,
        fee,
      };
      if (editId != null) await updateTransaction(db, editId, fields);
      else await createTransaction(db, fields);
      router.back();
    } catch (e) {
      if (e instanceof DataError) setError(e.message);
      else {
        console.error('Transaction failed to save', e);
        setError('Couldn’t save. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const shownCategories = categories.filter((c) => c.kind === kind);
  // An archived account only shows where this entry already uses it.
  const isOwn = (id: number) => id === ownAccounts.from || id === ownAccounts.to;
  const activeAccounts = accounts.filter((a) => a.archived_at == null || isOwn(a.id));
  const accountName = (id: number | null) => accounts.find((a) => a.id === id);
  const typedTooBig = amountText.replace('.', '').length > 9;
  const noAccounts = loaded && accounts.length === 0;
  const notEnoughForTransfer = kind === 'transfer' && accounts.length < 2;

  // Spec §3.2: entries dated before an account was added are already in its opening balance.
  const involved = (kind === 'transfer' ? [accountId, toAccountId] : [accountId]).map(accountName);
  const backdated = involved.filter((a): a is Account => !!a && occurredAt < a.opening_at);

  const saveLabel = editId != null ? 'Save changes' : `Save ${kind}`;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.top}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}>
          <Icon name="close" />
        </Pressable>
        <View style={styles.segmented} accessibilityRole="tablist">
          {KINDS.map((k) => {
            const active = k.kind === kind;
            return (
              <Pressable
                key={k.kind}
                accessibilityRole="tab"
                accessibilityLabel={k.label}
                accessibilityState={{ selected: active }}
                disabled={!loaded}
                onPress={() => void switchKind(k.kind)}
                style={[styles.segment, active && styles.segmentActive]}>
                <AppText variant="label" color={active ? colors.ink : colors.muted}>
                  {k.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.close} />
      </View>

      {loadError ? (
        <AppText muted style={styles.message}>
          Couldn’t open this. Go back and try again.
        </AppText>
      ) : !loaded ? null : noAccounts ? (
        <AppText muted style={styles.message}>
          Add an account first (Settings → Accounts), then come back.
        </AppText>
      ) : (
        <>
          <View style={styles.amount} accessible accessibilityLabel={`Amount ${formatCedis(parseCedis(amountText || '0') ?? 0)}`}>
            <AppText style={styles.cur}>GH₵</AppText>
            <AppText
              style={[styles.money, !amountText && { color: colors.muted }, typedTooBig && styles.moneySmall]}
              numberOfLines={1}
              adjustsFontSizeToFit>
              {displayTyped(amountText)}
            </AppText>
            <View style={styles.caret} />
          </View>

          <ScrollView style={styles.flex} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
            {kind === 'transfer' ? (
              notEnoughForTransfer ? (
                <AppText muted>You need two accounts to move money between them.</AppText>
              ) : (
                <View style={styles.ftShadow}>
                  <View style={styles.ftClip}>
                    <AccountPick label="From" account={accountName(accountId)} onPress={() => setSheet('from')} />
                    <View style={styles.divider} />
                    <AccountPick label="To" account={accountName(toAccountId)} onPress={() => setSheet('to')} />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Swap from and to"
                    onPress={() => {
                      setAccountId(toAccountId);
                      setToAccountId(accountId);
                    }}
                    style={({ pressed }) => [styles.swap, pressed && { opacity: 0.8 }]}>
                    <Icon name="swap" size={18} color={colors.onInk} />
                  </Pressable>
                </View>
              )
            ) : (
              <>
                <View style={styles.group}>
                  <AppText variant="caption" style={styles.label}>
                    Category
                  </AppText>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.bleed}>
                    {shownCategories.map((c) => (
                      <Chip
                        key={c.id}
                        label={`${c.emoji} ${c.name}`}
                        accessibilityLabel={c.name}
                        selected={categoryId === c.id}
                        onPress={() => setCategoryId(c.id)}
                      />
                    ))}
                  </ScrollView>
                </View>
                <View style={styles.group}>
                  <AppText variant="caption" style={styles.label}>
                    {kind === 'expense' ? 'Paid with' : 'Received in'}
                  </AppText>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.bleed}>
                    {activeAccounts.map((a) => (
                      <Chip key={a.id} label={a.name} selected={accountId === a.id} onPress={() => setAccountId(a.id)} />
                    ))}
                  </ScrollView>
                </View>
              </>
            )}

            <View style={styles.extras}>
              <Chip
                label={shortDayLabel(new Date(occurredAt), new Date())}
                accessibilityLabel={`Date, ${shortDayLabel(new Date(occurredAt), new Date())}. Change`}
                left={<Icon name="calendar" size={16} />}
                onPress={() => {
                  Keyboard.dismiss();
                  setSheet('date');
                }}
              />
              {kind !== 'income' || fee > 0 ? (
                <Chip
                  label={fee ? `Fee ${formatCedis(fee)}` : 'Fee'}
                  accessibilityLabel={fee ? `Fee ${formatCedis(fee)}. Change` : 'Add a fee'}
                  left={fee ? null : <Icon name="plus" size={16} />}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSheet('fee');
                  }}
                />
              ) : null}
            </View>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={kind === 'income' ? 'From who? (optional)' : 'Add a note, e.g. KFC Osu'}
              placeholderTextColor={colors.muted}
              accessibilityLabel="Note"
              maxLength={120}
              returnKeyType="done"
              style={styles.note}
            />
            {backdated.length ? (
              <AppText variant="caption">
                Before you added {backdated.map((a) => a.name).join(' and ')}, so{' '}
                {backdated.length > 1 ? 'their balances won’t' : 'its balance won’t'} change.
              </AppText>
            ) : null}
            {kind === 'transfer' ? (
              <AppText variant="caption">
                Moving money between your own accounts isn’t spending. Any fee goes to Fees & charges.
              </AppText>
            ) : null}
          </ScrollView>

          {error ? (
            <AppText variant="label" color={colors.dangerText} style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </AppText>
          ) : null}

          {keyboardUp ? null : (
            <Keypad onKey={(k) => setAmountText((t) => pressKey(t, k))} onClear={() => setAmountText('')} />
          )}
          <View style={styles.bottom}>
            <Button label={saveLabel} size="lg" loading={saving} disabled={notEnoughForTransfer} onPress={save} />
          </View>
        </>
      )}

      {sheet === 'date' ? (
        <DateSheet
          visible
          value={startOfDay(new Date(occurredAt))}
          onClose={() => setSheet(null)}
          onPick={(day) => {
            // Keep the time of day, but never later than now (picking Today for a late entry).
            setOccurredAt((t) => Math.min(onDay(t, day), Date.now()));
            setSheet(null);
          }}
        />
      ) : null}
      {sheet === 'fee' ? (
        <FeeSheet
          initial={fee}
          onClose={() => setSheet(null)}
          onDone={(f) => {
            setFee(f);
            setSheet(null);
          }}
        />
      ) : null}
      {sheet === 'from' || sheet === 'to' ? (
        <Sheet visible title={sheet === 'from' ? 'Move money from' : 'Move money to'} onClose={() => setSheet(null)}>
          <View style={styles.pickList}>
            {accounts
              .filter((a) => a.archived_at == null || isOwn(a.id))
              .map((a) => {
                const selected = (sheet === 'from' ? accountId : toAccountId) === a.id;
                return (
                  <Pressable
                    key={a.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={a.name}
                    onPress={() => {
                      // Picking the other side's account swaps them, so they never match.
                      if (sheet === 'from') {
                        if (a.id === toAccountId) setToAccountId(accountId);
                        setAccountId(a.id);
                      } else {
                        if (a.id === accountId) setAccountId(toAccountId);
                        setToAccountId(a.id);
                      }
                      setSheet(null);
                    }}
                    style={({ pressed }) => [styles.pickRow, pressed && { backgroundColor: colors.canvas }]}>
                    <AccountIcon initial={a.initial} color={a.color} />
                    <AppText variant="bodyStrong" style={styles.flex}>
                      {a.name}
                    </AppText>
                    {selected ? <Icon name="check" size={18} /> : null}
                  </Pressable>
                );
              })}
          </View>
        </Sheet>
      ) : null}
    </SafeAreaView>
  );
}

function AccountPick({ label, account, onPress }: { label: string; account?: Account; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${account?.name ?? 'pick an account'}. Change`}
      onPress={onPress}
      style={({ pressed }) => [styles.pick, pressed && { backgroundColor: colors.canvas }]}>
      {account ? <AccountIcon initial={account.initial} color={account.color} /> : <View style={styles.pickEmpty} />}
      <View style={styles.flex}>
        <AppText variant="caption">{label}</AppText>
        <AppText variant="bodyStrong">{account?.name ?? 'Pick an account'}</AppText>
      </View>
    </Pressable>
  );
}

/** Enter a fee with the same keypad (the system keyboard would cover the screen). */
function FeeSheet({ initial, onDone, onClose }: { initial: number; onDone: (pesewas: number) => void; onClose: () => void }) {
  const [text, setText] = useState(initial ? typedFromPesewas(initial) : '');
  return (
    <Sheet visible title="Fee" onClose={onClose}>
      <AppText variant="caption">What the network or bank charged on top. It’s counted under Fees & charges.</AppText>
      <View style={styles.feeAmount}>
        <AppText variant="title" muted>
          GH₵
        </AppText>
        <AppText variant="title" color={text ? colors.ink : colors.muted}>
          {displayTyped(text)}
        </AppText>
      </View>
      <View style={styles.feePad}>
        <Keypad onKey={(k) => setText((t) => pressKey(t, k))} onClear={() => setText('')} />
      </View>
      <View style={styles.feeButtons}>
        {initial ? <Button label="No fee" variant="soft" style={styles.flex} onPress={() => onDone(0)} /> : null}
        <Button label="Done" style={styles.flex} onPress={() => onDone(parseCedis(text || '0') ?? 0)} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space[2], paddingVertical: space[2] },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  segmented: { flex: 1, flexDirection: 'row', padding: 3, borderRadius: radius.full, backgroundColor: colors.canvas, maxWidth: 300 },
  segment: { flex: 1, height: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: colors.card, ...shadow.sm },
  message: { padding: space[6], textAlign: 'center' },
  amount: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[5], paddingTop: space[4], paddingBottom: space[4], gap: space[1] },
  cur: { fontFamily: fonts.displayBold, fontSize: 27, color: colors.muted, alignSelf: 'flex-start', marginTop: 10 },
  money: { fontFamily: fonts.display, fontSize: 60, lineHeight: 68, letterSpacing: -2, color: colors.ink, flexShrink: 1 },
  moneySmall: { fontSize: 48 },
  caret: { width: 3, height: 48, borderRadius: 2, backgroundColor: colors.violet, marginLeft: 2 },
  form: { paddingHorizontal: space[5], paddingBottom: space[3], gap: space[4] },
  group: { gap: space[2] },
  label: { marginLeft: space[1] },
  bleed: { marginHorizontal: -space[5], flexGrow: 0 },
  chips: { gap: space[2], paddingHorizontal: space[5] },
  extras: { flexDirection: 'row', gap: space[2] },
  note: {
    minHeight: 48,
    paddingHorizontal: space[4],
    borderRadius: radius.full,
    backgroundColor: colors.canvas,
    fontFamily: fonts.body,
    fontSize: fontSize.md,
    color: colors.ink,
  },
  error: { textAlign: 'center', paddingHorizontal: space[5], paddingBottom: space[2] },
  bottom: { paddingHorizontal: space[5], paddingTop: space[3], paddingBottom: Platform.OS === 'android' ? space[4] : space[2] },
  ftShadow: { borderRadius: radius.card, borderCurve: 'continuous', backgroundColor: colors.card, ...shadow.md },
  ftClip: { borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: space[5] },
  pick: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5], paddingVertical: space[3], minHeight: 64 },
  pickEmpty: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.canvas },
  swap: {
    position: 'absolute',
    right: space[4],
    top: '50%',
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickList: { marginHorizontal: -space[5] },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5], minHeight: 60 },
  feeAmount: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: space[1] },
  feePad: { marginHorizontal: -space[4] },
  feeButtons: { flexDirection: 'row', gap: space[3] },
});
