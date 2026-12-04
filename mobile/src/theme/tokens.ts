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

export const shadow = {
  card: {
    shadowColor: '#202020',
    shadowOpacity: 0.07,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 2,
  },
  floating: {
    shadowColor: '#202020',
    shadowOpacity: 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
} as const;
