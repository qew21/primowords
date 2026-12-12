import { requestDialogueAi, type DialogueAiSettings } from '../browser-debug-dialogue-ai.web';
import type { StoryModelResponse } from '../story-agent';
import { estimateStoryModelCost } from '../story-model-cost';

jest.mock('../browser-ai-credential.web', () => ({ readDeepSeekApiKey: jest.fn() }));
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
