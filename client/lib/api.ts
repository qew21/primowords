import { readWebDesktopPreferences } from './web-desktop';
// Keep credentials in the platform-appropriate store. React Native exposes a
// `window` compatibility object in development, so checking for `window` alone
// is not sufficient to distinguish it from a browser.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { recordAppLog } from './app-logger';
import * as NativeSecureStore from 'expo-secure-store';
import { SecureStore as WebSecureStore } from './secure-store.web';
import type { DeckSummary, ProgressSavePayload, TodayStudyResponse } from '../types/anki';
import type { MobileReleaseInfo, SupportedMobilePlatform } from './update-utils';
import type {
  VocabularyBrowserItem,
  CompletedVocabularyDeltaResponse,
  CompletedVocabularyResponse,
  QuestCatalogResponse,
  QuestDetail,
  QuestWordStudyResponse,
} from '../types/genshin';
import type { AppLocale, StudyLevel, WordLevel } from '../../shared/preferences';
import { DEFAULT_WORD_LEVEL, isAppLocale, normalizeStudyLevels, wordLevelsFromStudyLevels } from '../../shared/preferences';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';
import { normalizeSavedSentenceSource, savedSentenceSourceKey, type SavedSentenceListResponse, type SavedSentenceRef, type SavedSentenceSource } from '../../shared/saved-sentences';
import type { GameVoiceLanguage } from './voice-preferences';
import type { StudyReviewPayload } from '../../shared/study-review';
import type { OfflineStudyBootstrap } from '../../shared/offline-study';
import type { StudyActivityPayload } from '../../shared/study-activity';
import { FeedbackSubmissionError } from './feedback-message';
import { getNativeSessionExpired, updateNativeSession } from './native-session';
import {
  cancelDeviceSessionUpgrade, isLegacyJwt, notifyBusinessRequestSucceeded,
  revokeLegacySession, startDeviceSessionUpgrade,
} from './device-session-upgrade';
export { setNativeSessionForeground } from './device-session-upgrade';
export { getNativeSessionExpired } from './native-session';
import { setStudyActivityAccount } from './study-activity-queue';
import { hasBuiltinStudyCatalog } from './builtin-study-catalog';
import { setStudySyncAccount, syncBeforeMasteryReset } from './study-sync-queue';
import { setStudyCacheAccount, clearUnownedStudyCache, clearStudyCache, invalidateTodayStudyCache } from './study-cache';
import { setReadingProgressAccount } from './reading-progress';
import { clearNotificationCaches, readNotificationSummaryCache, readNotificationListCache, isNotificationCacheFresh } from './notification-cache';
import { studyDateKey, STUDY_DAY_BOUNDARY } from '../../shared/study-day';
import { STUDY_API_VOCABULARY_REVISION } from './study-api-vocabulary-revision';
import { clearStudyWidgetCard } from './study-widget-native';
import {
  enqueueFavoriteMutation,
  favoriteState,
  getFavoriteMutations,
  hydrateFavorites,
  persistFavorites,
  removeFavoriteMutations,
  resetFavorites,
  setFavoriteAccount,
  addFavoriteDeadLetters,
  type FavoriteMutation,
} from './favorite-sync';
import { beginStudyPreferencesCacheUpdate, getStudyPreferencesCacheRevision, readStudyPreferencesCache, writeStudyPreferencesCache, isStudyPreferencesCacheFresh } from './study-preferences-cache';
import { cachedRequest, patchRequestCache, patchRequestCacheGroup, trimRequestCacheGroup, readRequestCache, writeRequestCache, READ_CACHE_TTL } from './request-cache';
import { dictionaryFavoriteKey, favoriteWordKey } from './favorite-state';
import { publicClientConfig } from './public-client-config';
import { hydrateSavedSentences, persistSavedSentences, savedSentenceState, setSavedSentenceAccount, resetSavedSentences } from './saved-sentence-sync';
import type { NotificationListResponse, NotificationSummary } from '../types/notifications';

export type StudyPreferences = {
  hasStudyPreferences?: boolean;
  wordStudyEnabled?: boolean;
  preferredSourceCode: string;
  selectedDeckId: string | null;
  dailyNewCards: number;
  memoryNotesEnabled?: boolean;
  wordLevel: WordLevel;
  wordLevels: WordLevel[];
  studyLevels?: StudyLevel[];
  locale: AppLocale;
  schedulerVersion: 'legacy' | 'fsrs';
  sources: Array<{ id: string; code: string; name: string; description?: string | null }>;
  capabilities: {
    favorites: boolean;
    questArchive: boolean;
    questAccessVersion: string;
  };
};

type ApiErrorResponse = { error?: string };
type LoginApiResponse = ApiErrorResponse & {
  token: string;
  user: { id: string; email: string; phone?: string | null; name: string | null };
};
type RegisterApiResponse = ApiErrorResponse & {
  message: string;
  user: { id: string; email: string; name: string | null };
};
type StudyBootstrapApiResponse = ApiErrorResponse & {
  decks: DeckSummary[];
  todayStudy: TodayStudyResponse | null;
  progress: Record<number, {
    cardId: number;
    easeFactor: number;
    interval: number;
    lastReview: number;
    nextReview: number;
    reviewCount: number;
    difficulty: 'again' | 'hard' | 'good' | 'easy' | null;
  }>;
};
type OfflineStudyBootstrapApiResponse = ApiErrorResponse & {
  progressProtocol?: 'cursor-v1';
  snapshot: Omit<OfflineStudyBootstrap, 'progress'>;
  progress: OfflineStudyBootstrap['progress'];
  progressDelta?: boolean;
  identitiesUnchanged?: boolean;
};
type StudyPreferencesApiResponse = Partial<StudyPreferences> & ApiErrorResponse;
type SavedMemoryNote = { id: string; content: string; isPublic: boolean; updatedAt: string };

const STUDY_PREFERENCES_TTL_MS = READ_CACHE_TTL.preferences;
let studyPreferencesCache: { value: StudyPreferences; fetchedAt: number; authRevision: number } | null = null;
let studyPreferencesRequest: { promise: Promise<StudyPreferences>; forceRefresh: boolean; authRevision: number } | null = null;
let studyPreferencesGeneration = 0;

export type MobileUser = {
  id: string;
  email: string;
  phone?: string | null;
  name: string | null;
};

const API_URL = publicClientConfig.apiOrigin;
export const usesWebCookieSession = Platform.OS === 'web' && !publicClientConfig.localMode;
export const WEB_AUTH_CHANGE_KEY = 'primowords:web-auth-change';
const SecureStore = Platform.OS === 'web' ? WebSecureStore : NativeSecureStore;
const CLIENT_INSTALLATION_ID_KEY = 'mobileClientInstallationId';
const CLIENT_PRESENCE_SENT_PREFIX = 'mobileClientPresenceSentAt:';
const CLIENT_PRESENCE_INTERVAL_MS = 12 * 60 * 60 * 1000;
const CLIENT_API_CAPABILITY_VERSION = 'study-lite-v1';
type MobileClientMetadata = {
  installationId: string;
  appVersion: string;
  buildNumber: string | null;
  platform: string;
  channel: string;
  apiCapabilityVersion: string;
  vocabularyContentRevision: string;
};
let mobileClientMetadataPromise: Promise<MobileClientMetadata> | null = null;
let clientPresenceReport: Promise<void> | null = null;

function clientBuildMetadata(): Omit<MobileClientMetadata, 'installationId'> {
  const expoVersion = Constants.expoConfig?.version || 'unknown';
  const buildNumber = Application.nativeBuildVersion
    || (typeof Constants.expoConfig?.android?.versionCode === 'number' ? String(Constants.expoConfig.android.versionCode) : null)
    || (typeof Constants.expoConfig?.ios?.buildNumber === 'string' ? Constants.expoConfig.ios.buildNumber : null);
  const channel = Constants.expoConfig?.extra?.releaseChannel;
  return {
    appVersion: Application.nativeApplicationVersion || expoVersion,
    buildNumber,
    platform: Platform.OS,
    channel: typeof channel === 'string' && channel ? channel : 'production',
    apiCapabilityVersion: CLIENT_API_CAPABILITY_VERSION,
    vocabularyContentRevision: STUDY_API_VOCABULARY_REVISION,
  };
}

function getMobileClientMetadata(): Promise<MobileClientMetadata> {
  if (!mobileClientMetadataPromise) {
    mobileClientMetadataPromise = (async () => {
      let installationId = await SecureStore.getItemAsync(CLIENT_INSTALLATION_ID_KEY);
      if (!installationId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installationId)) {
        installationId = Crypto.randomUUID();
        await SecureStore.setItemAsync(CLIENT_INSTALLATION_ID_KEY, installationId);
      }
      return { installationId, ...clientBuildMetadata() };
    })().catch((error) => {
      mobileClientMetadataPromise = null;
      throw error;
    });
  }
  return mobileClientMetadataPromise;
}

