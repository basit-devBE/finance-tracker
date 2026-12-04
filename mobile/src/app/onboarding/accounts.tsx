import { router } from 'expo-router';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountIcon } from '@/components/AccountIcon';
import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { TextField } from '@/components/TextField';
import { validateDraftAccounts, type DraftAccount } from '@/db/onboarding';
import { useOnboardingDraft } from '@/features/onboarding/draft';
import { StepDots } from '@/features/onboarding/StepDots';
import { ACCOUNT_PRESETS } from '@/lib/accountPresets';
import { colors, palette, space } from '@/theme/tokens';

const hasPhone = (a: DraftAccount) => a.kind === 'momo' || ACCOUNT_PRESETS.some((p) => p.key === a.key && p.hasPhone);

export default function AccountsStep() {
  const { accounts, setAccounts, errors, setErrors } = useOnboardingDraft();

  const update = (key: string, patch: Partial<DraftAccount>) => {
    setAccounts((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));
    // Clear errors for the field being edited.
    const rest = Object.fromEntries(Object.entries(errors).filter(([k]) => !k.startsWith(`${key}.`) && k !== 'accounts'));
    if (Object.keys(rest).length !== Object.keys(errors).length) setErrors(rest);
  };

  const addCustom = () => {
    const n = accounts.filter((a) => a.key.startsWith('custom')).length + 1;
    setAccounts((prev) => [
      ...prev,
      {
        key: `custom${n}`,
        name: '',
        kind: 'other',
        provider: null,
        initial: '?',
        color: 'violet',
        enabled: true,
        balanceText: '',
        phoneText: '',
      },
    ]);
  };

  const onContinue = () => {
    // Custom accounts take their initial from the name they were given.
    setAccounts((prev) =>
      prev.map((a) => (a.key.startsWith('custom') ? { ...a, initial: Array.from(a.name.trim())[0]?.toUpperCase() ?? '?' } : a)),
    );
    const found = validateDraftAccounts(accounts);
    setErrors(found);
    if (Object.keys(found).length === 0) router.push('/onboarding/sms');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AppText variant="hero" accessibilityRole="header" style={styles.title}>
            Where do you keep your money?
          </AppText>
          <AppText muted>
            Turn on the ones you use and type what’s in them today. You can change this later.
          </AppText>

          <Card style={styles.card}>
            {accounts.map((a, i) => {
              const isCustom = a.key.startsWith('custom');
              return (
                <View key={a.key}>
                  {i > 0 ? <Divider /> : null}
                  <View style={styles.row}>
                    <AccountIcon initial={isCustom ? (Array.from(a.name.trim())[0]?.toUpperCase() ?? '?') : a.initial} color={a.color} />
                    <View style={styles.flex}>
                      {isCustom ? (
                        <TextField
                          compact
                          value={a.name}
                          onChangeText={(name) => update(a.key, { name })}
                          placeholder="Account name"
                          accessibilityLabel="New account name"
                          error={errors[`${a.key}.name`]}
                        />
                      ) : (
                        <AppText variant="bodyStrong">{a.name}</AppText>
                      )}
                    </View>
                    <Switch
                      accessibilityLabel={`Use ${a.name || 'this account'}`}
                      value={a.enabled}
                      onValueChange={(enabled) => update(a.key, { enabled })}
                      trackColor={{ true: palette.mint.solid, false: colors.canvas }}
                      thumbColor={colors.card}
                    />
                  </View>
                  {a.enabled ? (
                    <View style={styles.fields}>
                      <TextField
                        compact
                        prefix="GH₵"
                        value={a.balanceText}
                        onChangeText={(balanceText) => update(a.key, { balanceText })}
                        placeholder="Balance now, e.g. 812.40"
                        keyboardType="decimal-pad"
                        accessibilityLabel={`${a.name || 'Account'} balance now`}
                        error={errors[`${a.key}.balance`]}
                      />
                      {hasPhone(a) ? (
                        <TextField
                          compact
                          value={a.phoneText}
                          onChangeText={(phoneText) => update(a.key, { phoneText })}
                          placeholder="Your number on this wallet (optional)"
                          keyboardType="phone-pad"
                          accessibilityLabel={`Your ${a.name} number`}
                          hint={errors[`${a.key}.phone`] ? undefined : 'Helps spot money you send to yourself.'}
                          error={errors[`${a.key}.phone`]}
                        />
                      ) : null}
                    </View>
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
        </ScrollView>
        <View style={styles.bottom}>
          <StepDots step={2} />
          <Button label="Continue" size="lg" onPress={onContinue} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  content: { paddingHorizontal: space[5], paddingBottom: space[6], gap: space[4] },
  title: { fontSize: 34, lineHeight: 37, letterSpacing: -1 },
  card: { marginTop: space[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5], paddingVertical: space[4] },
  fields: { gap: space[2], paddingHorizontal: space[5], paddingBottom: space[4], marginTop: -space[1] },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
});
