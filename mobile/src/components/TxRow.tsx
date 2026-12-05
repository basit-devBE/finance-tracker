import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import type { ListedTransaction } from '@/db/transactions';
import { formatCedis } from '@/lib/money';
import { txMeta, txTitle } from '@/lib/txDisplay';
import { colors, palette, radius, space, type PaletteName } from '@/theme/tokens';

/** One transaction in a list (mockup .txn): category tile, title, meta, amount. */
export function TxRow({
  t,
  accounts,
  onPress,
}: {
  t: ListedTransaction;
  accounts: Map<number, string>;
  onPress: () => void;
}) {
  const title = txTitle(t, accounts);
  const meta = txMeta(t, accounts);
  const tint = t.kind === 'transfer' ? colors.canvas : (palette[t.category_color as PaletteName]?.tint ?? colors.canvas);
  const emoji = t.kind === 'transfer' ? '⇄' : (t.category_emoji ?? '•');
  const amount =
    t.kind === 'income'
      ? formatCedis(t.amount, { symbol: false, signed: true })
      : t.kind === 'expense'
        ? formatCedis(-t.amount, { symbol: false })
        : formatCedis(t.amount, { symbol: false });
  const fee = t.fee_total > 0 ? `+${formatCedis(t.fee_total)} fee` : null;
  const spoken = t.kind === 'income' ? 'received' : t.kind === 'expense' ? 'spent' : 'moved';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${meta}, ${formatCedis(t.amount)} ${spoken}${fee ? `, plus ${formatCedis(t.fee_total)} fee` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={[styles.tile, { backgroundColor: tint }]}>
        <AppText style={styles.emoji}>{emoji}</AppText>
      </View>
      <View style={styles.text}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="caption" numberOfLines={1}>
          {meta}
        </AppText>
      </View>
      <View style={styles.right}>
        <AppText
          variant="bodyStrong"
          color={t.kind === 'income' ? colors.positive : t.kind === 'transfer' ? colors.muted : colors.ink}>
          {amount}
        </AppText>
        {fee ? <AppText variant="caption">{fee}</AppText> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 64, paddingHorizontal: space[4], paddingVertical: space[3] },
  pressed: { backgroundColor: colors.canvas },
  tile: { width: 40, height: 40, borderRadius: radius.sm + 2, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 18, lineHeight: 24 },
  text: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
});
