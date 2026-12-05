import { uuid } from 'expo-modules-core';
import {
  router,
  Stack,
  ThemeProvider,
  type ErrorBoundaryProps,
  type NativeStackNavigationOptions,
} from 'expo-router';
import { getFocusedRouteNameFromRoute } from 'expo-router/react-navigation';
import { useState } from 'react';
import { StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';

import bundledSpecies from '@/assets/species.json';
import { seedSpecies } from '@/src/core/species';
import { db } from '@/src/db/client';
import { migrate } from '@/src/db/migrate';
import { ScreenFailure } from '@/src/ui/EmptyState';
import { useFindMissingFocus } from '@/src/ui/Photo';
import { colors, font, headerFonts, navigationTheme } from '@/src/ui/theme';
import { useDigests } from '@/src/ui/useDigests';
import { useSharing } from '@/src/ui/useSharing';
import { useSync } from '@/src/ui/useSync';

// ponytail: randomUUID only; add getRandomValues (expo-crypto) if a dependency needs WebCrypto.
globalThis.crypto ??= {} as Crypto;
globalThis.crypto.randomUUID ??= uuid.v4 as Crypto['randomUUID'];
function boot(): Error | null {
  try {
    migrate(db);
    seedSpecies(db, bundledSpecies);
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

const failureAtLaunch = boot();

// Opaque: iOS 26's glass default turns dark over the dimmed screen.
const SHEET = {
  presentation: 'formSheet',
  sheetAllowedDetents: 'fitToContents',
  sheetGrabberVisible: true,
  headerShown: false,
  contentStyle: { backgroundColor: colors.sheet },
} as const;

const MODAL_FORM: NativeStackNavigationOptions = {
  presentation: 'modal',
  unstable_headerLeftItems: () => [
    {
      type: 'button',
      label: 'Cancel',
      labelStyle: { ...font.regular, color: colors.label },
      onPress: () => router.back(),
    },
  ],
};

const TAB_TITLES: Record<string, string> = {
  '(today)': 'Today',
  garden: 'Garden',
  settings: 'Settings',
};

export function ErrorBoundary(failure: ErrorBoundaryProps) {
  return (
    <View style={styles.launchFailure}>
      <ScreenFailure {...failure} />
      <Sharing />
    </View>
  );
}

export default function RootLayout() {
  const [failure, setFailure] = useState(failureAtLaunch);
  if (failure) return <ErrorBoundary error={failure} retry={async () => setFailure(boot())} />;
  return <Screens />;
}

const styles = StyleSheet.create({
  launchFailure: { flex: 1, backgroundColor: colors.background },
});

// Apart from Screens: its route hook renders it again on every navigation.
function Sharing() {
  useSharing();
  return null;
}

function Screens() {
  useDigests();
  useSync();
  useFindMissingFocus();
  // Keyed by fontScale: React Native doesn't measure text again when the text size changes.
  const { fontScale } = useWindowDimensions();
  return (
    <ThemeProvider value={navigationTheme(useColorScheme())}>
      <Sharing />
      <Stack
        key={fontScale}
        unstable_screenErrorBoundary={ScreenFailure}
        screenOptions={{
          ...headerFonts,
          // A screen that fails before it sets its own title would show its route's name.
          title: '',
          contentStyle: { backgroundColor: colors.background },
          headerBackButtonDisplayMode: 'minimal',
          headerStyle: { backgroundColor: colors.background },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen
          name="(tabs)"
          options={({ route }) => ({
            headerShown: false,
            title: TAB_TITLES[getFocusedRouteNameFromRoute(route) ?? '(today)'],
          })}
        />
        <Stack.Screen name="plants/new" options={{ ...MODAL_FORM, title: 'New plant' }} />
        <Stack.Screen name="plants/[id]/edit" options={MODAL_FORM} />
        <Stack.Screen name="plants/[id]/index" options={{ title: '' }} />
        <Stack.Screen name="plants/[id]/log" options={SHEET} />
        <Stack.Screen name="care-events/[id]" options={SHEET} />
        <Stack.Screen name="archived" options={{ title: 'Archived' }} />
      </Stack>
    </ThemeProvider>
  );
}
