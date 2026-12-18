import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, AppState, Platform, Text, TouchableOpacity, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useAppTheme } from './AppThemeProvider';
import { StudySetup } from './StudySetup';
import { AppPreferenceContext, isStudyRoute, useOptionalAppPreferences, type PreferenceUpdate } from '../lib/app-preferences';
import { fetchStudyPreferences, getStoredUser, invalidateStudyPreferencesCache, saveStudyPreferences, signOutSession, subscribeToAuthState, type StudyPreferences } from '../lib/api';
import { getStudyPreferencesCacheRevision, readStudyPreferencesCache, STUDY_PREFS_CACHE_KEY_PREFIX, subscribeStudyPreferencesCache } from '../lib/study-preferences-cache';
import { clearStudyWidgetCard } from '../lib/study-widget-native';
import { flushStudySyncQueue } from '../lib/study-sync-queue';
import { publicClientConfig } from '../lib/public-client-config';

import AsyncStorage from '@react-native-async-storage/async-storage';

// The original API stores language and levels, but has no mode or setup marker.
// Keep its explicit confirmation separate from the evictable preference cache.
const choiceKey = (id: string) => 'studySetup:v1:' + encodeURIComponent(id);
function parseChoice(value: string | null) {
  if (value === null) return null;
  if (value !== 'on' && value !== 'off') throw new Error('单词模式记录无效，请检查本地存储。');
  return value === 'on';
}

const GateContext = createContext<{ error: string | null; retry: () => void }>({ error: null, retry: () => {} });
const publicScreens = new Set(['index', 'login', 'legal', 'shared-sentence', '+not-found']);

export function AppPreferenceProvider({ authenticated, children }: PropsWithChildren<{ authenticated: boolean }>) {
  const pathname = usePathname();
  const needsAccount = authenticated && pathname !== '/' && !publicScreens.has(pathname.slice(1));
  const [account, setAccount] = useState<{ id: string; preferences: StudyPreferences } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const session = useRef(0);
  const signedIn = useRef(false);
  const accountId = account?.id;
  const retry = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => subscribeToAuthState(authenticated => {
    session.current++;
    signedIn.current = authenticated;
    setAccount(null);
    setChoice(null);
    setError(null);
    setSaving(false);
    writing.current = false;
  }), []);

  useEffect(() => {
    if (!needsAccount) return;
    const current = session.current;
    let active = true;
    let lastCheck = Date.now();
    function report(caught: unknown) {
      if (active && current === session.current) setError(caught instanceof Error ? caught.message : String(caught));
    }
    async function load(refresh: boolean) {
      const revision = getStudyPreferencesCacheRevision();
      const user = await getStoredUser();
      if (!user) throw new Error('未找到登录账号，请重新登录。');
      const cached = refresh ? null : await readStudyPreferencesCache(user.id);
      const validSession = () => active && session.current === current && !writing.current && revision === getStudyPreferencesCacheRevision();
      if (!validSession()) return;
      // A saved plan is usable offline. A legacy cache cannot distinguish an
      // unconfigured account from an existing one and needs one online check.
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const key = choiceKey(user.id);
      const localChoice = parseChoice(Platform.OS === 'web' ? window.localStorage.getItem(key) : await AsyncStorage.getItem(key));
      if (!validSession()) return;
      setChoice(localChoice);
      const configured = cached?.value.hasStudyPreferences === true ||
        (cached?.value.hasStudyPreferences === undefined && localChoice !== null && !!cached);
      if (cached && configured && (offline || (!signedIn.current && !publicClientConfig.localMode))) {
        setAccount({ id: user.id, preferences: cached.value });
        if (offline || Date.now() - cached.cachedAt < 60_000) return;
      }
      let preferences: StudyPreferences;
      try {
        preferences = await fetchStudyPreferences({ forceRefresh: true });
      } catch (caught) {
        // An offline upgrade can still open its validated pre-switch cache.
        // Keep the sync error and retry visible until the server confirms it.
        if (validSession() && cached && cached.value.hasStudyPreferences === undefined &&
          caught instanceof Error && /暂时无法连接服务器|连接服务器超时|network request failed|failed to fetch/i.test(caught.message)) {
          setAccount({ id: user.id, preferences: cached.value });
        }
        throw caught;
      }
      if (!validSession()) return;
      if (preferences.hasStudyPreferences === undefined) {
        console.warn('[preferences] Legacy API: Vocabulary mode is stored per account on this device.');
      }
      signedIn.current = false;
      setError(null);
      setAccount({ id: user.id, preferences });
    }
    setError(null);
    void load(attempt > 0).catch(report);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && Date.now() - lastCheck > 60_000 && !writing.current) {
        lastCheck = Date.now();
        void load(true).catch(report);
      }
    });
    return () => { active = false; subscription.remove(); };
  }, [needsAccount, attempt]);

  useEffect(() => {
    if (!accountId) return;
    const unsubscribe = subscribeStudyPreferencesCache((preferences, id) => {
      if (id === accountId && !writing.current) setAccount(previous => previous?.id === id ? { id, preferences } : previous);
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === choiceKey(accountId)) {
        try { setChoice(parseChoice(event.newValue)); } catch (caught) { setError(String(caught)); }
        return;
      }
      if (event.key !== STUDY_PREFS_CACHE_KEY_PREFIX + encodeURIComponent(accountId) || !event.newValue) return;
      invalidateStudyPreferencesCache();
      void readStudyPreferencesCache(accountId).then(value => {
        if (value && !writing.current) setAccount(previous => previous?.id === accountId ? { id: accountId, preferences: value.value } : previous);
      }).catch(caught => setError(String(caught)));
    };
    if (Platform.OS === 'web') window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      if (Platform.OS === 'web') window.removeEventListener('storage', onStorage);
    };
  }, [accountId]);

  const legacyApi = account?.preferences.hasStudyPreferences === undefined;
  const enabled = legacyApi ? choice ?? true : account?.preferences.wordStudyEnabled;
  useEffect(() => {
    if (enabled !== false) return;
    // Hiding Study must not strand reviews queued before the switch.
    void clearStudyWidgetCard().catch(caught => console.warn('[study-widget] clear', caught));
    void flushStudySyncQueue(true).catch(caught => console.warn('[preferences] Pending reviews retained for retry', caught));
  }, [enabled, accountId, attempt]);

  const updateAppPreferences = useCallback(async (change: PreferenceUpdate) => {
    if (writing.current || !accountId) throw new Error('请稍候重试。 / Please retry in a moment.');
    if (change.wordStudyEnabled !== undefined && enabled === undefined) {
      throw new Error('请先升级服务端以支持背单词设置。 / Update the server to change this setting.');
    }
    const current = session.current;
    writing.current = true;
    setSaving(true);
    try {
      const { wordStudyEnabled, ...serverFields } = change;
      if (!legacyApi || Object.keys(serverFields).length) {
        await saveStudyPreferences(legacyApi ? serverFields : change);
      }
      const saved = await readStudyPreferencesCache(accountId);
      if (session.current !== current) return;
      if (!saved) throw new Error('未能读取已保存的偏好，请重试。 / Please retry saving your preferences.');
      if (legacyApi && wordStudyEnabled !== undefined) {
        const mode = wordStudyEnabled ? 'on' : 'off';
        if (Platform.OS === 'web') window.localStorage.setItem(choiceKey(accountId), mode);
        else await AsyncStorage.setItem(choiceKey(accountId), mode);
        if (session.current !== current) return;
        setChoice(wordStudyEnabled);
      }
      setAccount({ id: accountId, preferences: saved.value });
      setError(null);
    } finally {
      if (session.current === current) { writing.current = false; setSaving(false); }
    }
  }, [accountId, enabled, legacyApi]);

  const value = useMemo(() => account && ({
    preferences: account.preferences, wordStudyEnabled: enabled !== false,
    needsSetup: account.preferences.hasStudyPreferences === false || (legacyApi && choice === null),
    locale: account.preferences.locale, saving, updateAppPreferences,
  }), [account, saving, updateAppPreferences, legacyApi, enabled, choice]);

  useEffect(() => {
    if (Platform.OS === 'web') document.documentElement.lang = value?.locale === 'en' ? 'en' : 'zh-CN';
  }, [value?.locale]);

  return <GateContext.Provider value={{ error, retry }}>
    <AppPreferenceContext.Provider value={value}>{children}</AppPreferenceContext.Provider>
  </GateContext.Provider>;
}

