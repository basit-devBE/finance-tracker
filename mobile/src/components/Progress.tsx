import { StyleSheet, View } from 'react-native';

import type { BudgetStatus } from '@/lib/budget';
import { colors, palette, radius } from '@/theme/tokens';

/** Spec §3.6 bar colours: ok = mint · warning = honey · over = coral. */
export const STATUS_COLOR: Record<BudgetStatus, string> = {
  ok: palette.mint.solid,
  warning: palette.honey.solid,
  over: palette.coral.solid,
};

/** A rounded progress bar (mockup .progress). `value` is 0–1 and is clamped. */
export function Progress({ value, status, height = 10 }: { value: number; status: BudgetStatus; height?: number }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2 }]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden>
      <View style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: STATUS_COLOR[status], borderRadius: height / 2 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { width: '100%', backgroundColor: colors.canvas, overflow: 'hidden', borderRadius: radius.full },
  fill: { height: '100%' },
});
