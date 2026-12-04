import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, palette, type PaletteName } from '@/theme/tokens';

/** The account's initial in a coloured rounded square (mockup .acc-ico). */
export function AccountIcon({ initial, color, size = 36 }: { initial: string; color: string; size?: number }) {
  const solid = palette[color as PaletteName]?.solid ?? palette.violet.solid;
  return (
    <View
      style={[styles.box, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: solid }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden>
      <AppText variant="label" color={colors.ink} style={{ fontSize: size * 0.42 }}>
        {initial}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});
