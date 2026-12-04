import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ComingSoon } from '@/components/ComingSoon';
import { Pebble, type PebbleMood } from '@/components/Pebble';
import { Screen } from '@/components/Screen';
import { palette, radius, space } from '@/theme/tokens';

const moods: { mood: PebbleMood; label: string; tint: string }[] = [
  { mood: 'happy', label: 'Happy', tint: palette.mint.tint },
  { mood: 'okay', label: 'Okay', tint: palette.sky.tint },
  { mood: 'worried', label: 'Worried', tint: palette.honey.tint },
  { mood: 'over', label: 'Over', tint: palette.coral.tint },
];

export default function InsightsScreen() {
  return (
    <Screen title="Insights">
      <ComingSoon
        mood="happy"
        message="Charts of where your money went, month by month."
        phase="Arrives in Phase 6 · Insights and Pebble moods"
      />
      <AppText variant="heading" accessibilityRole="header" style={styles.section}>
        Pebble’s moods
      </AppText>
      <View style={styles.grid}>
        {moods.map(({ mood, label, tint }) => (
          <View key={mood} style={[styles.mood, { backgroundColor: tint }]}>
            <Pebble mood={mood} size={56} />
            <AppText variant="label">{label}</AppText>
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space[2] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[3] },
  mood: {
    flexBasis: '47%',
    flexGrow: 1,
    alignItems: 'center',
    gap: space[2],
    paddingVertical: space[4],
    borderRadius: radius.card,
  },
});
