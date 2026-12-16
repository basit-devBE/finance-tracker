import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Pebble } from '@/components/Pebble';
import { Sheet } from '@/components/Sheet';
import { listAccounts } from '@/db/accounts';
import { listCategories } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { saveCapturedSms } from '@/db/sms';
import { addFromSms, evaluateForAccount, ignoreSms, loadInbox, sameAsExisting, type InboxItem, type Unreadable } from '@/db/smsInbox';
import type { Account, Category, TxKind } from '@/db/types';
import { dayLabel, fullDateTime } from '@/lib/dates';
import { formatCedis } from '@/lib/money';
import { colors, palette, radius, space } from '@/theme/tokens';

/** What the user has picked on a card (starts from the suggestion). */
type Pick = { accountId: number | null; kind: TxKind; categoryId: number | null; otherAccountId: number | null };

const initialPick = (i: InboxItem): Pick => ({
  accountId: i.accountId,
  kind: i.suggestion.kind,
  categoryId: i.suggestion.categoryId,
  otherAccountId:
    i.suggestion.kind === 'transfer'
      ? i.sms.direction === 'out'
        ? i.suggestion.toAccountId
        : i.suggestion.fromAccountId
      : null,
});

/** The user kept the category the reference suggested. */
const fromReference = (i: InboxItem, p: Pick) =>
  i.suggestion.why?.by === 'reference' && p.kind === i.suggestion.kind && p.categoryId === i.suggestion.categoryId;

/** Why the suggested category was picked, while it's still the one picked. */
function whyText(i: InboxItem, p: Pick): string | null {
  const why = i.suggestion.why;
  if (!why || p.kind !== i.suggestion.kind || p.categoryId !== i.suggestion.categoryId) return null;
  if (why.by === 'reference') return `From the reference “${why.word}”`;
  if (why.by === 'payee') return `Like last time with ${why.payee}`;
  return null;
}

const ready = (p: Pick) => p.accountId != null && (p.kind === 'transfer' ? p.otherAccountId != null : p.categoryId != null);

