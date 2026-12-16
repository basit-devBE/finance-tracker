import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Card, Divider } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { ListRow } from '@/components/ListRow';
import { listAccounts } from '@/db/accounts';
import { getBudgetForCategory, hasAnyBudget } from '@/db/budgets';
import { getCategory } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { madeFromNotification } from '@/db/sms';
import { deleteTransaction, getTransaction, type TransactionWithFees } from '@/db/transactions';
import type { Account, Category } from '@/db/types';
import { scheduleDelete } from '@/features/transactions/pendingDelete';
import { fullDateTime } from '@/lib/dates';
import { formatCedis } from '@/lib/money';
import { colors, palette, radius, space, type PaletteName } from '@/theme/tokens';

type Loaded = {
  t: TransactionWithFees;
  category: Category | null;
  accounts: Map<number, Account>;
  /** An expense in a category without a budget, while other budgets exist. */
  outsideBudgets: boolean;
  /** Made from a GCB app notification rather than an SMS. */
  fromNotification: boolean;
};

/** One transaction (mockup txn-detail): what, when, where, fees; edit or delete. */
export default function TransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState(false);
  const removing = useRef(false);

  // Reload on focus so it shows the changes after Edit.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        const t = await getTransaction(db, Number(id));
        if (!alive) return;
        if (!t) return router.back();
        const [category, accounts, anyBudget, ownBudget, fromNotification] = await Promise.all([
          t.category_id != null ? getCategory(db, t.category_id) : Promise.resolve(null),
          listAccounts(db, { includeArchived: true }),
          hasAnyBudget(db),
          t.kind === 'expense' && t.category_id != null ? getBudgetForCategory(db, t.category_id) : Promise.resolve(null),
          t.source === 'sms' ? madeFromNotification(db, t.id) : Promise.resolve(false),
        ]);
        if (alive) {
          setData({
            t,
            category,
            accounts: new Map(accounts.map((a) => [a.id, a])),
            outsideBudgets: t.kind === 'expense' && anyBudget && !ownBudget && !category?.hidden,
            fromNotification,
          });
        }
      })().catch((e) => {
        console.error('Transaction failed to load', e);
        if (alive) setLoadError(true);
      });
      return () => {
        alive = false;
      };
    }, [db, id]),
  );

  const editButton = data ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Edit"
      hitSlop={8}
      onPress={() => router.push({ pathname: '/add', params: { id: String(data.t.id) } })}
      style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}>
      <Icon name="edit" size={20} />
    </Pressable>
  ) : null;

  if (!data) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar />
        {loadError ? (
          <AppText muted style={styles.message}>
            Couldn’t open this transaction. Go back and try again.
          </AppText>
        ) : null}
      </SafeAreaView>
    );
  }

  const { t, category, accounts } = data;
  const from = accounts.get(t.account_id);
  const to = t.to_account_id != null ? accounts.get(t.to_account_id) : undefined;
  const name = (a?: Account) => (a ? `${a.name}${a.archived_at != null ? ' (archived)' : ''}` : 'Removed account');
  const written = t.payee?.trim() || t.note?.trim(); // same order as lists (spec §2.3)
  const headline =
    t.kind === 'transfer'
      ? `${from?.name ?? 'Account'} → ${to?.name ?? 'account'}`
      : (written ?? category?.name ?? (t.kind === 'income' ? 'Income' : 'Expense'));
  const tint = t.kind === 'transfer' ? colors.canvas : (palette[category?.color as PaletteName]?.tint ?? colors.canvas);
  const sign = t.kind === 'income' ? '+' : t.kind === 'expense' ? '−' : '';
  const label = written ?? (t.kind === 'transfer' ? 'Transfer' : (category?.name ?? 'Transaction'));

  // Spec §3.2: dated before the account was added, so it's already in the opening balance.
  const backdated = [from, to].filter((a): a is Account => !!a && t.occurred_at < a.opening_at);

  const remove = () => {
    if (removing.current) return; // a double tap must not skip the Undo window
    removing.current = true;
    // Hidden straight away; really deleted after the 5-second Undo window (UndoToast).
    scheduleDelete(t.id, label, () => deleteTransaction(db, t.id));
    router.back();
  };

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar right={editButton} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.head}>
          <View style={[styles.tile, { backgroundColor: tint }]}>
            <AppText style={styles.emoji}>{t.kind === 'transfer' ? '⇄' : (category?.emoji ?? '•')}</AppText>
          </View>
          <View style={styles.amountRow}>
            <AppText variant="currency" style={styles.cur}>
              {sign}GH₵
            </AppText>
            <AppText variant="hero" color={t.kind === 'income' ? colors.positive : colors.ink}>
              {formatCedis(t.amount, { symbol: false })}
            </AppText>
          </View>
          <AppText variant="bodyStrong" accessibilityRole="header" style={styles.center}>
            {headline}
          </AppText>
          <AppText variant="caption">{fullDateTime(t.occurred_at)}</AppText>
        </View>

        <Card>
          {t.kind === 'transfer' ? (
            <>
              <ListRow title="From" value={name(from)} />
              <Divider />
              <ListRow title="To" value={name(to)} />
            </>
          ) : (
            <>
              <ListRow
                title="Category"
                value={category ? `${category.emoji} ${category.name}${category.archived_at != null ? ' (archived)' : ''}` : 'None'}
              />
              <Divider />
              <ListRow title={t.kind === 'income' ? 'Received in' : 'Paid with'} value={name(from)} />
            </>
          )}
          {t.kind !== 'income' || t.fee > 0 ? (
            <>
              <Divider />
              <ListRow title="Fee" value={formatCedis(t.fee)} />
            </>
          ) : null}
          {t.elevy > 0 ? (
            <>
              <Divider />
              <ListRow title="E-levy" value={formatCedis(t.elevy)} />
            </>
          ) : null}
          {t.payee && t.note ? (
            <>
              <Divider />
              <ListRow title={t.kind === 'income' ? 'From' : 'To'} value={t.payee} />
            </>
          ) : null}
          {t.note ? (
            <>
              <Divider />
              <ListRow title="Note" value={t.note} />
            </>
          ) : null}
          <Divider />
          <ListRow title="Added" value={t.source !== 'sms' ? 'By you' : data.fromNotification ? 'From the GCB app' : 'From SMS'} />
        </Card>

        {data.outsideBudgets ? (
          <AppText variant="caption" style={styles.center}>
            {category?.name ?? 'This category'} has no budget, so this was outside your budgets. It still counts towards
            your monthly plan.
          </AppText>
        ) : null}
        {backdated.length ? (
          <AppText variant="caption" style={styles.center}>
            Before you added {backdated.map((a) => a.name).join(' and ')}, so{' '}
            {backdated.length > 1 ? 'their balances didn’t' : 'its balance didn’t'} change.
          </AppText>
        ) : null}
        {t.fee + t.elevy > 0 && t.kind !== 'income' ? (
          <AppText variant="caption" style={styles.center}>
            {t.kind === 'transfer'
              ? `Only the ${formatCedis(t.fee + t.elevy)} in fees counts as spending.`
              : `${formatCedis(t.amount + t.fee + t.elevy)} left your account in total.`}
          </AppText>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityHint="You can undo for a few seconds"
          onPress={remove}
          style={({ pressed }) => [styles.delete, pressed && { opacity: 0.6 }]}>
          <AppText variant="bodyStrong" color={colors.dangerText}>
            Delete transaction
          </AppText>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  message: { padding: space[6], textAlign: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  head: { alignItems: 'center', gap: space[1], paddingBottom: space[4] },
  tile: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: space[2] },
  emoji: { fontSize: 26, lineHeight: 32 },
  amountRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[1] },
  cur: { marginTop: space[2] },
  center: { textAlign: 'center' },
  delete: { alignSelf: 'center', minHeight: 48, paddingHorizontal: space[5], justifyContent: 'center', borderRadius: radius.full, marginTop: space[4] },
});
