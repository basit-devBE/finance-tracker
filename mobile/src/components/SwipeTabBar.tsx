import type { MaterialTopTabBarProps } from 'expo-router/js-top-tabs';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { TabIcon, type TabName } from '@/components/TabIcon';
import { colors, space } from '@/theme/tokens';

const ICON_FOR_ROUTE: Record<string, TabName> = {
  index: 'home',
  activity: 'activity',
  budgets: 'budgets',
  insights: 'insights',
};

/**
 * The app's bottom bar for the swipeable tabs: same look as before (lilac pill on the
 * active tab). Taps emit `tabPress` like the stock bar, so screens can still listen for it.
 */
export function SwipeTabBar({ state, descriptors, emitter, navigateToTab, insets }: MaterialTopTabBarProps) {
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + space[2] }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        const focused = state.index === index;
        const title = descriptors[route.key]?.options.title ?? route.name;
        const color = focused ? colors.ink : colors.muted;
        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={title}
            accessibilityState={{ selected: focused }}
            onPress={onPress}
            android_ripple={{ color: colors.line, borderless: true, radius: 40 }}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
            <TabIcon name={ICON_FOR_ROUTE[route.name] ?? 'home'} color={color} focused={focused} />
            <AppText variant="caption" color={color}>
              {title}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.paper,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: space[2],
  },
  item: { flex: 1, alignItems: 'center', gap: space[1], minHeight: 56, justifyContent: 'center' },
  pressed: { opacity: 0.7 },
});
