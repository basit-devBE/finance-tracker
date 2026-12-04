import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import { space } from '@/theme/tokens';

/** Top bar for pushed screens: back arrow, optional title, optional right-hand action. */
export function AppBar({ title, right, onBack }: { title?: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <View style={styles.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={8}
        onPress={onBack ?? (() => router.back())}
        style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}>
        <Icon name="back" />
      </Pressable>
      {title ? (
        <AppText variant="heading" accessibilityRole="header" style={styles.title} numberOfLines={1}>
          {title}
        </AppText>
      ) : (
        <View style={styles.title} />
      )}
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space[2], height: 56, paddingHorizontal: space[2] },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
});
