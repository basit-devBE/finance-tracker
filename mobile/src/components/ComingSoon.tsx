import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Pebble, type PebbleMood } from '@/components/Pebble';
import { colors, radius, shadow, space } from '@/theme/tokens';

type Props = {
  mood?: PebbleMood;
  message: string;
  phase: string;
};

/** Placeholder card for tabs whose features arrive in a later phase. */
export function ComingSoon({ mood = 'okay', message, phase }: Props) {
  return (
    <View style={styles.card}>
      <Pebble mood={mood} size={56} />
      <View style={styles.text}>
        <AppText>{message}</AppText>
        <AppText variant="caption">{phase}</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingVertical: space[5],
    paddingHorizontal: space[6],
    borderRadius: radius.card,
    borderCurve: 'continuous', // smoother "squircle" corners where supported
    backgroundColor: colors.card,
    ...shadow.md,
  },
  text: { flex: 1, gap: space[1] },
});
