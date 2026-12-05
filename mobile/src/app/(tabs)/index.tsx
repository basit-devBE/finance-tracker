import { router, useFocusEffect, useNavigation } from 'expo-router';
import type { MaterialTopTabNavigationProp } from 'expo-router/js-top-tabs';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { Fab } from '@/components/Fab';
import { Icon } from '@/components/Icon';
import { Pebble, type PebbleMood } from '@/components/Pebble';
import { Pill } from '@/components/Pill';
import { Progress } from '@/components/Progress';
import { Screen } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { listAccounts } from '@/db/accounts';
import { allBalances } from '@/db/balances';
import { budgetOverview, type Overview } from '@/db/budgets';
import { useDb } from '@/db/DbProvider';
import { balanceDifferences, type BalanceCheck } from '@/db/smsInbox';
import { listTransactions, type ListedTransaction } from '@/db/transactions';
import type { Account } from '@/db/types';
import { MoodSheet } from '@/features/pebble/MoodSheet';
import { InboxBanner } from '@/features/sms/InboxBanner';
import { usePendingDelete } from '@/features/transactions/usePendingDelete';
import { budgetStatus } from '@/lib/budget';
import { formatCedis, formatCedisShort } from '@/lib/money';
import { outsideNote, overTip, pebbleSay } from '@/lib/pebbleSay';
import { periodName, type Period } from '@/lib/period';
import { colors, palette, radius, shadow, space } from '@/theme/tokens';

type HomeData = {
  overview: Overview;
  accounts: Account[];
  balances: Map<number, number>;
  recent: ListedTransaction[];
  /** Accounts whose SMS balance differs from the app's (spec §3.10). */
  differs: Map<number, BalanceCheck>;
  /** Every account, archived too, for naming old entries. */
  names: Map<number, string>;
};

/** Name of the month after this period, for "January is a fresh start". */
/** Home's overall bar: honey at 80% of the plan, coral past it (spec §3.6). */
const PLAN_WARN_PCT = 80;

function nextMonthName(p: Period) {
  const e = p.end;
  return periodName({ start: e, end: new Date(e.getFullYear(), e.getMonth() + 1, e.getDate()) });
}

