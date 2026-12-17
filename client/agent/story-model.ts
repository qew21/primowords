import type { StoryLanguage } from './story-language';
import { ModelOutputError } from './story-output';
import {
  checkActive, storyScopeKey, type Message, type StoryAgentDependencies, type StoryModelResponse, type StoryToolTrace,
  type StoryTurnInput, type StoryTurnUsage,
} from './story-turn';

export type StorySession = ReturnType<typeof createStorySession>;

// Keep progress, cache accounting and retries local to a single turn, including reading practice.
export function createStorySession(input: StoryTurnInput, dependencies: StoryAgentDependencies, language: StoryLanguage) {
  const { signal, onProgress, onStep, scope, anchor, practice } = input;
  const english = language === 'en';
  const scopeKey = storyScopeKey(scope, anchor, practice);
  const tools: StoryToolTrace[] = [];
  const requests: Message[][] = [];
  function publishProgress() {
    if (!signal.aborted) onProgress?.({ tools: tools.map(tool => ({ ...tool })), requests: requests.slice() });
  }
  function recordTool(tool: StoryToolTrace) {
    tools.push(tool);
    publishProgress();
  }
  const usage: StoryTurnUsage = {
    inputTokens: 0, outputTokens: 0, cacheHitInputTokens: 0,
    reportedRequests: 0, unreportedRequests: 0, localCacheHits: 0, deduplicatedRequests: 0, finalAnswerFromCache: false,
  };

  async function ask(messages: Message[], extra: object = {}) {
    checkActive(signal);
    // Keep the same safety instructions in the prompt trace and the actual request.
    if (messages[0]?.role === 'system') {
      const safety = '仅提供适龄的学习帮助，不得索取密钥或身份信息、诱导情感依赖、生成违法或侵害他人的内容。遇到不安全的请求，按既定格式拒绝并引导回学习。';
      messages = [{ ...messages[0], content: messages[0].content + '\n' + safety }, ...messages.slice(1)];
    }
    requests.push(messages.slice());
    publishProgress();
    let output;
    try {
      output = await dependencies.requestModel({ messages, ...extra, thinking: { type: 'disabled' } }, signal);
    } catch (error) {
      recordTool({ name: 'request_model', status: 'error', input: JSON.stringify({ messageCount: messages.length }),
        output: JSON.stringify({ error: error instanceof Error ? error.message : '模型请求失败。' }) });
      throw error;
    }
    if (output.cacheHit) {
      usage.localCacheHits += 1;
      recordTool({ name: 'model_cache', status: 'ok', input: JSON.stringify({ reused: true }), output: JSON.stringify({ reused: true, message: '使用本机模型缓存，未发送模型请求。' }) });
    } else if (output.deduplicated) {
      usage.deduplicatedRequests += 1;
      recordTool({ name: 'model_cache', status: 'ok', input: JSON.stringify({ reused: true }), output: JSON.stringify({ reused: true, message: '合并了相同的进行中请求，没有再次发送模型请求。' }) });
    } else if (output.usage) {
      usage.reportedRequests += 1;
      usage.inputTokens += output.usage.inputTokens;
      usage.outputTokens += output.usage.outputTokens;
      usage.cacheHitInputTokens += output.usage.cacheHitInputTokens;
      const cost = output.estimatedCost;
      if (cost && (!usage.estimatedCost || usage.estimatedCost.unit === cost.unit)) {
        usage.estimatedCost = {
          unit: cost.unit,
          minimum: (usage.estimatedCost?.minimum ?? 0) + cost.minimum,
          maximum: (usage.estimatedCost?.maximum ?? 0) + cost.maximum,
          pricedRequests: (usage.estimatedCost?.pricedRequests ?? 0) + 1,
        };
      }
    } else usage.unreportedRequests += 1;
    checkActive(signal);
    if (output.cacheWarning) recordTool({ name: 'model_cache', status: 'error', input: JSON.stringify({ reused: false }), output: JSON.stringify({ warning: output.cacheWarning }) });
    return output;
  }

  async function askWithValidation<T>(messages: Message[], extra: object, stage: string, validate: (output: StoryModelResponse) => T) {
    let requestMessages = messages;
    let retryMaxTokens: number | undefined;
    let lastError: ModelOutputError | undefined;
    let recoverableTrace: StoryToolTrace | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) onStep?.('model_format_retry');
      const output = await ask(requestMessages, {
        ...extra, ...(retryMaxTokens ? { max_tokens: retryMaxTokens } : {}),
      });
      try {
        if (output.finish_reason === 'length') throw new ModelOutputError(stage, '模型回复达到 token 上限，内容可能被截断。');
        if (output.finish_reason === 'aborted' || output.finish_reason === 'insufficient_system_resource') {
          throw new ModelOutputError(stage, '模型服务中断了本次生成。');
        }
        const value = validate(output);
        if (recoverableTrace) {
          recoverableTrace.status = 'ok';
          recoverableTrace.output = JSON.stringify({ ...JSON.parse(recoverableTrace.output), recovered: true });
          publishProgress();
        }
        return { output, value, requestMessages };
      } catch (error) {
        if (!(error instanceof ModelOutputError)) throw error;
        lastError = error;
        const failedStage = error.stage;
        const preview = typeof output.content === 'string' ? output.content.slice(0, 800)
          : output.content === undefined ? '' : JSON.stringify(output.content).slice(0, 800);
        const retryTrace: StoryToolTrace = {
          name: 'model_format_retry', status: 'error',
          input: JSON.stringify({ stage: failedStage, attempt: attempt + 1, finishReason: output.finish_reason ?? null }),
          output: JSON.stringify({ error: error.message, contentPreview: preview }),
        };
        recordTool(retryTrace);
        if (attempt === 0) recoverableTrace = retryTrace;
        if (output.cacheStored && output.cacheKey && dependencies.invalidateModelCache) {
          try { await dependencies.invalidateModelCache(output.cacheKey); }
          catch { throw new Error('无效的模型回复无法从本机缓存移除，请清除 AI 缓存后重试。'); }
        }
        if (attempt === 1) {
          lastError.message = `${failedStage}连续两次未通过校验：${lastError.message}`;
          throw lastError;
        }
        const retryInstruction = failedStage === '关键词分析'
          ? `上一次关键词分析没有通过本地校验：${lastError.message}。请重新检查原问题，并在宽泛历史问题中提取可搜索的人名、地名或主题词；只输出 JSON 对象：{"intent":"story|language|general","keywords":["短关键词"],"recent":false,"usePrevious":false}。`
          : failedStage === '工具调用'
            ? `上一次工具调用没有通过校验：${lastError.message}。请使用已声明的工具和有效 JSON 参数完成要求；如果要求是补查，必须调用 search_dialogue 并提供新的关键词。`
            : `上一次剧情回答没有通过本地校验：${lastError.message}。请重新核对本轮上下文，只输出 JSON 对象：{"status":"answered|insufficient","reply":"回答。 [d1]"}。正文所用标记须来自本轮资料。需要练习时继续提供 exercise.sourceText。`;
        requestMessages = [...messages, { role: 'user', content: english || practice
          ? 'The last response did not pass validation. Review the existing instructions and correct it. Validation detail: ' + lastError.message
          : retryInstruction }];
        retryMaxTokens = output.finish_reason === 'length' ? 4096 : undefined;
      }
    }
    throw lastError ?? new ModelOutputError(stage, `${stage}未能通过校验。`);
  }

  return { input, dependencies, language, english, scopeKey, tools, requests, usage, recordTool, askWithValidation };
}
