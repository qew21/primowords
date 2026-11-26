import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QuestCatalogResponse, QuestDetail } from '../types/genshin';

// v11 invalidates catalogs generated before Japanese title fallback was fixed.
const CATALOG_PREFIX = 'questCatalog:v11:';
// v5 invalidates details generated before Japanese content was bundled.
const DETAIL_PREFIX = 'questDetail:v5:';
const NATIVE_QUEST_CACHE_PREFIXES = ['questCatalog:', 'questDetail:'];
export const QUEST_CATALOG_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// Native quest text is already stored in the bundled SQLite content database.
// Older app versions duplicated whole quest details in AsyncStorage, whose
// Android database has a small fixed default limit. Remove only these
// regenerable quest caches; study queues and user state are never touched.
export async function clearNativeQuestCaches(): Promise<number> {
  const keys = await AsyncStorage.getAllKeys();
  const obsoleteQuestCaches = keys.filter((key) => NATIVE_QUEST_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)));
  if (obsoleteQuestCaches.length > 0) await AsyncStorage.multiRemove(obsoleteQuestCaches);
  return obsoleteQuestCaches.length;
}

type CatalogCacheEntry = {
  savedAt: number;
  data: QuestCatalogResponse;
};

export function isQuestCatalogCacheFresh(savedAt: number, now = Date.now()) {
  return now - savedAt < QUEST_CATALOG_MAX_AGE_MS;
}

function catalogKey(query: string, version: string, page: number, pageSize: number) {
  return `${CATALOG_PREFIX}${encodeURIComponent(query.trim().toLowerCase())}:${encodeURIComponent(version)}:${page}:${pageSize}`;
}

export async function readQuestCatalogCache(
  query: string,
  version: string,
  page: number,
  pageSize: number
): Promise<QuestCatalogResponse | null> {
  const raw = await AsyncStorage.getItem(catalogKey(query, version, page, pageSize));
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw) as CatalogCacheEntry;
    if (!entry.data || !isQuestCatalogCacheFresh(entry.savedAt)) return null;
    return entry.data;
  } catch {
    return null;
  }
}

export async function writeQuestCatalogCache(
  query: string,
  version: string,
  page: number,
  pageSize: number,
  data: QuestCatalogResponse
): Promise<void> {
  await AsyncStorage.setItem(
    catalogKey(query, version, page, pageSize),
    JSON.stringify({ savedAt: Date.now(), data } satisfies CatalogCacheEntry)
  );
}

export async function readQuestDetailCache(questId: number): Promise<QuestDetail | null> {
  const raw = await AsyncStorage.getItem(`${DETAIL_PREFIX}${questId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as QuestDetail;
  } catch {
    return null;
  }
}

export async function writeQuestDetailCache(detail: QuestDetail): Promise<void> {
  await AsyncStorage.setItem(`${DETAIL_PREFIX}${detail.id}`, JSON.stringify(detail));
}
