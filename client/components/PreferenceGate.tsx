import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, AppState, Platform, Text, TouchableOpacity, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useAppTheme } from './AppThemeProvider';
import { StudySetup } from './StudySetup';
import { SessionRenewal } from './SessionRenewal';
import { getNativeSessionExpired, subscribeNativeSession } from '../lib/native-session';
import { AppPreferenceContext, isStudyRoute, useOptionalAppPreferences, type PreferenceUpdate } from '../lib/app-preferences';
import { ApiResponseError, fetchStudyPreferences, flushFavoriteMutations, getStoredUser, invalidateStudyPreferencesCache, saveStudyPreferences, signOutSession, subscribeToAuthState, type StudyPreferences } from '../lib/api';
import { flushStudyActivityQueue } from '../lib/study-activity-queue';
import { beginStudyPreferencesCacheUpdate, getStudyPreferencesCacheRevision, readStudyPreferencesCache, STUDY_PREFS_CACHE_KEY_PREFIX, subscribeStudyPreferencesCache } from '../lib/study-preferences-cache';
import { recordAppLog } from '../lib/app-logger';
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

const GateContext = createContext({ unavailable: false, retry: () => {} });
const CHECK_INTERVAL = 60_000;
const RETRY_DELAYS = [15_000, 60_000, 300_000];
const webOffline = () => Platform.OS === 'web' && navigator.onLine === false;
const publicScreens = new Set(['index', 'login', 'legal', 'shared-sentence', '+not-found']);

