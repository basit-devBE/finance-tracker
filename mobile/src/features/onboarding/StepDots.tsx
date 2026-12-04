import { StyleSheet, View } from 'react-native';

import { colors, radius, space } from '@/theme/tokens';

/** "Step n of 3" dots from the onboarding mockups. */
export function StepDots({ step, total = 3 }: { step: number; total?: number }) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${total}`}
      accessibilityValue={{ min: 1, max: total, now: step }}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[styles.dot, i + 1 === step && styles.active]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: space[4] },
  dot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.line },
  active: { width: 20, backgroundColor: colors.ink },
});
