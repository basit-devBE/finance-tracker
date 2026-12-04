import { router } from 'expo-router';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { validateDraftAccounts, type DraftAccount } from '@/db/onboarding';
import { useOnboardingDraft } from '@/features/onboarding/draft';
import { StepDots } from '@/features/onboarding/StepDots';
import { SwipeSteps } from '@/features/onboarding/SwipeSteps';
import { initialOf } from '@/lib/initial';
import { colors, fonts, fontSize, palette, radius, space } from '@/theme/tokens';

/**
 * "Where do you keep your money?" — one simple row per account, as in the mockup:
 * icon, name, a small balance field, and a switch. Wallet numbers and names on accounts
 * are optional extras that live on the Edit account screen, to keep first launch calm.
 */
export default function AccountsStep() {
  const { accounts, setAccounts, errors, setErrors } = useOnboardingDraft();

  const update = (key: string, patch: Partial<DraftAccount>) => {
    setAccounts((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));
    const rest = Object.fromEntries(Object.entries(errors).filter(([k]) => !k.startsWith(`${key}.`) && k !== 'accounts'));
    if (Object.keys(rest).length !== Object.keys(errors).length) setErrors(rest);
  };

  const addCustom = () => {
    const n = accounts.filter((a) => a.key.startsWith('custom')).length + 1;
    setAccounts((prev) => [
      ...prev,
      { key: `custom${n}`, name: '', kind: 'other', provider: null, initial: '?', color: 'violet', enabled: true, balanceText: '', phoneText: '' },
    ]);
  };

  const onContinue = () => {
    const found = validateDraftAccounts(accounts);
    setErrors(found);
    if (Object.keys(found).length === 0) router.push('/onboarding/sms');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <SwipeSteps onNext={onContinue} onBack={() => router.back()}>
      <AppBar />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AppText variant="hero" accessibilityRole="header" style={styles.title}>
            Where do you keep your money?
          </AppText>
          <AppText muted>Turn on the ones you use and type what’s in them today. You can change this later.</AppText>

          <Card style={styles.card}>
            {accounts.map((a, i) => {
              const isCustom = a.key.startsWith('custom');
              const label = a.name.trim() || 'New account';
              const error = errors[`${a.key}.name`] ?? errors[`${a.key}.balance`] ?? errors[`${a.key}.phone`];
              return (
                <View key={a.key}>
                  {i > 0 ? <Divider /> : null}
                  <View style={styles.row}>
                    <AccountIcon initial={isCustom ? initialOf(a.name) : a.initial} color={a.color} />
                    <View style={styles.flex}>
                      {isCustom ? (
                        <TextInput
                          value={a.name}
                          onChangeText={(name) => update(a.key, { name })}
                          placeholder="Account name"
                          placeholderTextColor={colors.muted}
                          accessibilityLabel="New account name"
                          style={styles.nameInput}
                        />
                      ) : (
                        <AppText variant="bodyStrong" numberOfLines={1}>
                          {a.name}
                        </AppText>
                      )}
                    </View>
                    {a.enabled ? (
                      <View style={[styles.balance, !!errors[`${a.key}.balance`] && styles.balanceError]}>
                        <AppText variant="caption">GH₵</AppText>
                        <TextInput
                          value={a.balanceText}
                          onChangeText={(balanceText) => update(a.key, { balanceText })}
                          placeholder="0.00"
                          placeholderTextColor={colors.muted}
                          keyboardType="decimal-pad"
                          accessibilityLabel={`${label} balance now, in cedis`}
                          accessibilityHint={error}
                          style={styles.balanceInput}
                        />
                      </View>
                    ) : null}
                    <Switch
                      accessibilityLabel={`Use ${label}`}
                      value={a.enabled}
                      onValueChange={(enabled) => update(a.key, { enabled })}
                      trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
                      thumbColor={colors.card}
                    />
                  </View>
                  {error ? (
                    <AppText variant="caption" color={colors.dangerText} style={styles.rowError} accessibilityLiveRegion="polite">
                      {error}
                    </AppText>
                  ) : null}
                </View>
              );
            })}
          </Card>

          {errors.accounts ? (
            <AppText variant="label" color={colors.dangerText} accessibilityLiveRegion="polite">
              {errors.accounts}
            </AppText>
          ) : null}
          <Button label="+ Add another account" variant="soft" onPress={addCustom} />
          <AppText variant="caption" style={styles.note}>
            Leave a balance empty if it’s zero. You can add your wallet numbers later in Settings.
          </AppText>
        </ScrollView>
        <View style={styles.bottom}>
          <StepDots step={2} />
          <Button label="Continue" size="lg" onPress={onContinue} />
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
  title: { fontSize: 34, lineHeight: 37, letterSpacing: -1 },
  card: { marginTop: space[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingLeft: space[5], paddingRight: space[3], minHeight: 68 },
  nameInput: { fontFamily: fonts.bodySemi, fontSize: fontSize.md, color: colors.ink, paddingVertical: space[2] },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[1],
    width: 116,
    minHeight: 44,
    paddingHorizontal: space[3],
    borderRadius: radius.sm,
    backgroundColor: colors.canvas,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  balanceError: { borderColor: colors.dangerText },
  balanceInput: { flex: 1, fontFamily: fonts.displayBold, fontSize: fontSize.sm, color: colors.ink, paddingVertical: space[1] },
  rowError: { paddingHorizontal: space[5], paddingBottom: space[3], marginTop: -space[1] },
  note: { textAlign: 'center' },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
});
