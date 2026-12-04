import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, shadow } from '@/theme/tokens';

/**
 * White card with the app's soft 32px corners. The outer view draws the shadow; the inner
 * view clips children (e.g. a pressed row's highlight) to the rounded corners, so the clip
 * never cuts off the shadow.
 */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.shadow, style]}>
      <View style={styles.clip}>{children}</View>
    </View>
  );
}

/** Hairline between rows inside a Card. */
export function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  shadow: { backgroundColor: colors.card, borderRadius: radius.card, borderCurve: 'continuous', ...shadow.md },
  clip: { borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
});
