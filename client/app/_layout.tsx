import { authFailure } from '../lib/action-message';
import { desktopShortcut, useDesktopWeb } from '../lib/web-desktop';
import { useEffect, useState } from 'react';
import { Stack, usePathname, useRouter } from 'expo-router';
import { ActivityIndicator, AppState, InteractionManager, Platform, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { UpdateProvider } from '../components/UpdateProvider';
import { PrivacyGate } from '../components/PrivacyGate';
import { AppThemeProvider } from '../components/AppThemeProvider';
import { AppPreferenceProvider, PreferenceGate } from '../components/PreferenceGate';
import { useOptionalAppPreferences } from '../lib/app-preferences';
import { installAppLogger } from '../lib/app-logger';
import { pruneKnownAudioCachesInBackground } from '../lib/audio-cache-eviction';
import { restoreAuthentication, setNativeSessionForeground, subscribeToAuthExpired, subscribeToAuthState, usesWebCookieSession, WEB_AUTH_CHANGE_KEY } from '../lib/api';
import { getWebAuthTokenStorageKey, hasStoredWebAuthToken } from '../lib/secure-store.web';
import { PUSHED_SCREEN_OPTIONS } from '../lib/navigation';
import { clearLegacyVoicedOnlyPreference } from '../lib/study-preferences';
import { clearNativeQuestCaches } from '../lib/quest-cache';
import { pruneStaleStudyClozeReceipts } from '../lib/study-sync-queue';
import { extraScreens } from '../extensions/navigation';
import { SHARED_SENTENCE_PATH } from '../lib/shared-sentence';
import { webQuestLoginReturn } from '../lib/web-quest-link';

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

function DesktopShortcuts() {
  const router = useRouter();
  const pathname = usePathname();
  const desktop = useDesktopWeb();
  const preferences = useOptionalAppPreferences();
  const configured = preferences && !preferences.needsSetup;
  const studyEnabled = preferences?.wordStudyEnabled;
  useEffect(() => {
    if (!desktop || !configured) return;
    const routes = { study: '/main', quests: '/quests', lookup: '/lookup', stats: '/stats', settings: '/settings' } as const;
    function navigateShortcut(event: KeyboardEvent) {
      if (pathname === '/keyboard-shortcuts') return;
      const action = desktopShortcut(event, studyEnabled ? ['study', 'quests', 'lookup', 'stats', 'settings'] : ['quests', 'settings']);
      if (!action || !(action in routes)) return;
      event.preventDefault();
      const route = routes[action as keyof typeof routes];
      if (pathname !== route) router.navigate(route);
    }
    window.addEventListener('keydown', navigateShortcut);
    return () => window.removeEventListener('keydown', navigateShortcut);
  }, [desktop, pathname, router, configured, studyEnabled]);

  return null;
}

function AppNavigation({ publicReadOnly }: { publicReadOnly: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [webAuthenticated, setWebAuthenticated] = useState(() =>
    Platform.OS !== 'web' || hasStoredWebAuthToken());
  // A stored token alone does not identify the owner of reading progress
  // or playback history. Restore the local account before mounting a deep link.
  const [webSessionReady, setWebSessionReady] = useState(Platform.OS !== 'web' || (!usesWebCookieSession && !webAuthenticated));
  const [webSessionError, setWebSessionError] = useState<string | null>(null);
  const [webSessionAttempt, setWebSessionAttempt] = useState(0);
  const startupFinished = pathname !== '/' && pathname !== '/index';
  const [initialQuestReturn, setInitialQuestReturn] = useState(() => Platform.OS === 'web' && !webAuthenticated && typeof window !== 'undefined'
    ? webQuestLoginReturn(window.location.pathname, window.location.search) : undefined);

  useEffect(() => subscribeToAuthExpired(() => {
    if (publicReadOnly) return;
    const questReturn = Platform.OS === 'web' && typeof window !== 'undefined'
      ? webQuestLoginReturn(window.location.pathname, window.location.search) : undefined;
    if (questReturn) router.replace({ pathname: '/login', params: { questReturn } });
    else router.replace('/login');
  }), [publicReadOnly, router]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    setNativeSessionForeground(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const subscription = AppState.addEventListener('change', state => setNativeSessionForeground(state === 'active'));
    return () => {
      subscription.remove();
      setNativeSessionForeground(false);
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let active = true;
    const updateAuthentication = (authenticated: boolean) => {
      if (authenticated) setInitialQuestReturn(undefined);
      setWebAuthenticated(authenticated);
      setWebSessionReady(true);
    };
    const unsubscribe = subscribeToAuthState(updateAuthentication);
    const check = () => {
      void restoreAuthentication().then(authenticated => {
        if (!active) return;
        setWebSessionError(null);
        updateAuthentication(authenticated);
      }).catch((error: unknown) => {
        if (active) setWebSessionError(authFailure(error, '无法检查登录状态，请重试。'));
      });
    };
    if (!publicReadOnly && (usesWebCookieSession || hasStoredWebAuthToken())) check();
    const onStorage = (event: StorageEvent) => {
      // Recreate account-bound stores when another tab changes the account.
      if ((usesWebCookieSession && event.key === WEB_AUTH_CHANGE_KEY)
        || event.key === getWebAuthTokenStorageKey() || event.key === null) window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [publicReadOnly, webSessionAttempt]);

  useEffect(() => {
    if (publicReadOnly) return;
    void clearLegacyVoicedOnlyPreference().catch((error) => {
      console.warn('[study-preferences] failed to clear obsolete voiced-only setting', error);
    });
  }, [publicReadOnly]);

  useEffect(() => {
    // Index owns preparation and its visible progress, including first-time login.
    // Defer optional cache cleanup until the startup screen has finished.
    if (!startupFinished || publicReadOnly) return;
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
  }, [publicReadOnly, startupFinished]);

  if (!webSessionReady && !publicReadOnly) return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>
      {webSessionError ? <>
        <Text accessibilityRole="alert">{webSessionError}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => {
          setWebSessionError(null);
          setWebSessionAttempt(attempt => attempt + 1);
        }}><Text>重试</Text></TouchableOpacity>
      </> : <ActivityIndicator accessibilityLabel="正在检查登录状态" />}
    </View>
  );

  return (
    <AppPreferenceProvider authenticated={webAuthenticated}>
        {webAuthenticated && !publicReadOnly && <DesktopShortcuts />}
        <Stack screenOptions={{ headerShown: false }} screenLayout={({ route, children }) =>
          <PreferenceGate name={route.name}>{children}</PreferenceGate>}>
          <Stack.Protected guard={Platform.OS !== 'web' || webAuthenticated}>
            <Stack.Screen name="index" />
          </Stack.Protected>
          <Stack.Screen name="login" initialParams={initialQuestReturn ? { questReturn: initialQuestReturn } : undefined} />
          <Stack.Protected guard={Platform.OS === 'web'}>
            <Stack.Screen name="shared-sentence" options={PUSHED_SCREEN_OPTIONS} />
          </Stack.Protected>
          <Stack.Protected guard={Platform.OS === 'web' && webAuthenticated}>
            <Stack.Screen name="keyboard-shortcuts" options={PUSHED_SCREEN_OPTIONS} />
          </Stack.Protected>
          <Stack.Screen name="legal" options={PUSHED_SCREEN_OPTIONS} />
          <Stack.Protected guard={Platform.OS !== 'web' || webAuthenticated}>
            <Stack.Screen name="notifications" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="study-review" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="study-cloze" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="saved-sentences" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="game-text" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="stats" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="vocabulary" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="help" options={PUSHED_SCREEN_OPTIONS} />
            <Stack.Screen name="history" options={PUSHED_SCREEN_OPTIONS} />
            {extraScreens.map(name => <Stack.Screen key={name} name={name} options={PUSHED_SCREEN_OPTIONS} />)}
            <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
          </Stack.Protected>
        </Stack>
    </AppPreferenceProvider>
  );
}

export default function RootLayout() {
  const pathname = usePathname();
  const publicReadOnly = Platform.OS === 'web' && pathname === SHARED_SENTENCE_PATH;
  return <SafeAreaProvider><AppThemeProvider><PrivacyGate publicReadOnly={publicReadOnly}>
    <UpdateProvider><AppNavigation publicReadOnly={publicReadOnly} /></UpdateProvider>
  </PrivacyGate></AppThemeProvider></SafeAreaProvider>;
}
