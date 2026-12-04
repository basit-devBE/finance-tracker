import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, space } from '@/theme/tokens';

/** Carousel position dots for the Welcome slides. Tapping a dot jumps to that slide. */
export function StepDots({ step, total = 3, onSelect }: { step: number; total?: number; onSelect?: (step: number) => void }) {
  return (
    <View style={styles.row} accessibilityLabel={`Slide ${step} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityLabel={`Show slide ${i + 1} of ${total}`}
          accessibilityState={{ selected: i + 1 === step }}
          hitSlop={12}
          disabled={!onSelect}
          onPress={() => onSelect?.(i + 1)}
          style={[styles.dot, i + 1 === step && styles.active]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: space[2], marginBottom: space[5] },
  dot: { width: 7, height: 7, borderRadius: radius.full, backgroundColor: colors.trackOff },
  active: { width: 22, backgroundColor: colors.ink },
});