export function AppPreferenceProvider({ authenticated, children }: PropsWithChildren<{ authenticated: boolean }>) {
  const pathname = usePathname();
  const needsAccount = authenticated && pathname !== '/' && !publicScreens.has(pathname.slice(1));
  const [account, setAccount] = useState<{ id: string; preferences: StudyPreferences } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loadRequest, setLoadRequest] = useState<{ session: number; manual: boolean } | null>({ session: 0, manual: false });
  const [choice, setChoice] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const onWriteFinished = useRef<((saved: boolean) => void) | null>(null);
  const hasAccount = useRef(false);
  const session = useRef(0);
  const signedIn = useRef(false);
  const accountId = account?.id;
  const retry = useCallback(() => setLoadRequest({ session: session.current, manual: true }), []);

  useEffect(() => subscribeNativeSession(change => {
    if (change !== 'renewed') return;
    // Refresh even a fresh local plan. Preserve the current screen and let
    // each account-scoped queue acknowledge its own pending records.
    retry();
    void flushStudySyncQueue(true).catch(error => recordAppLog('warn', ['[auth] pending ratings', error]));
    void flushStudyActivityQueue(true).catch(error => recordAppLog('warn', ['[auth] pending activity', error]));
    void flushFavoriteMutations(true).catch(error => recordAppLog('warn', ['[auth] pending favorites', error]));
  }), [retry]);

  useEffect(() => subscribeToAuthState(authenticated => {
    session.current++;
    signedIn.current = authenticated;
    hasAccount.current = false;
    setAccount(null);
    setChoice(null);
    setUnavailable(false);
    setLoadRequest(authenticated ? { session: session.current, manual: false } : null);
    setSaving(false);
    writing.current = false;
  }), []);

  useEffect(() => {
    if (!needsAccount || !loadRequest) return;
    const current = loadRequest.session;
    let active = true;
    let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let lastCheck = 0;
    let loading = false;
    let deferred = false;
    let pending = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isCurrent = () => active && session.current === current;

    async function load(refresh: boolean) {
      const revision = getStudyPreferencesCacheRevision();
      const validSession = () => isCurrent() && !writing.current && revision === getStudyPreferencesCacheRevision();
      const user = await getStoredUser();
      if (!validSession()) return;
      if (!user) throw new Error('未找到登录账号，请重新登录。');
      const cached = refresh ? null : await readStudyPreferencesCache(user.id);
      if (!validSession()) return;
      const readChoice = async () => {
        const key = choiceKey(user.id);
        return parseChoice(Platform.OS === 'web' ? window.localStorage.getItem(key) : await AsyncStorage.getItem(key));
      };
      // Only a confirmed plan belonging to this account can open the app offline.
      if (cached && (webOffline() || (!signedIn.current && !publicClientConfig.localMode))) {
        const localChoice = cached.value.hasStudyPreferences === undefined ? await readChoice() : null;
        if (!validSession()) return;
        if (cached.value.hasStudyPreferences || localChoice !== null) {
          setChoice(localChoice);
          setAccount({ id: user.id, preferences: cached.value });
          hasAccount.current = true;
          if (Date.now() - cached.cachedAt < CHECK_INTERVAL) return;
        }
      }
      if (webOffline() && hasAccount.current) {
        pending = true;
        return;
      }
      const preferences = await fetchStudyPreferences({ forceRefresh: true });
      if (!validSession()) return;
      if (preferences.hasStudyPreferences === undefined) {
        const localChoice = await readChoice();
        if (!validSession()) return;
        setChoice(localChoice);
        recordAppLog('info', ['[preferences] Legacy API: vocabulary mode is stored per account on this device.']);
      }
      signedIn.current = false;
      hasAccount.current = true;
      failures = 0;
      setUnavailable(false);
      setAccount({ id: user.id, preferences });
    }
    // A failed refresh must never add UI to a usable screen. Use one bounded
    // retry sequence, suspended while the app is hidden or the browser offline.
    async function check(refresh: boolean) {
      if (!isCurrent() || loading) return;
      if (writing.current) { deferred = true; return; }
      clearTimeout(timer);
      pending = false;
      loading = true;
      lastCheck = Date.now();
      const revision = getStudyPreferencesCacheRevision();
      try {
        await load(refresh);
      } catch (caught) {
        if (!isCurrent() || revision !== getStudyPreferencesCacheRevision()) return;
        if (writing.current) { deferred = true; return; }
        const ready = hasAccount.current;
        recordAppLog('warn', [ready ? '[preferences] refresh' : '[preferences] initial load', caught]);
        if (!ready) setUnavailable(true);
        if (caught instanceof ApiResponseError && caught.status >= 400 && caught.status < 500 && caught.status !== 408) return;
        pending = true;
        if (ready && foreground && !webOffline() && failures < RETRY_DELAYS.length) {
          timer = setTimeout(resume, RETRY_DELAYS[failures++]);
        }
      } finally {
        loading = false;
      }
    }
    function resume() {
      if (foreground && !webOffline() && (pending || Date.now() - lastCheck >= CHECK_INTERVAL)) void check(true);
    }
    onWriteFinished.current = saved => {
      if (saved) {
        clearTimeout(timer);
        lastCheck = Date.now();
        failures = 0;
        pending = false;
      } else if (deferred) {
        pending = true;
        resume();
      }
      deferred = false;
    };
    setUnavailable(false);
    void check(loadRequest.manual);
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) resume();
      else clearTimeout(timer);
    });
    if (Platform.OS === 'web') window.addEventListener('online', resume);
    return () => {
      active = false;
      onWriteFinished.current = null;
      clearTimeout(timer);
      subscription.remove();
      if (Platform.OS === 'web') window.removeEventListener('online', resume);
    };
  }, [needsAccount, loadRequest]);

  useEffect(() => {
    if (!accountId) return;
    const unsubscribe = subscribeStudyPreferencesCache((preferences, id) => {
      if (id === accountId && !writing.current) setAccount(previous => previous?.id === id ? { id, preferences } : previous);
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === choiceKey(accountId)) {
        try { setChoice(parseChoice(event.newValue)); }
        catch (caught) { recordAppLog('warn', ['[preferences] invalid mode change in another tab', caught]); }
        return;
      }
      if (event.key !== STUDY_PREFS_CACHE_KEY_PREFIX + encodeURIComponent(accountId) || !event.newValue) return;
      invalidateStudyPreferencesCache();
      const revision = beginStudyPreferencesCacheUpdate();
      void readStudyPreferencesCache(accountId).then(value => {
        if (value && !writing.current && revision === getStudyPreferencesCacheRevision()) {
          setAccount(previous => previous?.id === accountId ? { id: accountId, preferences: value.value } : previous);
        }
      }).catch(caught => recordAppLog('warn', ['[preferences] could not read change from another tab', caught]));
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
  }, [enabled, accountId]);

  const updateAppPreferences = useCallback(async (change: PreferenceUpdate) => {
    if (writing.current || !accountId) throw new Error('请稍候重试。 / Please retry in a moment.');
    if (change.wordStudyEnabled !== undefined && enabled === undefined) {
      throw new Error('请先升级服务端以支持背单词设置。 / Update the server to change this setting.');
    }
    const current = session.current;
    writing.current = true;
    let confirmed = false;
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
      confirmed = true;
      setUnavailable(false);
    } finally {
      if (session.current === current) {
        writing.current = false;
        setSaving(false);
        onWriteFinished.current?.(confirmed);
      }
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

  return <GateContext.Provider value={{ unavailable, retry }}>
    <AppPreferenceContext.Provider value={value}>{children}</AppPreferenceContext.Provider>
  </GateContext.Provider>;
}

export function PreferenceGate({ name, children }: PropsWithChildren<{ name: string }>) {
  const app = useOptionalAppPreferences();
  const { unavailable, retry } = useContext(GateContext);
  const { colors } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const [logoutFailed, setLogoutFailed] = useState(false);
  const blocked = app?.wordStudyEnabled === false && isStudyRoute(name);
  useEffect(() => {
    if (blocked && pathname === '/' + name) router.replace('/quests');
  }, [blocked, name, pathname, router]);
  if (publicScreens.has(name)) return <>{children}</>;
  if (blocked) return null;
  if (!app) return <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>
    {!unavailable ? <ActivityIndicator color={colors.primary} accessibilityLabel="正在读取偏好" /> : <>
      {getNativeSessionExpired() ? <SessionRenewal locale="zh" expanded onRenewed={() => setLogoutFailed(false)} /> : <>
        <Text accessibilityRole="alert" style={{ color: colors.foreground }}>{logoutFailed ? '暂时无法退出，请稍后重试。' : '暂时无法打开账号设置，请检查网络后重试。'}</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="重试" onPress={() => { setLogoutFailed(false); retry(); }}><Text style={{ padding: 12, color: colors.primary }}>重试</Text></TouchableOpacity>
      </>}
      <TouchableOpacity accessibilityRole="button" onPress={() => void signOutSession().then(() => router.replace('/login')).catch(caught => {
        recordAppLog('warn', ['[preferences] sign out', caught]);
        setLogoutFailed(true);
      })}>
        <Text style={{ padding: 12, color: colors.primary }}>{getNativeSessionExpired() ? '切换账号或找回密码' : '重新登录'}</Text>
      </TouchableOpacity>
    </>}
  </View>;
  if (app.needsSetup) return <StudySetup />;
  return <>{children}</>;
}
