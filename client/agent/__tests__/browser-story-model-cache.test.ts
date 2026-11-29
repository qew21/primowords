import { createStoryModelCacheKey, oldestStoryModelCacheKeys, STORY_MODEL_CACHE_LIMIT } from '../browser-story-model-cache.web';
import { createStoryModelSingleFlight } from '../model-response-cache';

test('keeps exactly the 500 most recently used response entries', () => {
  const entries = Array.from({ length: STORY_MODEL_CACHE_LIMIT + 1 }, (_, index) => ({
    key: `response-${index}`,
    lastUsedAt: index,
  }));

  expect(oldestStoryModelCacheKeys(entries)).toEqual(['response-0']);
  expect(oldestStoryModelCacheKeys(entries.slice(1))).toEqual([]);
});

test('cache identity includes the exact request, endpoint, model, and a key fingerprint', async () => {
  const base = { endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-flash', apiKey: 'sk-test-key', body: {
    messages: [{ role: 'user', content: '介绍蒙德历史' }], response_format: { type: 'json_object' },
  } };
  const first = await createStoryModelCacheKey(base);

  expect(await createStoryModelCacheKey(base)).toBe(first);
  expect(await createStoryModelCacheKey({ ...base, apiKey: 'sk-other-key' })).not.toBe(first);
  expect(await createStoryModelCacheKey({ ...base, body: { ...base.body, messages: [{ role: 'user', content: '介绍璃月历史' }] } })).not.toBe(first);
  expect(await createStoryModelCacheKey({ ...base, model: 'deepseek-v4-pro' })).not.toBe(first);
  expect(first).not.toContain(base.apiKey);
});

test('shares an in-flight request and aborts it only after every caller stops waiting', async () => {
  const run = createStoryModelSingleFlight<string>();
  const firstController = new AbortController();
  const secondController = new AbortController();
  let complete: ((value: string) => void) | undefined;
  const operation = jest.fn((_signal: AbortSignal) => new Promise<string>(resolve => { complete = resolve; }));

  const first = run('same-context', firstController.signal, operation);
  const second = run('same-context', secondController.signal, operation);
  await Promise.resolve();
  expect(operation).toHaveBeenCalledTimes(1);

  firstController.abort();
  await expect(first).rejects.toThrow('已停止本轮请求');
  expect(operation.mock.calls[0][0].aborted).toBe(false);

  complete?.('cached response');
  await expect(second).resolves.toEqual({ value: 'cached response', deduplicated: true });
});