async function reportMobileClientPresence(userId?: string) {
  if (!userId || (Platform.OS === 'web' && publicClientConfig.localMode)) return;
  if (clientPresenceReport) return clientPresenceReport;
  clientPresenceReport = (async () => {
    const storageKey = `${CLIENT_PRESENCE_SENT_PREFIX}${userId}`;
    const lastSent = Number(await AsyncStorage.getItem(storageKey));
    if (Number.isFinite(lastSent) && Date.now() - lastSent < CLIENT_PRESENCE_INTERVAL_MS) return;
    const metadata = await getMobileClientMetadata();
    const response = await apiFetch('/api/mobile/client-presence', {
      method: 'POST',
      body: JSON.stringify(metadata),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Failed to record mobile client presence');
    }
    await AsyncStorage.setItem(storageKey, String(Date.now()));
  })().catch((error) => {
    recordAppLog('warn', ['[client-presence] update failed', error]);
  }).finally(() => { clientPresenceReport = null; });
  return clientPresenceReport;
}
let tokenCache: string | null | undefined;
let webSessionUserId: string | null = null;
let webAuthInitialized = false;
let webAuthRestore: Promise<boolean> | null = null;
let tokenRead: Promise<string | null> | null = null;
let tokenRevision = 0;
let authChange: Promise<void> | null = null;
// Login and logout serialize behind a credential write. Readers can keep
// using the current token while a background upgrade waits for SecureStore.
let upgradeWrite: Promise<void> | null = null;
function changeAuth(operation: () => Promise<void>): Promise<void> {
  const previous = authChange ?? upgradeWrite;
  const work = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(operation);
  authChange = work;
  void work.finally(() => { if (authChange === work) authChange = null; }).catch(() => undefined);
  return work;
}
type AuthExpiredListener = () => void;
const authExpiredListeners = new Set<AuthExpiredListener>();
type AuthStateListener = (authenticated: boolean) => void;
const authStateListeners = new Set<AuthStateListener>();
let authExpiryRequestRevision: number | null = null;
let authExpiryPromise: Promise<void> | null = null;
let authExpiredPending = false;

function publishAuthState(authenticated: boolean) {
  for (const listener of [...authStateListeners]) {
    try { listener(authenticated); } catch (error) {
      recordAppLog('error', ['[auth] auth-state listener failed', error]);
    }
  }
}

export function subscribeToAuthState(listener: AuthStateListener): () => void {
  authStateListeners.add(listener);
  return () => { authStateListeners.delete(listener); };
}

export function subscribeToAuthExpired(listener: AuthExpiredListener): () => void {
  authExpiredListeners.add(listener);
  if (authExpiredPending) {
    try { listener(); } catch (error) {
      recordAppLog('error', ['[auth] expired-session listener failed', error]);
    }
  }
  return () => { authExpiredListeners.delete(listener); };
}

export type ApiEnvironmentInfo = {
  baseUrl: string;
  hostname: string;
  kind: 'production' | 'local' | 'custom';
};

export function getApiEnvironmentInfo(): ApiEnvironmentInfo {
  if (Platform.OS === 'web' && publicClientConfig.localMode && typeof window !== 'undefined') {
    return { baseUrl: window.location.origin, hostname: window.location.hostname, kind: 'local' };
  }
  try {
    const url = new URL(API_URL);
    const hostname = url.hostname;
    const local = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '10.0.2.2' || /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(hostname);
    return {
      baseUrl: API_URL.replace(/\/$/, ''),
      hostname,
      kind: local ? 'local' : publicClientConfig.apiEnvironment === 'production' ? 'production' : 'custom',
    };
  } catch {
    return { baseUrl: API_URL, hostname: API_URL || 'not configured', kind: 'custom' };
  }
}

export function getApiUrl(path: string): string {
  if (Platform.OS === 'web' && publicClientConfig.localMode) {
    if (typeof window === 'undefined') throw new Error('本地 API 需要通过本地预览服务器访问。');
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return `${window.location.origin}${normalizedPath}`;
  }
  if (!API_URL) {
    const envFile = Platform.OS === 'web' ? 'web/.env.local' : 'mobile/.env';
    throw new Error(
      `EXPO_PUBLIC_API_URL is not configured. Set it in ${envFile}.`
    );
  }

  const base = API_URL.replace(/\/$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${base}${normalizedPath}`;

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    throw new Error('EXPO_PUBLIC_API_URL must start with http:// or https://');
  }

  return url;
}

export function getVocabularyAudioUrl(word: string) {
  return getApiUrl(`/api/vocabulary-audio?word=${encodeURIComponent(word)}`);
}

export function getVocabularyAudioIdUrl(audioId: string) {
  if (!/^[a-f0-9]{64}$/.test(audioId)) throw new Error('Vocabulary audio ID must be a lowercase SHA-256 hex digest');
  return getApiUrl(`/api/vocabulary-audio/${audioId}.mp3`);
}

export async function getToken(): Promise<string | null> {
  while (authChange) await authChange;
  if (tokenCache !== undefined) return tokenCache;
  if (!tokenRead) {
    const revision = tokenRevision;
    const work = (async () => {
      const startedAt = performance.now();
      const token = await SecureStore.getItemAsync('authToken');
      if (token) {
        const raw = await SecureStore.getItemAsync('authUser');
        if (revision === tokenRevision && raw) {
          let user: { id?: unknown };
          try { user = JSON.parse(raw); } catch { throw new Error('本地账号资料无法解析，请重新登录；学习记录已保留。'); }
          if (typeof user.id !== 'string' || !user.id) throw new Error('本地账号资料无效，请重新登录。');
          setStudyCacheAccount(user.id, true);
          setReadingProgressAccount(user.id);
          const queuesStartedAt = performance.now();
          await setStudySyncAccount(user.id, true);
          const studyQueueLoadedAt = performance.now();
          await setStudyActivityAccount(user.id, true);
          if (Platform.OS === 'android') console.info(`[startup-account] ${JSON.stringify({
            secureStoreMs: queuesStartedAt - startedAt,
            studyQueueMs: studyQueueLoadedAt - queuesStartedAt,
            activityQueueMs: performance.now() - studyQueueLoadedAt,
          })}`);
          if (revision !== tokenRevision) return tokenCache ?? null;
          setFavoriteAccount(user.id);
          setSavedSentenceAccount(user.id);
        }
      }
      if (revision === tokenRevision) tokenCache = token;
      return revision === tokenRevision ? token : tokenCache ?? null;
    })();
    tokenRead = work;
    void work.finally(() => { if (tokenRead === work) tokenRead = null; }).catch(() => undefined);
  }
  return tokenRead;
}

async function hydrateAccount(userId: string) {
  setStudyCacheAccount(userId, true);
  setReadingProgressAccount(userId);
  await setStudySyncAccount(userId, true);
  await setStudyActivityAccount(userId, true);
  setFavoriteAccount(userId);
  setSavedSentenceAccount(userId);
}

async function requestWebSession(method: 'GET' | 'POST' | 'DELETE', credentials?: { email: string; password: string }) {
  const response = await fetchWithDebug(getApiUrl('/api/auth/web-session'), {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      ...(method !== 'GET' ? { 'X-Primo-Web-Session': '1' } : {}),
      ...(method === 'DELETE' && webSessionUserId ? { 'X-Primo-Web-Account': webSessionUserId } : {}),
      ...(credentials ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(credentials ? { body: JSON.stringify(credentials) } : {}),
  }, 10_000);
  const data = await readApiResponse<{ user?: MobileUser | null; cookiePresent?: boolean; success?: boolean; error?: string }>(response);
  if (!response.ok) throw new Error(data.error || '无法确认 Web 登录状态，请重试。');
  return data;
}

export async function restoreAuthentication(refresh = false): Promise<boolean> {
  if (!usesWebCookieSession) {
    const token = await getToken();
    if (Platform.OS !== 'web' && !publicClientConfig.localMode && isLegacyJwt(token) && token === tokenCache) {
      const revision = tokenRevision;
      const current = () => revision === tokenRevision && tokenCache === token && !authChange;
      startDeviceSessionUpgrade({
        revision,
        jwt: token,
        endpoint: () => getApiUrl('/api/auth/device-session'),
        owner: async () => (await getStoredUser())?.id,
        save: async (userId, replacement) => {
          if ((await getStoredUser())?.id !== userId || !current()) return;
          const write = SecureStore.setItemAsync('authToken', replacement);
          upgradeWrite = write;
          try {
            await write;
            if (!current()) return;
            // This is the same owner. Changing tokenRevision would discard
            // valid responses for in-flight ratings, preferences and favorites.
            tokenCache = replacement;
            updateNativeSession('renewed');
          } finally {
            upgradeWrite = null;
          }
        },
      });
    }
    return Boolean(token);
  }
  if (webAuthRestore && !refresh) return webAuthRestore;
  if (!refresh && webAuthInitialized) return Boolean(webSessionUserId || tokenCache);

  let authenticated = false;
  const restore = changeAuth(async () => {
    const hadCookieSession = webSessionUserId !== null;
    const data = await requestWebSession('GET');
    if (typeof data.cookiePresent !== 'boolean' || !Object.hasOwn(data, 'user')
      || (data.user !== null && (!data.user || typeof data.user.id !== 'string' || !data.user.id || typeof data.user.email !== 'string'))) {
      throw new Error('Web 会话响应无效，请刷新后重试。');
    }
    tokenRevision += 1;
    if (data.user) {
      if (!data.cookiePresent) {
        throw new Error('Web 会话账号资料无效，请刷新后重试。');
      }
      await SecureStore.deleteItemAsync('authToken');
      await setStoredUser(data.user);
      await hydrateAccount(data.user.id);
      tokenCache = null;
      webSessionUserId = data.user.id;
      authExpiredPending = false;
      authenticated = true;
    } else {
      webSessionUserId = null;
      if (hadCookieSession || data.cookiePresent) await SecureStore.deleteItemAsync('authToken');
      tokenCache = await SecureStore.getItemAsync('authToken');
      if (tokenCache) {
        const user = await getStoredUser();
        if (user) await hydrateAccount(user.id);
        authenticated = true;
      } else {
        if (hadCookieSession || await SecureStore.getItemAsync('authUser')) await resetLocalAuthentication();
      }
    }
    webAuthInitialized = true;
    publishAuthState(authenticated);
  }).then(() => authenticated);
  webAuthRestore = restore;
  void restore.finally(() => { if (webAuthRestore === restore) webAuthRestore = null; }).catch(() => undefined);
  return restore;
}

function notifyOtherWebTabs() {
  if (usesWebCookieSession && typeof window !== 'undefined') {
    window.localStorage.setItem(WEB_AUTH_CHANGE_KEY, String(Date.now()));
  }
}

export async function signIn(email: string, password: string): Promise<void> {
  if (!usesWebCookieSession) {
    const data = await login(email, password);
    if (!data.token || !data.user?.id) throw new Error('登录信息不完整，请重试。');
    await setToken(data.token, data.user);
    return;
  }
  const result = await requestWebSession('POST', { email, password });
  if (!result.user?.id) throw new Error('服务器未确认 Web 登录，请重试。');
  if (!await restoreAuthentication(true) || !webSessionUserId) throw new Error('浏览器未保存登录会话，请检查站点 Cookie 设置后重试。');
  notifyOtherWebTabs();
  if (webSessionUserId !== result.user.id) throw new Error('账号已在其他页面切换，请重试。');
}

export async function signOutSession(): Promise<void> {
  if (usesWebCookieSession) {
    await changeAuth(async () => {
      const result = await requestWebSession('DELETE');
      if (result.success !== true) throw new Error('服务器未确认退出，请重试。');
      await resetLocalAuthentication();
    });
    notifyOtherWebTabs();
    return;
  }
  const revision = tokenRevision;
  const token = await getToken();
  if (revision !== tokenRevision) return;
  if (token?.startsWith('device1.')) {
    const response = await fetchWithDebug(getApiUrl('/api/auth/token'), {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + token },
    }, 6000);
    if (!response.ok && response.status !== 401) throw new Error('设备会话注销未完成，请联网重试。');
  } else if (Platform.OS !== 'web' && !publicClientConfig.localMode && isLegacyJwt(token)) {
    cancelDeviceSessionUpgrade();
    void revokeLegacySession(() => getApiUrl('/api/auth/token'), token);
  }
  if (revision === tokenRevision) await clearToken();
}

// Reauthenticate the current owner in place. Ordinary sign-in rebuilds
// account stores and remounts protected screens, discarding unsent drafts.
export async function renewNativeSession(password: string): Promise<void> {
  const revision = tokenRevision;
  const account = await getStoredUser();
  const identifier = account?.phone || account?.email;
  if (!identifier || !account || !password || !getNativeSessionExpired() || revision !== tokenRevision) {
    throw new Error('无法确认当前账号，请重新登录。');
  }
  const data = await login(identifier, password);
  if (data.user?.id !== account.id || !data.token || typeof data.token !== 'string') {
    throw new Error('登录账号不匹配，本机记录已保留。');
  }
  await changeAuth(async () => {
    if (revision !== tokenRevision || !getNativeSessionExpired() || (await getStoredUser())?.id !== account.id) {
      throw new Error('账号已切换，本机记录已保留。');
    }
    await SecureStore.setItemAsync('authToken', data.token);
    cancelDeviceSessionUpgrade();
    tokenRevision++;
    tokenCache = data.token;
    invalidateStudyPreferencesCache();
    beginStudyPreferencesCacheUpdate();
    updateNativeSession('renewed');
  });
}

export function setToken(token: string, user?: MobileUser | string): Promise<void> {
  return changeAuth(async () => {
    cancelDeviceSessionUpgrade();
    const userId = typeof user === 'string' ? user : user?.id;
    tokenRevision += 1;
    const previousUser = await getStoredUser();
    if (previousUser?.id && previousUser.id !== userId) await clearStudyWidgetCard();
    if (previousUser?.id !== userId) await clearUnownedStudyCache();
    if (previousUser?.id) { await setStudySyncAccount(previousUser.id, true); await setStudyActivityAccount(previousUser.id, true); }
    setStudyCacheAccount(userId ?? null, previousUser?.id === userId);
    setReadingProgressAccount(userId ?? null);
    await setStudySyncAccount(userId ?? null);
    await setStudyActivityAccount(userId ?? null);
    authExpiredPending = false;
    tokenCache = token;
    invalidateStudyPreferencesCache();
    favoriteMutations.clear();
    setFavoriteAccount(userId ?? null);
    setSavedSentenceAccount(userId ?? null);
    await Promise.all([resetFavorites(), resetSavedSentences()]);
    await SecureStore.setItemAsync('authToken', token);
    // A protected screen may start reading immediately on this event.
    if (user && typeof user !== 'string') await setStoredUser(user);
    updateNativeSession('reset');
    publishAuthState(true);
  });
}

async function resetLocalAuthentication(): Promise<void> {
  cancelDeviceSessionUpgrade();
  tokenRevision += 1;
  tokenCache = null;
  webSessionUserId = null;
  updateNativeSession('reset');
  publishAuthState(false);
  await Promise.all([
    SecureStore.deleteItemAsync('authToken'),
    SecureStore.deleteItemAsync('authUser'),
  ]);
  await clearStudyWidgetCard();
  await clearStudyCache();
  setStudyCacheAccount(null);
  setReadingProgressAccount(null);
  await setStudySyncAccount(null);
  await setStudyActivityAccount(null);
  invalidateStudyPreferencesCache();
  favoriteMutations.clear();
  setFavoriteAccount(null);
  setSavedSentenceAccount(null);
  await Promise.all([
    clearNotificationCaches().catch(() => undefined),
    resetFavorites(),
    resetSavedSentences(),
  ]);
}

export function clearToken(): Promise<void> {
  return changeAuth(resetLocalAuthentication);
}

async function expireSessionForRevision(requestRevision: number): Promise<void> {
  if (requestRevision !== tokenRevision) return;
  if (authExpiryPromise && authExpiryRequestRevision === requestRevision) {
    await authExpiryPromise;
    return;
  }

  authExpiryRequestRevision = requestRevision;
  const expiration = (async () => {
    try {
      await clearToken();
    } catch (error) {
      recordAppLog('error', ['[auth] failed to clear expired session', error]);
    }
    // A new login or explicit sign-out may have happened while storage cleanup
    // was pending. Do not redirect a newer session because of an older reply.
    if (tokenRevision !== requestRevision + 1) return;
    authExpiredPending = true;
    for (const listener of [...authExpiredListeners]) {
      try { listener(); } catch (error) {
        recordAppLog('error', ['[auth] expired-session listener failed', error]);
      }
    }
  })();
  authExpiryPromise = expiration;
  try {
    await expiration;
  } finally {
    if (authExpiryPromise === expiration) {
      authExpiryPromise = null;
      authExpiryRequestRevision = null;
    }
  }
}

export async function deleteAccount(password: string): Promise<void> {
  const response = await apiFetch('/api/auth/account', {
    method: 'DELETE',
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    const data = await readApiResponse<ApiErrorResponse>(response);
    throw new Error(data.error || 'Failed to delete account');
  }
  await clearToken();
  await AsyncStorage.clear().catch(() => undefined);
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const response = await apiFetch('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Failed to change password');
}

export async function setStoredUser(user: MobileUser): Promise<void> {
  await SecureStore.setItemAsync('authUser', JSON.stringify(user));
}

export async function updateProfileName(name: string): Promise<MobileUser> {
  console.info('[account-nickname] update started', { platform: Platform.OS, nameLength: name.length });
  let previousUser: MobileUser | null;
  try {
    previousUser = await getStoredUser();
    console.info('[account-nickname] local user read completed', { hasUser: Boolean(previousUser) });
  } catch (error) {
    console.warn('[account-nickname] failed before request while reading local user', error);
    throw error;
  }
  let response: Response;
  try {
    response = await apiFetch('/api/account', {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
    console.info('[account-nickname] server response received', {
      method: 'PATCH', url: response.url, status: response.status, ok: response.ok,
      allow: response.headers.get('allow'),
      accessControlAllowMethods: response.headers.get('access-control-allow-methods'),
    });
  } catch (error) {
    console.warn('[account-nickname] request failed before an HTTP response', error);
    throw error;
  }
  if (response.status === 405) {
    throw new Error('服务器或网关不接受昵称修改请求（HTTP 405）。请检查服务端是否已部署支持 PATCH /api/account 的版本。');
  }
  let data: ApiErrorResponse & { user?: Partial<MobileUser> };
  try {
    data = await readApiResponse<ApiErrorResponse & { user?: Partial<MobileUser> }>(response);
  } catch (error) {
    console.warn('[account-nickname] response parsing failed', { status: response.status }, error);
    throw error;
  }
  if (!response.ok) {
    console.warn('[account-nickname] server rejected update', { status: response.status, error: data.error ?? null });
    if (response.status >= 500) {
      throw new Error(`服务器暂时无法保存昵称（HTTP ${response.status}），请稍后重试。`);
    }
    throw new Error(data.error || '昵称保存失败，请检查账号状态后重试。');
  }
  const responseUser = data.user;
  if (!responseUser || typeof responseUser.id !== 'string' || typeof responseUser.email !== 'string'
    || !(responseUser.name === null || typeof responseUser.name === 'string')) {
    throw new Error('服务器返回的账号资料不完整，请重新登录后确认昵称是否已保存。');
  }
  const user: MobileUser = {
    id: responseUser.id,
    email: responseUser.email,
    name: responseUser.name,
    phone: responseUser.phone ?? previousUser?.phone ?? null,
  };
  try {
    await setStoredUser(user);
  } catch (error) {
    console.warn('[account-nickname] server accepted update but local profile write failed', { status: response.status }, error);
    throw error;
  }
  console.info('[account-nickname] update completed', { status: response.status });
  return user;
}

export async function getStoredUser(): Promise<MobileUser | null> {
  const value = await SecureStore.getItemAsync('authUser');
  if (value === null) return null;
  let user: MobileUser;
  try {
    user = JSON.parse(value) as MobileUser;
  } catch {
    throw new Error('本地账号资料无法解析，请重新登录；学习记录已保留。');
  }
  if (!user || typeof user.id !== 'string' || !user.id) throw new Error('本地账号资料无效，请重新登录；学习记录已保留。');
  return user;
}

export async function apiFetch(
  path: string,
  options: RequestInit & { skipAuth?: boolean; timeoutMs?: number } = {}
): Promise<Response> {
  const { skipAuth, timeoutMs, ...rest } = options;
  const url = getApiUrl(path);
  const headers: Record<string, string> = {
    ...((rest.headers as Record<string, string>) || {}),
  };
  let requestAuthRevision: number | null = null;
  let requestWebUserId: string | null = null;
  let requestToken: string | null = null;

  // Only string bodies are JSON. Avoid relying on `instanceof FormData` here:
  // React Native may provide FormData across a different JS realm, and adding
  // application/json prevents fetch from attaching the multipart boundary.
  if (typeof rest.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (!skipAuth) {
    if (usesWebCookieSession) await restoreAuthentication();
    const revision = tokenRevision;
    const token = await getToken();
    if (revision !== tokenRevision) throw new Error('账号已切换，请重试；本机记录已保留。');
    if (token || webSessionUserId) {
      requestAuthRevision = tokenRevision;
      requestWebUserId = webSessionUserId;
    }
    // Keep local state available, but never replay a rejected credential.
    // Public version checks and login use skipAuth and still reach the server.
    if (getNativeSessionExpired()) {
      throw new ApiResponseError('请重新登录后继续。', 401);
    }
    // The installation ID is for analytics. Its storage must not prevent
    // authenticated requests or remove the mandatory study revision header.
    const client = await getMobileClientMetadata().catch(error => {
      recordAppLog('warn', ['[api] optional installation ID unavailable', error]);
      return { ...clientBuildMetadata(), installationId: null };
    });
    if (revision !== tokenRevision) throw new Error('账号已切换，请重试；本机记录已保留。');
    // An in-place session upgrade may have finished during metadata I/O.
    if (token && tokenCache) {
      requestToken = tokenCache;
      headers.Authorization = `Bearer ${requestToken}`;
    }
    if (client.installationId) headers['X-Mobile-Installation-Id'] = client.installationId;
    headers['X-Mobile-App-Version'] = client.appVersion;
    if (client.buildNumber) headers['X-Mobile-Build-Number'] = client.buildNumber;
    headers['X-Mobile-Platform'] = client.platform;
    headers['X-Mobile-Channel'] = client.channel;
    headers['X-Mobile-Api-Capability'] = client.apiCapabilityVersion;
    headers['X-Mobile-Vocabulary-Revision'] = client.vocabularyContentRevision;
  }

  if (usesWebCookieSession) {
    headers['X-Primo-Web-Session'] = '1';
    if (requestWebUserId) headers['X-Primo-Web-Account'] = requestWebUserId;
    if (requestAuthRevision !== null && requestAuthRevision !== tokenRevision) {
      throw new Error('账号已切换，请重试；本机记录已保留。');
    }
  }
  const response = await fetchWithDebug(url, { ...rest, headers, ...(usesWebCookieSession ? { credentials: 'include' } : {}) }, timeoutMs);
  if (response.ok && requestAuthRevision === tokenRevision && isLegacyJwt(requestToken) && requestToken === tokenCache) {
    notifyBusinessRequestSucceeded();
  }
  if (response.status === 401 && !skipAuth && requestAuthRevision !== null
    && !['/api/auth/password', '/api/auth/account'].includes(path)) {
    if (Platform.OS === 'web') await expireSessionForRevision(requestAuthRevision);
    else if (requestAuthRevision === tokenRevision) {
      if (requestToken !== tokenCache) {
        // Never replay a write, expire the replacement or mark the offline
        // queue as requiring login because of a late legacy response.
        throw new ApiResponseError('登录状态已更新，请重试。', 503);
      }
      recordAppLog('warn', ['[auth] native session rejected', path.split('?')[0]]);
      updateNativeSession('expired');
    }
  }
  return response;
}

async function readApiResponse<T extends object>(response: Response): Promise<T> {
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(`服务器响应无法读取（HTTP ${response.status}），请检查网络后重试。`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`服务器响应格式无效（HTTP ${response.status}），请稍后重试。`);
  }
  return data as T;
}

async function fetchWithDebug(url: string, options: RequestInit, timeoutMs?: number): Promise<Response> {
  if (__DEV__) {
    console.log('[api] fetch', options.method || 'GET', url);
  } else recordAppLog('info', ['[api] fetch', options.method || 'GET', url]);

  const timeoutController = timeoutMs && !options.signal ? new AbortController() : null;
  const timeoutId = timeoutController
    ? setTimeout(() => timeoutController.abort(), timeoutMs)
    : null;

  try {
    const response = await fetch(url, {
      ...options,
      signal: options.signal ?? timeoutController?.signal,
    });
    if (__DEV__) {
      console.log('[api] response', response.status, url);
    } else recordAppLog('info', ['[api] response', response.status, url]);
    return response;
  } catch (error: unknown) {
    // Leaving a screen can intentionally cancel its request. Preserve the
    // cancellation identity so callers do not misreport it as a network fault.
    if (options.signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const debug =
      `[Network request failed]\n` +
      `URL: ${url}\n` +
      `Method: ${options.method || 'GET'}\n` +
      `Reason: ${message}`;

    if (__DEV__) {
      console.error(debug);
      console.error('[api] raw error', error);
    } else recordAppLog('error', [debug, error]);

    throw new Error(timeoutController?.signal.aborted
      ? '连接服务器超时，请检查网络后重试。'
      : '暂时无法连接服务器，请检查网络后重试。');
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export async function login(email: string, password: string): Promise<LoginApiResponse> {
  let client: MobileClientMetadata | undefined;
  try {
    client = await getMobileClientMetadata();
  } catch (error) {
    recordAppLog('warn', ['[auth] could not prepare optional client metadata; continuing sign-in', error]);
  }

  const requestLogin = async (includeClient: boolean) => {
    const response = await apiFetch(Platform.OS === 'web' ? '/api/auth/token' : '/api/auth/token?session=device-v1', {
      method: 'POST',
      skipAuth: true,
      timeoutMs: 20_000,
      body: JSON.stringify(includeClient && client ? { email, password, client } : { email, password }),
    });
    return { response, data: await readApiResponse<LoginApiResponse>(response) };
  };

  let { response, data } = await requestLogin(client !== undefined);
  if (client && response.status === 400 && data.error === 'Mobile client metadata is invalid') {
    // Narrow compatibility path for older deployed APIs. Metadata remains part
    // of the normal login and is retried through authenticated presence sync.
    recordAppLog('warn', ['[auth] server rejected optional client metadata; retrying sign-in without it']);
    ({ response, data } = await requestLogin(false));
  }
  if (!response.ok) throw new ApiResponseError(data.error || 'Login failed', response.status);
  return data;
}

export async function register(
  email: string,
  password: string,
  verificationCode: string,
  name: string | undefined,
  acceptedTerms: boolean,
  verificationChannel: 'email' | 'sms' = 'email',
  phone?: string,
  accountType: 'email' | 'phone' = 'email',
): Promise<RegisterApiResponse> {
  const response = await apiFetch('/api/auth/register', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify({ email, password, verificationCode, name: name || null, acceptedTerms, verificationChannel, phone: phone || null, accountType }),
  });
  const data = await readApiResponse<RegisterApiResponse>(response);
  if (!response.ok) throw new Error(data.error || 'Registration failed');
  return data;
}

export async function getProgress(
  deckId?: string
): Promise<Record<number, { cardId: number; easeFactor: number; interval: number; lastReview: number; nextReview: number; reviewCount: number; difficulty: string | null }>> {
  const path = deckId ? `/api/progress?deckId=${encodeURIComponent(deckId)}` : '/api/progress';
  const response = await apiFetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load progress');
  return data.progress || {};
}

export async function fetchTodayStudy(deckId?: string, options: { extraNewCards?: number } = {}): Promise<TodayStudyResponse> {
  const checkpoint = await beginFavoriteRead();
  const query = new URLSearchParams({ dateKey: studyDateKey(new Date()), exampleMode: 'local', dayBoundary: STUDY_DAY_BOUNDARY });
  if (Platform.OS === 'web') query.set('memoryNotes', readWebDesktopPreferences().notes ? 'on' : 'off');
  if (deckId) query.set('deckId', deckId);
  if (options.extraNewCards && options.extraNewCards > 0) {
    query.set('extraNewCards', String(Math.floor(options.extraNewCards)));
    query.set('phraseExtraMode', 'local-v1');
  }
  const path = `/api/mobile/study/today-lite?${query.toString()}`;
  const response = await apiFetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load study cards');
  if (data.dayBoundary !== STUDY_DAY_BOUNDARY) throw new Error('学习日期规则暂不兼容，请稍后重试。');
  data.schedulerVersion = data.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy';
  receiveStudyFavorites(data, checkpoint);
  void getStoredUser().then((user) => reportMobileClientPresence(user?.id)).catch((error) => {
    recordAppLog('warn', ['[client-presence] could not read account for heartbeat', error]);
  });
  return data as TodayStudyResponse;
}

export async function fetchStudyBootstrap(deckId?: string): Promise<{
  decks: DeckSummary[];
  todayStudy: TodayStudyResponse | null;
  progress: Record<number, {
    cardId: number;
    easeFactor: number;
    interval: number;
    lastReview: number;
    nextReview: number;
    reviewCount: number;
    difficulty: 'again' | 'hard' | 'good' | 'easy' | null;
  }>;
}> {
  const checkpoint = await beginFavoriteRead();
  const query = new URLSearchParams({ dateKey: studyDateKey(new Date()), exampleMode: 'local', dayBoundary: STUDY_DAY_BOUNDARY });
  if (Platform.OS === 'web') query.set('memoryNotes', readWebDesktopPreferences().notes ? 'on' : 'off');
  if (deckId) query.set('deckId', deckId);
  const response = await apiFetch(`/api/mobile/study/bootstrap-lite?${query.toString()}`);
  const data = await readApiResponse<StudyBootstrapApiResponse>(response);
  if (!response.ok) throw new Error(data.error || 'Failed to load study data');
  if (data.todayStudy && data.todayStudy.dayBoundary !== STUDY_DAY_BOUNDARY) throw new Error('学习日期规则暂不兼容，请稍后重试。');
  if (data.todayStudy) receiveStudyFavorites(data.todayStudy, checkpoint);
  void getStoredUser().then((user) => reportMobileClientPresence(user?.id)).catch((error) => {
    recordAppLog('warn', ['[client-presence] could not read account for heartbeat', error]);
  });
  return data;
}

export class ApiResponseError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiResponseError';
  }
}

export async function fetchOfflineStudyBootstrap(
  deckId?: string,
  cached?: { feedCursor?: string | null; identityKey: string | null; progressScope: string | null; progressCursor: string | null; fullProgressAt: string | null; hasPhraseProgress: number } | null,
): Promise<OfflineStudyBootstrap> {
  const dateKey = studyDateKey(new Date());
  const query = new URLSearchParams({ dateKey, dayBoundary: STUDY_DAY_BOUNDARY });
  query.set('progressProtocol', 'cursor-v1');
  if (hasBuiltinStudyCatalog) query.set('catalog', 'builtin-word-v1');
  if (Platform.OS === 'web') query.set('memoryNotes', readWebDesktopPreferences().notes ? 'on' : 'off');
  if (deckId) query.set('deckId', deckId);
  if (cached?.identityKey) query.set('identityKey', cached.identityKey);
  if (cached?.progressScope) query.set('progressScope', cached.progressScope);
  if (cached?.progressCursor && cached.fullProgressAt) {
    query.set('progressCursor', cached.progressCursor);
    query.set('fullProgressAt', cached.fullProgressAt);
    query.set('phraseProgress', String(Boolean(cached.hasPhraseProgress)));
  }
  const response = await apiFetch(`/api/mobile/study/offline-bootstrap-lite?${query.toString()}`, { timeoutMs: 15_000 });
  if ([404, 405].includes(response.status)) {
    throw new ApiResponseError('服务器暂未提供离线学习接口。', response.status);
  }
  const data = await readApiResponse<OfflineStudyBootstrapApiResponse>(response);
  if (!response.ok) throw new ApiResponseError(data.error || 'Failed to prepare offline study data', response.status);
  if (!data.snapshot || data.snapshot.dayBoundary !== STUDY_DAY_BOUNDARY || data.snapshot.dateKey !== dateKey
    || !Array.isArray(data.snapshot.favoriteWords) || !Array.isArray(data.snapshot.favoriteCardIds)
    || !data.progress || typeof data.progress !== 'object' || Array.isArray(data.progress)) {
    throw new Error('服务器返回的离线学习资料格式无效，未覆盖本机数据。');
  }
  const user = await getStoredUser();
  if (!user?.id || data.snapshot.userId !== user.id) throw new Error('离线学习资料属于其他账号，已停止写入。');
  void reportMobileClientPresence(user.id).catch(error => recordAppLog('warn', ['[client-presence] could not report bootstrap account', error]));
  if (data.progressProtocol === 'cursor-v1') {
    const snapshot = data.snapshot;
    const pull = async (cursor?: string | null) => {
      const params = new URLSearchParams({ deckId: snapshot.deck.id, phrases: snapshot.phraseStudy ? '1' : '0' });
      if (snapshot.progressScope === 'builtin-word-v1') params.set('catalog', snapshot.progressScope);
      if (cursor) params.set('cursor', cursor);
      const words: OfflineStudyBootstrap['progress'] = {};
      type Phrase = NonNullable<OfflineStudyBootstrap['phraseStudy']>['progress'][number];
      const phrases = new Map<string, Phrase>();
      const deletedWords = new Set<number>();
      const deletedPhrases = new Set<string>();
      const pages = new Set<string>();
      for (;;) {
        const response = await apiFetch('/api/mobile/study/progress-page?' + params.toString(), { timeoutMs: 15000 });
        if (!response.ok) throw new ApiResponseError('学习进度分页同步失败。', response.status);
        const page = await readApiResponse<{
          userId: string; deckId: string; words: OfflineStudyBootstrap['progress'][number][]; phrases: Phrase[];
          deletedWords: number[]; deletedPhrases: string[]; cursor: string | null;
          next: {page: string; phase: string; position: string} | null;
        }>(response);
        if (page.userId !== snapshot.userId || page.deckId !== snapshot.deck.id || !Array.isArray(page.words)
          || !Array.isArray(page.phrases) || !Array.isArray(page.deletedWords) || !Array.isArray(page.deletedPhrases)
          || !page.deletedWords.every(Number.isSafeInteger) || !page.deletedPhrases.every(id => typeof id === 'string')) {
          throw new Error('进度分页无效，已保留本机学习记录。');
        }
        for (const word of page.words) { words[word.cardId] = word; deletedWords.delete(word.cardId); }
        for (const phrase of page.phrases) { phrases.set(phrase.phraseId, phrase); deletedPhrases.delete(phrase.phraseId); }
        for (const id of page.deletedWords) { delete words[id]; deletedWords.add(id); }
        for (const id of page.deletedPhrases) { phrases.delete(id); deletedPhrases.add(id); }
        if (!page.next) {
          if (!page.cursor) throw new Error('同步游标缺失，本机记录未覆盖。');
          return { ...snapshot, feedCursor: page.cursor, progress: words, progressDelta: Boolean(cursor),
            identitiesUnchanged: data.identitiesUnchanged, deletedWords: [...deletedWords], deletedPhrases: [...deletedPhrases],
            ...(snapshot.phraseStudy ? { phraseStudy: { ...snapshot.phraseStudy, progress: [...phrases.values()] } } : {}) };
        }
        if (!page.next.page || pages.has(page.next.page)) throw new Error('同步分页未推进，请重试。');
        pages.add(page.next.page);
        params.set('phase', page.next.phase);
        params.set('position', page.next.position);
        params.set('page', page.next.page);
      }
    };
    try { return await pull(cached?.progressScope === (snapshot.progressScope ?? null) ? cached?.feedCursor : null); }
    catch (error) {
      if (!cached?.feedCursor || !(error instanceof ApiResponseError) || error.status !== 409) throw error;
      recordAppLog('info', ['[study-sync] restoring deck after progress cursor expired']);
      return pull();
    }
  }
  return { ...data.snapshot, progress: data.progress, progressDelta: data.progressDelta, identitiesUnchanged: data.identitiesUnchanged };
}

export async function sendRegistrationCode(
  email: string,
  channel: 'email' | 'sms' = 'email',
  phone?: string,
  accountType: 'email' | 'phone' = 'email',
): Promise<{
  message: string;
  cooldownSecs: number;
  expiresInSecs?: number;
  channel?: 'email' | 'sms';
  devCode?: string;
  smsEnabled?: boolean;
}> {
  const response = await apiFetch('/api/auth/register/code', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify({ email, channel, phone: phone || null, accountType }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to send verification code');
  return data;
}

export async function sendPasswordResetCode(identifier: string): Promise<{ message: string }> {
  const response = await apiFetch('/api/auth/password-reset/code', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify({ identifier }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '验证码发送失败');
  return data;
}

export async function resetPassword(identifier: string, code: string, password: string): Promise<{ message: string }> {
  const response = await apiFetch('/api/auth/password-reset', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify({ identifier, code, password }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '密码重置失败');
  return data;
}

export function invalidateStudyPreferencesCache() {
  studyPreferencesGeneration += 1;
  studyPreferencesCache = null;
  studyPreferencesRequest = null;
}

export async function fetchStudyPreferences(options: { forceRefresh?: boolean } = {}): Promise<StudyPreferences> {
  const now = Date.now();
  if (!options.forceRefresh
    && studyPreferencesCache
    && studyPreferencesCache.authRevision === tokenRevision
    && now - studyPreferencesCache.fetchedAt < STUDY_PREFERENCES_TTL_MS) {
    return studyPreferencesCache.value;
  }
  // A foreground check may overlap an earlier refresh. Share the network
  // read, but never satisfy a forced refresh from a local-only lookup.
  if (studyPreferencesRequest?.authRevision === tokenRevision &&
    (!options.forceRefresh || studyPreferencesRequest.forceRefresh)) return studyPreferencesRequest.promise;
  const authRevision = tokenRevision;

  const request = (async () => {
    const generation = studyPreferencesGeneration;
    const cacheRevision = getStudyPreferencesCacheRevision();
    const user = await getStoredUser();
    if (!options.forceRefresh && user?.id) {
      const cached = await readStudyPreferencesCache(user.id);
      if (cached && isStudyPreferencesCacheFresh(cached.cachedAt)) {
        if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
        if (generation === studyPreferencesGeneration) studyPreferencesCache = { value: cached.value, fetchedAt: cached.cachedAt, authRevision };
        return cached.value;
      }
    }
    const response = await apiFetch('/api/study/preferences', { timeoutMs: 15_000 });
    const data = await readApiResponse<StudyPreferencesApiResponse>(response);
    if (!response.ok) throw new ApiResponseError(data.error || 'Failed to load preferences', response.status);
    if (!isAppLocale(data.locale) || !data.capabilities ||
      ((data.hasStudyPreferences !== undefined || data.wordStudyEnabled !== undefined) &&
        (typeof data.hasStudyPreferences !== 'boolean' || typeof data.wordStudyEnabled !== 'boolean'))) {
      throw new Error('账号偏好响应不完整，请检查服务版本并重试。');
    }
    data.studyLevels = normalizeStudyLevels(data.studyLevels ?? data.wordLevels ?? data.wordLevel);
    data.wordLevels = wordLevelsFromStudyLevels(data.studyLevels);
    data.wordLevel = data.wordLevels[data.wordLevels.length - 1] ?? DEFAULT_WORD_LEVEL;
    data.schedulerVersion = data.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy';
    const value = data as StudyPreferences;
    if (authRevision === tokenRevision && generation === studyPreferencesGeneration) {
      studyPreferencesCache = { value, fetchedAt: Date.now(), authRevision };
      if (user?.id) await writeStudyPreferencesCache(user.id, value, cacheRevision);
    }
    return value;
  })();
  studyPreferencesRequest = { promise: request, forceRefresh: !!options.forceRefresh, authRevision };
  try {
    return await request;
  } finally {
    if (studyPreferencesRequest?.promise === request) studyPreferencesRequest = null;
  }
}

export async function saveStudyPreferences(preferences: {
  wordStudyEnabled?: boolean;
  sourceCode?: string;
  selectedDeckId?: string;
  dailyNewCards?: number;
  wordLevel?: WordLevel;
  wordLevels?: readonly WordLevel[];
  studyLevels?: readonly StudyLevel[];
  locale?: AppLocale;
  schedulerVersion?: 'legacy' | 'fsrs';
  memoryNotesEnabled?: boolean;
}) {
  await getToken();
  const authRevision = tokenRevision;
  const response = await apiFetch('/api/study/preferences', {
    method: 'POST',
    timeoutMs: 15_000,
    body: JSON.stringify(preferences),
  });
  const data = await readApiResponse<StudyPreferencesApiResponse>(response);
  const requestedPhraseLevels = preferences.studyLevels?.filter((level) =>
    level === 'genshin_phrase_one' || level === 'genshin_phrase_two');
  if (!response.ok) {
    const error = typeof data.error === 'string' ? data.error : '';
    if (requestedPhraseLevels?.length && response.status === 400 && /study levels|word level/i.test(error)) {
      throw new Error('服务端尚未支持原神词组等级。请先部署词组学习接口和数据库迁移，再启用词组等级。');
    }
    throw new Error(error || 'Failed to save preferences');
  }
  if (requestedPhraseLevels?.length) {
    const savedStudyLevels = Array.isArray(data.studyLevels) ? data.studyLevels : [];
    if (requestedPhraseLevels.some((level) => !savedStudyLevels.includes(level))) {
      throw new Error('服务端尚未支持原神词组等级。请先部署词组学习接口和数据库迁移，再启用词组等级。');
    }
  }
  if (preferences.memoryNotesEnabled !== undefined && data.memoryNotesEnabled !== preferences.memoryNotesEnabled) {
    throw new Error('The server did not save the private note setting. Update the server before enabling notes.');
  }
  if (preferences.wordStudyEnabled !== undefined &&
    (data.wordStudyEnabled !== preferences.wordStudyEnabled || data.hasStudyPreferences !== true)) {
    throw new Error('服务端未确认背单词设置，请更新服务后重试。 / Update the server and try again.');
  }
  if (preferences.locale !== undefined && data.locale !== preferences.locale) {
    throw new Error('服务端未保存界面语言，请重试。 / Could not save the language. Please retry.');
  }
  if (preferences.studyLevels && (!Array.isArray(data.studyLevels) ||
    preferences.studyLevels.length !== data.studyLevels.length ||
    preferences.studyLevels.some(level => !data.studyLevels?.includes(level)))) {
    throw new Error('服务端未保存所选级别，请重试。 / Could not save the selected levels. Please retry.');
  }
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重新读取学习设置。');
  const user = await getStoredUser();
  const base = studyPreferencesCache?.value ?? (user?.id ? (await readStudyPreferencesCache(user.id))?.value : null);
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重新读取学习设置。');
  invalidateStudyPreferencesCache();
  if (base && user?.id) {
    const revision = beginStudyPreferencesCacheUpdate();
    const levels = normalizeStudyLevels(data.studyLevels ?? preferences.studyLevels ?? base.studyLevels ?? base.wordLevels);
    const wordLevels = wordLevelsFromStudyLevels(levels);
    // Older servers return null for fields omitted from a partial update.
    const confirmed = Object.fromEntries(Object.entries(data).filter(([key, value]) =>
      value != null || (key === 'selectedDeckId' && preferences.selectedDeckId !== undefined)));
    const value = { ...base, ...confirmed, studyLevels: levels, wordLevels, wordLevel: wordLevels.at(-1) ?? DEFAULT_WORD_LEVEL } as StudyPreferences;
    studyPreferencesCache = { value, fetchedAt: Date.now(), authRevision: tokenRevision };
    await writeStudyPreferencesCache(user.id, value, revision);
  }
  if (preferences.sourceCode || preferences.studyLevels || preferences.wordLevels || preferences.wordLevel || preferences.selectedDeckId || preferences.dailyNewCards !== undefined || preferences.schedulerVersion || preferences.memoryNotesEnabled !== undefined) await invalidateTodayStudyCache();
  return data;
}

export async function savePreferredExampleSource(sourceCode: string) {
  return saveStudyPreferences({ sourceCode });
}

export async function saveMemoryNote(cardId: string, content: string, id?: string): Promise<SavedMemoryNote> {
  const response = await apiFetch(`/api/cards/${encodeURIComponent(cardId)}/memory-notes`, {
    method: 'POST',
    body: JSON.stringify({ id, content }),
  });
  const data = await readApiResponse<ApiErrorResponse & Partial<SavedMemoryNote>>(response);
  if (!response.ok) throw new Error(data.error || 'Failed to save memory note');
  if (typeof data.id !== 'string' || typeof data.content !== 'string'
    || typeof data.isPublic !== 'boolean' || typeof data.updatedAt !== 'string') {
    throw new Error('服务器返回的笔记内容格式无效，请重新加载后确认保存状态。');
  }
  return { id: data.id, content: data.content, isPublic: data.isPublic, updatedAt: data.updatedAt };
}

export async function fetchStats<T = unknown>(period = 90, options: { forceRefresh?: boolean; refreshOnSyncChange?: boolean; syncAt?: string | null; onUpdatedAt?: (value: string) => void } = {}): Promise<T> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后查看统计');
  const params = new URLSearchParams({ period: String(period), dateKey: studyDateKey(new Date()) });
  const dateKey = studyDateKey(new Date());
  const key = `stats:${user.id}:${period}`;
  const previous = await readRequestCache<{ data: T; syncAt: string | null; dateKey: string }>(key);
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!options.forceRefresh && previous && previous.value.dateKey === dateKey && previous.value.syncAt === (options.syncAt ?? null) && Date.now() - previous.savedAt < READ_CACHE_TTL.favorites) {
    options.onUpdatedAt?.(new Date(previous.savedAt).toISOString());
    return previous.value.data;
  }
  const value = await cachedRequest(key, READ_CACHE_TTL.stats, async () => {
    const response = await apiFetch(`/api/stats?${params.toString()}`, { timeoutMs: 15_000 });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to load statistics');
    return { data: data as T, syncAt: options.syncAt ?? null, dateKey };
  }, { force: options.forceRefresh || Boolean(previous && (previous.value.dateKey !== dateKey || (options.refreshOnSyncChange && previous.value.syncAt !== (options.syncAt ?? null)))), current: () => revision === tokenRevision });
  const saved = await readRequestCache(key);
  if (saved) options.onUpdatedAt?.(new Date(saved.savedAt).toISOString());
  return value.data;
}

export async function fetchQuestCatalog(options: {
  query?: string;
  version?: string;
  page?: number;
  pageSize?: number;
  taskType?: import('../types/genshin').QuestTaskType | 'all';
  seriesKeys?: string[];
} = {}): Promise<QuestCatalogResponse> {
  const params = new URLSearchParams({
    page: String(options.page ?? 1),
    pageSize: String(options.pageSize ?? 30),
  });
  if (options.query) params.set('q', options.query);
  if (options.version && options.version !== 'all') params.set('version', options.version);
  if (options.taskType && options.taskType !== 'all') params.set('type', options.taskType);
  if (options.seriesKeys?.length) params.set('series', options.seriesKeys.join(','));
  const response = await apiFetch(`/api/quests?${params.toString()}`);
  const data = await readApiResponse<QuestCatalogResponse & ApiErrorResponse>(response);
  if (!response.ok) throw new Error(data.error || 'Failed to load quests');
  return data;
}

export async function fetchQuestDetail(questId: number): Promise<QuestDetail> {
  const response = await apiFetch(`/api/quests/${questId}?roleNames=2`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load quest');
  return data as QuestDetail;
}

function getGameVoiceUrl(path: string) {
  const override = publicClientConfig.gameVoiceOrigin;
  if (!override) return getApiUrl(path);
  const origin = new URL(override);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error('语音服务器地址必须是 HTTP(S) origin。');
  }
  return new URL(path, origin.href).href;
}

export function getQuestAudioUrl(dialogId: number, language: GameVoiceLanguage = 'en-US') {
  return getGameVoiceUrl(`/api/quest-audio/${dialogId}.mp3${language === 'en-US' ? '' : `?language=${language}`}`);
}

export function getCharacterVoiceAudioUrl(characterId: string, lineId: string, language: GameVoiceLanguage = 'en-US') {
  return getGameVoiceUrl(`/api/game/characters/${encodeURIComponent(characterId)}/audio/${encodeURIComponent(lineId)}?language=${language}`);
}

export function getBattleVoiceAudioUrl(characterId: string, lineId: string, language: GameVoiceLanguage = 'en-US') {
  return getGameVoiceUrl(`/api/game/characters/${encodeURIComponent(characterId)}/battle-audio/${encodeURIComponent(lineId)}?language=${language}`);
}

type FavoriteCatalog = {
  words: VocabularyBrowserItem[];
  phraseIds: string[];
  complete: true;
  dictionaryIdentity?: 'headword-v1';
  dictionaryWords?: VocabularyBrowserItem[];
};

function queuedFavoriteWord(item: Extract<FavoriteMutation, { word: string }>): VocabularyBrowserItem {
  // Existing clients persist the enqueue time in the word mutation ID.
  const timestamp = /^favorite-([a-z0-9]{1,10})-[a-z0-9]*$/.exec(item.mutationId)?.[1];
  const millis = timestamp ? Number.parseInt(timestamp, 36) : NaN;
  const addedAt = Number.isFinite(millis) && millis > 0 ? new Date(millis).toISOString() : null;
  return {
    word: item.dictionaryIdentity === 'headword-v1' ? dictionaryFavoriteKey(item.word) : favoriteWordKey(item.word),
    definition: null, reviewCount: 0, nextReview: null, difficulty: null,
    questTitle: item.questTitle ?? null, questVersion: item.questVersion ?? null,
    addedAt, updatedAt: addedAt ?? '', isFavorite: true,
  };
}

function orderFavoritePhraseIds(ids: Set<string>, newIds: string[]) {
  const recent = new Set(newIds.reverse().filter(id => ids.has(id)));
  return [...recent, ...[...ids].filter(id => !recent.has(id))];
}
async function favoriteCatalogKey() {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后读取收藏');
  return `favorites:headword-v1:${encodeURIComponent(user.id)}`;
}
function validateFavoriteCatalog(value: FavoriteCatalog) {
  if (!value || value.complete !== true || !Array.isArray(value.words) || !Array.isArray(value.phraseIds)
    || value.words.some(item => !item || typeof item.word !== 'string' || typeof item.isFavorite !== 'boolean'
      || (item.addedAt !== null && (typeof item.addedAt !== 'string' || !Number.isFinite(Date.parse(item.addedAt)))))
    || value.phraseIds.some(id => typeof id !== 'string' || !/^phrase-[a-f0-9]{32}$/.test(id))
    || (value.dictionaryIdentity !== undefined && value.dictionaryIdentity !== 'headword-v1')
    || (value.dictionaryIdentity === 'headword-v1' && !Array.isArray(value.dictionaryWords))
    || (value.dictionaryIdentity !== 'headword-v1' && value.dictionaryWords !== undefined)
    || (value.dictionaryWords?.some(item => !item || typeof item.word !== 'string' || typeof item.isFavorite !== 'boolean'
      || (item.addedAt !== null && (typeof item.addedAt !== 'string' || !Number.isFinite(Date.parse(item.addedAt))))))) {
    throw new Error('收藏快照格式无效，请部署支持完整收藏快照的服务后重试；本地记录已保留。');
  }
}
export async function fetchFavoriteCatalog(force = false): Promise<FavoriteCatalog> {
  await getToken();
  const authRevision = tokenRevision;
  const key = await favoriteCatalogKey();
  const checkpoint = await beginFavoriteRead();
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  const result = await cachedRequest<FavoriteCatalog>(key, READ_CACHE_TTL.favorites, async () => {
    const response = await apiFetch('/api/quest-study?list=favorites&snapshot=1&dictionaryIdentity=headword-v1');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '收藏服务暂不可用');
    return data;
  }, { force, validate: validateFavoriteCatalog, current: () => checkpoint.authRevision === tokenRevision });
  if (checkpoint.authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  receiveFavorites(Object.fromEntries(result.words.map(item => [item.word, true])), checkpoint, true);
  const dictionarySupported = result.dictionaryIdentity === 'headword-v1';
  favoriteState.receiveDictionary(
    dictionarySupported ? Object.fromEntries(result.dictionaryWords!.map(item => [dictionaryFavoriteKey(item.word), true])) : {},
    checkpoint.revision,
    dictionarySupported,
    dictionarySupported,
  );
  const words = new Map(result.words.map(item => [favoriteWordKey(item.word), item]));
  const dictionaryWords = new Map((result.dictionaryWords ?? []).map(item => [dictionaryFavoriteKey(item.word), item]));
  const phraseIds = new Set(result.phraseIds);
  const newPhraseIds: string[] = [];
  const mutations = await getFavoriteMutations();
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  for (const mutation of mutations) {
    if (mutation.kind === 'sentence') continue;
    if (mutation.kind === 'phrase') {
      if (mutation.action === 'remove') phraseIds.delete(mutation.phraseId);
      else if (!phraseIds.has(mutation.phraseId)) {
        phraseIds.add(mutation.phraseId);
        newPhraseIds.push(mutation.phraseId);
      }
    } else {
      if (mutation.dictionaryIdentity === 'headword-v1') {
        const word = dictionaryFavoriteKey(mutation.word);
        if (mutation.action === 'remove') dictionaryWords.delete(word);
        else if (!dictionaryWords.has(word)) dictionaryWords.set(word, queuedFavoriteWord(mutation));
        favoriteState.mutateDictionary(word, mutation.action === 'add');
      } else {
        const word = favoriteWordKey(mutation.word);
        if (mutation.action === 'remove') words.delete(word);
        else if (!words.has(word)) words.set(word, queuedFavoriteWord(mutation));
        favoriteState.receive({ [word]: mutation.action === 'add' }, favoriteState.getSnapshot().revision);
        if (dictionarySupported) {
          if (mutation.action === 'remove') dictionaryWords.delete(dictionaryFavoriteKey(word));
          else if (!dictionaryWords.has(dictionaryFavoriteKey(word))) dictionaryWords.set(dictionaryFavoriteKey(word), queuedFavoriteWord(mutation));
          favoriteState.mutateDictionary(word, mutation.action === 'add');
        }
      }
    }
  }
  favoriteState.receivePhrases([...phraseIds], checkpoint.revision, true);
  await persistFavorites();
  return {
    ...result,
    words: [...words.values()],
    ...(dictionarySupported ? { dictionaryWords: [...dictionaryWords.values()] } : {}),
    phraseIds: orderFavoritePhraseIds(phraseIds, newPhraseIds),
  };
}
async function completedVocabularyCacheKey(kind: 'word' | 'phrase') {
  const user = await getStoredUser();
  if (!user?.id) throw new Error('请登录后查看已学完词库');
  const preferences = await readStudyPreferencesCache(user.id);
  const deckScope = preferences?.value.selectedDeckId
    ? encodeURIComponent(preferences.value.selectedDeckId)
    : 'automatic-deck';
  return `completed-vocabulary:${encodeURIComponent(user.id)}:${deckScope}:${kind}`;
}

class CompletedVocabularySnapshotError extends Error {}

function validateCompletedVocabulary(value: CompletedVocabularyResponse, kind: 'word' | 'phrase', requireCursor = false) {
  if (!value || value.complete !== true || value.kind !== kind || !Array.isArray(value.entries)
    || (value.mode !== undefined && value.mode !== 'snapshot')
    || (requireCursor && (typeof value.cursor !== 'string' || !value.cursor || value.cursor.length > 1024))
    || (value.cursor !== undefined && (typeof value.cursor !== 'string' || !value.cursor || value.cursor.length > 1024))
    || (value.snapshotAt !== undefined && (!Number.isFinite(value.snapshotAt) || value.snapshotAt <= 0))
    || (kind === 'word' ? typeof value.deckId !== 'string' || !value.deckId : !(value.deckId === null || typeof value.deckId === 'string'))) {
    throw new CompletedVocabularySnapshotError('已学完词库快照格式无效，请下拉刷新后重试；本机缓存已保留。');
  }
  const seen = new Set<string>();
  for (const item of value.entries) {
    const id = kind === 'word' && 'word' in item ? item.word : kind === 'phrase' && 'phraseId' in item ? item.phraseId : '';
    if (typeof id !== 'string' || !id || seen.has(id) || !Number.isSafeInteger(item.reviewCount) || item.reviewCount < 1 || item.mastered !== true
      || typeof item.lastReview !== 'string' || !Number.isFinite(Date.parse(item.lastReview))
      || item.nextReview !== null
      || typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.updatedAt))) {
      throw new CompletedVocabularySnapshotError('已学完词库包含无效或重复记录，请下拉刷新后重试；原数据已保留。');
    }
    if (kind === 'word' && (typeof id !== 'string' || !id.trim())) throw new CompletedVocabularySnapshotError('已学完词库包含空单词，请检查学习记录。');
    if (kind === 'phrase' && !/^phrase-[a-f0-9]{32}$/.test(id)) throw new CompletedVocabularySnapshotError('已学完词库包含无效词组编号，请更新应用后重试。');
    seen.add(id);
  }
}

function validateCompletedVocabularyDelta(value: CompletedVocabularyDeltaResponse, kind: 'word' | 'phrase') {
  if (!value || value.mode !== 'delta' || value.kind !== kind || !Array.isArray(value.changes)
    || typeof value.cursor !== 'string' || !value.cursor || value.cursor.length > 1024
    || typeof value.hasMore !== 'boolean'
    || (kind === 'word' ? typeof value.deckId !== 'string' || !value.deckId : !(value.deckId === null || typeof value.deckId === 'string'))) {
    throw new CompletedVocabularySnapshotError('已学完词库增量数据格式无效，请下拉刷新后重试；本机缓存已保留。');
  }
  let previousRevision = 0n;
  for (const change of value.changes) {
    if (!/^(0|[1-9]\d*)$/.test(change.revision) || BigInt(change.revision) <= previousRevision
      || typeof change.itemId !== 'string' || !change.itemId.trim()
      || !Number.isSafeInteger(change.reviewCount) || change.reviewCount < 0
      || typeof change.mastered !== 'boolean'
      || (change.lastReview !== null && (typeof change.lastReview !== 'string' || !Number.isFinite(Date.parse(change.lastReview))))
      || typeof change.updatedAt !== 'string' || !Number.isFinite(Date.parse(change.updatedAt))
      || (change.mastered && (change.reviewCount < 1 || !change.lastReview))) {
      throw new CompletedVocabularySnapshotError('已学完词库包含无效变更，请下拉刷新后重试；原数据已保留。');
    }
    if (kind === 'phrase' && !/^phrase-[a-f0-9]{32}$/.test(change.itemId)) {
      throw new CompletedVocabularySnapshotError('已学完词组包含无效编号，请更新应用后重试。');
    }
    previousRevision = BigInt(change.revision);
  }
}

type CompletedVocabularySyncResponse =
  | { resetRequired: true }
  | { mode: 'snapshot'; snapshot: CompletedVocabularyResponse }
  | { mode: 'delta'; delta: CompletedVocabularyDeltaResponse };

async function requestCompletedVocabularySync(kind: 'word' | 'phrase', cursor?: string): Promise<CompletedVocabularySyncResponse> {
  const query = new URLSearchParams({ kind });
  if (cursor) query.set('cursor', cursor);
  const response = await apiFetch(`/api/study/completed?${query.toString()}`);
  let data: unknown;
  try { data = await response.json(); }
  catch {
    if (response.status === 404) throw new Error('已学完词库暂时无法读取，请稍后重试。');
    throw new CompletedVocabularySnapshotError('已学完词库服务端返回了无法读取的数据，请稍后重试。');
  }
  if (response.status === 409 && typeof data === 'object' && data !== null && 'resetRequired' in data && data.resetRequired === true) {
    return { resetRequired: true };
  }
  if (!response.ok) {
    const message = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
      ? data.error : '已学完词库读取失败';
    throw new Error(message);
  }
  if (!data || typeof data !== 'object') throw new CompletedVocabularySnapshotError('已学完词库服务端返回了无法读取的数据，请稍后重试。');
  if ('mode' in data && data.mode === 'snapshot') {
    const snapshot = data as CompletedVocabularyResponse;
    validateCompletedVocabulary(snapshot, kind, true);
    return { mode: 'snapshot', snapshot };
  }
  if ('mode' in data && data.mode === 'delta') {
    const delta = data as CompletedVocabularyDeltaResponse;
    validateCompletedVocabularyDelta(delta, kind);
    return { mode: 'delta', delta };
  }
  throw new Error('已学完词库暂时无法同步，请稍后重试。');
}

function completedVocabularyEntryId(kind: 'word' | 'phrase', entry: CompletedVocabularyResponse['entries'][number]) {
  return kind === 'word' && 'word' in entry ? entry.word : kind === 'phrase' && 'phraseId' in entry ? entry.phraseId : '';
}

async function synchronizeCompletedVocabulary(kind: 'word' | 'phrase', previous?: CompletedVocabularyResponse): Promise<CompletedVocabularyResponse> {
  // Do not let a server snapshot overwrite mastery changes that are still only
  // in the durable local review queue. Empty queues cause no network request.
  const { flushStudySyncQueue } = await import('./study-sync-queue');
  const reviewSync = await flushStudySyncQueue(true);
  if (reviewSync.recoveryRequired || reviewSync.pendingCount > 0 || reviewSync.failedCount > 0 || reviewSync.authRequired) {
    throw new Error('学习记录尚有未确认变化，已保留本机已学完列表；请完成同步后再刷新。');
  }

  if (!previous?.cursor) {
    const initial = await requestCompletedVocabularySync(kind);
    if (!('mode' in initial) || initial.mode !== 'snapshot') throw new CompletedVocabularySnapshotError('已学完词库首次同步未返回完整快照，请重试。');
    return initial.snapshot;
  }

  const entries = new Map<string, CompletedVocabularyResponse['entries'][number]>();
  for (const entry of previous.entries) entries.set(completedVocabularyEntryId(kind, entry), entry);
  let cursor = previous.cursor;
  for (let page = 0; page < 1000; page += 1) {
    const result = await requestCompletedVocabularySync(kind, cursor);
    if ('resetRequired' in result) {
      const full = await requestCompletedVocabularySync(kind);
      if (!('mode' in full) || full.mode !== 'snapshot') throw new CompletedVocabularySnapshotError('已学完词库重建未返回完整快照，请重试。');
      return full.snapshot;
    }
    if (result.mode === 'snapshot') return result.snapshot;
    const { delta } = result;
    if (delta.deckId !== previous.deckId) {
      const full = await requestCompletedVocabularySync(kind);
      if (!('mode' in full) || full.mode !== 'snapshot') throw new CompletedVocabularySnapshotError('词库范围变化后未能重建完整快照，请重试。');
      return full.snapshot;
    }
    for (const change of delta.changes) {
      const id = kind === 'word' ? change.itemId.trim().toLocaleLowerCase() : change.itemId;
      if (!change.mastered) {
        entries.delete(id);
      } else if (kind === 'word') {
        entries.set(id, {
          word: id,
          reviewCount: change.reviewCount,
          mastered: true,
          lastReview: change.lastReview,
          nextReview: null,
          updatedAt: change.updatedAt,
        });
      } else {
        entries.set(id, {
          phraseId: id,
          reviewCount: change.reviewCount,
          mastered: true,
          lastReview: change.lastReview,
          nextReview: null,
          updatedAt: change.updatedAt,
        });
      }
    }
    cursor = delta.cursor;
    if (!delta.hasMore) {
      const complete: CompletedVocabularyResponse = kind === 'word'
        ? { kind, mode: 'snapshot', complete: true, deckId: delta.deckId as string, cursor, entries: [...entries.values()] as Extract<CompletedVocabularyResponse, { kind: 'word' }>['entries'] }
        : { kind, mode: 'snapshot', complete: true, deckId: delta.deckId, cursor, entries: [...entries.values()] as Extract<CompletedVocabularyResponse, { kind: 'phrase' }>['entries'] };
      complete.entries.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
      validateCompletedVocabulary(complete, kind, true);
      return complete;
    }
  }
  throw new Error('已学完词库变更太多，请保持网络连接后再刷新；本机记录已保留。');
}

export async function fetchCompletedVocabulary(kind: 'word' | 'phrase', options: { forceRefresh?: boolean } = {}): Promise<CompletedVocabularyResponse> {
  await getToken();
  const authRevision = tokenRevision;
  const key = await completedVocabularyCacheKey(kind);
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  let snapshot: CompletedVocabularyResponse;
  const local = await readRequestCache<CompletedVocabularyResponse>(key);
  if (local) validateCompletedVocabulary(local.value, kind);
  try {
    snapshot = await cachedRequest<CompletedVocabularyResponse>(key, READ_CACHE_TTL.completed, async () => {
      return synchronizeCompletedVocabulary(kind, local?.value);
    }, {
      force: options.forceRefresh || !local?.value.cursor,
      current: () => authRevision === tokenRevision,
      validate: value => validateCompletedVocabulary(value, kind, Boolean(value.cursor)),
    });
  } catch (error) {
    if (error instanceof CompletedVocabularySnapshotError) throw error;
    const cached = await readRequestCache<CompletedVocabularyResponse>(key);
    if (!cached) throw error;
    validateCompletedVocabulary(cached.value, kind);
    if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
    recordAppLog('warn', ['[completed-vocabulary] using local snapshot after reconciliation failed', error]);
    snapshot = { ...cached.value, stale: true, snapshotAt: cached.savedAt };
  }
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!snapshot.stale) {
    const cached = await readRequestCache<CompletedVocabularyResponse>(key);
    if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
    snapshot = { ...snapshot, snapshotAt: cached?.savedAt ?? Date.now() };
  }
  return snapshot;
}

export async function cancelCompletedVocabulary(item: { kind: 'word'; word: string } | { kind: 'phrase'; phraseId: string }): Promise<{ cacheWarning?: string }> {
  await getToken();
  const authRevision = tokenRevision;
  const user = await getStoredUser();
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后修改学习状态');
  await syncBeforeMasteryReset(user.id, item);
  const key = await completedVocabularyCacheKey(item.kind);
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  const response = await apiFetch('/api/study/completed', { method: 'POST', body: JSON.stringify(item) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '重置学习状态失败');
  if (!data || data.success !== true || !Number.isSafeInteger(data.resetCount) || data.resetCount < 0) {
    throw new Error('服务端未确认撤销结果，请刷新已掌握词库后重试。');
  }
  if (authRevision !== tokenRevision) throw new Error('账号已切换；原账号操作可能已保存，请重新登录后检查。');

  let cacheWarning: string | undefined;
  try {
    await patchRequestCache<CompletedVocabularyResponse>(key, snapshot => {
      validateCompletedVocabulary(snapshot, item.kind);
      if (snapshot.kind === 'word' && item.kind === 'word') {
        return { ...snapshot, entries: snapshot.entries.filter(entry => entry.word !== item.word.trim().toLocaleLowerCase()) };
      }
      if (snapshot.kind === 'phrase' && item.kind === 'phrase') {
        return { ...snapshot, entries: snapshot.entries.filter(entry => entry.phraseId !== item.phraseId) };
      }
      throw new Error('已掌握词库缓存类型不匹配，缓存已保留。');
    });
  } catch (error) {
    cacheWarning = '已撤销学习完成状态，但本机列表缓存未更新，请下拉刷新。';
    recordAppLog('error', ['[completed-vocabulary] server reset succeeded but local snapshot patch failed', error]);
  }
  if (authRevision !== tokenRevision) {
    return { cacheWarning: '原账号的重置可能已保存；账号已切换，本机学习缓存未作改动。请重新登录原账号后检查。' };
  }
  try {
    await invalidateTodayStudyCache();
  } catch (error) {
    cacheWarning = '已撤销学习完成状态，但学习缓存未刷新；请重新打开学习页准备内容。';
    recordAppLog('error', ['[completed-vocabulary] server reset succeeded but today cache invalidation failed', error]);
  }
  return cacheWarning ? { cacheWarning } : {};
}

export async function updateCompletedVocabularyCacheAfterReview(item: {
  userId: string;
  kind: 'word' | 'phrase';
  word?: string;
  phraseId?: string;
  reviewCount: number;
  mastered: boolean;
  lastReview: number;
}) {
  if (!item.mastered) return;
  if (!Number.isSafeInteger(item.reviewCount) || item.reviewCount < 1 || !Number.isFinite(item.lastReview) || item.lastReview <= 0) {
    throw new Error('已掌握进度格式无效，本机完成清单未更新；请保留学习记录并重试。');
  }
  await getToken();
  const authRevision = tokenRevision;
  const user = await getStoredUser();
  if (authRevision !== tokenRevision || user?.id !== item.userId) throw new Error('账号已切换，本机完成清单未更新。');
  const key = await completedVocabularyCacheKey(item.kind);
  if (authRevision !== tokenRevision) throw new Error('账号已切换，本机完成清单未更新。');
  const current = await readRequestCache<CompletedVocabularyResponse>(key);
  if (!current) return;
  validateCompletedVocabulary(current.value, item.kind);
  const id = item.kind === 'word' ? item.word?.trim().toLocaleLowerCase() : item.phraseId;
  if (!id) throw new Error('本次学习内容缺少稳定编号，已学完词库未更新。');
  await patchRequestCache<CompletedVocabularyResponse>(key, snapshot => {
    validateCompletedVocabulary(snapshot, item.kind);
    if (snapshot.kind === 'word' && item.kind === 'word') {
      const entries = snapshot.entries.filter(existing => existing.word !== id);
      entries.unshift({
        word: id,
        reviewCount: item.reviewCount,
        mastered: true,
        lastReview: new Date(item.lastReview).toISOString(),
        nextReview: null,
        updatedAt: new Date(item.lastReview).toISOString(),
      });
      entries.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
      return { ...snapshot, entries };
    }
    if (snapshot.kind === 'phrase' && item.kind === 'phrase') {
      const entries = snapshot.entries.filter(existing => existing.phraseId !== id);
      entries.unshift({
        phraseId: id,
        reviewCount: item.reviewCount,
        mastered: true,
        lastReview: new Date(item.lastReview).toISOString(),
        nextReview: null,
        updatedAt: new Date(item.lastReview).toISOString(),
      });
      entries.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
      return { ...snapshot, entries };
    }
    throw new Error('已学完词库缓存类型不匹配，缓存已保留。');
  });
}

export async function fetchPhraseFavorites(options: { forceRefresh?: boolean } = {}): Promise<string[]> {
  return (await fetchFavoriteCatalog(options.forceRefresh)).phraseIds;
}
export async function updatePhraseFavorite(phraseId: string, action: 'add' | 'remove'): Promise<void> {
  if (!/^phrase-[a-f0-9]{32}$/.test(phraseId)) throw new Error('词组编号无效，无法更新收藏');
  await getToken();
  await hydrateFavorites();
  const revision = tokenRevision;
  await enqueueFavoriteMutation({ kind: 'phrase', phraseId, action, mutationId: `phrase-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` });
  if (revision !== tokenRevision) throw new Error('账号已切换，操作保留在原账号队列');
  favoriteState.mutatePhrase(phraseId, action === 'add');
  await persistFavorites();
  void flushFavoriteMutations().catch(error => console.warn('[favorites] queued for retry', error));
}

export async function fetchSavedSentences(options: { page?: number; pageSize?: number; forceRefresh?: boolean; includePreviousPages?: boolean; anchorKey?: string } = {}): Promise<SavedSentenceListResponse> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后查看收藏');
  await hydrateSavedSentences();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  const checkpoint = { revision: savedSentenceState.getSnapshot().revision, authRevision: tokenRevision };
  const key = `saved-sentences:${user.id}`;
  const raw = await cachedRequest<{ sentences: SavedSentenceRef[]; complete: true }>(key, READ_CACHE_TTL.favorites, async () => {
    const response = await apiFetch('/api/saved-sentences?sourceVersion=2&snapshot=1');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '收藏句子读取失败');
    return data;
  }, { force: options.forceRefresh, current: () => checkpoint.authRevision === tokenRevision, validate: data => {
    if (!data || data.complete !== true || !Array.isArray(data.sentences) || data.sentences.some(ref => !normalizeSavedSentenceSource(ref.source) || !Number.isFinite(Date.parse(ref.createdAt)))) throw new Error('收藏句子快照无效，请部署完整快照服务；本地记录已保留。');
  } });
  if (checkpoint.authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  savedSentenceState.receive(raw.sentences, checkpoint.revision, true);
  const pending = await getFavoriteMutations();
  if (checkpoint.authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
  for (const mutation of pending) if (mutation.kind === 'sentence') savedSentenceState.applyPending(mutation.source, mutation.action);
  await persistSavedSentences();
  const sentences = Object.values(savedSentenceState.getSnapshot().sentences).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const requestedPage = options.page ?? 1, pageSize = options.pageSize ?? 100;
  const totalPages = Math.max(1, Math.ceil(sentences.length / pageSize));
  const anchorIndex = options.anchorKey ? sentences.findIndex(sentence => savedSentenceSourceKey(sentence.source) === options.anchorKey) : -1;
  const windowEndPage = anchorIndex < 0 ? requestedPage : Math.floor(anchorIndex / pageSize) + 2;
  const page = options.includePreviousPages ? Math.min(windowEndPage, totalPages) : requestedPage;
  const start = options.includePreviousPages ? 0 : (requestedPage - 1) * pageSize;
  const endPage = options.includePreviousPages ? page : requestedPage;
  return { total: sentences.length, pagination: { page, pageSize, totalPages }, sentences: sentences.slice(start, endPage * pageSize) };
}

export async function updateSavedSentence(action: 'add' | 'remove', input: SavedSentenceSource): Promise<SavedSentenceRef> {
  await getToken();
  const source = normalizeSavedSentenceSource(input);
  if (!source) throw new Error('句子编号无效，无法收藏');
  const authRevision = tokenRevision;
  await hydrateSavedSentences();
  if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');

  const key = savedSentenceSourceKey(source);
  const before = savedSentenceState.getSnapshot();
  const previous = before.sentences[key] ?? null;
  await enqueueFavoriteMutation({ kind: 'sentence', action, source, mutationId: `sentence-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` });
  if (authRevision !== tokenRevision) throw new Error('账号已切换，操作保留在原账号队列');
  savedSentenceState.mutate(source, action);
  const localRef = savedSentenceState.getSnapshot().sentences[key] ?? previous ?? { source, createdAt: new Date().toISOString() };
  await persistSavedSentences();
  void flushFavoriteMutations().catch(error => console.warn('[favorites] queued for retry', error));
  return localRef;
}

export async function updateQuestWordStudy(payload: {
  action: 'remove';
  word: string;
} | {
  action: 'add';
  word: string;
  studyCardId: string;
} | {
  action: 'add';
  source: 'sentence';
  word: string;
  contextEn: string;
  contextZh?: string;
} | {
  action: 'add' | 'remove';
  source: 'dictionary';
  dictionaryIdentity?: 'headword-v1';
  word: string;
} | {
  action: 'add';
  word: string;
  questId: number;
  questVersion: string;
  questTitle: string;
  section: 'dialogue' | 'steps';
  itemId: string;
  contextEn?: string;
  contextZh?: string;
}): Promise<QuestWordStudyResponse> {
  const dictionaryIdentity = 'source' in payload && payload.source === 'dictionary' && payload.dictionaryIdentity === 'headword-v1';
  const exactWord = payload.word.trim().toLowerCase();
  const builtin = 'studyCardId' in payload && payload.studyCardId === 'bw1~' + exactWord;
  const word = builtin ? exactWord : dictionaryIdentity ? dictionaryFavoriteKey(payload.word) : favoriteWordKey(payload.word);
  if (dictionaryIdentity && !/^[a-z]+(?:[.'-][a-z]+)*$/.test(word)) {
    throw new Error('单词格式无效，未修改收藏。');
  }
  if (payload.action === 'add' && !isStandardVocabularyWord(word)) {
    throw new Error('该词仅供查词，不在标准学习词表内，暂不支持收藏。');
  }
  await getToken();
  const mutationKey = dictionaryIdentity ? `dictionary:${word}` : word;
  const previous = favoriteMutations.get(mutationKey);
  if (previous?.action === payload.action) return previous.promise;
  const authRevision = tokenRevision;
  const promise = (async () => {
    await previous?.promise.catch(() => undefined);
    await hydrateFavorites();
    if (authRevision !== tokenRevision) throw new Error('账号已切换，请重试');
    const mutation: FavoriteMutation = {
      ...payload,
      word,
      mutationId: `favorite-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
    };
    await enqueueFavoriteMutation(mutation);
    if (authRevision !== tokenRevision) throw new Error('账号已切换，操作保留在原账号队列');
    if (dictionaryIdentity) favoriteState.mutateDictionary(word, payload.action === 'add');
    else favoriteState.mutate(word, payload.action === 'add');
    await persistFavorites();
    void flushFavoriteMutations().catch(error => console.warn('[favorites] queued for retry', error));
    return { word, status: payload.action === 'add' ? 'queued' : null, cardFound: 'studyCardId' in payload, addedToToday: false } as QuestWordStudyResponse;
  })();
  favoriteMutations.set(mutationKey, { action: payload.action, promise });
  try { return await promise; }
  finally { if (favoriteMutations.get(mutationKey)?.promise === promise) favoriteMutations.delete(mutationKey); }
}

