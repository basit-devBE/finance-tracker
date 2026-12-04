import type { ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, radius, space } from '@/theme/tokens';

/** Selectable pill (mockup .chip / .chip.sel). */
export function Chip({
  label,
  selected,
  onPress,
  left,
  accessibilityLabel,
}: {
  /** Omit for an icon/colour-only chip (then accessibilityLabel is required). */
  label?: string;
  selected?: boolean;
  onPress: () => void;
  left?: ReactNode;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.pressed]}>
      {left}
      {label ? (
        <AppText variant="label" color={selected ? colors.onInk : colors.ink}>
          {label}
        </AppText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[1],
    minHeight: 44, // touch target
    paddingHorizontal: space[4],
    borderRadius: radius.full,
    backgroundColor: colors.canvas,
  },
  selected: { backgroundColor: colors.ink },
  pressed: { opacity: 0.8 },
});
