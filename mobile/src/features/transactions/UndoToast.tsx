import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { colors, radius, shadow, space } from '@/theme/tokens';

import { flushPendingDelete, undoDelete } from './pendingDelete';
import { usePendingDelete } from './usePendingDelete';

/**
 * "Deleted · Undo" bar shown for 5 seconds after a delete, above the tab bar and the Add button. Lives in the root
 * layout so it stays put while the details screen closes. Leaving the app finishes the delete.
 */
export function UndoToast() {
  const pending = usePendingDelete();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flushPendingDelete();
    });
    return () => sub.remove();
  }, []);

  // Not over the Add screen, where it would sit on the keypad. The delete still runs on time.
  if (!pending?.canUndo || pathname.startsWith('/add')) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + 168 }]}>
      <View style={styles.toast} accessibilityLiveRegion="polite">
        <AppText variant="label" color={colors.onInk} numberOfLines={1} style={styles.flex}>
          Deleted “{pending.label}”
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Undo delete"
          hitSlop={8}
          onPress={undoDelete}
          style={({ pressed }) => [styles.undo, pressed && { opacity: 0.6 }]}>
          <AppText variant="bodyStrong" color={colors.violet}>
            Undo
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space[4], right: space[4] },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    minHeight: 52,
    paddingLeft: space[5],
    paddingRight: space[3],
    borderRadius: radius.full,
    backgroundColor: colors.ink,
    ...shadow.lg,
  },
  flex: { flex: 1 },
  undo: { minHeight: 44, minWidth: 64, alignItems: 'center', justifyContent: 'center' },
});