const favoriteMutations = new Map<string, { action: string; promise: Promise<QuestWordStudyResponse> }>();

let favoriteFlush: Promise<void> | null = null;

export async function flushFavoriteMutations(force = false): Promise<void> {
  if (favoriteFlush) return force ? favoriteFlush.then(() => flushFavoriteMutations(true)) : favoriteFlush;
  favoriteFlush = (async () => {
    await getToken();
    const authRevision = tokenRevision;
    const key = await favoriteCatalogKey();
    const queued = await getFavoriteMutations();
    let remaining = queued.length;
    let pending = queued.slice(0, 20);
    if (pending.length === 0) return;
    const clockKey = `favorite-sync:${key}`;
    const clock = (await readRequestCache<{ readyAt: number; retryAt: number; failures: number }>(clockKey))?.value;
    if (clock && [clock.readyAt, clock.retryAt, clock.failures].some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('收藏同步状态无效，操作已保留，请联系支持。');
    if (!force && (!clock || Date.now() < Math.max(clock.readyAt, clock.retryAt))) {
      if (!clock) await writeRequestCache(clockKey, { readyAt: Date.now() + 300_000, retryAt: 0, failures: 0 });
      return;
    }
    try {
      do {
      if (authRevision !== tokenRevision) return;
      const response = await apiFetch('/api/quest-study/sync', {
        method: 'POST', body: JSON.stringify({ mutations: pending }), timeoutMs: 30_000,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '收藏同步失败');
      if (authRevision !== tokenRevision) return;
      if (!Array.isArray(data.acceptedMutationIds) || !Array.isArray(data.rejected)) throw new Error('收藏同步确认格式无效，记录已保留');
      const pendingById = new Map(pending.map(item => [item.mutationId, item]));
      const accepted: string[] = data.acceptedMutationIds;
      const ignored: string[] = Array.isArray(data.ignoredMutationIds) ? data.ignoredMutationIds : [];
      const exactDictionaryIds = pending
        .filter(item => item.kind !== 'sentence' && item.kind !== 'phrase' && item.dictionaryIdentity === 'headword-v1')
        .map(item => item.mutationId);
      const acknowledgedDictionaryIds: string[] = Array.isArray(data.dictionaryIdentityMutationIds)
        ? data.dictionaryIdentityMutationIds
        : [];
      const acceptedExactDictionaryIds = exactDictionaryIds.filter(id => accepted.includes(id));
      if (acceptedExactDictionaryIds.some(id => !acknowledgedDictionaryIds.includes(id))) {
        throw new Error('当前收藏服务尚未确认逐词收藏能力，操作已保存在本机；请更新服务后重试。');
      }
      const rejected: Array<{ mutationId: string; status: number }> = data.rejected;
      const confirmed = [...accepted, ...rejected.map(item => item?.mutationId)];
      if (confirmed.length !== pending.length || new Set(confirmed).size !== confirmed.length
        || accepted.some(id => !pendingById.has(id))
        || (data.ignoredMutationIds !== undefined && !Array.isArray(data.ignoredMutationIds))
        || (data.dictionaryIdentityMutationIds !== undefined && !Array.isArray(data.dictionaryIdentityMutationIds))
        || new Set(acknowledgedDictionaryIds).size !== acknowledgedDictionaryIds.length
        || acknowledgedDictionaryIds.some(id => !accepted.includes(id) || !exactDictionaryIds.includes(id))
        || new Set(ignored).size !== ignored.length
        || ignored.some(id => !accepted.includes(id) || pendingById.get(id)?.kind === 'phrase' || pendingById.get(id)?.kind === 'sentence' || pendingById.get(id)?.action !== 'add')
        || rejected.some(item => !item || !pendingById.has(item.mutationId) || !Number.isInteger(item.status) || item.status < 400 || item.status > 599)) throw new Error('收藏同步确认不完整或格式无效，原队列已保留');
      if (ignored.length) console.info('[favorites] ignored unsupported legacy word additions', { count: ignored.length });
      // Persist the acknowledged local snapshot before removing durable operations.
      await patchRequestCache<FavoriteCatalog>(key, value => {
        const words = new Map(value.words.map(item => [favoriteWordKey(item.word), item]));
        const dictionaryWords = new Map((value.dictionaryWords ?? []).map(item => [dictionaryFavoriteKey(item.word), item]));
        const phrases = new Set(value.phraseIds);
        const newPhraseIds: string[] = [];
        for (const id of accepted) {
          const item = pendingById.get(id)!;
          if (ignored.includes(id)) {
            if (item.kind !== 'sentence' && item.kind !== 'phrase') {
              if (item.dictionaryIdentity === 'headword-v1') dictionaryWords.delete(dictionaryFavoriteKey(item.word));
              else words.delete(favoriteWordKey(item.word));
            }
            continue;
          }
          if (item.kind === 'sentence') continue;
          if (item.kind === 'phrase') {
            if (item.action === 'remove') phrases.delete(item.phraseId);
            else if (!phrases.has(item.phraseId)) {
              phrases.add(item.phraseId);
              newPhraseIds.push(item.phraseId);
            }
          } else if (item.dictionaryIdentity === 'headword-v1') {
            const word = dictionaryFavoriteKey(item.word);
            if (item.action === 'remove') dictionaryWords.delete(word);
            else if (!dictionaryWords.has(word)) dictionaryWords.set(word, queuedFavoriteWord(item));
          } else if (item.action === 'remove') words.delete(favoriteWordKey(item.word));
          else if (!words.has(favoriteWordKey(item.word))) words.set(favoriteWordKey(item.word), queuedFavoriteWord(item));
        }
        return {
          ...value,
          words: [...words.values()],
          ...(value.dictionaryIdentity === 'headword-v1' ? { dictionaryWords: [...dictionaryWords.values()] } : {}),
          phraseIds: orderFavoritePhraseIds(phrases, newPhraseIds),
        };
      });
      for (const id of ignored) {
        const item = pendingById.get(id)!;
        if (item.kind !== 'sentence' && item.kind !== 'phrase') {
          if (item.dictionaryIdentity === 'headword-v1') favoriteState.mutateDictionary(item.word, false);
          else favoriteState.mutate(item.word, false);
        }
      }
      const user = await getStoredUser();
      if (authRevision !== tokenRevision) return;
      if (user?.id) await patchRequestCache<{ sentences: SavedSentenceRef[]; complete: true }>(`saved-sentences:${user.id}`, value => {
        const refs = new Map(value.sentences.map(ref => [savedSentenceSourceKey(ref.source), ref]));
        for (const id of accepted) {
          const item = pendingById.get(id)!;
          if (item.kind !== 'sentence') continue;
          const key = savedSentenceSourceKey(item.source);
          if (item.action === 'remove') refs.delete(key);
          else refs.set(key, savedSentenceState.getSnapshot().sentences[key] ?? { source: item.source, createdAt: new Date().toISOString() });
        }
        return { ...value, sentences: [...refs.values()] };
      });
      const permanent = rejected.filter(item => [400, 404].includes(item.status));
      if (authRevision !== tokenRevision) return;
      if (permanent.length) {
        await addFavoriteDeadLetters(permanent.map(item => ({ ...pendingById.get(item.mutationId)!, status: item.status, failedAt: new Date().toISOString() })));
        favoriteState.setSyncError('部分收藏未被服务器接受，失败记录已保留，请重新操作或联系支持。');
      }
      if (!permanent.length && favoriteState.getSnapshot().syncError?.startsWith('收藏尚未同步')) favoriteState.setSyncError(null);
      await persistFavorites();
      if (authRevision !== tokenRevision) return;
      await removeFavoriteMutations([...accepted, ...permanent.map(item => item.mutationId)]);
      const failures = rejected.length > permanent.length ? (clock?.failures ?? 0) + 1 : 0;
      await writeRequestCache(clockKey, { readyAt: Date.now() + 300_000, retryAt: failures ? Date.now() + Math.min(3_600_000, 300_000 * 2 ** Math.min(failures, 4)) : 0, failures });
      if (failures) throw new Error('部分收藏同步失败，剩余操作已保留。');
      remaining -= pending.length;
      pending = (await getFavoriteMutations()).slice(0, 20);
      } while (pending.length > 0 && (force || remaining > 0));
    } catch (error) {
      if (authRevision !== tokenRevision) return;
      const failures = (clock?.failures ?? 0) + 1;
      await writeRequestCache(clockKey, { readyAt: 0, retryAt: Date.now() + Math.min(3_600_000, 300_000 * 2 ** Math.min(failures - 1, 4)), failures });
      recordAppLog('warn', ['[favorites] sync', error]);
      favoriteState.setSyncError('收藏尚未同步，操作已保存在本机，将稍后重试。');
      await persistFavorites();
      throw error;
    }
  })().finally(() => { favoriteFlush = null; });
  return favoriteFlush;
}

async function beginFavoriteRead() {
  await getToken();
  const authRevision = tokenRevision;
  await hydrateFavorites();
  return { revision: favoriteState.getSnapshot().revision, authRevision };
}

function receiveFavorites(words: Record<string, boolean>, checkpoint: { revision: number; authRevision: number }, complete = false) {
  if (checkpoint.authRevision !== tokenRevision) return;
  favoriteState.receive(words, checkpoint.revision, complete);
  void persistFavorites().catch(error => {
    recordAppLog('warn', ['[favorites] cache', error]);
    favoriteState.setSyncError('收藏未保存，请重试。');
  });
}

function receiveStudyFavorites(data: TodayStudyResponse, checkpoint: { revision: number; authRevision: number }) {
  const words: Record<string, boolean> = {};
  for (const card of data.cards || []) {
    const word = card.fields?.[0] || card.front;
    if (word && card.study) words[favoriteWordKey(word)] = card.study.isFavorite;
  }
  for (const word of data.favoriteWords || []) words[favoriteWordKey(word)] = true;
  receiveFavorites(words, checkpoint);
}

export async function submitFeedback(payload: {
  type: string;
  title: string;
  content: string;
  email?: string;
  appVersion?: string;
  buildNumber?: string | null;
  platform?: string;
  channel?: string;
  diagnosticLogs?: string;
}, attachments: readonly (Blob | { uri: string; name: string; type: string })[] = []) {
  const feedbackBody = JSON.stringify(payload);
  let body: string | FormData = feedbackBody;
  if (attachments.length) {
    const form = new FormData();
    form.append('feedback', feedbackBody);
    // React Native's FormData accepts native file descriptors and repeated file fields.
    for (const attachment of attachments) form.append('attachment', attachment as Blob);
    body = form;
  }
  const response = await apiFetch('/api/feedback', {
    method: 'POST',
    body,
    timeoutMs: attachments.length ? 90_000 : 30_000,
  });
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // Reverse proxies can reject an oversized request before Next.js and return
    // an HTML error page. Keep that distinct from a server-verified file-size
    // rejection so valid 8 MiB files are not blamed for multipart overhead.
  }
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new FeedbackSubmissionError(
      response.status,
      typeof data.code === 'string' ? data.code : undefined,
      Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }
  if (data.localMode !== true && data.success !== true) throw new FeedbackSubmissionError(response.status);
  return data;
}

export async function fetchMobileReleaseInfo(
  platform: SupportedMobilePlatform,
  channel = 'production',
  options: { forceRefresh?: boolean; installedVersion?: string } = {}
): Promise<MobileReleaseInfo | null> {
  return cachedRequest(`release:${platform}:${channel}:${options.installedVersion ?? 'unknown'}`, READ_CACHE_TTL.release, async () => {
  const response = await apiFetch(
    `/api/mobile/version?platform=${encodeURIComponent(platform)}&channel=${encodeURIComponent(channel)}`,
    {
      skipAuth: true,
    }
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load mobile release metadata');
  return (data.release || null) as MobileReleaseInfo | null;
  }, { force: options.forceRefresh });
}

export async function saveProgress(payload: ProgressSavePayload): Promise<void> {
  const response = await apiFetch('/api/progress', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to save progress');
}

export async function fetchNotificationSummary(forceRefresh = false): Promise<NotificationSummary> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后查看通知');
  const key = `notification-summary:${user.id}`;
  if (!forceRefresh && !await readRequestCache(key)) {
    const legacy = await readNotificationSummaryCache(user.id);
    if (legacy && isNotificationCacheFresh(legacy.savedAt) && revision === tokenRevision) await writeRequestCache(key, legacy.data, legacy.savedAt);
  }
  return cachedRequest(key, READ_CACHE_TTL.notifications, async () => {
  const response = await apiFetch('/api/notifications/summary');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load notification summary');
  return data as NotificationSummary;
  }, { force: forceRefresh, current: () => revision === tokenRevision });
}

export async function fetchNotifications(cursor?: string | null, limit = 20, forceRefresh = false): Promise<NotificationListResponse> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new Error('账号已切换，请重试');
  if (!user?.id) throw new Error('请登录后查看通知');
  const key = `notifications:${user.id}:${cursor ?? 'first'}:${limit}`;
  if (!cursor && !forceRefresh && !await readRequestCache(key)) {
    const legacy = await readNotificationListCache(user.id);
    if (legacy && isNotificationCacheFresh(legacy.savedAt) && revision === tokenRevision) await writeRequestCache(key, legacy.data, legacy.savedAt);
  }
  const result = await cachedRequest(key, READ_CACHE_TTL.notifications, async () => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  const response = await apiFetch(`/api/notifications?${params.toString()}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load notifications');
  return data as NotificationListResponse;
  }, { force: forceRefresh, current: () => revision === tokenRevision });
  await trimRequestCacheGroup(`notifications:${user.id}:`, 10);
  return result;
}

async function patchReadNotifications(id: string | null, readAt: string, count: number) {
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (!user?.id || revision !== tokenRevision) return;
  await patchRequestCache<NotificationSummary>(`notification-summary:${user.id}`, value => ({ ...value, unreadCount: id === null ? 0 : Math.max(0, value.unreadCount - count) }));
  await patchRequestCacheGroup<NotificationListResponse>(`notifications:${user.id}:`, value => ({ ...value, notifications: value.notifications.map(item => id === null || item.id === id ? { ...item, isRead: true, readAt } : item) }));
}

export async function markNotificationRead(id: string): Promise<{ readAt: string }> {
  const revision = tokenRevision;
  const response = await apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to mark notification as read');
  if (revision !== tokenRevision) throw new Error('账号已切换，请重新读取通知。');
  await patchReadNotifications(id, data.readAt, 1);
  return { readAt: data.readAt as string };
}

export async function markAllNotificationsRead(): Promise<{ markedCount: number }> {
  const revision = tokenRevision;
  const response = await apiFetch('/api/notifications/read-all', { method: 'POST' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to mark notifications as read');
  if (revision !== tokenRevision) throw new Error('账号已切换，请重新读取通知。');
  await patchReadNotifications(null, new Date().toISOString(), Number(data.markedCount));
  return { markedCount: Number(data.markedCount) || 0 };
}

export async function submitStudyReview(payload: StudyReviewPayload): Promise<{ duplicate: boolean }> {
  const response = await apiFetch('/api/study/review', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 10_000,
  });
  const data = await response.json();
  if (!response.ok) throw new ApiResponseError(data.error || 'Failed to save study review', response.status);
  return { duplicate: Boolean(data.duplicate) };
}

export async function submitPhraseStudyReview(payload: import('../../shared/phrase-study').PhraseStudyReviewPayload): Promise<{ duplicate: boolean }> {
  const authRevision = tokenRevision;
  const user = await getStoredUser();
  if (authRevision !== tokenRevision || user?.id !== payload.userId) {
    throw new ApiResponseError('词组记录属于其他账号，请切回原账号同步。', 401);
  }
  const response = await apiFetch('/api/study/phrases/review', {
    method: 'POST', body: JSON.stringify(payload), timeoutMs: 10_000,
  });
  if (authRevision !== tokenRevision) throw new ApiResponseError('账号已切换，请切回原账号同步词组记录。', 401);
  const data = await response.json();
  if (!response.ok) throw new ApiResponseError(data.error || '词组评分同步失败，请重试。', response.status);
  return { duplicate: Boolean(data.duplicate) };
}

export async function submitStudyCloze(payload: import('../../shared/study-cloze').StudyClozeAttempt): Promise<import('../../shared/study-cloze').StudyClozeOutcome> {
  const authRevision = tokenRevision;
  const user = await getStoredUser();
  if (authRevision !== tokenRevision || user?.id !== payload.userId) throw new ApiResponseError('填空记录属于其他账号，请切回原账号同步。', 401);
  const response = await apiFetch('/api/study/cloze', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 10_000 });
  const data = await response.json();
  if (authRevision !== tokenRevision) throw new ApiResponseError('账号已切换，请切回原账号同步填空记录。', 401);
  if (!response.ok) throw new ApiResponseError(data.error || '填空评分同步失败，请重试。', response.status);
  if (!['adjusted', 'assisted', 'unchanged', 'already-attempted', 'superseded', 'legacy'].includes(data.reason)
    || (data.reason === 'adjusted' && (!data.progress || !['good', 'easy'].includes(data.difficulty)))) {
    throw new Error('填空评分响应无效，请更新服务后重试同步。');
  }
  return data;
}

export async function submitStudyActivity(payload: StudyActivityPayload): Promise<{ duplicate: boolean }> {
  const response = await apiFetch('/api/study/activity', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new ApiResponseError(data.error || 'Failed to save study activity', response.status);
  return { duplicate: Boolean(data.duplicate) };
}

export async function submitStudyBatch(events: import('../../shared/study-sync').StudySyncPayload[]): Promise<import('../../shared/study-sync').StudySyncResult[]> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision) throw new ApiResponseError('账号已切换，本机记录已保留。', 401);
  if (!user?.id || events.some(event => event.userId !== user.id)) throw new ApiResponseError('学习记录属于其他账号，请切回原账号同步。', 401);
  const response = await apiFetch('/api/study/review?confirmProgress=1', { method: 'POST', body: JSON.stringify({ events }), timeoutMs: 60_000 });
  const data = await response.json();
  if (revision !== tokenRevision) throw new ApiResponseError('账号已切换，本机记录已保留。', 401);
  if (!response.ok) throw new ApiResponseError(data.error || '批量学习同步失败，请确认服务端已更新。', response.status === 400 ? 503 : response.status);
  if (!Array.isArray(data.results) || data.results.length === 0 || data.results.length > events.length
    || data.results.some((result: import('../../shared/study-sync').StudySyncResult, index: number) => !result || result.eventId !== events[index].eventId || !Number.isInteger(result.status) || result.status < 200 || result.status > 599 || !result.data || typeof result.data !== 'object')) throw new Error('批量学习同步确认无效，记录已保留。');
  return data.results;
}

export async function submitStudyActivityBatch(events: Array<StudyActivityPayload & { userId: string }>): Promise<Array<{ eventId: string; status: number; data: { error?: string } }>> {
  await getToken();
  const revision = tokenRevision;
  const user = await getStoredUser();
  if (revision !== tokenRevision || !user?.id || events.some(event => event.userId !== user.id)) throw new Error('账号已切换，时长记录已保留。');
  const response = await apiFetch('/api/study/activity', { method: 'POST', body: JSON.stringify({ events }), timeoutMs: 30_000 });
  const data = await response.json();
  if (revision !== tokenRevision) throw new Error('账号已切换，时长记录已保留。');
  if (!response.ok) throw new Error(data.error || '学习时长批量同步失败，请确认服务端已更新。');
  if (!Array.isArray(data.results) || !data.results.length || data.results.length > events.length || data.results.some((item: { eventId: string; status: number }, i: number) => !item || item.eventId !== events[i].eventId || !Number.isInteger(item.status) || item.status < 200 || item.status > 599)) throw new Error('时长同步确认无效，记录已保留。');
  return data.results;
}
