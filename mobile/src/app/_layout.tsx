// Import each weight from its own path: the packages' root entry bundles all 18 faces each.
import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular';
import { Geist_500Medium } from '@expo-google-fonts/geist/500Medium';
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold';
import { HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk/600SemiBold';
import { HankenGrotesk_700Bold } from '@expo-google-fonts/hanken-grotesk/700Bold';
import { HankenGrotesk_800ExtraBold } from '@expo-google-fonts/hanken-grotesk/800ExtraBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { DbProvider } from '@/db/DbProvider';
import { AppLock } from '@/features/lock/AppLock';
import { BankAlertsSync } from '@/features/bankAlerts/BankAlertsSync';
import { NotificationSync } from '@/features/notifications/NotificationSync';
import { SmsSync } from '@/features/sms/SmsSync';
import { UndoToast } from '@/features/transactions/UndoToast';
import { colors } from '@/theme/tokens';

// Keep the splash screen up until fonts and the database are ready, so nothing flashes.
SplashScreen.preventAutoHideAsync();

/** Rendered only once the database has opened and migrated (inside DbProvider). */
function HideSplash() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);
  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    HankenGrotesk_600SemiBold,
    HankenGrotesk_700Bold,
    HankenGrotesk_800ExtraBold,
  });

  const ready = fontsLoaded || fontError != null;

  useEffect(() => {
    if (fontError) console.warn('Fonts failed to load; using system fonts.', fontError);
  }, [fontError]);

  // If fonts fail to load we still start the app; text falls back to the system font.
  if (!ready) return null;

  return (
    <DbProvider>
      <HideSplash />
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.paper },
        }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
        <Stack.Screen name="settings/index" />
        <Stack.Screen name="settings/start-day" />
        <Stack.Screen name="settings/sms" />
        <Stack.Screen name="settings/sms-formats" />
        <Stack.Screen name="settings/gcb-alerts" />
        <Stack.Screen name="settings/gcb-alerts-test" />
        <Stack.Screen name="settings/notifications" />
        <Stack.Screen name="review" />
        <Stack.Screen name="settings/backup" />
        <Stack.Screen name="account/[id]" />
        <Stack.Screen name="add" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="transaction/[id]" />
        <Stack.Screen name="budget/new" />
        <Stack.Screen name="budget/[categoryId]" />
        <Stack.Screen name="categories" />
        <Stack.Screen name="category/[id]" />
      </Stack>
      <UndoToast />
      <SmsSync />
      <NotificationSync />
      <BankAlertsSync />
      <AppLock />
    </DbProvider>
  );
}
