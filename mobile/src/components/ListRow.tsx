import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import { colors, space } from '@/theme/tokens';

type Props = {
  title: string;
  subtitle?: string;
  left?: ReactNode;
  /** Right-hand value, e.g. a balance. */
  value?: string;
  right?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
};

/** A settings/list row (mockup .rowi): optional icon, title + subtitle, value, chevron when tappable. */
export function ListRow({ title, subtitle, left, value, right, onPress, accessibilityLabel }: Props) {
  const content = (
    <>
      {left}
      <View style={styles.text}>
        <AppText variant="body" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {value ? (
        <AppText variant="label" muted>
          {value}
        </AppText>
      ) : null}
      {right}
      {onPress ? <Icon name="chevron" size={18} color={colors.muted} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, subtitle, value].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 60, paddingHorizontal: space[5], paddingVertical: space[3] },
  text: { flex: 1, gap: 2 },
  pressed: { backgroundColor: colors.canvas },
});
