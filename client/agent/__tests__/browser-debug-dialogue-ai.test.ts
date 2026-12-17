import { readDialogueAiSettings, requestDialogueAi, type DialogueAiSettings } from '../browser-debug-dialogue-ai.web';
jest.mock('../../lib/reading-progress', () => ({ getReadingProgressSnapshot: () => ({account:'review'}) }));
import type { StoryModelResponse } from '../story-agent';

import { validateAiConfig, readBrowserAiConfig } from '../browser-ai-credential.web';

jest.mock('../browser-ai-credential.web', () => ({
  ...jest.requireActual('../browser-ai-credential.web'),
  readBrowserAiConfig: jest.fn(),
}));
jest.mock('../browser-story-model-cache.web', () => ({
  createStoryModelCacheKey: jest.fn(),
  readStoryModelResponseCache: jest.fn(),
  writeStoryModelResponseCache: jest.fn(),
}));

const cache = jest.requireMock('../browser-story-model-cache.web') as {
  createStoryModelCacheKey: jest.Mock<Promise<string>, [unknown]>;
  readStoryModelResponseCache: jest.Mock<Promise<StoryModelResponse | null>, [string]>;
  writeStoryModelResponseCache: jest.Mock<Promise<void>, [string, StoryModelResponse]>;
};
const settings: DialogueAiSettings = {
  endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-flash', key: 'sk-local-test-key',
};
const body = {
  messages: [{ role: 'user', content: '介绍蒙德历史' }],
  response_format: { type: 'json_object' },
};

let fetchMock: jest.SpyInstance<typeof fetch>;

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readBrowserAiConfig).mockResolvedValue({
    enabled: true, baseUrl: 'https://api.deepseek.com/v1', model: settings.model, key: settings.key,
  });
  cache.createStoryModelCacheKey.mockResolvedValue('hashed-request-key');
  cache.readStoryModelResponseCache.mockResolvedValue(null);
  cache.writeStoryModelResponseCache.mockResolvedValue(undefined);
  fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    status: 200,
    ok: true,
    json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] }),
  } as Response);
});

afterEach(() => fetchMock.mockRestore());

test('reuses an exact local response without repeating the DeepSeek request', async () => {
  const cachedResponse: StoryModelResponse = { content: '{"ok":true}', finish_reason: 'stop' };
  cache.readStoryModelResponseCache.mockResolvedValueOnce(null).mockResolvedValueOnce(cachedResponse);

  const first = await requestDialogueAi(settings, body, new AbortController().signal);
  const second = await requestDialogueAi(settings, body, new AbortController().signal);

  expect(first.content).toBe('{"ok":true}');
  expect(second).toMatchObject({ ...cachedResponse, cacheHit: true, cacheStored: true, cacheKey: 'hashed-request-key' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(cache.writeStoryModelResponseCache).toHaveBeenCalledTimes(1);
  const requestInit = fetchMock.mock.calls[0][1];
  expect(JSON.parse(String(requestInit?.body))).toMatchObject({ model: 'deepseek-flash', response_format: { type: 'json_object' } });
  expect(requestInit?.credentials).toBe('omit');
});

test('returns DeepSeek prompt and completion usage with provider cache hits normalized', async () => {
  fetchMock.mockResolvedValueOnce({
    status: 200, ok: true,
    json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: {
      prompt_tokens: 120, completion_tokens: 18, prompt_cache_hit_tokens: 70,
      prompt_tokens_details: { cached_tokens: 70 },
    } }),
  } as Response);

  const result = await requestDialogueAi(settings, body, new AbortController().signal);

  expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 18, cacheHitInputTokens: 70 });
  expect(result.estimatedCost?.unit).toBe('CNY');
  expect(result.estimatedCost?.minimum).toBeCloseTo(0.0001234, 10);
  expect(result.estimatedCost?.maximum).toBeCloseTo(0.0002468, 10);
  expect(cache.writeStoryModelResponseCache.mock.calls[0][1].estimatedCost).toBeUndefined();
});

test.each([404, 405])('flags a wrong service URL or model on HTTP %i', async status => {
  fetchMock.mockResolvedValueOnce({ status, ok: false } as Response);
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toMatchObject({ kind: 'configuration' });
  expect(cache.writeStoryModelResponseCache).not.toHaveBeenCalled();
});