/** Payments found in SMS, waiting for the user (mockup review; spec §3.9). */
export default function ReviewScreen() {
  const db = useDb();
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [unreadable, setUnreadable] = useState<Unreadable[]>([]);
  const [noAccount, setNoAccount] = useState(0);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [sheetFor, setSheetFor] = useState<InboxItem | null>(null);
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Wallets the user picked on unsure cards: re-applied (and re-checked) on every reload.
  const [walletPicks, setWalletPicks] = useState<Record<number, number>>({});

  const load = useCallback(async () => {
    const [inbox, accs, cats] = await Promise.all([loadInbox(db), listAccounts(db), listCategories(db)]);
    const evaluated = await Promise.all(
      inbox.items.map(async (i) => {
        const wallet = walletPicks[i.sms.id];
        if (wallet == null || i.accountId != null) return i;
        return (await evaluateForAccount(db, i.sms.id, wallet)) ?? i;
      }),
    );
    inbox.items = evaluated;
    setItems(inbox.items);
    setUnreadable(inbox.unreadable);
    setNoAccount(inbox.noAccount);
    setAccounts(accs);
    setCategories(cats);
    // Keep choices already made on cards that are still here; start new ones from the suggestion.
    setPicks((prev) =>
      Object.fromEntries(
        inbox.items.map((i) => {
          const before = prev[i.sms.id];
          // A fresh wallet pick resets the suggestion for that wallet; otherwise keep the user's choices.
          return [i.sms.id, before && before.accountId === i.accountId ? before : initialPick(i)];
        }),
      ),
    );
  }, [db, walletPicks]);

  useFocusEffect(
    useCallback(() => {
      load().catch((e) => {
        console.error('Review failed to load', e);
        setError('Couldn’t load your messages. Go back and try again.');
      });
    }, [load]),
  );

  const run = async (key: number | 'all', fn: () => Promise<unknown>) => {
    if (busy != null) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      console.error('Review action failed', e);
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
      await load().catch((e) => console.error('Review failed to reload', e));
    }
  };

  /** The user picked the wallet: re-check transfers, matches and fees for that wallet. */
  const pickWallet = (i: InboxItem, accountId: number) => {
    setWalletPicks((prev) => ({ ...prev, [i.sms.id]: accountId }));
    // load() re-runs with the new pick (it depends on walletPicks via useFocusEffect's callback).
  };

  const add = (i: InboxItem) => {
    const p = picks[i.sms.id];
    if (!p || !ready(p)) return Promise.resolve();
    return addFromSms(db, i.sms.id, {
      accountId: p.accountId!,
      kind: p.kind,
      categoryId: p.categoryId,
      otherAccountId: p.otherAccountId,
      fee: i.fee,
      elevy: i.elevy,
      // A category taken from the reference ("food") isn't the person's usual one: don't remember it.
      learnPayee: !fromReference(i, p),
    });
  };

  // Transfers to yourself are added one at a time: the other half may be waiting too.
  const readyItems = (items ?? []).filter((i) => !i.match && !i.selfTransfer && picks[i.sms.id] && ready(picks[i.sms.id]));
  const total = (items?.length ?? 0) + unreadable.length;

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Review" />
      <ScrollView contentContainerStyle={styles.content}>
        {items == null ? null : total === 0 ? (
          <View style={styles.empty}>
            <Pebble mood="happy" size={72} />
            <AppText variant="heading">All caught up</AppText>
            <AppText muted style={styles.center}>
              New MoMo and bank payments will show up here for you to check.
            </AppText>
          </View>
        ) : (
          <View style={styles.say}>
            <Pebble mood="okay" size={44} />
            <AppText style={styles.flex}>
              I found{' '}
              <AppText variant="bodyStrong">
                {total} payment{total === 1 ? '' : 's'}
              </AppText>{' '}
              in your SMS. Check {total === 1 ? 'it' : 'them'} and I’ll add {total === 1 ? 'it' : 'them'} for you.
            </AppText>
          </View>
        )}

        {__DEV__ && Platform.OS === 'web' ? (
          <Button
            label="Load sample messages (web preview only)"
            variant="ghost"
            onPress={() => void run('all', () => loadSamples(db))}
          />
        ) : null}

        {error ? (
          <AppText variant="label" color={colors.dangerText} style={styles.center}>
            {error}
          </AppText>
        ) : null}

        {(items ?? []).map((i) => (
          <ReviewCard
            key={i.sms.id}
            item={i}
            pick={picks[i.sms.id] ?? initialPick(i)}
            accounts={accounts}
            categories={categories}
            busy={busy === i.sms.id}
            onPick={(p) => setPicks((prev) => ({ ...prev, [i.sms.id]: p }))}
            onPickWallet={(accountId) => pickWallet(i, accountId)}
            onChange={() => setSheetFor(i)}
            onAdd={() => void run(i.sms.id, () => add(i))}
            onIgnore={() => void run(i.sms.id, () => ignoreSms(db, i.sms.id))}
            onSame={() => void run(i.sms.id, () => sameAsExisting(db, i.sms.id, i.match!.id, i.sms.direction!, i.fee, i.elevy, i.match!.asTransfer))}
          />
        ))}

        {unreadable.length ? (
          <>
            <AppText variant="heading" accessibilityRole="header" style={styles.section}>
              Couldn’t read these
            </AppText>
            <AppText variant="caption">They look like payments, but I don’t know this wording yet. Add them by hand if they are.</AppText>
            {unreadable.map((u) => (
              <Card key={u.sms.id}>
                <View style={styles.cardBody}>
                  <AppText variant="caption">
                    {u.sms.sender} · {fullDateTime(u.sms.received_at)}
                  </AppText>
                  <AppText variant="label">{u.sms.body ?? 'No text was kept.'}</AppText>
                  <View style={styles.actions}>
                    <Button label="Ignore" variant="soft" style={styles.flex} onPress={() => void run(u.sms.id, () => ignoreSms(db, u.sms.id))} />
                    <Button label="Add by hand" style={styles.flex} onPress={() => router.push('/add')} />
                  </View>
                </View>
              </Card>
            ))}
          </>
        ) : null}

        {noAccount ? (
          <View style={styles.notice}>
            <AppText variant="label">
              {noAccount} message{noAccount === 1 ? ' is' : 's are'} from a wallet or bank account you haven’t added (or a wallet whose SIM isn’t set). Add it
              in Settings and they’ll show up here.
            </AppText>
            <Button label="Open Settings" variant="soft" size="sm" style={styles.start} onPress={() => router.push('/settings')} />
          </View>
        ) : null}
      </ScrollView>

      {readyItems.length > 1 ? (
        <View style={styles.bottom}>
          <Button
            label={`Add all ${readyItems.length}`}
            size="lg"
            loading={busy === 'all'}
            onPress={() =>
              void run('all', async () => {
                // Carry on past one that fails, then say how it went.
                let added = 0;
                let failed = 0;
                for (const i of readyItems) {
                  try {
                    await add(i);
                    added++;
                  } catch (e) {
                    console.error('Add failed', e);
                    failed++;
                  }
                }
                if (failed) throw new Error(`Added ${added}. ${failed} couldn’t be added; try ${failed === 1 ? 'it' : 'them'} one by one.`);
              })
            }
          />
        </View>
      ) : null}

      {sheetFor ? (
        <ChoiceSheet
          item={sheetFor}
          pick={picks[sheetFor.sms.id] ?? initialPick(sheetFor)}
          accounts={accounts}
          categories={categories}
          onClose={() => setSheetFor(null)}
          onPick={(p) => {
            setPicks((prev) => ({ ...prev, [sheetFor.sms.id]: p }));
            setSheetFor(null);
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

function ReviewCard({
  item: i,
  pick,
  accounts,
  categories,
  busy,
  onPick,
  onPickWallet,
  onChange,
  onAdd,
  onIgnore,
  onSame,
}: {
  item: InboxItem;
  pick: Pick;
  accounts: Account[];
  categories: Category[];
  busy: boolean;
  onPick: (p: Pick) => void;
  onPickWallet: (accountId: number) => void;
  onChange: () => void;
  onAdd: () => void;
  onIgnore: () => void;
  onSame: () => void;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const s = i.sms;
  const out = s.direction === 'out';
  const account = accounts.find((a) => a.id === pick.accountId);
  const other = accounts.find((a) => a.id === pick.otherAccountId);
  const category = categories.find((c) => c.id === pick.categoryId);
  const when = s.occurred_at ?? s.received_at;
  const time = `${dayLabel(new Date(when), new Date())} ${fullDateTime(when).split(' · ')[1]}`;
  const who = s.counterparty ? `${out ? 'To' : 'From'} ${s.counterparty}` : out ? 'Money out' : 'Money in';
  const details = [
    i.fee ? `Fee ${formatCedis(i.fee)}${i.parsed.feeStated ? '' : ' (worked out)'}` : null,
    i.elevy ? `E-levy ${formatCedis(i.elevy)}` : null,
    s.balance_after != null ? `Balance ${formatCedis(s.balance_after)}` : null,
  ].filter(Boolean);

  return (
    <Card>
      <View style={styles.cardBody}>
        <View style={styles.from}>
          {account ? <AccountIcon initial={account.initial} color={account.color} size={24} /> : null}
          <AppText variant="caption">
            {account?.name ?? (i.sms.provider === 'gcb' ? 'Which account?' : 'Which wallet?')} · {i.sms.channel === 'notification' ? 'GCB app' : 'SMS'} · {time}
          </AppText>
        </View>
        {i.candidates.length > 1 ? (
          // Stays visible so a wrong pick can be changed; picking re-checks for that wallet.
          <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Which wallet was this?">
            {i.candidates.map((a) => (
              <Chip key={a.id} label={a.name} selected={pick.accountId === a.id} onPress={() => onPickWallet(a.id)} />
            ))}
          </View>
        ) : null}

        <View style={styles.amountRow} accessible accessibilityLabel={`${out ? 'Money out' : 'Money in'}, ${formatCedis(s.amount ?? 0)}`}>
          <AppText variant="currency" color={out ? colors.muted : colors.positive}>
            {out ? '−' : '+'}GH₵
          </AppText>
          <AppText variant="title" color={out ? colors.ink : colors.positive}>
            {formatCedis(s.amount ?? 0, { symbol: false })}
          </AppText>
        </View>
        <AppText variant="bodyStrong">{who}</AppText>
        {details.length ? <AppText variant="caption">{details.join(' · ')}</AppText> : null}

        {i.match ? (
          <View style={styles.match}>
            <AppText variant="label">Looks like you already added this: “{i.match.label}”.</AppText>
            {i.match.asTransfer ? (
              <AppText variant="caption">“Same one” turns it into a transfer between your accounts.</AppText>
            ) : null}
          </View>
        ) : null}

        <View style={styles.chips}>
          <Chip
            label={
              pick.kind === 'transfer'
                ? `⇄ ${out ? 'To' : 'From'} ${other?.name ?? 'which account?'}`
                : category
                  ? `${category.emoji} ${category.name}`
                  : 'Pick a category'
            }
            accessibilityLabel={`${pick.kind === 'transfer' ? `Transfer ${out ? 'to' : 'from'} ${other?.name ?? 'which account'}` : (category?.name ?? 'No category')}. Change`}
            left={<Icon name="down" size={14} />}
            onPress={onChange}
          />
        </View>
        {whyText(i, pick) ? <AppText variant="caption">{whyText(i, pick)}</AppText> : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showRaw }}
          onPress={() => setShowRaw((v) => !v)}
          style={styles.rawToggle}>
          <AppText variant="caption">{showRaw ? 'Hide original message' : 'Original message'}</AppText>
        </Pressable>
        {showRaw ? <AppText variant="caption" style={styles.raw}>{s.body}</AppText> : null}

        <View style={styles.actions}>
          {i.match ? (
            <>
              <Button label="Add anyway" variant="soft" style={styles.flex} disabled={busy || !ready(pick)} onPress={onAdd} />
              <Button label="Same one" style={styles.flex} loading={busy} disabled={busy} onPress={onSame} />
            </>
          ) : (
            <>
              <Button label="Ignore" variant="soft" style={styles.flex} disabled={busy} onPress={onIgnore} />
              <Button label="Add it" style={styles.flex} loading={busy} disabled={!ready(pick)} onPress={onAdd} />
            </>
          )}
        </View>
      </View>
    </Card>
  );
}

/** Pick a category, or "This was a transfer" to one of your own accounts. */
function ChoiceSheet({
  item,
  pick,
  accounts,
  categories,
  onPick,
  onClose,
}: {
  item: InboxItem;
  pick: Pick;
  accounts: Account[];
  categories: Category[];
  onPick: (p: Pick) => void;
  onClose: () => void;
}) {
  const out = item.sms.direction === 'out';
  const kind = out ? 'expense' : 'income';
  // Not the wallet itself, nor (while it's unsure) any of the wallets it could be.
  const others = accounts.filter((a) => a.id !== pick.accountId && (pick.accountId != null || !item.candidates.some((c) => c.id === a.id)));
  return (
    <Sheet visible title={out ? 'What was it for?' : 'What was it?'} onClose={onClose}>
      <View style={styles.grid}>
        {categories
          .filter((c) => c.kind === kind)
          .map((c) => (
            <Chip
              key={c.id}
              label={`${c.emoji} ${c.name}`}
              selected={pick.kind !== 'transfer' && pick.categoryId === c.id}
              onPress={() => onPick({ ...pick, kind, categoryId: c.id, otherAccountId: null })}
            />
          ))}
      </View>
      <AppText variant="label" muted style={styles.section}>
        This was a transfer {out ? 'to' : 'from'} my own account
      </AppText>
      {others.map((a) => (
        <Pressable
          key={a.id}
          accessibilityRole="button"
          accessibilityState={{ selected: pick.kind === 'transfer' && pick.otherAccountId === a.id }}
          onPress={() => onPick({ ...pick, kind: 'transfer', categoryId: null, otherAccountId: a.id })}
          style={({ pressed }) => [styles.accountRow, pressed && { backgroundColor: colors.canvas }]}>
          <AccountIcon initial={a.initial} color={a.color} />
          <AppText variant="bodyStrong" style={styles.flex}>
            {a.name}
          </AppText>
          {pick.kind === 'transfer' && pick.otherAccountId === a.id ? <Icon name="check" size={18} /> : null}
        </Pressable>
      ))}
      <AppText variant="caption">I’ll remember this and suggest it next time.</AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  start: { alignSelf: 'flex-start' },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  empty: { alignItems: 'center', gap: space[3], padding: space[8] },
  say: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4], borderRadius: radius.card, backgroundColor: colors.violetWash },
  cardBody: { padding: space[5], gap: space[2] },
  from: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: space[1], marginTop: space[1] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[1] },
  match: { padding: space[3], borderRadius: radius.md, backgroundColor: palette.honey.tint },
  rawToggle: { minHeight: 36, justifyContent: 'center' },
  raw: { padding: space[3], borderRadius: radius.md, backgroundColor: colors.canvas },
  actions: { flexDirection: 'row', gap: space[3], marginTop: space[2] },
  section: { marginTop: space[2] },
  notice: { gap: space[3], padding: space[4], borderRadius: radius.card, backgroundColor: palette.sky.tint },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 56, marginHorizontal: -space[5], paddingHorizontal: space[5] },
});

