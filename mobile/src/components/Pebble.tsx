import { useId } from 'react';
import { Platform, View } from 'react-native';
import Svg, { Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';

import { colors, palette } from '@/theme/tokens';

export type PebbleMood = 'happy' | 'okay' | 'worried' | 'over';

const bodyColor: Record<PebbleMood, string> = {
  happy: palette.mint.solid,
  okay: palette.sky.solid,
  worried: palette.honey.solid,
  over: palette.coral.solid,
};

const INK = colors.ink;
// Artwork-only colours (highlight, stem, leaf), kept here to match moods.html exactly.
const HIGHLIGHT = '#F7FBF8';
const STEM = '#8DB24A';
const LEAF = palette.lime.solid;
const LEAF_WILTED = '#C9D99A';
const BLUSH = palette.coral.solid;

function Face({ mood }: { mood: PebbleMood }) {
  switch (mood) {
    case 'happy':
      return (
        <Path
          d="M21.5 40q3.5-4.5 7 0M35.5 40q3.5-4.5 7 0"
          stroke={INK}
          strokeWidth={2.6}
          strokeLinecap="round"
          fill="none"
        />
      );
    case 'okay':
      return (
        <>
          <Ellipse cx={25} cy={39} rx={2.6} ry={3.4} fill={INK} />
          <Ellipse cx={39} cy={39} rx={2.6} ry={3.4} fill={INK} />
        </>
      );
    case 'worried':
      return (
        <>
          <Ellipse cx={25} cy={40} rx={2.6} ry={3.4} fill={INK} />
          <Ellipse cx={39} cy={40} rx={2.6} ry={3.4} fill={INK} />
          <Path
            d="M20.5 33.5l6-1.8M43.5 33.5l-6-1.8"
            stroke={INK}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
          <Path
            d="M28 48q2-1.6 4 0t4 0"
            stroke={INK}
            strokeWidth={2}
            strokeLinecap="round"
            fill="none"
          />
        </>
      );
    case 'over':
      return (
        <>
          <Path
            d="M21.5 38q3.5 4.5 7 0M35.5 38q3.5 4.5 7 0"
            stroke={INK}
            strokeWidth={2.6}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M28.5 49q3.5-3 7 0"
            stroke={INK}
            strokeWidth={2}
            strokeLinecap="round"
            fill="none"
          />
        </>
      );
  }
}

type Props = {
  mood?: PebbleMood;
  size?: number;
  accessibilityLabel?: string;
};

/** Pebble, the app's mascot. Its colour and face follow the month's mood (spec §3.7). */
export function Pebble({ mood = 'happy', size = 44, accessibilityLabel }: Props) {
  // useId returns characters like ":" that break url(#…) references on some renderers.
  const gradientId = `pebble${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    // Accessibility lives on a wrapping View. `accessible` groups Pebble into one element for
    // TalkBack, but react-native-web forwards it to the DOM as an invalid attribute, so native only.
    <View
      role="img"
      aria-label={accessibilityLabel ?? `Pebble looks ${mood}`}
      accessible={Platform.OS === 'web' ? undefined : true}>
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Defs>
          <RadialGradient id={gradientId} cx="38%" cy="32%" r="75%">
            <Stop offset="0" stopColor={HIGHLIGHT} />
            <Stop offset="1" stopColor={bodyColor[mood]} />
          </RadialGradient>
        </Defs>
        <Path d="M32 20v-5" stroke={STEM} strokeWidth={2.2} strokeLinecap="round" />
        <Path
          d="M32 15c0-6 4-10 10-10-1 6-4 9.5-10 10z"
          fill={mood === 'over' ? LEAF_WILTED : LEAF}
        />
        <Ellipse cx={32} cy={40} rx={26} ry={21} fill={`url(#${gradientId})`} />
        <Face mood={mood} />
        <Ellipse cx={18} cy={47} rx={3.5} ry={2.2} fill={BLUSH} opacity={0.35} />
        <Ellipse cx={46} cy={47} rx={3.5} ry={2.2} fill={BLUSH} opacity={0.35} />
      </Svg>
    </View>
  );
}
