import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { Fab } from '@/components/Fab';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { TxRow } from '@/components/TxRow';
import { listAccounts } from '@/db/accounts';
import { useDb } from '@/db/DbProvider';
import { getMonthStartDay } from '@/db/settings';
import { listTransactions, type ListedTransaction } from '@/db/transactions';
import type { TxKind } from '@/db/types';
import { InboxBanner } from '@/features/sms/InboxBanner';
import { usePendingDelete } from '@/features/transactions/usePendingDelete';
import { formatCedis } from '@/lib/money';
import { periodFor, periodName, previousPeriod, type Period } from '@/lib/period';
import { groupByDay } from '@/lib/txDisplay';
import { colors, fonts, fontSize, radius, space } from '@/theme/tokens';

const TYPES: { kind: TxKind | null; label: string }[] = [
  { kind: null, label: 'All' },
  { kind: 'expense', label: 'Spent' },
  { kind: 'income', label: 'Received' },
  { kind: 'transfer', label: 'Transfers' },
];
const PAGE = 100;

type MonthOption = { key: string; label: string; period: Period | null };

/** Last 12 budget months (named like the rest of the app) plus "All time". */
function monthOptions(startDay: number, now: Date): MonthOption[] {
  const out: MonthOption[] = [];
  let p = periodFor(now, startDay);
  for (let i = 0; i < 12; i++) {
    const year = new Date(p.end.getTime() - 1).getFullYear();
    const name = periodName(p);
    out.push({
      key: String(p.start.getTime()),
      label: i === 0 ? `This month (${name})` : year === now.getFullYear() ? name : `${name} ${year}`,
      period: p,
    });
    p = previousPeriod(p, startDay);
  }
  out.push({ key: 'all', label: 'All time', period: null });
  return out;
}

