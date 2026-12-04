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
        <AppText variant="bodyStrong">{message}</AppText>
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
    padding: space[5],
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    ...shadow.card,
  },
  text: { flex: 1, gap: space[1] },
});
