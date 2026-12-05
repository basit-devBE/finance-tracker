import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { Pebble } from '@/components/Pebble';
import { Screen } from '@/components/Screen';
import { useDb } from '@/db/DbProvider';
import { insightsFor, type Insights } from '@/db/insights';
import { usePendingDelete } from '@/features/transactions/usePendingDelete';
import { compactCedis, comparisonSay } from '@/lib/insightSay';
import { formatCedis, formatCedisShort } from '@/lib/money';
import { colors, palette, radius, space, type PaletteName } from '@/theme/tokens';

const BAR_AREA = 140;

/** How the month went (mockup insights; spec §3.8: one Month view, ‹ › to browse). */
export default function InsightsScreen() {
  const db = useDb();
  const pending = usePendingDelete();
  // The month shown, by its start (null = this month). Not "N months back": that would
  // silently shift to a different month on the 1st.
  const [monthKey, setMonthKey] = useState<number | null>(null);
  const [data, setData] = useState<Insights | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(useCallback(() => setFocusTick((n) => n + 1), []));

  useEffect(() => {
    let alive = true;
    insightsFor(db, monthKey)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setLoadFailed(false);
      })
      .catch((e) => {
        console.error('Insights failed to load', e);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
    // `pending`: refresh once a delete finishes.
  }, [db, monthKey, focusTick, pending]);

  if (loadFailed) {
    return (
      <Screen title="Insights">
        <AppText muted style={styles.center}>
          Couldn’t load your insights. Close the app and open it again.
        </AppText>
      </Screen>
    );
  }
  if (!data) return <Screen title="Insights">{null}</Screen>;

  // Show the year only when the month shown is named in a different year from this month.
  const showYear = data.year !== data.currentYear;
  const max = Math.max(...data.months.map((m) => m.spent), 1);
  const said = comparisonSay({ ...data.comparison, name: data.name });
  const goTo = (key: number) => setMonthKey(key === data.currentKey ? null : key);
  const prevKey = data.months.length > 1 ? data.months[data.months.length - 2].key : null;

  return (
    <Screen title="Insights">
      <View style={styles.switcher}>
        <ArrowButton
          label="Previous month"
          disabled={!data.canGoBack}
          onPress={() => prevKey != null && goTo(prevKey)}
          flip={false}
        />
        <View style={styles.monthName}>
          <AppText variant="heading" accessibilityRole="header">
            {showYear ? `${data.name} ${data.year}` : data.name}
          </AppText>
          <AppText variant="caption">{data.offset === 0 ? 'This month so far' : 'Whole month'}</AppText>
        </View>
        <ArrowButton
          label="Next month"
          disabled={data.offset === 0}
          // The month after starts where this one ends.
          onPress={() => goTo(data.period.end.getTime())}
          flip
        />
      </View>

      <View style={styles.say}>
        <Pebble
          mood={data.comparison.previousMonthTotal > 0 && data.comparison.spent <= data.comparison.previous ? 'happy' : 'okay'}
          size={44}
        />
        <AppText style={styles.flex}>
          {said.map((p, i) =>
            p.bold ? (
              <AppText key={i} variant="bodyStrong">
                {p.text}
              </AppText>
            ) : (
              p.text
            ),
          )}
        </AppText>
      </View>

      <Card>
        <View style={styles.cardBody}>
          <AppText variant="label" muted>
            Spent per month
          </AppText>
          <View style={styles.bars}>
            {data.months.map((m) => {
              const h = m.spent > 0 ? Math.max(6, (m.spent / max) * BAR_AREA) : 2;
              return (
                <Pressable
                  key={m.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${m.name}: ${formatCedis(m.spent)} spent`}
                  accessibilityState={{ selected: m.selected }}
                  accessibilityHint="Shows this month"
                  onPress={() => goTo(m.key)}
                  style={styles.barCol}>
                  <AppText variant="caption" numberOfLines={1} color={m.selected ? colors.ink : colors.muted}>
                    {compactCedis(m.spent)}
                  </AppText>
                  <View style={[styles.bar, { height: h, opacity: m.selected ? 1 : 0.45 }]} />
                  <AppText variant={m.selected ? 'label' : 'caption'} numberOfLines={1} color={m.selected ? colors.ink : colors.muted}>
                    {m.name.slice(0, 3)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Card>

      <View style={styles.three}>
        <Stat label="In" value={data.income} color={colors.positive} />
        <Stat label="Out" value={data.spent} />
        <Stat label="Kept" value={data.kept} color={data.kept < 0 ? colors.dangerText : colors.ink} />
      </View>
      <AppText variant="caption" style={styles.note}>
        Moving money between your own accounts isn’t counted as in or out.
      </AppText>

      <AppText variant="heading" accessibilityRole="header" style={styles.section}>
        Where it went
      </AppText>
      <Card>
        <View style={styles.cardBody}>
          {data.categories.length === 0 ? (
            <AppText muted>No spending in {data.name}.</AppText>
          ) : (
            <>
              <View style={styles.stack} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                {data.categories.map((c) => (
                  <View
                    key={c.categoryId}
                    style={{ flex: Math.max(c.spent, 1), backgroundColor: palette[c.color as PaletteName]?.solid ?? colors.muted }}
                  />
                ))}
              </View>
              {data.categories.map((c) => (
                <View
                  key={c.categoryId}
                  style={styles.catRow}
                  accessible
                  accessibilityLabel={`${c.name}, ${c.share} percent, ${formatCedis(c.spent)}`}>
                  <View style={[styles.dot, { backgroundColor: palette[c.color as PaletteName]?.solid ?? colors.muted }]} />
                  <AppText style={styles.flex} numberOfLines={1}>
                    {c.emoji} {c.name}
                  </AppText>
                  <AppText variant="caption" style={styles.pct}>
                    {c.share}%
                  </AppText>
                  <AppText variant="bodyStrong">{formatCedis(c.spent, { symbol: false })}</AppText>
                </View>
              ))}
            </>
          )}
        </View>
      </Card>
    </Screen>
  );
}

function ArrowButton({ label, disabled, onPress, flip }: { label: string; disabled: boolean; onPress: () => void; flip: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, disabled && styles.disabled, pressed && { opacity: 0.6 }]}>
      <View style={flip ? styles.flip : undefined}>
        <Icon name="back" size={20} />
      </View>
    </Pressable>
  );
}

function Stat({ label, value, color = colors.ink }: { label: string; value: number; color?: string }) {
  return (
    <View style={styles.statShadow}>
      <View style={styles.stat} accessible accessibilityLabel={`${label} ${formatCedis(value)}`}>
        <AppText variant="caption">{label}</AppText>
        <AppText variant="heading" color={color} numberOfLines={1} adjustsFontSizeToFit>
          {formatCedisShort(value, { symbol: false })}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  switcher: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthName: { alignItems: 'center' },
  arrow: { width: 48, height: 48, borderRadius: radius.full, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.35 },
  flip: { transform: [{ scaleX: -1 }] },
  say: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4], borderRadius: radius.card, backgroundColor: palette.sky.tint },
  cardBody: { padding: space[5], gap: space[3] },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: space[3], height: BAR_AREA + 48 },
  barCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 6, height: '100%' },
  bar: { width: '100%', borderRadius: 10, backgroundColor: colors.violet },
  three: { flexDirection: 'row', gap: space[2] },
  statShadow: { flex: 1, borderRadius: radius.lg, backgroundColor: colors.card, boxShadow: '0 1px 3px rgba(32, 32, 32, 0.04)' },
  stat: { paddingVertical: space[3], paddingHorizontal: space[4], gap: 2 },
  note: { marginHorizontal: space[1], marginTop: -space[2] },
  section: { marginTop: space[2] },
  stack: { flexDirection: 'row', height: 12, borderRadius: radius.full, overflow: 'hidden', gap: 2 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 36 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  pct: { minWidth: 36, textAlign: 'right' },
});
