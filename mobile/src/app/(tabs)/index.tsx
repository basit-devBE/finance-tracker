import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Pebble, type PebbleMood } from '@/components/Pebble';
import { Screen } from '@/components/Screen';
import { budgetOverview, type Overview } from '@/db/budgets';
import { listCategories } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { formatCedis } from '@/lib/money';
import { colors, palette, radius, space } from '@/theme/tokens';

export default function HomeScreen() {
  const db = useDb();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [categoryCount, setCategoryCount] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Phase 2 check: real numbers from the on-device database.
  useEffect(() => {
    let alive = true;
    Promise.all([budgetOverview(db), listCategories(db)])
      .then(([o, cats]) => {
        if (!alive) return;
        setOverview(o);
        setCategoryCount(cats.length);
      })
      .catch((e) => {
        console.error('Home failed to load', e);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [db]);

  const month = overview?.periodName ?? new Date().toLocaleString('en-GB', { month: 'long' });
  const mood: PebbleMood = overview?.mood ?? 'okay';
  const [whole, pesewas] = formatCedis(overview?.spent ?? 0, { symbol: false }).split('.');

  return (
    <Screen>
      <View style={styles.hello}>
        <AppText variant="label" muted>
          Finance Tracker
        </AppText>
        <AppText variant="heading" accessibilityRole="header">
          Welcome
        </AppText>
      </View>

      <View style={styles.say}>
        <Pebble mood={mood} size={56} />
        <AppText style={styles.sayText}>
          Hi, I’m Pebble! Your data now lives safely on this phone. Adding money comes next.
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
        </View>
      </View>

      <View style={styles.pills}>
        <View style={[styles.pill, styles.pillLime]}>
          <AppText variant="label">
            {loadFailed
              ? 'Couldn’t load your data. Close and reopen the app.'
              : categoryCount == null
                ? 'Opening database…'
                : `Database ready · ${categoryCount} categories`}
          </AppText>
        </View>
      </View>
    </Screen>
  );
}

const PILL_HEIGHT = 30; // kit.css .pill

const styles = StyleSheet.create({
  hello: { marginTop: space[3], gap: space[1] },
  say: { flexDirection: 'row', alignItems: 'center', gap: space[3], marginTop: space[2] },
  sayText: { flex: 1 },
  amountRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[1], marginTop: space[2] },
  // Raises the currency symbol to sit near the top of the hero digits, as in the mockup.
  currency: { marginTop: space[2] },
  pills: { flexDirection: 'row', gap: space[2] },
  pill: {
    height: PILL_HEIGHT,
    paddingHorizontal: space[3],
    borderRadius: radius.full,
    justifyContent: 'center',
    backgroundColor: colors.canvas,
  },
  pillLime: { backgroundColor: palette.lime.solid },
});
