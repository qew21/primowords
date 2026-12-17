import type { QuestDetail, QuestSummary } from '../types/genshin';
import type { ReadingPracticeContext } from './reading-tutor';
import type { StoryLanguage } from './story-language';
import type { StoryMemory } from './story-memory';
import type { StoryFailureKind } from './story-failure';
import { formatStoryModelCost, type StoryModelCost } from './story-model-cost';

export type { ReadingPracticeContext } from './reading-tutor';

export type StoryAnchor = { questId: number; itemId: string; origin: 'listen' | 'read' | 'dialogue' };
export type StoryScope = { kind: 'attached' } | { kind: 'version'; through: string; followLatest?: true };
export const MAX_DIALOGUE_AI_QUESTION = 1000;

export type StorySearchHit = { questId: number; version: string; titleMatch: boolean };
export type StorySearchPage = { hits: StorySearchHit[]; totalHits: number };
export type StorySearchOptions = {
  keyword: string;
  versions: string[];
  offset: number;
  limit: number;
  questId?: number;
  recent: boolean;
};
export type StoryModelUsage = { inputTokens: number; outputTokens: number; cacheHitInputTokens: number };
export type StoryTurnUsage = StoryModelUsage & {
  reportedRequests: number;
  unreportedRequests: number;
  localCacheHits: number;
  deduplicatedRequests: number;
  estimatedCost?: StoryModelCost & { pricedRequests: number };
  /** Optional for turns persisted by older debug builds. */
  finalAnswerFromCache?: boolean;
};
export type StoryModelResponse = {
  content?: unknown;
  tool_calls?: unknown;
  finish_reason?: string | null;
  usage?: StoryModelUsage;
  estimatedCost?: StoryModelCost;
  refusal?: unknown;
  cacheHit?: boolean;
  deduplicated?: boolean;
  cacheStored?: boolean;
  cacheKey?: string;
  cacheWarning?: string;
};

export function normalizeStoryModelUsage(value: unknown, requireCacheBreakdown = false): StoryModelUsage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const usage = value as Record<string, unknown>;
  const promptDetails = usage.prompt_tokens_details && typeof usage.prompt_tokens_details === 'object'
    ? usage.prompt_tokens_details as Record<string, unknown> : undefined;
  const inputDetails = usage.input_tokens_details && typeof usage.input_tokens_details === 'object'
    ? usage.input_tokens_details as Record<string, unknown> : undefined;
  const inputTokens = usage.prompt_tokens ?? usage.input_tokens;
  const outputTokens = usage.completion_tokens ?? usage.output_tokens;
  const reportedCacheHits = usage.prompt_cache_hit_tokens ?? promptDetails?.cached_tokens ?? inputDetails?.cached_tokens;
  const cacheHitInputTokens = reportedCacheHits ?? (requireCacheBreakdown && inputTokens !== 0 ? undefined : 0);
  if (![inputTokens, outputTokens, cacheHitInputTokens].every(token => Number.isSafeInteger(token) && Number(token) >= 0)
    || Number(cacheHitInputTokens) > Number(inputTokens)) return undefined;
  return {
    inputTokens: Number(inputTokens), outputTokens: Number(outputTokens), cacheHitInputTokens: Number(cacheHitInputTokens),
  };
}

export function formatStoryTurnUsage(usage?: StoryTurnUsage): string | undefined {
  if (!usage) return undefined;
  const format = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const parts: string[] = [];
  if (usage.reportedRequests > 0) {
    parts.push(`输入 ${format(usage.inputTokens)}（含服务商缓存命中 ${format(usage.cacheHitInputTokens)}）`);
    parts.push(`输出 ${format(usage.outputTokens)}`, `合计 ${format(usage.inputTokens + usage.outputTokens)}`);
    if (usage.estimatedCost) {
      const allRequestsPriced = usage.estimatedCost.pricedRequests === usage.reportedRequests + usage.unreportedRequests;
      parts.push((allRequestsPriced ? '估算 ' : '已知用量估算 ') + formatStoryModelCost(usage.estimatedCost));
    }
    if (usage.unreportedRequests > 0) parts.push(`${usage.unreportedRequests} 次响应未返回用量`);
  } else if (usage.unreportedRequests > 0) {
    parts.push(`${usage.unreportedRequests} 次模型响应未返回 Token 用量`);
  }
  if (usage.deduplicatedRequests > 0) parts.push(`合并进行中请求 ${usage.deduplicatedRequests} 次`);
  return parts.length ? `本轮累计 Token · ${parts.join(' · ')}` : undefined;
}

export function formatStoryTurnCacheStatus(usage?: StoryTurnUsage): string | undefined {
  if (!usage) return undefined;
  if (usage.finalAnswerFromCache) {
    return usage.reportedRequests === 0 && usage.unreportedRequests === 0 && usage.deduplicatedRequests === 0
      ? '回答来自本机缓存 · 本轮未发送模型请求'
      : '最终回答来自本机缓存';
  }
  if (usage.localCacheHits > 0) return `本轮有 ${usage.localCacheHits} 次模型响应复用了本机缓存`;
  if (usage.deduplicatedRequests > 0) return `本轮合并了 ${usage.deduplicatedRequests} 次进行中的模型请求`;
  return undefined;
}

