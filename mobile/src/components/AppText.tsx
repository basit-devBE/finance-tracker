import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';

import { colors, fonts, fontSize } from '@/theme/tokens';

export type TextVariant =
  | 'hero'
  | 'currency'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyStrong'
  | 'label'
  | 'caption';

type Props = TextProps & {
  variant?: TextVariant;
  muted?: boolean;
  color?: string;
};

/** The only text component screens should use, so type stays consistent. */
export function AppText({ variant = 'body', muted, color, style, ...rest }: Props) {
  return (
    <Text
      {...rest}
      style={[styles[variant], muted && styles.muted, color ? { color } : null, style]}
    />
  );
}

const base: TextStyle = { color: colors.ink };

const styles = StyleSheet.create({
  hero: {
    ...base,
    fontFamily: fonts.display,
    fontSize: fontSize.hero,
    lineHeight: fontSize.hero * 1.05,
    letterSpacing: -2,
  },
  // The "GH₵" before a hero amount: 0.45 of the hero size, bold, muted (kit.css .money .cur).
  currency: {
    ...base,
    color: colors.muted,
    fontFamily: fonts.displayBold,
    fontSize: Math.round(fontSize.hero * 0.45),
    lineHeight: Math.round(fontSize.hero * 0.45) * 1.1,
  },
  // kit.css .title / .large-title: weight 700, letter-spacing -0.02em.
  title: {
    ...base,
    fontFamily: fonts.displayBold,
    fontSize: fontSize['2xl'],
    lineHeight: fontSize['2xl'] * 1.15,
    letterSpacing: fontSize['2xl'] * -0.02,
  },
  heading: {
    ...base,
    fontFamily: fonts.displayBold,
    fontSize: fontSize.lg,
    lineHeight: fontSize.lg * 1.3,
    letterSpacing: -0.2,
  },
  body: { ...base, fontFamily: fonts.body, fontSize: fontSize.md, lineHeight: fontSize.md * 1.4 },
  bodyStrong: {
    ...base,
    fontFamily: fonts.bodySemi,
    fontSize: fontSize.md,
    lineHeight: fontSize.md * 1.4,
  },
  label: {
    ...base,
    fontFamily: fonts.bodyMedium,
    fontSize: fontSize.sm,
    lineHeight: fontSize.sm * 1.4,
  },
  caption: {
    ...base,
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: fontSize.xs,
    lineHeight: fontSize.xs * 1.4,
  },
  muted: { color: colors.muted },
});
