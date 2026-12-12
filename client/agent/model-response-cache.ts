export const STORY_MODEL_CACHE_LIMIT = 500;

export type StoryModelCacheRecency = { key: string; lastUsedAt: number };

export function oldestStoryModelCacheKeys(entries: ReadonlyArray<StoryModelCacheRecency>, limit = STORY_MODEL_CACHE_LIMIT) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('模型缓存保留数量无效。');
  return entries.length <= limit ? [] : entries.slice().sort((left, right) =>
    left.lastUsedAt - right.lastUsedAt || left.key.localeCompare(right.key),
  ).slice(0, entries.length - limit).map(entry => entry.key);
}

export function stableStoryModelCacheJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStoryModelCacheJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStoryModelCacheJson(child)}`).join(',')}}`;
}

type PendingRequest<T> = {
  controller: AbortController;
  consumers: number;
  settled: boolean;
  promise: Promise<T> | null;
};

export function createStoryModelSingleFlight<T>() {
  const pending = new Map<string, PendingRequest<T>>();

  return function run(key: string, signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>) {
    if (signal.aborted) return Promise.reject(new Error('已停止本轮请求。'));
    let request = pending.get(key);
    const deduplicated = Boolean(request);
    if (!request) {
      request = { controller: new AbortController(), consumers: 0, settled: false, promise: null };
      pending.set(key, request);
      const current = request;
      current.promise = Promise.resolve().then(() => operation(current.controller.signal)).finally(() => {
        current.settled = true;
        if (pending.get(key) === current) pending.delete(key);
      });
    }

    const current = request;
    if (!current.promise) return Promise.reject(new Error('相同模型请求尚未初始化，请重试。'));
    return new Promise<{ value: T; deduplicated: boolean }>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('已停止本轮请求。'));
        return;
      }
      current.consumers += 1;
      let active = true;
      const release = () => {
        if (!active) return false;
        active = false;
        signal.removeEventListener('abort', onAbort);
        current.consumers -= 1;
        if (!current.settled && current.consumers === 0) {
          if (pending.get(key) === current) pending.delete(key);
          current.controller.abort();
        }
        return true;
      };
      const onAbort = () => {
        release();
        reject(new Error('已停止本轮请求。'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      current.promise!.then(value => {
        if (release()) resolve({ value, deduplicated });
      }, error => {
        if (release()) reject(error);
      });
    });
  };
}
