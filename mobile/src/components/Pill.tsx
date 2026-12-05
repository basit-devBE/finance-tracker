import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, palette, radius, space } from '@/theme/tokens';

export type PillTone = 'neutral' | 'mint' | 'lime' | 'honey' | 'coral';

const BG: Record<PillTone, string> = {
  neutral: colors.canvas,
  mint: palette.mint.tint,
  lime: palette.lime.tint,
  honey: palette.honey.tint,
  coral: palette.coral.tint,
};

/** Small rounded label (mockup .pill): "GH₵613.60 left", "13 days to go". */
export function Pill({ label, tone = 'neutral' }: { label: string; tone?: PillTone }) {
  return (
    <View style={[styles.pill, { backgroundColor: BG[tone] }]}>
      <AppText variant="label" color={tone === 'coral' ? colors.dangerText : colors.ink}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', paddingHorizontal: space[3], paddingVertical: space[1], borderRadius: radius.full },
});
