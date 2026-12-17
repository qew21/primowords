import { readDialogueAiSettings, requestDialogueAi, type DialogueAiSettings } from '../browser-debug-dialogue-ai.web';
import { RADEON_BASE_URL, RADEON_ENDPOINT, RADEON_MODEL, WEB_MODEL_SERVICES } from '../model-services';
import { suggestedModel } from '../radeon-preview.web';
import type { StoryModelResponse } from '../story-agent';
import { estimateStoryModelCost } from '../story-model-cost';

import { normalizeAiBaseUrl, readBrowserAiConfig } from '../browser-ai-credential.web';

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

test('estimates Radeon quota only for its endpoint and keeps unreported cache usage unpriced', async () => {
  const usage = { inputTokens: 1000, outputTokens: 80, cacheHitInputTokens: 200 };
  const radeon = estimateStoryModelCost('https://developer.amd.com.cn/radeon/api/v1/chat/completions', 'DeepSeek-V4.1-Flash', usage);
  expect(radeon?.unit).toBe('pts');
  expect(radeon?.minimum).toBeCloseTo(0.00026992, 10);
  expect(radeon?.maximum).toBe(radeon?.minimum);
  expect(estimateStoryModelCost(settings.endpoint, 'DeepSeek-V4.1-Flash', usage)).toBeUndefined();

  fetchMock.mockResolvedValueOnce({
    status: 200, ok: true,
    json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1000, completion_tokens: 80 } }),
  } as Response);
  const result = await requestDialogueAi(settings, body, new AbortController().signal);
  expect(result.usage?.inputTokens).toBe(1000);
  expect(result.estimatedCost).toBeUndefined();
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

test('accepts OpenAI-compatible base or completion URLs and rejects unsafe destinations', () => {
  expect(normalizeAiBaseUrl('https://host.test/path/v1/chat/completions/')).toBe('https://host.test/path/v1');
  expect(normalizeAiBaseUrl('http://localhost:1234/v1/')).toBe('http://localhost:1234/v1');
  expect(normalizeAiBaseUrl('https://api.deepseek.com/v1')).toBe('https://api.deepseek.com/v1');
  for (const url of ['https://host.test/?key=secret', 'http://example.com/v1', 'https://user:secret@host.test',
    'https://host.test/#frag', 'http://localhost.example.com', 'ftp://localhost']) {
    expect(() => normalizeAiBaseUrl(url)).toThrow();
  }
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

test('uses the configured endpoint and model without DeepSeek-specific fields for other providers', async () => {
  const config = { baseUrl: 'https://other.example/v1', model: 'other-model', enabled: true, key: settings.key };
  jest.mocked(readBrowserAiConfig).mockResolvedValue(config);
  const active = await readDialogueAiSettings();
  expect(active?.endpoint).toBe('https://other.example/v1/chat/completions');
  await requestDialogueAi(active!, { ...body, thinking: { type: 'disabled' } }, new AbortController().signal);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(active?.endpoint);
  expect(init?.redirect).toBe('error');
  expect(JSON.parse(String(init?.body))).toEqual({ ...body, model: config.model, stream: false, max_tokens: 2048 });
  expect(cache.createStoryModelCacheKey).toHaveBeenCalledWith(expect.objectContaining({ endpoint: url, model: config.model }));
});

const radeon = { ...settings, endpoint: RADEON_ENDPOINT, model: RADEON_MODEL };

function configureRadeon(hostname: string, marker: boolean, model = RADEON_MODEL) {
  jest.mocked(readBrowserAiConfig).mockResolvedValue({ enabled: true, baseUrl: RADEON_BASE_URL, model, key: radeon.key });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { protocol: 'http:', hostname },
    document: { head: { querySelector: () => marker ? {} : null } },
  } });
  return () => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  };
}

test('suggests the AMD name for a pasted Radeon URL without overriding a custom model', () => {
  expect(suggestedModel(RADEON_ENDPOINT + '/', settings.model)).toBe(RADEON_MODEL);
  expect(suggestedModel(RADEON_BASE_URL, 'custom')).toBe('custom');
  expect(suggestedModel('https://developer.amd.com.cn.example.com/radeon/api/v1', settings.model)).toBe(settings.model);
  expect(suggestedModel('https://', settings.model)).toBe(settings.model);
});

test('sends Radeon requests only to the local preview and keeps the AMD price and cache identity', async () => {
  const restore = configureRadeon('127.0.0.1', true);
  try {
    fetchMock.mockResolvedValueOnce({
      status: 200, ok: true, json: async () => ({
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: 40, completion_tokens: 4, prompt_cache_hit_tokens: 0 },
      }),
    } as Response);
    const result = await requestDialogueAi(radeon, { ...body, thinking: { type: 'disabled' } }, new AbortController().signal);
    expect(result.estimatedCost?.unit).toBe('pts');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/local/radeon/chat/completions');
    expect(init).toMatchObject({ redirect: 'error', mode: 'same-origin', credentials: 'omit', cache: 'no-store' });
    const payload = JSON.parse(String(init?.body));
    expect(payload).toEqual({ ...body, model: RADEON_MODEL, stream: false, max_tokens: 2048, chat_template_kwargs: { thinking: false } });
    expect(cache.createStoryModelCacheKey).toHaveBeenCalledWith(expect.objectContaining({ endpoint: RADEON_ENDPOINT, body: payload }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally { restore(); }
});

test.each([
  ['127.0.0.1', false, RADEON_MODEL, 'radeon-preview'],
  ['127.0.0.1.example.com', true, RADEON_MODEL, 'radeon-preview'],
  ['localhost', true, settings.model, 'radeon-model'],
] as const)('rejects an unsupported Radeon setup (%s, %s, %s) without sending credentials', async (host, marker, model, kind) => {
  const restore = configureRadeon(host, marker, model);
  try {
    await expect(requestDialogueAi({ ...radeon, model }, body, new AbortController().signal)).rejects.toMatchObject({ kind });
    expect(fetchMock).not.toHaveBeenCalled();
  } finally { restore(); }
});

test('a Radeon relay failure cannot trigger a second request or be written to the cache', async () => {
  const restore = configureRadeon('127.0.0.1', true);
  try {
    fetchMock.mockResolvedValueOnce({ status: 502, ok: false } as Response);
    await expect(requestDialogueAi(radeon, body, new AbortController().signal)).rejects.toMatchObject({ kind: 'network' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.writeStoryModelResponseCache).not.toHaveBeenCalled();
  } finally { restore(); }
});

test.each([...WEB_MODEL_SERVICES])('uses the selected $label endpoint and its thinking format', async service => {
  const { baseUrl, model } = service;
  jest.mocked(readBrowserAiConfig).mockResolvedValue({ enabled: true, baseUrl, model, key: settings.key });
  const endpoint = baseUrl + '/chat/completions';
  await requestDialogueAi({ ...settings, endpoint, model }, { ...body, thinking: { type: 'disabled' } }, new AbortController().signal);
  expect(fetchMock.mock.calls[0][0]).toEqual(endpoint);
  const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  const flag = ['硅基流动', '通义千问'].includes(service.label) ? { enable_thinking: false } : { thinking: { type: 'disabled' } };
  expect(payload).toEqual({ ...body, ...flag, model, stream: false, max_tokens: 2048 });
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
