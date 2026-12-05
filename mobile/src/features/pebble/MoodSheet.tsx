import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Pebble, type PebbleMood } from '@/components/Pebble';
import { Sheet } from '@/components/Sheet';
import { colors, radius, space } from '@/theme/tokens';

/** Spec §3.7 in plain words (mockup moods). */
const MOODS: { mood: PebbleMood; name: string; when: string }[] = [
  { mood: 'happy', name: 'Happy', when: 'Spending is behind the pace of the month. Plenty left.' },
  { mood: 'okay', name: 'Okay', when: 'Right on pace, or nothing to judge yet (no budgets, or the first days of the month).' },
  { mood: 'worried', name: 'Worried', when: 'Spending is ahead of the pace of the month, or one budget has gone over.' },
  { mood: 'over', name: 'Over', when: 'The month’s plan is used up. Kind, never scolding: we ease off together.' },
];

/** "How Pebble feels": opened by tapping Pebble on Home. The current mood is highlighted. */
export function MoodSheet({ visible, current, onClose }: { visible: boolean; current: PebbleMood; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="How Pebble feels">
      <AppText variant="label" muted>
        Pebble compares what you’ve spent with how far into the month we are.
      </AppText>
      <View style={styles.list}>
        {MOODS.map((m) => {
          const now = m.mood === current;
          return (
            <View
              key={m.mood}
              style={[styles.row, now && styles.now]}
              accessible
              accessibilityLabel={`${m.name}${now ? ', how Pebble feels now' : ''}. ${m.when}`}>
              <Pebble mood={m.mood} size={44} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">
                  {m.name}
                  {now ? <AppText variant="caption"> · now</AppText> : null}
                </AppText>
                <AppText variant="caption">{m.when}</AppText>
              </View>
            </View>
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: space[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[3], borderRadius: radius.lg },
  now: { backgroundColor: colors.violetWash },
});
