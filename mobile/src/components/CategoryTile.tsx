import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, palette, type PaletteName } from '@/theme/tokens';

/** A category's emoji on its pale tint (mockup .cat). Decorative: the row says the name. */
export function CategoryTile({ emoji, color, size = 40 }: { emoji: string; color: string | null; size?: number }) {
  const tint = palette[color as PaletteName]?.tint ?? colors.canvas;
  return (
    <View
      style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: tint }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden>
      <AppText maxFontSizeMultiplier={1} style={{ fontSize: size * 0.45, lineHeight: size * 0.6 }}>{emoji}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center' },
});
