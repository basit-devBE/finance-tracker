import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { TextField } from '@/components/TextField';
import { useDb } from '@/db/DbProvider';
import { completeOnboarding, OnboardingError } from '@/db/onboarding';
import { useOnboardingDraft } from '@/features/onboarding/draft';
import { StepDots } from '@/features/onboarding/StepDots';
import { SwipeSteps } from '@/features/onboarding/SwipeSteps';
import { colors, fonts, palette, radius, space } from '@/theme/tokens';

const PROMISES = [
  'Only messages from MTN MoMo and Telecel Cash',
  'Your messages never leave your phone',
  'You confirm each one before it’s added',
];

export default function SmsStep() {
  const db = useDb();
  const { accounts, ownerName, setOwnerName, setErrors } = useOnboardingDraft();
  const [saving, setSaving] = useState<'allow' | 'skip' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const finish = async (smsOptIn: boolean) => {
    setSaving(smsOptIn ? 'allow' : 'skip');
    setProblem(null);
    try {
      await completeOnboarding(db, { accounts, ownerName, smsOptIn });
      router.replace('/');
    } catch (e) {
      if (e instanceof OnboardingError) {
        // Something on the accounts step needs fixing (e.g. a phone number): show it there.
        setErrors(e.fieldErrors);
        router.back();
      } else {
        console.error('Onboarding failed to save', e);
        setProblem('Couldn’t save. Please try again.');
      }
    } finally {
      setSaving(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <SwipeSteps onBack={() => saving == null && router.back()}>
      <AppBar />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.demo} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.bubble}>
              <AppText variant="caption">
                <AppText variant="caption" color={colors.ink} style={styles.bold}>
                  Telecel Cash
                </AppText>{' '}
                · Confirmed. GHS5.00 sent to 024XXXXXXX - AKOSUA MENSAH on MTN MOBILE MONEY…
              </AppText>
            </View>
            <View style={styles.arrow}>
              <AppText variant="heading" color={colors.violet}>
                ↓
              </AppText>
            </View>
            <Card>
              <View style={styles.txn}>
                <View style={styles.cat}>
                  <AppText>↗️</AppText>
                </View>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">Akosua Mensah</AppText>
                  <AppText variant="caption">Sending · Telecel Cash</AppText>
                </View>
                <AppText variant="bodyStrong">−5.00</AppText>
              </View>
            </Card>
          </View>

          <AppText variant="hero" accessibilityRole="header" style={styles.title}>
            Let me read your MoMo texts
          </AppText>
          <AppText muted>I’ll turn payment messages into transactions, so you don’t have to type them.</AppText>

          <View style={styles.promises}>
            {PROMISES.map((p) => (
              <View key={p} style={styles.promise}>
                <View style={styles.tick}>
                  <Icon name="check" size={14} />
                </View>
                <AppText style={styles.flex}>{p}</AppText>
              </View>
            ))}
          </View>

          <TextField
            label="Your name on MoMo (optional)"
            value={ownerName}
            onChangeText={setOwnerName}
            placeholder="As it appears in your MoMo messages"
            autoCapitalize="characters"
            hint="So money you send to yourself counts as a transfer, not spending."
          />
          <AppText variant="caption">
            Android will ask for permission when SMS reading arrives in a later update. Until then you can add
            everything by hand.
          </AppText>
          {problem ? (
            <AppText variant="label" color={colors.dangerText} accessibilityLiveRegion="polite">
              {problem}
            </AppText>
          ) : null}
        </ScrollView>
        <View style={styles.bottom}>
          <StepDots step={3} />
          <Button label="Allow SMS access" size="lg" loading={saving === 'allow'} disabled={saving != null} onPress={() => finish(true)} />
          <Button label="Not now" variant="ghost" loading={saving === 'skip'} disabled={saving != null} onPress={() => finish(false)} />
        </View>
      </KeyboardAvoidingView>
      </SwipeSteps>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  content: { paddingHorizontal: space[5], paddingBottom: space[6], gap: space[4] },
  demo: { padding: space[5], borderRadius: radius.card, backgroundColor: palette.violet.tint },
  bubble: { backgroundColor: colors.card, padding: space[3], paddingHorizontal: space[4], borderRadius: 18, borderBottomLeftRadius: 6 },
  bold: { fontFamily: fonts.bodySemi }, // Android needs the weight's own font family
  arrow: { alignItems: 'center', paddingVertical: space[1] },
  txn: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4] },
  cat: { width: 40, height: 40, borderRadius: 12, backgroundColor: palette.violet.tint, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 34, lineHeight: 37, letterSpacing: -1, marginTop: space[2] },
  promises: { gap: space[3] },
  promise: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  tick: { width: 26, height: 26, borderRadius: 13, backgroundColor: palette.mint.tint, alignItems: 'center', justifyContent: 'center' },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[4], gap: space[1], backgroundColor: colors.paper },
});
