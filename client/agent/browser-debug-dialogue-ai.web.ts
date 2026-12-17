import { readBrowserAiConfig } from './browser-ai-credential';
import { createStoryModelCacheKey, readStoryModelResponseCache, writeStoryModelResponseCache } from './browser-story-model-cache';
import { DEEPSEEK_ENDPOINT, DEEPSEEK_MODEL } from './model-services';
import { createStoryModelSingleFlight } from './model-response-cache';
import { MAX_DIALOGUE_AI_QUESTION } from './story-agent';
import { normalizeStoryModelUsage, type StoryModelResponse } from './story-agent';
import { estimateStoryModelCost } from './story-model-cost';

export { MAX_DIALOGUE_AI_QUESTION };

const runSingleFlight = createStoryModelSingleFlight<StoryModelResponse>();

export type DialogueAiSettings = { endpoint: string; model: string; key: string };
export class DeepSeekCredentialError extends Error {}
export class DeepSeekRequestError extends Error {
  constructor(readonly kind: 'network' | 'timeout' | 'rate-limit' | 'configuration' | 'filtered' | 'balance', message: string) { super(message); }
}

export async function readDialogueAiSettings(): Promise<DialogueAiSettings | null> {
  const config = await readBrowserAiConfig();
  if (!config?.enabled) return null;
  if (config.baseUrl + '/chat/completions' !== DEEPSEEK_ENDPOINT || config.model !== DEEPSEEK_MODEL) {
    throw new DeepSeekCredentialError('AI 已关闭或配置已更改，请重新设置 DeepSeek API Key。');
  }
  return { endpoint: DEEPSEEK_ENDPOINT, model: DEEPSEEK_MODEL, key: config.key };
}

export function dialogueAiProvider(_settings: DialogueAiSettings) {
  return 'DeepSeek';
}

function assertActiveSettings(active: DialogueAiSettings | null, settings: DialogueAiSettings) {
  if (!active || active.endpoint !== settings.endpoint || active.model !== settings.model || active.key !== settings.key) {
    throw new DeepSeekCredentialError('AI 已关闭或配置已更改，请到「我的 → AI」检查后重试。');
  }
}

export async function requestDialogueAi(settings: DialogueAiSettings, body: object, signal: AbortSignal) {
  assertActiveSettings(await readDialogueAiSettings(), settings);
  const requestedMaxTokens = (body as { max_tokens?: unknown }).max_tokens;
  const maxTokens = typeof requestedMaxTokens === 'number' && Number.isSafeInteger(requestedMaxTokens)
    && requestedMaxTokens >= 1 && requestedMaxTokens <= 8192 ? requestedMaxTokens : 2048;
  const requestBody = { ...body, model: DEEPSEEK_MODEL, stream: false, max_tokens: maxTokens };
  const cacheKey = await createStoryModelCacheKey({
    endpoint: settings.endpoint, model: settings.model, apiKey: settings.key, body: requestBody,
  });
  const { value, deduplicated } = await runSingleFlight(cacheKey, signal, async (requestSignal) => {
    const cached = await readStoryModelResponseCache(cacheKey);
    // Cache I/O may have yielded to a settings change in another tab.
    assertActiveSettings(await readDialogueAiSettings(), settings);
    if (requestSignal.aborted) throw new Error('已停止本轮请求。');
    if (cached) return { ...cached, cacheHit: true, cacheStored: true, cacheKey };

    let response: Response;
    try {
      response = await fetch(DEEPSEEK_ENDPOINT, {
        cache: 'no-store',
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: requestSignal,
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    } catch {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new DeepSeekRequestError('network', '无法连接 DeepSeek，请检查网络后重试。');
    }
    if (response.status === 401 || response.status === 403) throw new DeepSeekCredentialError('模型服务拒绝访问，请检查 API Key 和模型权限。');
    if (response.status === 402) throw new DeepSeekRequestError('balance', 'DeepSeek 账户可用额度不足。');
    if (response.status === 404 || response.status === 405) throw new DeepSeekRequestError('configuration', 'DeepSeek 服务暂不可用，请稍后重试。');
    if (response.status === 429) throw new DeepSeekRequestError('rate-limit', '模型服务请求受限，请检查额度或稍后重试。');
    if (response.status === 408 || response.status === 504) throw new DeepSeekRequestError('timeout', '模型服务返回 HTTP ' + response.status);
    if (!response.ok) throw new Error(`模型服务返回 HTTP ${response.status}，请检查额度或服务状态。`);
    const payload = await response.json().catch(() => {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new Error('模型服务返回的内容不是有效 JSON。');
    });
    const choice = payload?.choices?.[0];
    if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) {
      throw new DeepSeekRequestError('filtered', '此次回复已被安全策略拦截。');
    }
    const message = choice?.message;
    if (!message || typeof message !== 'object') throw new Error('模型服务没有返回有效的对话消息。');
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
      const stored = await writeStoryModelResponseCache(cacheKey, result);
      if (stored === false) return { ...result, estimatedCost, cacheStored: false };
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
