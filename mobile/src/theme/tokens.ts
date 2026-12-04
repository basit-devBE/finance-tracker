/**
 * Design tokens. Mirrors the approved mockups'
 * `.chat/canvases/finance-tracker/tokens.css`. Screens use these, never raw values.
 */

export const colors = {
  paper: '#FAFAF8', // app background
  canvas: '#F2F0E9', // chips, tracks, soft buttons
  card: '#FFFFFF',
  line: 'rgba(32, 32, 32, 0.08)',
  ink: '#202020', // text + primary buttons
  onInk: '#FBFAF5',
  muted: '#706F6A',
  violet: '#A487F2',
  violetWash: '#EDE7FB',
  violetText: '#6B52C9',
  positive: '#2E9E73', // money in
  dangerText: '#C2384F',
  trackOff: '#D9D6CC', // switch track when off: visible on white cards
} as const;

/** Category / account palette: a solid colour plus a pale tint. */
export const palette = {
  mint: { solid: '#77D8B0', tint: '#E7F6EF' },
  sky: { solid: '#7CCDF2', tint: '#E5F2F9' },
  honey: { solid: '#FFD166', tint: '#FBF2DC' },
  violet: { solid: '#A487F2', tint: '#F0ECFB' },
  lime: { solid: '#B8D96B', tint: '#EFF4DE' },
  coral: { solid: '#FF7C91', tint: '#FFE9EC' },
} as const;

export type PaletteName = keyof typeof palette;

export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

export const radius = {
  sm: 10,
  md: 16,
  lg: 24,
  xl: 32,
  /** Every card and panel. Softer than the mockups' 24px, which read too square on the phone. */
  card: 32,
  full: 999,
} as const;

/**
 * Font family names as registered by useFonts in the root layout.
 * Android needs one family per weight (fontWeight alone won't pick a face).
 */
export const fonts = {
  display: 'HankenGrotesk_800ExtraBold',
  displayBold: 'HankenGrotesk_700Bold',
  displaySemi: 'HankenGrotesk_600SemiBold',
  body: 'Geist_400Regular',
  bodyMedium: 'Geist_500Medium',
  bodySemi: 'Geist_600SemiBold',
} as const;

export const fontSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 22,
  '2xl': 28,
  '3xl': 34,
  hero: 52,
} as const;

/**
 * Shadows use CSS-style `boxShadow` (React Native new architecture). Unlike `elevation`,
 * it renders the mockups' soft, multi-layer shadows on Android too.
 * Values match --shadow-sm / --shadow-md / --shadow-lg in tokens.css.
 */
export const shadow = {
  sm: { boxShadow: '0 1px 3px rgba(32, 32, 32, 0.04)' },
  md: { boxShadow: '0 12px 32px rgba(32, 32, 32, 0.07), 0 1px 3px rgba(32, 32, 32, 0.04)' },
  lg: { boxShadow: '0 20px 48px rgba(32, 32, 32, 0.12)' },
} as const;
