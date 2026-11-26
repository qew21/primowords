import AsyncStorage from '@react-native-async-storage/async-storage';

export const READ_CACHE_TTL = {
  favorites: 24 * 60 * 60 * 1000,
  preferences: 24 * 60 * 60 * 1000,
  notifications: 12 * 60 * 60 * 1000,
  stats: 60 * 60 * 1000,
  completed: 24 * 60 * 60 * 1000,
  release: 24 * 60 * 60 * 1000,
} as const;
const PREFIX = 'requestCache:v1:';
type Entry<T> = { savedAt: number; value: T };
const pending = new Map<string, Promise<unknown>>();
const revisions = new Map<string, number>();
const patches = new Map<string, Promise<void>>();

export async function readRequestCache<T>(key: string): Promise<Entry<T> | null> {
  const raw = await AsyncStorage.getItem(PREFIX + key);
  if (raw === null) return null;
  let entry: Entry<T>;
  try { entry = JSON.parse(raw); } catch { throw new Error(`本地缓存无法解析（${key.split(':')[0]}），请联系支持；缓存已保留。`); }
  if (!entry || !Number.isFinite(entry.savedAt) || entry.savedAt <= 0 || !Object.hasOwn(entry, 'value')) {
    throw new Error(`本地缓存格式无效（${key.split(':')[0]}），请联系支持；缓存已保留。`);
  }
  return entry;
}

export async function writeRequestCache<T>(key: string, value: T, savedAt = Date.now()) {
  await AsyncStorage.setItem(PREFIX + key, JSON.stringify({ savedAt, value }));
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
}

/** Local edits preserve the remote-read timestamp, so they never postpone reconciliation. */
export async function patchRequestCache<T>(key: string, patch: (value: T) => T) {
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
  const work = (patches.get(key) ?? Promise.resolve()).then(async () => {
    const entry = await readRequestCache<T>(key);
    if (entry) await writeRequestCache(key, patch(entry.value), entry.savedAt);
  });
  patches.set(key, work.catch(() => undefined));
  await work;
}

export async function patchRequestCacheGroup<T>(prefix: string, patch: (value: T) => T) {
  const keys = await AsyncStorage.getAllKeys();
  for (const key of keys.filter(key => key.startsWith(PREFIX + prefix))) await patchRequestCache<T>(key.slice(PREFIX.length), patch);
}

/** Only this module's reconstructable read cache is eligible for retention. */
export async function trimRequestCacheGroup(prefix: string, retain: number) {
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(PREFIX + prefix));
  if (keys.length <= retain) return;
  const entries = await Promise.all(keys.map(async key => ({ key, entry: await readRequestCache(key.slice(PREFIX.length)) })));
  entries.sort((a, b) => (b.entry?.savedAt ?? 0) - (a.entry?.savedAt ?? 0));
  for (const { key } of entries.slice(retain)) {
    const name = key.slice(PREFIX.length);
    if (pending.has(name)) continue;
    await AsyncStorage.removeItem(key);
    revisions.delete(name);
    patches.delete(name);
  }
}

export async function cachedRequest<T>(key: string, ttl: number, load: () => Promise<T>, options: {
  force?: boolean;
  current?: () => boolean;
  validate?: (value: T) => void;
} = {}): Promise<T> {
  if (!options.force) {
    const entry = await readRequestCache<T>(key);
    if (entry) {
      options.validate?.(entry.value);
      if (options.current && !options.current()) throw new Error('账号或数据已切换，请重试');
      if (Date.now() >= entry.savedAt && Date.now() - entry.savedAt < ttl) {
        console.info(`[read-cache] hit ${key.split(':')[0]}`);
        return entry.value;
      }
    }
  }
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const revision = revisions.get(key) ?? 0;
  const work = (async () => {
    console.info(`[read-cache] request ${key.split(':')[0]} reason=${options.force ? 'manual' : 'missing-or-expired'}`);
    const value = await load();
    options.validate?.(value);
    if (options.current && !options.current()) throw new Error('账号或数据已切换，请重试');
    // Serialize the final commit with local patches; a patch that starts during
    // the storage write must not be overwritten by the remote response.
    const commit = (patches.get(key) ?? Promise.resolve()).then(async () => {
      if (options.current && !options.current()) throw new Error('账号或数据已切换，请重试');
      if (revision === (revisions.get(key) ?? 0)) await writeRequestCache(key, value);
      else {
        const edited = await readRequestCache<T>(key);
        if (edited) return edited.value;
      }
      return value;
    });
    patches.set(key, commit.then(() => undefined, () => undefined));
    return commit;
  })();
  pending.set(key, work);
  try { return await work; }
  finally { if (pending.get(key) === work) pending.delete(key); }
}
