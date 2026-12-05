import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { CategoryTile } from '@/components/CategoryTile';
import { ListRow } from '@/components/ListRow';
import { Pebble } from '@/components/Pebble';
import { Pill, type PillTone } from '@/components/Pill';
import { Progress } from '@/components/Progress';
import { Screen } from '@/components/Screen';
import { budgetOverview, type BudgetLine, type Overview } from '@/db/budgets';
import { useDb } from '@/db/DbProvider';
import { usePendingDelete } from '@/features/transactions/usePendingDelete';
import { formatCedis, formatCedisShort, formatWholeCedis } from '@/lib/money';
import { outsideNote } from '@/lib/pebbleSay';
import { colors, space } from '@/theme/tokens';

const TONE: Record<BudgetLine['status'], PillTone> = { ok: 'mint', warning: 'lime', over: 'coral' };

/** This month's plan and every category budget (mockup budgets). */
export default function BudgetsScreen() {
  const db = useDb();
  const pending = usePendingDelete();
  const [data, setData] = useState<Overview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(useCallback(() => setFocusTick((n) => n + 1), []));

  useEffect(() => {
    let alive = true;
    budgetOverview(db)
      .then((o) => {
        if (!alive) return;
        setData(o);
        setLoadFailed(false);
      })
      .catch((e) => {
        console.error('Budgets failed to load', e);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
    // `pending`: refresh once a delete finishes.
  }, [db, focusTick, pending]);

  if (loadFailed) {
    return (
      <Screen title="Budgets">
        <AppText muted style={styles.center}>
          Couldn’t load your budgets. Close the app and open it again.
        </AppText>
      </Screen>
    );
  }
  if (!data) return <Screen title="Budgets">{null}</Screen>;

  if (!data.hasBudgets) {
    return (
      <Screen title="Budgets">
        <Card>
          <View style={styles.empty}>
            <Pebble mood="okay" size={72} />
            <AppText variant="heading" style={styles.center}>
              Plan your month
            </AppText>
            <AppText muted style={styles.center}>
              Set a monthly budget for the things you spend most on. I’ll keep an eye on them and tell you how it’s going.
            </AppText>
            <Button label="Set your first budget" onPress={() => router.push('/budget/new')} />
          </View>
        </Card>
        {data.spent > 0 ? (
          <AppText variant="caption" style={styles.center}>
            You’ve spent {formatCedis(data.spent)} so far in {data.periodName}.
          </AppText>
        ) : null}
      </Screen>
    );
  }

  const left = data.left ?? 0;
  const outside = outsideNote(data.outside);
  const days = data.daysToGo === 0 ? 'Last day of the month.' : `${data.daysToGo} day${data.daysToGo === 1 ? '' : 's'} to go.`;

  return (
    <Screen title="Budgets">
      <Card>
        <View style={styles.summary}>
          <AppText variant="label" muted>
            {data.periodName} · {formatCedisShort(data.plan)} planned
          </AppText>
          <View style={styles.leftRow}>
            <AppText variant="title" color={left < 0 ? colors.dangerText : colors.ink} style={styles.big}>
              {formatCedis(Math.abs(left))}
            </AppText>
            <AppText variant="bodyStrong" muted>
              {left < 0 ? 'over your plan' : 'left to spend'}
            </AppText>
          </View>
          <AppText variant="label" muted>
            {left > 0 && data.perDay
              ? `About ${formatWholeCedis(data.perDay)} a day ${data.daysToGo <= 1 ? 'until the month ends' : `for the next ${data.daysToGo} days`}.`
              : left > 0
                ? days
                : `Spent ${formatCedis(data.spent)} of ${formatCedisShort(data.plan)}. ${days}`}
          </AppText>
        </View>
      </Card>

      <View style={styles.sectionHead}>
        <AppText variant="heading" accessibilityRole="header">
          Categories
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Edit categories"
          onPress={() => router.push('/categories')}
          style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}>
          <AppText variant="label" color={colors.violetText}>
            Edit
          </AppText>
        </Pressable>
      </View>

      <Card>
        {data.lines.map((l, i) => (
          <View key={l.budgetId}>
            {i > 0 ? <Divider /> : null}
            <BudgetRow line={l} />
          </View>
        ))}
      </Card>

      {outside ? (
        <>
          <View style={styles.sectionHead}>
            <AppText variant="heading" accessibilityRole="header">
              Outside your budgets
            </AppText>
          </View>
          <AppText variant="label" muted style={styles.note}>
            {outside.text} It still comes out of your {formatCedisShort(data.plan)} plan.
          </AppText>
          <Card>
            {data.outside.map((c, i) => (
              <View key={c.categoryId}>
                {i > 0 ? <Divider /> : null}
                <ListRow
                  title={c.name}
                  subtitle="No budget · tap to set one"
                  value={formatCedis(c.spent)}
                  left={<CategoryTile emoji={c.emoji} color={c.color} size={36} />}
                  accessibilityLabel={`${c.name}, ${formatCedis(c.spent)} spent, no budget. Set a budget`}
                  onPress={() => router.push({ pathname: '/budget/[categoryId]', params: { categoryId: String(c.categoryId) } })}
                />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <Button label="+ New budget" variant="soft" onPress={() => router.push('/budget/new')} />
    </Screen>
  );
}

function BudgetRow({ line: l }: { line: BudgetLine }) {
  const pill = l.left < 0 ? `${formatCedisShort(-l.left, { symbol: false })} over` : `${formatCedisShort(l.left, { symbol: false })} left`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${l.name}: ${formatCedis(l.spent)} of ${formatCedisShort(l.limit)}, ${l.left < 0 ? `${formatCedis(-l.left)} over` : `${formatCedis(l.left)} left`}`}
      onPress={() => router.push({ pathname: '/budget/[categoryId]', params: { categoryId: String(l.categoryId) } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.canvas }]}>
      <View style={styles.rowTop}>
        <CategoryTile emoji={l.emoji} color={l.color} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {l.name}
          </AppText>
          <AppText variant="caption">
            {formatCedis(l.spent)} of {formatCedisShort(l.limit, { symbol: false })}
            {l.carry > 0 ? ` · ${formatCedisShort(l.carry)} carried over` : ''}
          </AppText>
        </View>
        <Pill label={pill} tone={TONE[l.status]} />
      </View>
      <Progress value={l.limit > 0 ? l.spent / l.limit : 1} status={l.status} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  empty: { alignItems: 'center', gap: space[3], padding: space[6] },
  summary: { padding: space[5], gap: space[1] },
  leftRow: { flexDirection: 'row', alignItems: 'baseline', gap: space[2], marginTop: space[1] },
  big: { fontSize: 36, lineHeight: 42 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space[2] },
  link: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  row: { gap: space[3], paddingHorizontal: space[5], paddingVertical: space[4] },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  note: { marginHorizontal: space[1] },
});
