import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NotificationListResponse, NotificationSummary } from '../types/notifications';

const CACHE_PREFIX = 'notifications:v1:';
export const NOTIFICATION_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export type NotificationCacheEntry<T> = {
  savedAt: number;
  data: T;
};

function summaryKey(userId: string) {
  return `${CACHE_PREFIX}summary:${userId}`;
}

function listKey(userId: string) {
  return `${CACHE_PREFIX}list:${userId}`;
}

async function readEntry<T>(key: string): Promise<NotificationCacheEntry<T> | null> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw) as NotificationCacheEntry<T>;
    if (!entry.data || !Number.isFinite(entry.savedAt)) throw new Error('通知缓存格式无效，原数据已保留。');
    return entry;
  } catch {
    throw new Error('通知缓存无法读取，原数据已保留，请联系支持。');
  }
}

export function isNotificationCacheFresh(savedAt: number, now = Date.now()) {
  return now - savedAt < NOTIFICATION_CACHE_MAX_AGE_MS;
}

export function readNotificationSummaryCache(userId: string) {
  return readEntry<NotificationSummary>(summaryKey(userId));
}

export function writeNotificationSummaryCache(userId: string, data: NotificationSummary) {
  return AsyncStorage.setItem(summaryKey(userId), JSON.stringify({ savedAt: Date.now(), data }));
}

export function readNotificationListCache(userId: string) {
  return readEntry<NotificationListResponse>(listKey(userId));
}

export function writeNotificationListCache(userId: string, data: NotificationListResponse) {
  return AsyncStorage.setItem(listKey(userId), JSON.stringify({ savedAt: Date.now(), data }));
}

export async function clearNotificationCaches() {
  const keys = await AsyncStorage.getAllKeys();
  const notificationKeys = keys.filter((key) => key.startsWith(CACHE_PREFIX));
  if (notificationKeys.length > 0) await AsyncStorage.multiRemove(notificationKeys);
}