export type StoryAgentDependencies = {
  archive?: import('./story-archive').ArchiveHost;
  readVersions: (access: StoryAccess) => Promise<ReadonlyArray<{ version: string }>>;
  readQuest: (id: number) => Promise<QuestDetail | null>;
  readQuestSummaries?: () => Promise<ReadonlyArray<QuestSummary>>;
  lookupTerm: (term: string) => Promise<{ zh: string; en: string } | null>;
  searchCandidates: (options: StorySearchOptions) => Promise<StorySearchPage>;
  requestModel: (body: { messages: Message[]; thinking: { type: 'disabled' }; [key: string]: unknown }, signal: AbortSignal) =>
    Promise<StoryModelResponse>;
  invalidateModelCache?: (key: string) => Promise<void>;
};

export type StoryAccess = { archiveAccess: boolean; accessThroughVersion: string };
export type StorySource = {
  archiveCategory?: import('../types/genshin').GameSettingReaderCategoryCode;
  id: string; questId: number | null; itemId: string; version: string; title: string;
  speaker: string; en: string; zh: string; dialogId: number | null; section?: 'dialogue' | 'task';
  /** Inclusive end of a dialogue excerpt. Older citations only identify the first line. */
  endItemId?: string;
  taskField?: { field: string; index?: number };
};
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Message = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export type StoryToolTrace = { name: string; status: 'ok' | 'error'; input: string; output: string };
export type StoryTurnStatus = 'pending' | 'complete' | 'failed';
export type StoryTurn = {
  id?: string;
  status?: StoryTurnStatus;
  createdAt?: number;
  updatedAt?: number;
  error?: string;
  failureKind?: StoryFailureKind;
  practice?: ReadingPracticeContext;
  scope?: StoryScope;
  anchor?: StoryAnchor | null;
  question: string; reply: string; scopeKey: string;
  language?: StoryLanguage;
  source?: StorySource | null; // History saved by the first Debug build.
  sources?: StorySource[];
  anchorItemId?: string;
  usage?: StoryTurnUsage;
  tools: StoryToolTrace[]; requests: Message[][]; provider: string; model: string;
};
export type StoryTurnDiagnostics = Pick<StoryTurn, 'tools' | 'requests' | 'provider' | 'model' | 'usage'>;

export function createPendingStoryTurn({ id, question, scope, anchor, model, createdAt, practice }: {
  id: string; question: string; scope: StoryScope; anchor: StoryAnchor | null; model: string; createdAt: number;
  practice?: ReadingPracticeContext;
}): StoryTurn {
  return {
    id, status: 'pending', createdAt, updatedAt: createdAt, question, reply: '',
    scope, anchor, scopeKey: storyScopeKey(scope, anchor, practice), anchorItemId: anchor?.itemId,
    ...(practice ? { practice } : {}),
    tools: [], requests: [], provider: 'DeepSeek', model,
  };
}

export function isStoryTurnComplete(turn: StoryTurn) {
  return turn.status === undefined || turn.status === 'complete'
    ? Boolean(turn.reply.trim()) : false;
}

export function createFailedStoryTurn({ id, question, scope, anchor, error, model, createdAt, diagnostics, practice }: {
  id: string; question: string; scope: StoryScope; anchor: StoryAnchor | null; error: string;
  model: string; createdAt: number; diagnostics?: Partial<StoryTurnDiagnostics>;
  practice?: ReadingPracticeContext;
}): StoryTurn {
  return {
    id, status: 'failed', createdAt, updatedAt: Date.now(), error, question, reply: '',
    scope, anchor, scopeKey: storyScopeKey(scope, anchor, practice), anchorItemId: anchor?.itemId,
    ...(practice ? { practice } : {}),
    tools: diagnostics?.tools ?? [], requests: diagnostics?.requests ?? [],
    provider: diagnostics?.provider ?? 'DeepSeek', model: diagnostics?.model ?? model, usage: diagnostics?.usage,
  };
}

export function storyTurnDiagnostics(error: unknown): Partial<StoryTurnDiagnostics> | undefined {
  if (!error || typeof error !== 'object' || !('storyDiagnostics' in error)) return undefined;
  const diagnostics = (error as { storyDiagnostics?: unknown }).storyDiagnostics;
  return diagnostics && typeof diagnostics === 'object' ? diagnostics as Partial<StoryTurnDiagnostics> : undefined;
}

export type StoryTurnInput = {
  model: string; provider?: string; question: string; scope: StoryScope; access: StoryAccess;
  anchor: StoryAnchor | null; previous: StoryTurn[]; preference?: string; memory?: StoryMemory; signal: AbortSignal; onStep?: (tool: string) => void;
  practice?: ReadingPracticeContext;
  onProgress?: (diagnostics: Pick<StoryTurnDiagnostics, 'tools' | 'requests'>) => void;
  turnId?: string; createdAt?: number;
};

export function storyScopeKey(scope: StoryScope, anchor: StoryAnchor | null, practice?: ReadingPracticeContext) {
  if (practice) return 'practice:' + practice.questId + ':' + practice.questionId;
  return scope.kind === 'version' ? 'version:' + scope.through : 'quest:' + (anchor?.questId ?? 'none');
}

export function checkActive(signal: AbortSignal) {
  if (signal.aborted) throw new Error('已停止本轮请求。');
}
