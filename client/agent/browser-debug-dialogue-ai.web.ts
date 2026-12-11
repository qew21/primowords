import { readDeepSeekApiKey } from './browser-ai-credential.web';
import { createStoryModelCacheKey, readStoryModelResponseCache, writeStoryModelResponseCache } from './browser-story-model-cache.web';
import { createStoryModelSingleFlight } from './model-response-cache';
import { MAX_DIALOGUE_AI_QUESTION } from './story-agent';
import { normalizeStoryModelUsage, type StoryModelResponse } from './story-agent';
import { estimateStoryModelCost } from './story-model-cost';

export { MAX_DIALOGUE_AI_QUESTION };

const DEEPSEEK_CHAT = { endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-flash' };
const runSingleFlight = createStoryModelSingleFlight<StoryModelResponse>();

export type DialogueAiSettings = { endpoint: string; model: string; key: string };
export class DeepSeekCredentialError extends Error {}
export class DeepSeekRequestError extends Error {
  constructor(readonly kind: 'network' | 'timeout' | 'rate-limit', message: string) { super(message); }
}

export async function readDialogueAiSettings(): Promise<DialogueAiSettings | null> {
  const key = await readDeepSeekApiKey();
  return key ? { ...DEEPSEEK_CHAT, key } : null;
}

export async function requestDialogueAi(settings: DialogueAiSettings, body: object, signal: AbortSignal) {
  if (settings.endpoint !== DEEPSEEK_CHAT.endpoint || settings.model !== DEEPSEEK_CHAT.model || !settings.key) {
    throw new Error('DeepSeek 配置无效，请到「我的 → 账户管理 → AI 服务」重新保存。');
  }
  const requestedMaxTokens = (body as { max_tokens?: unknown }).max_tokens;
  const maxTokens = typeof requestedMaxTokens === 'number' && Number.isSafeInteger(requestedMaxTokens)
    && requestedMaxTokens >= 1 && requestedMaxTokens <= 8192 ? requestedMaxTokens : 2048;
  const requestBody = { ...body, model: settings.model, stream: false, max_tokens: maxTokens };
  const cacheKey = await createStoryModelCacheKey({
    endpoint: settings.endpoint, model: settings.model, apiKey: settings.key, body: requestBody,
  });
  const { value, deduplicated } = await runSingleFlight(cacheKey, signal, async (requestSignal) => {
    const cached = await readStoryModelResponseCache(cacheKey);
    if (requestSignal.aborted) throw new Error('已停止本轮请求。');
    if (cached) return { ...cached, cacheHit: true, cacheStored: true, cacheKey };

    let response: Response;
    try {
      response = await fetch(settings.endpoint, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: requestSignal,
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    } catch {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new DeepSeekRequestError('network', '无法连接 DeepSeek，请检查网络；若控制台提示 CORS，当前网页来源暂不受 DeepSeek 允许。');
    }
    if (response.status === 401 || response.status === 403) throw new DeepSeekCredentialError('DeepSeek 拒绝访问，请检查 API Key 和模型权限。');
    if (response.status === 429) throw new DeepSeekRequestError('rate-limit', '模型服务请求受限，请检查额度或稍后重试。');
    if (response.status === 408 || response.status === 504) throw new DeepSeekRequestError('timeout', '模型服务返回 HTTP ' + response.status);
    if (!response.ok) throw new Error(`DeepSeek 返回 HTTP ${response.status}，请检查额度或服务状态。`);
    const payload = await response.json().catch(() => {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new Error('DeepSeek 返回的内容不是有效 JSON。');
    });
    const choice = payload?.choices?.[0];
    const message = choice?.message;
    if (!message || typeof message !== 'object') throw new Error('DeepSeek 没有返回有效的对话消息。');
    if (requestSignal.aborted) throw new Error('已停止本轮请求。');
    const pricedUsage = normalizeStoryModelUsage(payload?.usage, true);
    const result: StoryModelResponse = {
      content: message.content,
      tool_calls: message.tool_calls,
      refusal: message.refusal,
      finish_reason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
      usage: pricedUsage ?? normalizeStoryModelUsage(payload?.usage),
    };
    const estimatedCost = pricedUsage && estimateStoryModelCost(settings.endpoint, settings.model, pricedUsage);
    try {
      await writeStoryModelResponseCache(cacheKey, result);
      return { ...result, estimatedCost, cacheStored: true, cacheKey };
    } catch (error) {
      return {
        ...result,
        estimatedCost,
        cacheStored: false,
        cacheWarning: error instanceof Error ? error.message : '无法保存本机模型缓存；相同问题重试可能再次请求模型。',
      };
    }
  });
  return deduplicated && !value.cacheHit ? { ...value, deduplicated: true } : value;
}
