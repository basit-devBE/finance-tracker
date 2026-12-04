import { useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, fonts, fontSize, radius, space } from '@/theme/tokens';

type Props = Omit<TextInputProps, 'style'> & {
  label?: string;
  /** Shown under the field in red; also announced to screen readers. */
  error?: string;
  /** Short text inside the field before the value, e.g. "GH₵". */
  prefix?: string;
  hint?: string;
  compact?: boolean;
};

/** Soft, rounded input on the canvas colour (kit.css .input / mockup note field). */
export function TextField({ label, error, prefix, hint, compact, onFocus, onBlur, ...input }: Props) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.wrap}>
      {label ? (
        <AppText variant="caption" style={styles.label}>
          {label}
        </AppText>
      ) : null}
      <View style={[styles.box, compact && styles.compact, focused && styles.focused, !!error && styles.errored]}>
        {prefix ? (
          <AppText variant="label" muted>
            {prefix}
          </AppText>
        ) : null}
        <TextInput
          {...input}
          accessibilityLabel={input.accessibilityLabel ?? label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.muted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.input, compact && styles.inputCompact]}
        />
      </View>
      {error ? (
        <AppText variant="caption" color={colors.dangerText} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption">{hint}</AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[1] },
  label: { fontFamily: fonts.bodyMedium, marginLeft: space[1] },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    minHeight: 52,
    paddingHorizontal: space[4],
    borderRadius: radius.full,
    backgroundColor: colors.canvas,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  compact: { minHeight: 44, paddingHorizontal: space[3] }, // still a full touch target
  focused: { borderColor: colors.violet, backgroundColor: colors.card },
  errored: { borderColor: colors.dangerText },
  input: { flex: 1, fontFamily: fonts.body, fontSize: fontSize.md, color: colors.ink, paddingVertical: space[2] },
  inputCompact: { fontSize: fontSize.sm, paddingVertical: space[1] },
});