/** Every transaction, grouped by day (mockup activity), with search and filters. */
export default function ActivityScreen() {
  const db = useDb();
  const pending = usePendingDelete();
  const [startDay, setStartDay] = useState<number | null>(null);
  const [monthKey, setMonthKey] = useState<string | null>(null);
  const [kind, setKind] = useState<TxKind | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ListedTransaction[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [accounts, setAccounts] = useState<Map<number, string>>(new Map());
  const [loadFailed, setLoadFailed] = useState(false);
  const [monthSheet, setMonthSheet] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [today, setToday] = useState(() => new Date());

  // Wait a moment after typing before searching.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setLimit(PAGE);
    }, 200);
    return () => clearTimeout(t);
  }, [search]);

  // Coming back from Add / details / Settings: refresh.
  useFocusEffect(
    useCallback(() => {
      setFocusTick((n) => n + 1);
      setToday(new Date());
    }, []),
  );

  // Rebuilt on focus too, so "This month" moves on if the app stays open past a month's end.
  const options = useMemo(() => (startDay ? monthOptions(startDay, today) : []), [startDay, today]);
  const month = options.find((o) => o.key === monthKey) ?? options[0];

  useEffect(() => {
    let alive = true;
    (async () => {
      const day = await getMonthStartDay(db);
      if (!alive) return;
      if (day !== startDay) {
        setStartDay(day);
        setMonthKey(null); // the months moved; back to this month
        return;
      }
      const period = month?.period;
      const [list, accs] = await Promise.all([
        listTransactions(db, {
          from: period?.start.getTime(),
          to: period?.end.getTime(),
          kind: kind ?? undefined,
          search: query,
          limit,
        }),
        listAccounts(db, { includeArchived: true }),
      ]);
      if (!alive) return;
      setRows(list);
      setAccounts(new Map(accs.map((a) => [a.id, a.name])));
      setLoadFailed(false);
    })().catch((e) => {
      console.error('Activity failed to load', e);
      if (alive) setLoadFailed(true);
    });
    return () => {
      alive = false;
    };
    // `pending` is a dependency so the list refreshes once a delete finishes.
  }, [db, startDay, month, kind, query, limit, focusTick, pending]);

  const visible = useMemo(() => (rows ?? []).filter((r) => r.id !== pending?.id), [rows, pending]);
  const sections = useMemo(() => groupByDay(visible, new Date()), [visible]);
  const narrowed = kind != null || query.trim() !== '';

  const header = (
    <View style={styles.header}>
      <AppText variant="title" accessibilityRole="header" style={styles.title}>
        Activity
      </AppText>
      <View style={styles.search}>
        <Icon name="search" size={18} color={colors.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search transactions"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search transactions"
          returnKeyType="search"
          style={styles.searchInput}
        />
        {search ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSearch('')} style={styles.clear}>
            <Icon name="close" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.bleed}>
        {TYPES.map((t) => (
          <Chip
            key={t.label}
            label={t.label}
            selected={kind === t.kind}
            onPress={() => {
              setKind(t.kind);
              setLimit(PAGE);
            }}
          />
        ))}
        <Chip
          label={month ? (month.period ? periodName(month.period) : 'All time') : 'Month'}
          accessibilityLabel={`Month: ${month?.label ?? ''}. Change`}
          left={<Icon name="calendar" size={16} />}
          onPress={() => setMonthSheet(true)}
        />
      </ScrollView>
      <InboxBanner />
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <FlatList
        data={sections}
        keyExtractor={(d) => d.key}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (rows && rows.length >= limit) setLimit((l) => l + PAGE);
        }}
        renderItem={({ item: section }) => (
          <View>
            <View style={styles.day}>
              <AppText variant="label" muted accessibilityRole="header">
                {section.title}
              </AppText>
              <AppText variant="label" muted>
                {section.net === 0 ? formatCedis(0) : formatCedis(section.net, { signed: true })}
              </AppText>
            </View>
            <Card>
              {section.data.map((t, i) => (
                <View key={t.id}>
                  {i > 0 ? <Divider /> : null}
                  <TxRow
                    t={t}
                    accounts={accounts}
                    onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: String(t.id) } })}
                  />
                </View>
              ))}
            </Card>
          </View>
        )}
        ListEmptyComponent={
          rows == null ? (
            loadFailed ? (
              <AppText muted style={styles.empty}>
                Couldn’t load your transactions. Close the app and open it again.
              </AppText>
            ) : undefined
          ) : (
            <View style={styles.emptyBox}>
              <AppText muted style={styles.center}>
                {narrowed
                  ? 'Nothing matches.'
                  : month?.period
                    ? `Nothing in ${periodName(month.period)} yet. Tap Add to record an expense, income or transfer.`
                    : 'Nothing here yet. Tap Add to record an expense, income or transfer.'}
              </AppText>
              {narrowed ? (
                <Button
                  label="Clear filters"
                  variant="soft"
                  onPress={() => {
                    setSearch('');
                    setKind(null);
                  }}
                />
              ) : null}
            </View>
          )
        }
      />
      <Fab onPress={() => router.push('/add')} />

      <Sheet visible={monthSheet} title="Show" onClose={() => setMonthSheet(false)}>
        <View style={styles.monthList}>
          {options.map((o) => {
            const selected = o.key === month?.key;
            return (
              <Pressable
                key={o.key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setMonthKey(o.key);
                  setLimit(PAGE);
                  setMonthSheet(false);
                }}
                style={({ pressed }) => [styles.monthRow, pressed && { backgroundColor: colors.canvas }]}>
                <AppText variant={selected ? 'bodyStrong' : 'body'} style={styles.flex}>
                  {o.label}
                </AppText>
                {selected ? <Icon name="check" size={18} /> : null}
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  content: { paddingHorizontal: space[5], paddingBottom: 120 },
  header: { gap: space[3] },
  title: { marginTop: space[3], marginBottom: space[1] },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    height: 48,
    paddingHorizontal: space[4],
    borderRadius: radius.full,
    backgroundColor: colors.canvas,
  },
  clear: { width: 44, height: 44, marginRight: -space[3], alignItems: 'center', justifyContent: 'center' },
  searchInput: { flex: 1, fontFamily: fonts.body, fontSize: fontSize.md, color: colors.ink, paddingVertical: 0 },
  bleed: { marginHorizontal: -space[5], flexGrow: 0 },
  chips: { gap: space[2], paddingHorizontal: space[5] },
  day: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space[5], marginBottom: space[2], marginHorizontal: space[1] },
  empty: { padding: space[6], textAlign: 'center' },
  emptyBox: { alignItems: 'center', gap: space[3], padding: space[8] },
  monthList: { marginHorizontal: -space[5] },
  monthRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: space[5] },
});
