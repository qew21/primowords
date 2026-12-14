import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StudyPreferences } from './api';
import { isAppLocale } from '../../shared/preferences';

// Local cache for /api/study/preferences. A fresh-enough cache lets the new APK
// open quest content with zero backend calls. The server route is kept for
// old APK compatibility and as a background refresh. Keep this cache account-
// scoped: the same device can be used by more than one account.
export const STUDY_PREFS_CACHE_KEY_PREFIX = 'studyPreferences:v4:';
export const STUDY_PREFS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type CachedStudyPreferences = { value: StudyPreferences; cachedAt: number };

type StudyPreferencesListener = (value: StudyPreferences, userId: string) => void;

const listeners = new Set<StudyPreferencesListener>();
let cacheRevision = 0;

function cacheKey(userId: string) {
  return `${STUDY_PREFS_CACHE_KEY_PREFIX}${encodeURIComponent(userId)}`;
}

/**
 * Mark the beginning of a preference update so an older in-flight read cannot
 * overwrite the value that is about to be written by the settings screen.
 */
export function beginStudyPreferencesCacheUpdate() {
  cacheRevision += 1;
  return cacheRevision;
}

/** Capture the current revision before starting an asynchronous preference read. */
export function getStudyPreferencesCacheRevision() {
  return cacheRevision;
}

export function subscribeStudyPreferencesCache(listener: StudyPreferencesListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function readStudyPreferencesCache(userId: string): Promise<CachedStudyPreferences | null> {
  const raw = await AsyncStorage.getItem(cacheKey(userId));
  if (raw === null) return null;
  let parsed: CachedStudyPreferences;
  try { parsed = JSON.parse(raw); } catch { throw new Error('学习设置缓存无法解析，请联系支持；本地数据已保留。'); }
  if (!parsed?.value?.capabilities || !Number.isFinite(parsed.cachedAt)) throw new Error('学习设置缓存格式无效，请联系支持。');
  const { hasStudyPreferences, wordStudyEnabled, locale } = parsed.value;
  if (!isAppLocale(locale) || ((hasStudyPreferences !== undefined || wordStudyEnabled !== undefined)
    && (typeof hasStudyPreferences !== 'boolean' || typeof wordStudyEnabled !== 'boolean'))) {
    throw new Error('本地偏好不完整，请重新同步账号设置。');
  }
  return parsed;
}

export async function writeStudyPreferencesCache(userId: string, value: StudyPreferences, revision = cacheRevision): Promise<void> {
  if (revision < cacheRevision) return;
  await AsyncStorage.setItem(cacheKey(userId), JSON.stringify({ value, cachedAt: Date.now() }));
  if (revision !== cacheRevision) return;
  for (const listener of listeners) listener(value, userId);
}

export function isStudyPreferencesCacheFresh(cachedAt: number): boolean {
  return Date.now() - cachedAt < STUDY_PREFS_CACHE_TTL_MS;
}
