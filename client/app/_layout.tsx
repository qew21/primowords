import { useEffect, useState } from 'react';
import { Stack, usePathname, useRouter } from 'expo-router';
import { AppState, InteractionManager, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { UpdateProvider } from '../components/UpdateProvider';
import { PrivacyGate } from '../components/PrivacyGate';
import { AppThemeProvider } from '../components/AppThemeProvider';
import { installAppLogger } from '../lib/app-logger';
import { pruneKnownAudioCachesInBackground } from '../lib/audio-cache-eviction';
import { subscribeToAuthExpired, subscribeToAuthState } from '../lib/api';
import { getWebAuthTokenStorageKey, hasStoredWebAuthToken } from '../lib/secure-store.web';
import { PUSHED_SCREEN_OPTIONS } from '../lib/navigation';
import { clearLegacyVoicedOnlyPreference } from '../lib/study-preferences';
import { clearNativeQuestCaches } from '../lib/quest-cache';
import { pruneStaleStudyClozeReceipts } from '../lib/study-sync-queue';

installAppLogger();

let nativeStorageMaintenance: Promise<void> | null = null;

function runNativeStorageMaintenance() {
  if (nativeStorageMaintenance) return nativeStorageMaintenance;
  nativeStorageMaintenance = Promise.allSettled([
    clearNativeQuestCaches(),
    pruneStaleStudyClozeReceipts(),
  ]).then((results) => {
    let retryNeeded = false;
    const [questCaches, clozeReceipts] = results;
    if (questCaches.status === 'fulfilled') {
      if (questCaches.value > 0) console.info(`[storage] removed ${questCaches.value} obsolete native quest cache entries`);
    } else {
      retryNeeded = true;
      console.warn('[storage] failed to remove obsolete native quest caches', questCaches.reason);
    }
    if (clozeReceipts.status === 'fulfilled') {
      if (clozeReceipts.value > 0) console.info(`[storage] removed ${clozeReceipts.value} resolved cloze receipts`);
    } else {
      retryNeeded = true;
      console.warn('[storage] failed to prune resolved cloze receipts', clozeReceipts.reason);
    }
    if (retryNeeded) nativeStorageMaintenance = null;
  });
  return nativeStorageMaintenance;
}

function AppNavigation() {
  const router = useRouter();
  const pathname = usePathname();
  const [webAuthenticated, setWebAuthenticated] = useState(() =>
    Platform.OS !== 'web' || hasStoredWebAuthToken());
  const startupFinished = pathname !== '/' && pathname !== '/index';

  useEffect(() => subscribeToAuthExpired(() => {
    router.replace('/login');
  }), [router]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const unsubscribe = subscribeToAuthState(setWebAuthenticated);
    const onStorage = (event: StorageEvent) => {
      if (event.key === getWebAuthTokenStorageKey() || event.key === null) {
        setWebAuthenticated(Boolean(event.newValue));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    void clearLegacyVoicedOnlyPreference().catch((error) => {
      console.warn('[study-preferences] failed to clear obsolete voiced-only setting', error);
    });
  }, []);

  useEffect(() => {
    // Index owns preparation and its visible progress, including first-time login.
    // Defer optional cache cleanup until the startup screen has finished.
    if (!startupFinished) return;
    const pruneCaches = () => {
      void pruneKnownAudioCachesInBackground().catch((error) => {
        console.warn('[audio-cache] deferred cleanup failed', error);
      });
      if (Platform.OS !== 'web') void runNativeStorageMaintenance();
    };
    const task = InteractionManager.runAfterInteractions(pruneCaches);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') pruneCaches();
    });
    return () => {
      task.cancel();
      subscription.remove();
    };
  }, [startupFinished]);

  return (
    <>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={Platform.OS !== 'web' || webAuthenticated}>
            <Stack.Screen name="index" />
          </Stack.Protected>
          <Stack.Screen name="login" />
          <Stack.Screen name="legal" options={PUSHED_SCREEN_OPTIONS} />
          <Stack.Protected guard={Platform.OS !== 'web' || webAuthenticated}>
            <Stack.Screen name="notifications" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="study-review" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="study-cloze" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="saved-sentences" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="game-text" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="vocabulary" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="help" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="history" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
          </Stack.Protected>
        </Stack>
      </>
  );
}

export default function RootLayout() {
  return <SafeAreaProvider><AppThemeProvider><PrivacyGate>
    <UpdateProvider><AppNavigation /></UpdateProvider>
  </PrivacyGate></AppThemeProvider></SafeAreaProvider>;
}
