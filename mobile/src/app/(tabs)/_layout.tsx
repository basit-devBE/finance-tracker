import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabIcon } from '@/components/TabIcon';
import { useDb } from '@/db/DbProvider';
import { isOnboardingDone } from '@/db/onboarding';
import { colors, fonts, fontSize, space } from '@/theme/tokens';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const db = useDb();
  const [onboarded, setOnboarded] = useState<boolean | null>(null);

  useEffect(() => {
    isOnboardingDone(db)
      .then(setOnboarded)
      .catch((e) => {
        console.error('Could not read onboarding state', e);
        setOnboarded(true); // don't trap the user in onboarding because of a read error
      });
  }, [db]);

  if (onboarded === null) return <View style={{ flex: 1, backgroundColor: colors.paper }} />;
  if (!onboarded) return <Redirect href="/onboarding/welcome" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          backgroundColor: colors.paper,
          borderTopColor: colors.line,
          // Height and bottom padding include the system inset, so the bar clears both
          // the gesture bar and 3-button navigation on edge-to-edge Android.
          height: 68 + insets.bottom,
          paddingTop: space[2],
          paddingBottom: insets.bottom + space[2],
          elevation: 0,
        },
        // The pill (TabIcon) is taller than the navigator's icon slot, so push the label down
        // to keep the mockup's 4px gap between pill and label.
        tabBarLabelStyle: { fontFamily: fonts.bodyMedium, fontSize: fontSize.xs, marginTop: space[1] },
        sceneStyle: { backgroundColor: colors.paper },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) => <TabIcon name="home" color={color} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="activity"
        options={{
          title: 'Activity',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="activity" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="budgets"
        options={{
          title: 'Budgets',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="budgets" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: 'Insights',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="insights" color={color} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
