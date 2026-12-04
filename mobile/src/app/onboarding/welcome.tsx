import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Pebble } from '@/components/Pebble';
import { StepDots } from '@/features/onboarding/StepDots';
import { SwipeSteps } from '@/features/onboarding/SwipeSteps';
import { colors, space } from '@/theme/tokens';

export default function WelcomeScreen() {
  const next = () => router.push('/onboarding/accounts');
  return (
    <SafeAreaView style={styles.safe}>
      <SwipeSteps onNext={next}>
      <View style={styles.hero}>
        <Pebble mood="happy" size={140} />
        <AppText variant="hero" accessibilityRole="header" style={styles.title}>
          Money,{'\n'}calmly.
        </AppText>
        <AppText muted style={styles.sub}>
          Your MoMo, bank and cash in one place. Everything stays on your phone.
        </AppText>
      </View>
      <View style={styles.bottom}>
        <StepDots step={1} />
        <Button label="Get started" size="lg" onPress={next} />
      </View>
      </SwipeSteps>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[8], gap: space[4] },
  title: { textAlign: 'center', fontSize: 44, lineHeight: 46, marginTop: space[6] },
  sub: { textAlign: 'center', fontSize: 18, lineHeight: 25 },
  bottom: { paddingHorizontal: space[5], paddingBottom: space[6] },
});