test('coalesces concurrent identical requests into one DeepSeek call', async () => {
  let completeRequest: ((response: Response) => void) | undefined;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { completeRequest = resolve; }));

  const firstRequest = requestDialogueAi(settings, body, new AbortController().signal);
  const secondRequest = requestDialogueAi(settings, body, new AbortController().signal);
  await new Promise(resolve => setTimeout(resolve, 0));

  completeRequest?.({
    status: 200, ok: true,
    json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] }),
  } as Response);
  const [, second] = await Promise.all([firstRequest, secondRequest]);
  expect(second.deduplicated).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(cache.readStoryModelResponseCache).toHaveBeenCalledTimes(1);
});

test('does not call the model when the local cache cannot be read', async () => {
  cache.readStoryModelResponseCache.mockRejectedValueOnce(new Error('IndexedDB is unavailable'));

  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('IndexedDB is unavailable');

  expect(fetchMock).not.toHaveBeenCalled();
});

test('keeps a received model response visible when writing the cache fails', async () => {
  cache.writeStoryModelResponseCache.mockRejectedValueOnce(new Error('quota exceeded'));

  const result = await requestDialogueAi(settings, body, new AbortController().signal);

  expect(result.content).toBe('{"ok":true}');
  expect(result.cacheWarning).toContain('quota exceeded');
  expect(result.cacheStored).toBe(false);
});

test.each([
  ['https://api.deepseek.com.evil.invalid/v1', settings.model],
  ['https://api.deepseek.com/v1', 'another-model'],
  ['http://localhost:8000/v1', settings.model],
])('rejects foreign endpoint or model before storage and transport: %s %s', async (baseUrl, model) => {
  const config = { baseUrl, model, key: settings.key, enabled: true };
  expect(() => validateAiConfig(config)).toThrow('DeepSeek');
  jest.mocked(readBrowserAiConfig).mockResolvedValue(config);
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('DeepSeek');
  expect(fetchMock).not.toHaveBeenCalled();
});

test('sends only to the DeepSeek API even when the body contains another model', async () => {
  await requestDialogueAi(settings, { ...body, model: 'other', thinking: { type: 'disabled' } }, new AbortController().signal);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(settings.endpoint);
  expect(init?.redirect).toBe('error');
  expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } });
});

test('disabled, removed or changed settings prevent even an already planned request', async () => {
  jest.mocked(readBrowserAiConfig).mockResolvedValue({
    baseUrl: 'https://api.deepseek.com/v1', model: settings.model, key: settings.key, enabled: false,
  });
  await expect(readDialogueAiSettings()).resolves.toBeNull();
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('AI 已关闭');
  jest.mocked(readBrowserAiConfig).mockResolvedValue(null);
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('AI 已关闭');
  jest.mocked(readBrowserAiConfig).mockResolvedValue({
    baseUrl: 'https://other.example/v1', model: settings.model, key: settings.key, enabled: true,
  });
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('配置已更改');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(cache.readStoryModelResponseCache).not.toHaveBeenCalled();
});

test('rechecks credentials after cache I/O before sending or returning cached data', async () => {
  for (const cached of [null, { content: 'cached' }]) {
    jest.mocked(readBrowserAiConfig).mockResolvedValueOnce({
      enabled: true, baseUrl: 'https://api.deepseek.com/v1', model: settings.model, key: settings.key,
    });
    cache.readStoryModelResponseCache.mockImplementationOnce(async () => {
      jest.mocked(readBrowserAiConfig).mockResolvedValue(null);
      return cached;
    });
    await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toThrow('AI 已关闭');
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  { finish_reason: 'content_filter', message: {content:'blocked'} },
  { finish_reason: 'stop', message: {refusal:'blocked'} },
])('never caches a filtered reply or retries a refused request', async choice => {
  fetchMock.mockResolvedValueOnce(Response.json({choices:[choice]}));
  await expect(requestDialogueAi(settings, body, new AbortController().signal)).rejects.toMatchObject({kind:'filtered'});
  expect(cache.writeStoryModelResponseCache).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