/**
 * DEVELOPMENT, web preview only (no SMS there): a few messages with made-up names, so the
 * Review screen can be seen and checked. Never shown on the phone.
 */
async function loadSamples(db: Parameters<typeof saveCapturedSms>[0]) {
  const now = Date.now();
  const d = new Date(now - 60 * 60 * 1000);
  // Fresh IDs each time, so the samples can be loaded again after they've been handled.
  const id = String(now).slice(-8);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
  await saveCapturedSms(db, [
    {
      address: 'T-CASH',
      body: `00000155${id} Confirmed. GHS5.00 sent to 0241234567 - AKOSUA MENSAH on MTN MOBILE MONEY on ${stamp}. Your Telecel Cash balance is GHS267.82. You were charged GHS0.00. Your E-levy charge is GHS0.00. Reference: lunch.`,
      date: now - 60 * 60 * 1000,
      simSlot: 1,
    },
    {
      address: 'MobileMoney',
      body: `Payment received for GHS 10.00 from KWAME ASANTE Current Balance: GHS 812.40 . Available Balance: GHS 812.40. Reference: 1. Transaction ID: 1${id}. TRANSACTION FEE: 0.00`,
      date: now - 30 * 60 * 1000,
      simSlot: 0,
    },
    {
      address: 'MobileMoney',
      body: `Payment made for GHS 86.00 to KFC OSU Current Balance: GHS 726.40 . Available Balance: GHS 726.40. Reference: . Transaction ID: 2${id}. Fee charged: GHS 0.00 Tax charged: 0.`,
      date: now - 10 * 60 * 1000,
      simSlot: 0,
    },
    {
      address: 'MobileMoney',
      body: `Payment made for GHS 12.00 to AKOSUA MENSAH Current Balance: GHS 713.90 . Available Balance: GHS 713.90. Reference: trotro fare. Transaction ID: 3${id}. Fee charged: GHS 0.50 Tax charged: 0.`,
      date: now - 5 * 60 * 1000,
      simSlot: 0,
    },
  ]);
}
