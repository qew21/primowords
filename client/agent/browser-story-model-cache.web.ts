import type { StoryModelResponse } from './story-agent';
import { oldestStoryModelCacheKeys, stableStoryModelCacheJson, STORY_MODEL_CACHE_LIMIT } from './model-response-cache';

export { oldestStoryModelCacheKeys, STORY_MODEL_CACHE_LIMIT } from './model-response-cache';

const DATABASE_NAME = 'primowords-story-model-cache';
const DATABASE_VERSION = 2;
const META = 'metadata';
const GENERATION = 'generation';
const STORE_NAME = 'responses';

type CacheEntry = {
  key: string;
  lastUsedAt: number;
  response: StoryModelResponse;
};

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('本机模型缓存需要浏览器 IndexedDB；为避免重复产生费用，本次请求已取消。'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(META).put('', GENERATION);
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      if (settled) { database.close(); return; }
      settled = true;
      resolve(database);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(new Error('无法读取本机模型缓存；为避免重复产生费用，本次请求已取消。'));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error('本机模型缓存正在升级，请关闭其他预览标签页后重试。'));
    };
  });
}

function failTransaction(database: IDBDatabase, reject: (reason: Error) => void, message: string) {
  database.close();
  reject(new Error(message));
}

function isCacheEntry(value: unknown, key: string): value is CacheEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<CacheEntry>;
  return entry.key === key && Number.isFinite(entry.lastUsedAt)
    && Boolean(entry.response && typeof entry.response === 'object'
      && ('content' in entry.response || 'tool_calls' in entry.response || 'refusal' in entry.response));
}

export async function readStoryModelResponseCache(key: string): Promise<StoryModelResponse | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(key);
    let result: StoryModelResponse | null = null;
    let failure: Error | null = null;
    request.onsuccess = () => {
      if (request.result === undefined) return;
      if (!isCacheEntry(request.result, key)) {
        failure = new Error('本机模型缓存记录格式损坏，请清理本站点数据后重试。');
        transaction.abort();
        return;
      }
      result = request.result.response;
      store.put({ ...request.result, lastUsedAt: Date.now() } satisfies CacheEntry);
    };
    request.onerror = () => { failure = new Error('读取本机模型缓存失败，请检查浏览器存储权限。'); };
    transaction.oncomplete = () => { database.close(); resolve(result); };
    transaction.onerror = () => failTransaction(database, reject, failure?.message ?? '读取本机模型缓存失败，请检查浏览器存储权限。');
    transaction.onabort = () => failTransaction(database, reject, failure?.message ?? '读取本机模型缓存已中断。');
  });
}

export async function writeStoryModelResponseCache(key: string, response: StoryModelResponse): Promise<boolean> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    // Serialize the generation check and write with clear across all open tabs.
    const transaction = database.transaction([META, STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const generation = transaction.objectStore(META).get(GENERATION);
    let stored = false;
    generation.onsuccess = () => {
      if (typeof generation.result !== 'string') { transaction.abort(); return; }
      if (key.slice(0, key.lastIndexOf(':') + 1) !== generation.result) return;
      store.put({ key, lastUsedAt: Date.now(), response } satisfies CacheEntry);
      stored = true;
      const request = store.getAll();
      request.onsuccess = () => {
        const entries = request.result as unknown[];
        if (!entries.every(entry => entry && typeof entry === 'object'
          && typeof (entry as Partial<CacheEntry>).key === 'string'
          && isCacheEntry(entry, (entry as CacheEntry).key))) {
          transaction.abort();
          return;
        }
        for (const expiredKey of oldestStoryModelCacheKeys(entries as CacheEntry[])) store.delete(expiredKey);
      };
    };
    transaction.oncomplete = () => { database.close(); resolve(stored); };
    transaction.onerror = () => failTransaction(database, reject, '保存本机模型缓存失败；当前回答已收到，但相同问题重试可能再次请求模型。');
    transaction.onabort = () => failTransaction(database, reject, '保存本机模型缓存失败；当前回答已收到，但相同问题重试可能再次请求模型。');
  });
}

export async function deleteStoryModelResponseCache(key: string): Promise<void> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(key);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => failTransaction(database, reject, '无法移除格式错误的本机模型缓存，请检查浏览器存储权限。');
    transaction.onabort = () => failTransaction(database, reject, '无法移除格式错误的本机模型缓存，请检查浏览器存储权限。');
  });
}

export async function clearStoryModelResponseCache(): Promise<void> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction([META, STORE_NAME], 'readwrite');
    transaction.objectStore(META).put(crypto.randomUUID() + ':', GENERATION);
    transaction.objectStore(STORE_NAME).clear();
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => failTransaction(database, reject, '清除本机模型缓存失败，请重试。');
    transaction.onabort = () => failTransaction(database, reject, '清除本机模型缓存已中断，请重试。');
  });
}

async function sha256(value: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('浏览器无法计算本机模型缓存指纹；为避免重复产生费用，本次请求已取消。');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function hashStoryModelRequest({ endpoint, model, apiKey, body }: {
  endpoint: string; model: string; apiKey: string; body: unknown;
}) {
  // Neither the prompt nor the raw API key is stored; only this digest is the IndexedDB key.
  const credentialFingerprint = await sha256(apiKey);
  return sha256(stableStoryModelCacheJson({ cacheVersion: 1, endpoint, model, credentialFingerprint, body }));
}

// The initial empty prefix preserves version 1 entries. A clear also separates
// single-flight requests and late invalidations from the previous generation.
export async function createStoryModelCacheKey(input: Parameters<typeof hashStoryModelRequest>[0]) {
  const database = await openDatabase();
  const prefix = await new Promise<string>((resolve, reject) => {
    const transaction = database.transaction(META);
    const request = transaction.objectStore(META).get(GENERATION);
    transaction.oncomplete = () => {
      database.close();
      if (typeof request.result === 'string') resolve(request.result);
      else reject(new Error('本机模型缓存版本损坏，请清除 AI 缓存后重试。'));
    };
    transaction.onabort = () => failTransaction(database, reject, '读取本机模型缓存版本失败，请重试。');
  });
  return prefix + await hashStoryModelRequest(input);
}
