import { ActivityIndicator, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, radius, space } from '@/theme/tokens';

type Variant = 'primary' | 'soft' | 'ghost' | 'danger';

type Props = {
  label: string;
  onPress: () => void;
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

/** Pill buttons from the mockups: ink primary, canvas "soft", text-only ghost. */
export function Button({ label, onPress, variant = 'primary', size = 'md', disabled, loading, style, accessibilityHint }: Props) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        styles[size],
        styles[variant],
        inactive && styles.inactive,
        pressed && styles.pressed,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.onInk : colors.ink} />
      ) : (
        <AppText
          variant={size === 'sm' ? 'label' : 'bodyStrong'}
          color={variant === 'primary' ? colors.onInk : variant === 'danger' ? colors.dangerText : colors.ink}>
          {label}
        </AppText>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[5] },
  lg: { height: 56 },
  md: { height: 48 },
  sm: { height: 36, paddingHorizontal: space[4] },
  primary: { backgroundColor: colors.ink },
  soft: { backgroundColor: colors.canvas },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: 'transparent' },
  inactive: { opacity: 0.45 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
});
