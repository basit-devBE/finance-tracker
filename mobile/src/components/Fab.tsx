import { Pressable, StyleSheet } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import { colors, radius, shadow, space } from '@/theme/tokens';

/** The floating "+ Add" pill at the bottom right of Home and Activity (mockup .fab). */
export function Fab({ onPress, label = 'Add' }: { onPress: () => void; label?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === 'Add' ? 'Add a transaction' : label}
      onPress={onPress}
      style={({ pressed }) => [styles.fab, pressed && styles.pressed]}>
      <Icon name="plus" size={20} color={colors.onInk} />
      <AppText variant="bodyStrong" color={colors.onInk}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: space[5],
    bottom: space[5],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    height: 56,
    paddingHorizontal: space[5],
    borderRadius: radius.full,
    backgroundColor: colors.ink,
    ...shadow.lg,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
});
