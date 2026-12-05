import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { Pebble } from '@/components/Pebble';
import { deleteBudget, getBudgetForCategory, upsertBudget, usualCategorySpend } from '@/db/budgets';
import { getCategory } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { DataError, type Budget, type Category } from '@/db/types';
import { budgetPresets } from '@/lib/budgetPresets';
import { typedFromPesewas } from '@/lib/keypad';
import { formatCedisShort, formatWholeCedis, parseCedis } from '@/lib/money';
import { colors, fonts, palette, radius, space, type PaletteName } from '@/theme/tokens';

const DEFAULT_WARN = 80;

/** Set or change one category's monthly budget (mockup budget-edit). */
export default function BudgetScreen() {
  const { categoryId: param } = useLocalSearchParams<{ categoryId: string }>();
  const categoryId = Number(param);
  const db = useDb();

  const [category, setCategory] = useState<Category | null>(null);
  const [existing, setExisting] = useState<Budget | null>(null);
  const [usual, setUsual] = useState<number | null>(null);
  const [amountText, setAmountText] = useState('');
  const [warnPct, setWarnPct] = useState<number | null>(DEFAULT_WARN);
  const [rollover, setRollover] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    let alive = true;
    Promise.all([getCategory(db, categoryId), getBudgetForCategory(db, categoryId), usualCategorySpend(db, categoryId)])
      .then(([cat, budget, usualSpend]) => {
        if (!alive) return;
        if (!cat || cat.kind !== 'expense' || cat.hidden || cat.archived_at != null) return router.back();
        setCategory(cat);
        setExisting(budget);
        setUsual(usualSpend);
        if (budget) {
          setAmountText(typedFromPesewas(budget.amount));
          setWarnPct(budget.warn_pct);
          setRollover(budget.rollover === 1);
        }
      })
      .catch((e) => {
        console.error('Budget failed to load', e);
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [db, categoryId]);

  const amount = parseCedis(amountText.trim() || '0');

  const save = async () => {
    if (busy.current) return;
    if (!amount) return setError(amount === null ? 'Enter an amount like 900' : 'Enter a budget above zero.');
    busy.current = true;
    setSaving(true);
    try {
      await upsertBudget(db, { categoryId, amount, warnPct, rollover });
      router.back();
    } catch (e) {
      busy.current = false;
      if (e instanceof DataError) setError(e.message);
      else {
        console.error('Budget failed to save', e);
        setError('Couldn’t save. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!existing || !category) return;
    Alert.alert(`Remove the ${category.name} budget?`, 'Your spending stays. Only the monthly limit goes.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteBudget(db, existing.id);
            router.back();
          } catch (e) {
            console.error('Budget failed to remove', e);
            setError('Couldn’t remove this budget. Please try again.');
          }
        },
      },
    ]);
  };

  if (!category) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title="Budget" />
        {loadError ? (
          <AppText muted style={styles.center}>
            Couldn’t open this budget. Go back and try again.
          </AppText>
        ) : null}
      </SafeAreaView>
    );
  }

  const tint = palette[category.color as PaletteName]?.tint ?? colors.canvas;
  const presets = budgetPresets(usual);
  const usualRounded = usual; // already rounded to GH₵10 (spec §3.6)
  const hint =
    usualRounded != null
      ? `You usually spend about ${formatWholeCedis(usualRounded)} a month on ${category.name}.${
          amount ? (amount >= usualRounded ? ' That looks comfortable.' : ' That’s a tighter month than usual.') : ''
        }`
      : `Not much ${category.name} history yet. Pick a starting amount; you can change it any time.`;

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title={`${category.name} budget`} />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.head}>
            <View style={[styles.tile, { backgroundColor: tint }]}>
              <AppText style={styles.emoji}>{category.emoji}</AppText>
            </View>
            <View style={styles.amountRow}>
              <AppText style={styles.cur}>GH₵</AppText>
              <TextInput
                value={amountText}
                onChangeText={(v) => {
                  setAmountText(v);
                  setError(null);
                }}
                placeholder="0"
                placeholderTextColor={colors.muted}
                keyboardType="decimal-pad"
                accessibilityLabel="Monthly budget amount"
                autoFocus={!existing}
                maxFontSizeMultiplier={1}
                // Sized to the amount so "GH₵" stays right beside it.
                style={[styles.amount, { width: Math.max(1, amountText.length) * 30 + 24 }]}
              />
            </View>
            <AppText variant="label" muted>
              every month
            </AppText>
            <View style={styles.presets}>
              {presets.map((p) => (
                <Chip
                  key={p}
                  label={p.toLocaleString('en-GB')}
                  accessibilityLabel={`GH₵${p}`}
                  selected={amount === p * 100}
                  onPress={() => {
                    setAmountText(String(p));
                    setError(null);
                  }}
                />
              ))}
            </View>
          </View>

          <View style={styles.hint}>
            <Pebble mood="okay" size={40} />
            <AppText variant="label" style={styles.flex}>
              {hint}
            </AppText>
          </View>

          <Card>
            <SwitchRow
              title={`Warn me at ${warnPct ?? DEFAULT_WARN}%`}
              // A percentage, not an amount: carried-over money raises the limit it applies to.
              subtitle={`The bar turns yellow when ${warnPct ?? DEFAULT_WARN}% of the month’s budget is used`}
              value={warnPct != null}
              onChange={(on) => setWarnPct(on ? (existing?.warn_pct ?? DEFAULT_WARN) : null)}
            />
            <Divider />
            <SwitchRow
              title="Carry leftover to next month"
              subtitle={amount ? `Unspent money rolls over, up to ${formatCedisShort(amount)}` : 'Unspent money rolls over'}
              value={rollover}
              onChange={setRollover}
            />
          </Card>

          {error ? (
            <AppText variant="label" color={colors.dangerText} style={styles.center} accessibilityLiveRegion="polite">
              {error}
            </AppText>
          ) : null}

          {existing ? (
            <Pressable accessibilityRole="button" onPress={remove} style={({ pressed }) => [styles.remove, pressed && { opacity: 0.6 }]}>
              <AppText variant="bodyStrong" color={colors.dangerText}>
                Remove budget
              </AppText>
            </Pressable>
          ) : null}
        </ScrollView>
        <View style={styles.bottom}>
          <Button label={existing ? 'Save' : 'Set budget'} size="lg" loading={saving} onPress={save} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function SwitchRow({ title, subtitle, value, onChange }: { title: string; subtitle: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <AppText variant="body">{title}</AppText>
        <AppText variant="caption">{subtitle}</AppText>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={title}
        trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
        thumbColor={colors.card}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center', padding: space[2] },
  content: { paddingHorizontal: space[5], paddingBottom: space[8], gap: space[5] },
  head: { alignItems: 'center', gap: space[2] },
  tile: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 26, lineHeight: 32 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[1] },
  cur: { fontFamily: fonts.displayBold, fontSize: 24, color: colors.muted },
  amount: { fontFamily: fonts.display, fontSize: 48, color: colors.ink, maxWidth: 300, paddingVertical: 0, paddingHorizontal: 0, textAlign: 'center' },
  presets: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space[2], marginTop: space[2] },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.card,
    backgroundColor: colors.violetWash,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5], paddingVertical: space[4], minHeight: 64 },
  remove: { alignSelf: 'center', minHeight: 48, paddingHorizontal: space[5], justifyContent: 'center' },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
});
