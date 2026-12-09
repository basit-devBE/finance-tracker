import { Redirect, useFocusEffect } from 'expo-router';
import { TopTabs } from 'expo-router/js-top-tabs';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { SwipeTabBar } from '@/components/SwipeTabBar';
import { useDb } from '@/db/DbProvider';
import { isOnboardingDone } from '@/db/onboarding';
import { askForNotificationsOnce } from '@/features/notifications/NotificationSync';
import { colors } from '@/theme/tokens';

/**
 * The four main tabs. They're a swipeable pager (owner request: swipe left/right to move
 * between Home, Activity, Budgets and Insights) with our own bar at the bottom.
 */
export default function TabsLayout() {
  const db = useDb();
  const [onboarded, setOnboarded] = useState<boolean | null>(null);

  // Re-check every time the tabs come into view (not just on first mount), so they can never
  // show while onboarding isn't finished, e.g. after "Reset app data" or a back gesture.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      isOnboardingDone(db)
        .then((done) => {
          if (!alive) return;
          setOnboarded(done);
          // Reminders are on by default: ask once, the first time Home shows after onboarding.
          if (done) askForNotificationsOnce(db).catch((e) => console.error('Notification permission failed', e));
        })
        .catch((e) => {
          console.error('Could not read onboarding state', e);
          if (alive) setOnboarded(true); // don't trap the user in onboarding because of a read error
        });
      return () => {
        alive = false;
      };
    }, [db]),
  );

  if (onboarded === null) return <View style={{ flex: 1, backgroundColor: colors.paper }} />;
  if (!onboarded) return <Redirect href="/onboarding/welcome" />;

  return (
    <TopTabs
      tabBarPosition="bottom"
      tabBar={(props) => <SwipeTabBar {...props} />}
      screenOptions={{ swipeEnabled: true, sceneStyle: { backgroundColor: colors.paper } }}>
      <TopTabs.Screen name="index" options={{ title: 'Home' }} />
      <TopTabs.Screen name="activity" options={{ title: 'Activity' }} />
      <TopTabs.Screen name="budgets" options={{ title: 'Budgets' }} />
      <TopTabs.Screen name="insights" options={{ title: 'Insights' }} />
    </TopTabs>
  );
}