function greeting(now: Date) {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function HomeScreen() {
  const db = useDb();
  const navigation = useNavigation<MaterialTopTabNavigationProp<Record<string, undefined>>>();
  // While a finger is on the Accounts row, pause tab swiping so the drag always scrolls the
  // tiles (owner request). Swiping anywhere else on Home still changes tab.
  const holdTiles = (holding: boolean) => navigation.setOptions({ swipeEnabled: !holding });
  const [data, setData] = useState<HomeData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = usePendingDelete();
  const [moodSheet, setMoodSheet] = useState(false);

  // Reload on focus, so new entries and edits made elsewhere show straight away.
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(useCallback(() => setFocusTick((n) => n + 1), []));
  useEffect(() => {
    let alive = true;
    Promise.all([
      budgetOverview(db),
      listAccounts(db),
      allBalances(db),
      listTransactions(db, { limit: 6 }),
      listAccounts(db, { includeArchived: true }),
      balanceDifferences(db),
    ])
      .then(([overview, accounts, balances, recent, all, differs]) => {
        if (!alive) return;
        setData({
          overview,
          accounts,
          balances,
          differs,
          recent,
          names: new Map(all.map((a) => [a.id, a.name])),
        });
        setLoadFailed(false);
      })
      .catch((e) => {
        console.error('Home failed to load', e);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
    // `pending`: refresh once a delete finishes (totals and balances change).
  }, [db, focusTick, pending]);

  // Leave out an entry waiting on its Undo, so deleting the only one updates straight away.
  const visible = (data?.recent ?? []).filter((t) => t.id !== pending?.id);
  const recent = visible.slice(0, 5);
  const hasTransactions = visible.length > 0;
  const overview = data?.overview;
  const said = data
    ? pebbleSay({
        mood: data.overview.mood,
        hasBudgets: data.overview.hasBudgets,
        hasTransactions,
        dayOfPeriod: data.overview.dayOfPeriod,
        daysToGo: data.overview.daysToGo,
        spent: data.overview.spent,
        plan: data.overview.plan,
        left: data.overview.left,
        perDay: data.overview.perDay,
        lines: data.overview.lines,
      })
    : null;
  // Only when the whole plan is used up (mockup home-over); single overs show on Budgets.
  const outside = overview?.hasBudgets ? outsideNote(overview.outside) : null;
  const tip = overview?.mood === 'over' ? overTip(overview.lines, nextMonthName(overview.period)) : null;


  const now = new Date();
  const month = data?.overview.periodName ?? now.toLocaleString('en-GB', { month: 'long' });
  const mood: PebbleMood = data?.overview.mood ?? 'okay';
  const [whole, pesewas] = formatCedis(data?.overview.spent ?? 0, {
    symbol: false,
  }).split('.');
  const total = data ? data.accounts.reduce((sum, a) => sum + (data.balances.get(a.id) ?? 0), 0) : 0;

  return (
    <Screen overlay={<Fab onPress={() => router.push('/add')} />}>
      <View style={styles.hello}>
        <View>
          <AppText variant="label" muted>
            {now.toLocaleDateString('en-GB', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </AppText>
          <AppText variant="heading" accessibilityRole="header">
            {data && !hasTransactions ? 'Welcome' : greeting(now)}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Settings"
          hitSlop={8}
          onPress={() => router.push('/settings')}
          style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}>
          <Icon name="gear" />
        </Pressable>
      </View>

      <View style={styles.say}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Pebble is feeling ${mood}. How Pebble feels`}
          onPress={() => setMoodSheet(true)}
          style={({ pressed }) => pressed && { opacity: 0.7 }}>
          <Pebble mood={mood} size={56} />
        </Pressable>
        <AppText style={styles.flex} accessibilityLiveRegion="polite">
          {loadFailed
            ? 'I couldn’t load your data. Close the app and open it again.'
            : said
              ? said.map((p, i) =>
                  p.bold ? (
                    <AppText key={i} variant="bodyStrong">
                      {p.text}
                    </AppText>
                  ) : (
                    p.text
                  ),
                )
              : ' '}
        </AppText>
      </View>

      <View>
        <AppText variant="label" muted>
          Spent in {month}
        </AppText>
        <View style={styles.amountRow}>
          <AppText variant="currency" style={styles.currency}>
            GH₵
          </AppText>
          <AppText variant="hero">
            {whole}.{pesewas}
          </AppText>
          {overview?.hasBudgets ? (
            <AppText variant="bodyStrong" muted style={styles.of}>
              of {formatCedisShort(overview.plan, { symbol: false })}
            </AppText>
          ) : null}
        </View>
        {overview?.hasBudgets ? (
          <View style={styles.plan}>
            <Progress
              value={overview.plan > 0 ? overview.spent / overview.plan : 1}
              status={budgetStatus(overview.spent, overview.plan, PLAN_WARN_PCT)}
              height={12}
            />
            <View style={styles.pills}>
              {(overview.left ?? 0) < 0 ? (
                <Pill tone="coral" label={`${formatCedis(-(overview.left ?? 0))} over your plan`} />
              ) : (
                <Pill tone="lime" label={`${formatCedis(overview.left ?? 0)} left in your plan`} />
              )}
              <Pill label={overview.daysToGo === 0 ? 'Last day' : `${overview.daysToGo} day${overview.daysToGo === 1 ? '' : 's'} to go`} />
            </View>
            {outside ? (
              <Pressable
                accessibilityRole="button"
                accessibilityHint="Opens Budgets"
                onPress={() => navigation.navigate('budgets')}
                style={({ pressed }) => [styles.outside, pressed && { opacity: 0.6 }]}>
                <AppText variant="label" muted>
                  {outside.text} It still counts towards your plan.
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {overview && overview.income > 0 ? <MoneyIn income={overview.income} spent={overview.spent} /> : null}
      </View>

      <InboxBanner />

      {tip ? (
        <View style={styles.tip}>
          <AppText variant="bodyStrong">{tip.title}</AppText>
          <AppText variant="label" muted>
            {tip.body}
          </AppText>
          <Button label="See budgets" variant="soft" size="sm" style={styles.tipButton} onPress={() => navigation.navigate('budgets')} />
        </View>
      ) : null}

      {data && (!hasTransactions || !overview?.hasBudgets) ? (
        <View style={styles.section}>
          <AppText variant="heading" accessibilityRole="header">
            Get started
          </AppText>
          <Card>
            {data.accounts.length > 0 ? (
              <Step
                done
                title="Add your accounts"
                subtitle={`${data.accounts.length} account${data.accounts.length === 1 ? '' : 's'} · ${formatCedis(total)}`}
                onPress={() => router.push('/settings')}
              />
            ) : (
              <Step
                n={1}
                title="Add an account"
                subtitle="Where you keep your money"
                onPress={() =>
                  router.push({
                    pathname: '/account/[id]',
                    params: { id: 'new' },
                  })
                }
              />
            )}
            <Divider />
            {hasTransactions ? (
              <Step done title="Add your first expense" subtitle="Done. Keep adding as you go" />
            ) : (
              <Step n={2} title="Add your first expense" subtitle="Or income, or a transfer" onPress={() => router.push('/add')} />
            )}
            <Divider />
            {overview?.hasBudgets ? (
              <Step done title="Set a monthly budget" subtitle="Done. Pebble is keeping an eye on it" />
            ) : (
              <Step
                n={3}
                title="Set a monthly budget"
                subtitle="Pebble keeps an eye on it for you"
                onPress={() => router.push('/budget/new')}
              />
            )}
          </Card>
        </View>
      ) : null}

      {data && data.accounts.length > 0 ? (
        <View style={styles.section}>
          <AppText variant="heading" accessibilityRole="header">
            Accounts
          </AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tiles}
            style={styles.tilesScroll}
            onTouchStart={() => holdTiles(true)}
            onTouchEnd={() => holdTiles(false)}
            onTouchCancel={() => holdTiles(false)}
            onScrollEndDrag={() => holdTiles(false)}>
            {data.accounts.map((a) => (
              <Pressable
                key={a.id}
                accessibilityRole="button"
                accessibilityLabel={`${a.name}, ${formatCedis(data.balances.get(a.id) ?? 0)}`}
                onPress={() =>
                  router.push({
                    pathname: '/account/[id]',
                    params: { id: String(a.id) },
                  })
                }
                style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}>
                <AccountIcon initial={a.initial} color={a.color} size={32} />
                <AppText variant="caption" numberOfLines={1}>
                  {a.name}
                </AppText>
                <AppText variant="bodyStrong">{formatCedis(data.balances.get(a.id) ?? 0)}</AppText>
                {data.differs.has(a.id) ? (
                  <AppText variant="caption" color={colors.dangerText}>
                    Check balance
                  </AppText>
                ) : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={[styles.section, styles.last]}>
        <View style={styles.sectionHead}>
          <AppText variant="heading" accessibilityRole="header">
            Recent
          </AppText>
          {recent.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="See all activity"
              hitSlop={8}
              onPress={() => navigation.navigate('activity')}
              style={({ pressed }) => [styles.seeAll, pressed && { opacity: 0.6 }]}>
              <AppText variant="label" color={colors.violetText}>
                See all
              </AppText>
            </Pressable>
          ) : null}
        </View>
        <Card>
          {recent.length ? (
            recent.map((t, i) => (
              <View key={t.id}>
                {i > 0 ? <Divider /> : null}
                <TxRow
                  t={t}
                  accounts={data!.names}
                  onPress={() =>
                    router.push({
                      pathname: '/transaction/[id]',
                      params: { id: String(t.id) },
                    })
                  }
                />
              </View>
            ))
          ) : (
            <AppText muted style={styles.empty}>
              Nothing yet. Your transactions will show up here.
            </AppText>
          )}
        </Card>
      </View>
      <MoodSheet visible={moodSheet} current={mood} onClose={() => setMoodSheet(false)} />
    </Screen>
  );
}

/** "↙ In GH₵2,500.00 · Kept GH₵2,400.50" under the spent total, once money has come in this month. */
function MoneyIn({ income, spent }: { income: number; spent: number }) {
  const kept = income - spent;
  return (
    <View
      style={styles.inRow}
      accessible
      accessibilityLabel={`Received ${formatCedis(income)} this month. ${kept < 0 ? `Spent ${formatCedis(-kept)} more than came in` : `Kept ${formatCedis(kept)}`}.`}>
      <View style={styles.inPill}>
        <AppText variant="label" color={colors.positive}>
          ↙ In {formatCedis(income)}
        </AppText>
      </View>
      <AppText variant="label" muted>
        ·
      </AppText>
      <AppText variant="label" color={kept < 0 ? colors.dangerText : colors.muted}>
        {kept < 0 ? `Over by ${formatCedis(-kept)}` : `Kept ${formatCedis(kept)}`}
      </AppText>
    </View>
  );
}

function Step({
  n,
  done,
  title,
  subtitle,
  onPress,
}: {
  n?: number;
  done?: boolean;
  title: string;
  subtitle: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View style={[styles.num, done && styles.numDone]}>
        {done ? <Icon name="check" size={14} /> : <AppText variant="label">{n}</AppText>}
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" color={onPress || done ? colors.ink : colors.muted}>
          {title}
        </AppText>
        <AppText variant="caption">{subtitle}</AppText>
      </View>
      {onPress ? <Icon name="chevron" size={18} color={colors.muted} /> : null}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}${done ? ', done' : ''}. ${subtitle}`}
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed && { backgroundColor: colors.canvas }]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.step} accessible accessibilityLabel={`${title}. ${subtitle}`}>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hello: {
    marginTop: space[3],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  say: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    marginTop: space[2],
  },
  inRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space[2], marginTop: space[2] },
  inPill: { paddingHorizontal: space[3], paddingVertical: space[1], borderRadius: radius.full, backgroundColor: palette.mint.tint },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[1],
    marginTop: space[2],
  },
  // Raises the currency symbol to sit near the top of the hero digits, as in the mockup.
  currency: { marginTop: space[2] },
  section: { gap: space[3], marginTop: space[2] },
  of: { alignSelf: 'flex-end', marginBottom: space[2] },
  plan: { gap: space[3], marginTop: space[4] },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  outside: { minHeight: 44, justifyContent: 'center' },
  tip: { gap: space[1], padding: space[5], borderRadius: radius.card, borderCurve: 'continuous', backgroundColor: palette.coral.tint },
  tipButton: { alignSelf: 'flex-start', marginTop: space[2], backgroundColor: colors.card },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  seeAll: { minHeight: 44, justifyContent: 'center' },
  // Room so the last rows can scroll clear of the Add button.
  last: { marginBottom: 72 },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: space[5],
    paddingVertical: space[4],
  },
  num: {
    width: 28,
    height: 28,
    borderRadius: radius.full,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numDone: { backgroundColor: palette.mint.solid },
  // Horizontal ScrollViews clip their content on Android, so give the tiles' soft shadow
  // room above and below (it extends ~12px down) and let it run past the screen padding.
  tilesScroll: { marginHorizontal: -space[5], marginVertical: -space[4] },
  tiles: {
    gap: space[3],
    paddingHorizontal: space[5],
    paddingTop: space[3],
    paddingBottom: space[8],
  },
  tile: {
    width: 148,
    gap: space[1],
    padding: space[4],
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
    ...shadow.md,
  },
  empty: { padding: space[6], textAlign: 'center' },
});
