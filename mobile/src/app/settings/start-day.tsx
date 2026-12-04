import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Chip } from '@/components/Chip';
import { useDb } from '@/db/DbProvider';
import { getMonthStartDay, setSetting } from '@/db/settings';
import { ordinal } from '@/lib/period';
import { colors, space } from '@/theme/tokens';

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

export default function StartDayScreen() {
  const db = useDb();
  const [current, setCurrent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One save at a time: a quick second tap must not trigger a second router.back().
  const saving = useRef(false);

  useEffect(() => {
    getMonthStartDay(db).then(setCurrent).catch((e) => console.error(e));
  }, [db]);

  const choose = async (day: number) => {
    if (saving.current) return;
    saving.current = true;
    setCurrent(day);
    setError(null);
    try {
      await setSetting(db, 'month_start_day', String(day));
      router.back();
    } catch (e) {
      console.error('Could not save start day', e);
      setError('Couldn’t save. Please try again.');
      saving.current = false;
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Month starts on" />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText muted>
          Pick the day your money month begins, for example your payday. Budgets reset on this day.
        </AppText>
        <View style={styles.grid}>
          {DAYS.map((d) => (
            <Chip
              key={d}
              label={ordinal(d)}
              selected={d === current}
              onPress={() => choose(d)}
              accessibilityLabel={`Start on the ${ordinal(d)}`}
            />
          ))}
        </View>
        {error ? (
          <AppText variant="label" color={colors.dangerText} accessibilityLiveRegion="polite">
            {error}
          </AppText>
        ) : null}
        <AppText variant="caption">
          Days 29–31 aren’t offered because short months don’t have them. Changing the day starts carry-over
          afresh for the first new month.
        </AppText>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[5] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
