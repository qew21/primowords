import { readBrowserAiConfig } from './browser-ai-credential';
import { createStoryModelCacheKey, readStoryModelResponseCache, writeStoryModelResponseCache } from './browser-story-model-cache';
import { DEEPSEEK_MODEL, RADEON_ENDPOINT, RADEON_MODEL, WEB_MODEL_SERVICES } from './model-services';
import { isLocalRadeonPreview, RADEON_PREVIEW_PATH } from './radeon-preview.web';
import { createStoryModelSingleFlight } from './model-response-cache';
import { MAX_DIALOGUE_AI_QUESTION } from './story-agent';
import { normalizeStoryModelUsage, type StoryModelResponse } from './story-agent';
import { estimateStoryModelCost } from './story-model-cost';

export { MAX_DIALOGUE_AI_QUESTION };

const runSingleFlight = createStoryModelSingleFlight<StoryModelResponse>();

export type DialogueAiSettings = { endpoint: string; model: string; key: string };
export class DeepSeekCredentialError extends Error {}
export class DeepSeekRequestError extends Error {
  constructor(readonly kind: 'network' | 'timeout' | 'rate-limit' | 'configuration' | 'radeon-preview' | 'radeon-model', message: string) { super(message); }
}

export async function readDialogueAiSettings(): Promise<DialogueAiSettings | null> {
  const config = await readBrowserAiConfig();
  if (!config?.enabled) return null;
  return { endpoint: config.baseUrl + '/chat/completions', model: config.model, key: config.key };
}

export function dialogueAiProvider(settings: DialogueAiSettings) {
  if (settings.endpoint === RADEON_ENDPOINT) return 'AMD Radeon';
  const host = new URL(settings.endpoint).host;
  return WEB_MODEL_SERVICES.find(service => settings.endpoint === service.baseUrl + '/chat/completions')?.label ?? host;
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
  const radeon = settings.endpoint === RADEON_ENDPOINT;
  if (radeon && settings.model === DEEPSEEK_MODEL) {
    throw new DeepSeekRequestError('radeon-model', '请在 AI 设置中选择 AMD Radeon 对应的模型。');
  }
  const { thinking, ...common } = body as { thinking?: { type?: string } };
  const preset = WEB_MODEL_SERVICES.find(service => settings.endpoint === service.baseUrl + '/chat/completions'
    && settings.model === service.model);
  const requestBody = {
    ...common, model: settings.model, stream: false, max_tokens: maxTokens,
    ...(radeon && settings.model === RADEON_MODEL && thinking?.type === 'disabled'
      ? { chat_template_kwargs: { thinking: false } } : {}),
    ...(thinking?.type === 'disabled' && preset && preset.thinkingFormat !== 'native'
      ? preset.thinkingFormat === 'boolean' ? { enable_thinking: false } : { thinking }
      : {}),
    ...(thinking && new URL(settings.endpoint).origin === 'https://api.deepseek.com' ? { thinking } : {}),
  };
  const cacheKey = await createStoryModelCacheKey({
    endpoint: settings.endpoint, model: settings.model, apiKey: settings.key, body: requestBody,
  });
  const { value, deduplicated } = await runSingleFlight(cacheKey, signal, async (requestSignal) => {
    const cached = await readStoryModelResponseCache(cacheKey);
    // Cache I/O may have yielded to a settings change in another tab.
    assertActiveSettings(await readDialogueAiSettings(), settings);
    if (requestSignal.aborted) throw new Error('已停止本轮请求。');
    if (cached) return { ...cached, cacheHit: true, cacheStored: true, cacheKey };

    // Resolve transport only after a cache miss. Never retry a billed call via another route.
    if (radeon && !isLocalRadeonPreview()) {
      throw new DeepSeekRequestError('radeon-preview', '请用本机预览连接 AMD Radeon。');
    }
    let response: Response;
    try {
      response = await fetch(radeon ? RADEON_PREVIEW_PATH : settings.endpoint, {
        ...(radeon ? { mode: 'same-origin' as const, cache: 'no-store' as const } : {}),
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: requestSignal,
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    } catch {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new DeepSeekRequestError('network', '无法连接模型服务，请检查网络和服务地址，并确认服务商允许客户端直连。');
    }
    if (radeon && response.status === 502) throw new DeepSeekRequestError('network', '本机预览暂时无法连接 Radeon。');
    if (response.status === 401 || response.status === 403) throw new DeepSeekCredentialError('模型服务拒绝访问，请检查 API Key 和模型权限。');
    if (response.status === 404 || response.status === 405) throw new DeepSeekRequestError('configuration', '请检查模型服务地址和模型名称。');
    if (response.status === 429) throw new DeepSeekRequestError('rate-limit', '模型服务请求受限，请检查额度或稍后重试。');
    if (response.status === 408 || response.status === 504) throw new DeepSeekRequestError('timeout', '模型服务返回 HTTP ' + response.status);
    if (!response.ok) throw new Error(`模型服务返回 HTTP ${response.status}，请检查额度或服务状态。`);
    const payload = await response.json().catch(() => {
      if (requestSignal.aborted) throw new Error('已停止本轮请求。');
      throw new Error('模型服务返回的内容不是有效 JSON。');
    });
    const choice = payload?.choices?.[0];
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