export function PreferenceGate({ name, children }: PropsWithChildren<{ name: string }>) {
  const app = useOptionalAppPreferences();
  const { error, retry } = useContext(GateContext);
  const { colors } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const [logoutError, setLogoutError] = useState('');
  const blocked = app?.wordStudyEnabled === false && isStudyRoute(name);
  useEffect(() => {
    if (blocked && pathname === '/' + name) router.replace('/quests');
  }, [blocked, name, pathname, router]);
  if (publicScreens.has(name)) return <>{children}</>;
  if (blocked) return null;
  if (!app) return <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>
    {!error ? <ActivityIndicator color={colors.primary} accessibilityLabel="正在读取偏好" /> : <>
      <Text style={{ color: colors.foreground, fontWeight: '600' }}>无法读取账号偏好</Text>
      <Text accessibilityRole="alert" style={{ color: colors.error }}>{logoutError ? '暂时无法退出，请重试。' : '请检查网络后重试。'}</Text>
      <TouchableOpacity accessibilityRole="button" onPress={retry}><Text style={{ padding: 12, color: colors.primary }}>重试</Text></TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={() => void signOutSession().then(() => router.replace('/login')).catch(e => setLogoutError(String(e)))}>
        <Text style={{ padding: 12, color: colors.primary }}>重新登录</Text>
      </TouchableOpacity>
    </>}
  </View>;
  if (app.needsSetup) return <StudySetup />;
  return <>
    {error ? <TouchableOpacity accessibilityRole="button" onPress={retry} style={{ backgroundColor: colors.primarySoft, padding: 12 }}>
      <Text style={{ color: colors.foreground }}>{app.locale === 'zh' ? '偏好同步失败，点此重试' : 'Could not sync preferences. Tap to retry.'}</Text>
    </TouchableOpacity> : null}
    {children}
  </>;
}
