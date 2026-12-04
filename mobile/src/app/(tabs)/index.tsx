import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Pebble } from '@/components/Pebble';
import { Screen } from '@/components/Screen';
import { colors, palette, radius, space } from '@/theme/tokens';

export default function HomeScreen() {
  const month = new Date().toLocaleString('en-GB', { month: 'long' });

  return (
    <Screen>
      <View style={styles.hello}>
        <AppText variant="label" muted>
          Finance Tracker
        </AppText>
        <AppText variant="heading" accessibilityRole="header">
          Welcome
        </AppText>
      </View>

      <View style={styles.say}>
        <Pebble mood="happy" size={56} />
        <AppText style={styles.sayText}>
          Hi, I’m Pebble! The app shell is ready. Your money will show up here soon.
        </AppText>
      </View>

      <View>
        <AppText variant="label" muted>
          Spent in {month}
        </AppText>
        <View style={styles.amountRow}>
          <AppText variant="currency" style={styles.currency}>
            GH₵
          </AppText>
          <AppText variant="hero">0.00</AppText>
        </View>
      </View>

      <View style={styles.pills}>
        <View style={[styles.pill, styles.pillLime]}>
          <AppText variant="label">Phase 1 · App shell</AppText>
        </View>
      </View>
    </Screen>
  );
}

const PILL_HEIGHT = 30; // kit.css .pill

const styles = StyleSheet.create({
  hello: { marginTop: space[3], gap: space[1] },
  say: { flexDirection: 'row', alignItems: 'center', gap: space[3], marginTop: space[2] },
  sayText: { flex: 1 },
  amountRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[1], marginTop: space[2] },
  // Raises the currency symbol to sit near the top of the hero digits, as in the mockup.
  currency: { marginTop: space[2] },
  pills: { flexDirection: 'row', gap: space[2] },
  pill: {
    height: PILL_HEIGHT,
    paddingHorizontal: space[3],
    borderRadius: radius.full,
    justifyContent: 'center',
    backgroundColor: colors.canvas,
  },
  pillLime: { backgroundColor: palette.lime.solid },
});
