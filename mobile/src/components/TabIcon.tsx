import { StyleSheet, View, type ColorValue } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { colors, radius } from '@/theme/tokens';

export type TabName = 'home' | 'activity' | 'budgets' | 'insights';

const paths: Record<TabName, React.ReactNode> = {
  home: <Path d="M3 11 12 4l9 7v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  activity: <Path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  budgets: (
    <>
      <Circle cx={12} cy={12} r={8.5} />
      <Path d="M12 3.5V12l6 6" />
    </>
  ),
  insights: <Path d="M5 20V11M12 20V5M19 20v-6" />,
};

/** Tab icon inside a Material-3-style pill that fills in when the tab is active. */
export function TabIcon({ name, color, focused }: { name: TabName; color: ColorValue; focused: boolean }) {
  return (
    <View style={[styles.pill, focused && styles.pillActive]}>
      <Svg
        width={22}
        height={22}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round">
        {paths[name]}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    width: 56,
    height: 30,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: { backgroundColor: colors.violetWash },
});
