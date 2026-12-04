import { Stack } from 'expo-router';

import { OnboardingDraftProvider } from '@/features/onboarding/draft';
import { colors } from '@/theme/tokens';

export default function OnboardingLayout() {
  return (
    <OnboardingDraftProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.paper },
          animation: 'slide_from_right', // pages move sideways, matching the swipe
        }}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="accounts" />
        <Stack.Screen name="sms" />
      </Stack>
    </OnboardingDraftProvider>
  );
}
