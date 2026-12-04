import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, space } from '@/theme/tokens';

/**
 * Carousel position dots for the Welcome slides. Each dot sits in a 44px touch area (the
 * visible dot is drawn inside it); tapping one jumps to that slide.
 */
export function StepDots({ step, total = 3, onSelect }: { step: number; total?: number; onSelect?: (step: number) => void }) {
  return (
    <View style={styles.row}>
      {Array.from({ length: total }, (_, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityLabel={`Slide ${i + 1} of ${total}`}
          accessibilityState={{ selected: i + 1 === step }}
          disabled={!onSelect}
          onPress={() => onSelect?.(i + 1)}
          style={styles.target}>
          <View style={[styles.dot, i + 1 === step && styles.active]} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', marginBottom: space[3] },
  target: { minWidth: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: radius.full, backgroundColor: colors.trackOff },
  active: { width: 22, backgroundColor: colors.ink },
});
