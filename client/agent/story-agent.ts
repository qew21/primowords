import { literalStoryKeywords, rankStoryCandidates, rankStoryPassages, selectStoryCandidates, storyKeywords } from './story-retrieval';
import { getQuestDialogId } from '../lib/quest-reader';
import type { QuestDetail } from '../types/genshin';

export type StoryAnchor = { questId: number; itemId: string; origin: 'listen' | 'read' | 'dialogue' };
export type StoryScope = { kind: 'attached' } | { kind: 'version'; through: string };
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

export type StoryAgentDependencies = {
  readVersions: (access: StoryAccess) => Promise<ReadonlyArray<{ version: string }>>;
  readQuest: (id: number) => Promise<QuestDetail | null>;
  lookupTerm: (term: string) => Promise<{ zh: string; en: string } | null>;
  searchCandidates: (options: StorySearchOptions) => Promise<StorySearchPage>;
  requestModel: (body: { messages: Message[]; thinking: { type: 'disabled' }; [key: string]: unknown }, signal: AbortSignal) =>
    Promise<{ content?: unknown; tool_calls?: unknown }>;
};

export type StoryAccess = { archiveAccess: boolean; accessThroughVersion: string };
export type StorySource = {
  id: string; questId: number; itemId: string; version: string; title: string;
  speaker: string; en: string; zh: string; dialogId: number | null; section?: 'dialogue' | 'task';
};
type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type Message = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export type StoryToolTrace = { name: string; status: 'ok' | 'error'; input: string; output: string };
export type StoryTurnStatus = 'pending' | 'complete' | 'failed';
export type StoryTurn = {
  id?: string;
  status?: StoryTurnStatus;
  createdAt?: number;
  updatedAt?: number;
  error?: string;
  scope?: StoryScope;
  anchor?: StoryAnchor | null;
  question: string; reply: string; scopeKey: string;
  source?: StorySource | null; // History saved by the first Debug build.
  sources?: StorySource[];
  anchorItemId?: string;
  tools: StoryToolTrace[]; requests: Message[][]; provider: string; model: string;
};
export type StoryTurnDiagnostics = Pick<StoryTurn, 'tools' | 'requests' | 'provider' | 'model'>;

export function createPendingStoryTurn({ id, question, scope, anchor, model, createdAt }: {
  id: string; question: string; scope: StoryScope; anchor: StoryAnchor | null; model: string; createdAt: number;
}): StoryTurn {
  return {
    id, status: 'pending', createdAt, updatedAt: createdAt, question, reply: '',
    scope, anchor, scopeKey: storyScopeKey(scope, anchor), anchorItemId: anchor?.itemId,
    tools: [], requests: [], provider: 'DeepSeek', model,
  };
}

export function isStoryTurnComplete(turn: StoryTurn) {
  return turn.status === undefined || turn.status === 'complete'
    ? Boolean(turn.reply.trim()) : false;
}

export function createFailedStoryTurn({ id, question, scope, anchor, error, model, createdAt, diagnostics }: {
  id: string; question: string; scope: StoryScope; anchor: StoryAnchor | null; error: string;
  model: string; createdAt: number; diagnostics?: Partial<StoryTurnDiagnostics>;
}): StoryTurn {
  return {
    id, status: 'failed', createdAt, updatedAt: Date.now(), error, question, reply: '',
    scope, anchor, scopeKey: storyScopeKey(scope, anchor), anchorItemId: anchor?.itemId,
    tools: diagnostics?.tools ?? [], requests: diagnostics?.requests ?? [],
    provider: diagnostics?.provider ?? 'DeepSeek', model: diagnostics?.model ?? model,
  };
}

export function storyTurnDiagnostics(error: unknown): Partial<StoryTurnDiagnostics> | undefined {
  if (!error || typeof error !== 'object' || !('storyDiagnostics' in error)) return undefined;
  const diagnostics = (error as { storyDiagnostics?: unknown }).storyDiagnostics;
  return diagnostics && typeof diagnostics === 'object' ? diagnostics as Partial<StoryTurnDiagnostics> : undefined;
}
type SearchPlan = { intent: 'story' | 'language' | 'general'; keywords: string[]; recent: boolean; usePrevious: boolean };
class StoryToolInputError extends Error {}

const PLAN_PROMPT = [
  '为原神剧情和英语助手规划本地关键词检索。只返回 JSON，不要回答用户问题。',
  '格式 {"intent":"story|language|general","keywords":["原文能搜到的短词"],"recent":false,"usePrevious":false}。',
  '原神人物、剧情、设定以及从游戏里找用例都用 story。language 适用于纯语言问题，general 适用于不需要游戏材料的聊天。',
  '把关键人名、称号、地名、任务名或原句放在最前。优先保留用户写的名字和词，可增加把握充分的正式中英别名。把“后来怎样了”“有没有提到”等问法去掉，不要把问题整句当搜索词。',
  '问近况、结局、后续时设 recent=true。明确在问不同人物或话题时 usePrevious=false，只有“他后来呢”“那句什么意思”等承接问法才设 true。',
  '如果词义有歧义，保留原词，避免把普通单词拟成原神角色或实体。关键词至多五个，每个至多 48 字。',
].join('\n');
const ANSWER_PROMPT = [
  '你是原神剧情伴学助手。回答原文、剧情、设定和实际用例时只能使用本轮提供的本地证据或工具返回的资料。',
  '先判断命中处是否真的回答了问题。出现角色名或同一个单词不等于有关；不要把普通用法和比喻编成游戏设定。如果用户可能指不同事物，可给原文里确认的用法，并问用户具体指哪一类。',
  '按任务版本区分先后，说明是直接发生、任务介绍、角色转述还是角色猜测。用任务和对白来支持回答；角色对死亡、报复等事件的推断不能写成已确认事实。',
  '用户询问历史、背景、起源或概述时，先检查证据是否覆盖具体时期、事件和相关人物；只有通用设定或同一名字的普通提及不足以回答。若覆盖不足，优先用任务中出现的专名、称号或地点补查，再给有限结论。',
  '若结果偏离问题，使用工具改查精确词、正式称号、任务名，或展开命中段落。不要重复搜索相同的词，也不要编造找不到的后续。',
  '最终只输出 JSON {"status":"answered|insufficient","reply":"回答","sourceIds":["本轮出处 ID"]}，按回答顺序给至多三个 ID。sourceIds 必须逐字复制本轮资料对象的 id 字段（例如 d3）；不要填 questId、itemId 或 dialogId。每个剧情结论都要有本轮出处。缺证据时说明能确认什么和哪里仍无资料。纯语言或闲聊可以不引用，但不得补写游戏事实。',
].join('\n');

const STORY_TOOLS = [
  { type: 'function', function: {
    name: 'search_dialogue', description: '在同一剧情范围内用最多三个新的原文关键词搜索任务名称、简介和对白段落。',
    parameters: { type: 'object', additionalProperties: false, required: ['queries'], properties: {
      queries: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', maxLength: 48 } },
    } },
  } },
  { type: 'function', function: {
    name: 'read_dialogue_context', description: '展开本轮出处 ID 附近的对白或阅读任务的简介与步骤。',
    parameters: { type: 'object', additionalProperties: false, required: ['sourceId'], properties: { sourceId: { type: 'string' } } },
  } },
];

function readJson(content: unknown, stage: string) {
  if (typeof content !== 'string') throw new Error(stage + '没有返回可读取的 JSON，请检查模型。');
  try {
    const value: unknown = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/giu, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* Display protocol errors in the conversation. */ }
  throw new Error(stage + '返回的格式不正确，请重试或更换模型。');
}

function parsePlan(content: unknown): SearchPlan {
  const value = readJson(content, '关键词分析');
  if (value.intent !== 'story' && value.intent !== 'language' && value.intent !== 'general') throw new Error('模型未返回有效的检索意图，请重试。');
  if (!Array.isArray(value.keywords) || value.keywords.length > 5 || value.keywords.some(word => typeof word !== 'string')
    || typeof value.recent !== 'boolean' || typeof value.usePrevious !== 'boolean') throw new Error('模型未返回有效的检索计划，请重试。');
  return { intent: value.intent, keywords: storyKeywords(value.keywords), recent: value.recent, usePrevious: value.usePrevious };
}

function readToolCalls(value: unknown): ToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 2 || value.some(call => !call || call.type !== 'function'
    || typeof call.id !== 'string' || !call.id || typeof call.function?.name !== 'string'
    || typeof call.function?.arguments !== 'string' || call.function.arguments.length > 1000)
    || new Set(value.map(call => call.id)).size !== value.length) {
    throw new Error('模型返回了无效的工具调用，请重试或更换模型。');
  }
  return value;
}

class StoryCitationError extends Error {
  constructor(readonly received: unknown[]) {
    super('模型返回了无法核实的出处编号，请展开“校验引用”诊断并重试。');
  }
}

function resolveCitation(value: unknown, sources: ReadonlyMap<string, StorySource>) {
  const resolveText = (text: string) => {
    const normalized = text.trim().replace(/^`(.+)`$/u, '$1');
    const exact = sources.get(normalized);
    if (exact) return exact;
    const aliases = new Map<string, StorySource>();
    for (const source of sources.values()) {
      if (source.itemId === normalized || `${source.questId}:${source.itemId}` === normalized
        || (source.dialogId !== null && String(source.dialogId) === normalized)) aliases.set(source.id, source);
    }
    return aliases.size === 1 ? aliases.values().next().value ?? null : null;
  };

  if (typeof value === 'string') return resolveText(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return resolveText(String(value));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const identifier = value as Record<string, unknown>;
  if (typeof identifier.id === 'string' || typeof identifier.id === 'number') return resolveCitation(identifier.id, sources);
  if (Number.isSafeInteger(identifier.questId) && typeof identifier.itemId === 'string') {
    const matches = [...sources.values()].filter(source => source.questId === identifier.questId && source.itemId === identifier.itemId);
    return matches.length === 1 ? matches[0] : null;
  }
  if (typeof identifier.dialogId === 'string' || (typeof identifier.dialogId === 'number' && Number.isSafeInteger(identifier.dialogId))) {
    const dialogId = String(identifier.dialogId);
    const matches = [...sources.values()].filter(source => source.dialogId !== null && String(source.dialogId) === dialogId
      && (identifier.questId === undefined || source.questId === identifier.questId));
    return matches.length === 1 ? matches[0] : null;
  }
  return null;
}

function checkedReply(content: unknown, sources: ReadonlyMap<string, StorySource>, plot: boolean, range: string) {
  const value = readJson(content, '剧情回答');
  if ((value.status !== 'answered' && value.status !== 'insufficient') || typeof value.reply !== 'string'
    || !value.reply.trim() || value.reply.length > 4000 || !Array.isArray(value.sourceIds) || value.sourceIds.length > 3) {
    throw new Error('模型没有返回可显示的回答，请重试。');
  }
  const citations = new Map<string, StorySource>();
  const unresolved: unknown[] = [];
  for (const id of value.sourceIds) {
    const source = resolveCitation(id, sources);
    if (!source) unresolved.push(id);
    else citations.set(source.id, source);
  }
  if (unresolved.length) throw new StoryCitationError(unresolved);
  const verifiedCitations = [...citations.values()];
  if (plot && !verifiedCitations.length) {
    return { reply: sources.size
      ? '我找到了可能相关的片段，但还没有能确认答案的出处。可以补一个任务名、称号或记得的台词，我再查。'
      : '在「' + range + '」中没有找到能回答这个问题的剧情资料。可以补一个角色称号、任务名或原文关键词。', sources: [] };
  }
  return { reply: value.reply.trim(), sources: verifiedCitations };
}

export function storyScopeKey(scope: StoryScope, anchor: StoryAnchor | null) {
  return scope.kind === 'version' ? 'version:' + scope.through : 'quest:' + (anchor?.questId ?? 'none');
}

function checkActive(signal: AbortSignal) {
  if (signal.aborted) throw new Error('已停止本轮请求。');
}

const clip = (value?: string) => (value ?? '').replace(/<[^>]*>/gu, '').trim().slice(0, 500);
const STORY_SEARCH_PAGE_SIZE = 32;
const STORY_SEARCH_MAX_PAGES = 3;
const STORY_DETAIL_CANDIDATE_LIMIT = 48;

export async function runStoryTurn({ model, question, scope, access, anchor, previous, preference, signal, onStep, turnId, createdAt }: {
  model: string; question: string; scope: StoryScope; access: StoryAccess;
  anchor: StoryAnchor | null; previous: StoryTurn[]; preference?: string; signal: AbortSignal; onStep?: (tool: string) => void;
  turnId?: string; createdAt?: number;
}, dependencies: StoryAgentDependencies): Promise<StoryTurn> {
  question = question.trim();
  if (!question || question.length > MAX_DIALOGUE_AI_QUESTION) throw new Error('请输入 1 至 1000 字的问题。');
  checkActive(signal);
  const versions = (await dependencies.readVersions(access)).map(entry => entry.version);
  const limit = scope.kind === 'version' ? versions.indexOf(scope.through) : 0;
  if (!versions.length || limit < 0) throw new Error('已选剧情范围不可用，请重新确认版本。');
  if (scope.kind === 'attached' && !anchor) throw new Error('请先选择最近听读的对白或确认一个剧情版本。');
  const allowed = versions.slice(limit);
  const range = scope.kind === 'version' ? '截至 ' + scope.through : '所选任务';
  const scopeKey = storyScopeKey(scope, anchor);
  const provider = 'DeepSeek';
  const loaded = new Map<number, QuestDetail>();
  const sources = new Map<string, StorySource>();
  const sourceKeys = new Map<string, StorySource>();
  const tools: StoryToolTrace[] = [];
  const requests: Message[][] = [];

  try {

  function inScope(quest: QuestDetail) {
    return allowed.includes(quest.version) && (scope.kind === 'version' || quest.id === anchor?.questId);
  }

  async function loadQuest(id: number) {
    checkActive(signal);
    const quest = loaded.get(id) ?? await dependencies.readQuest(id);
    if (!quest) throw new Error('找不到本地任务正文，请检查任务内容。');
    if (!inScope(quest)) throw new Error('该任务超出本轮剧情范围，请重新选择引用。');
    loaded.set(id, quest);
    return quest;
  }

  function register(quest: QuestDetail, line?: QuestDetail['dialogue'][number]) {
    const itemId = line ? String(line.id) : '';
    const key = quest.id + ':' + itemId;
    const existing = sourceKeys.get(key);
    if (existing) return existing;
    const source: StorySource = {
      id: 'd' + (sources.size + 1), questId: quest.id, itemId, version: quest.version, title: quest.title.zh || quest.title.en,
      section: line ? 'dialogue' : 'task', speaker: line ? (line.role.zh || line.role.en || line.fallbackRole) : '',
      en: clip(line ? line.text.en : (quest.description.en || quest.title.en)),
      zh: clip(line ? line.text.zh : (quest.description.zh || quest.title.zh)),
      dialogId: line ? getQuestDialogId(line) : null,
    };
    sources.set(source.id, source);
    sourceKeys.set(key, source);
    return source;
  }

  function passage(quest: QuestDetail, index: number | null, radius = 2) {
    const series = quest.seriesTitle?.zh || quest.seriesTitle?.en;
    if (index === null) {
      return { series, matched: register(quest).id, task: register(quest), steps: quest.steps.slice(0, 6).map(step => clip(step.text.zh || step.text.en)) };
    }
    const selected = quest.dialogue[index];
    if (!selected) throw new Error('本机任务已更新，找不到所选对白，请重新选择。');
    return {
      series, matched: register(quest, selected).id,
      lines: quest.dialogue.slice(Math.max(0, index - radius), index + radius + 1)
        .filter(line => line.talkId === selected.talkId)
        .map(line => register(quest, line)),
    };
  }

  function makeTurn(reply: string, citations: StorySource[] = []): StoryTurn {
    const timestamp = Date.now();
    return {
      ...(turnId ? { id: turnId } : {}), status: 'complete', createdAt: createdAt ?? timestamp, updatedAt: timestamp,
      question, reply, sources: citations, scope, anchor, scopeKey, anchorItemId: anchor?.itemId,
      tools, requests, provider, model,
    };
  }

  async function ask(messages: Message[], extra: object = {}) {
    checkActive(signal);
    requests.push(messages.slice());
    let output;
    try {
      output = await dependencies.requestModel({ messages, ...extra, thinking: { type: 'disabled' } }, signal);
    } catch (error) {
      tools.push({ name: 'request_model', status: 'error', input: JSON.stringify({ messageCount: messages.length }),
        output: JSON.stringify({ error: error instanceof Error ? error.message : '模型请求失败。' }) });
      throw error;
    }
    checkActive(signal);
    return output;
  }

  const current = anchor ? await loadQuest(anchor.questId) : null;
  const history = previous.filter(turn => isStoryTurnComplete(turn)
    && turn.scopeKey === scopeKey && turn.anchorItemId === anchor?.itemId).slice(-4);
  const previousTopics = history.map(turn => ({ question: turn.question,
    taskTitles: (turn.sources ?? []).map(source => source.title),
    speakers: (turn.sources ?? []).map(source => source.speaker).filter(Boolean),
  }));
  onStep?.('plan_search');
  const proposed = await ask([
    { role: 'system', content: PLAN_PROMPT },
    { role: 'user', content: JSON.stringify({ question, range, currentTask: current?.title, previousTopics }) },
  ]);
  const literal = literalStoryKeywords(question);
  const plan = parsePlan(proposed.content);
  const seeds = storyKeywords([...literal.terms, ...plan.keywords]);
  const recent = plan.recent || literal.recent;
  const plot = plan.intent === 'story' || literal.recent;
  const aliases = await Promise.all(seeds.slice(0, 5).map((term) => dependencies.lookupTerm(term)));
  checkActive(signal);
  const terms = storyKeywords([...seeds, ...aliases.flatMap(term => term ? [term.zh, term.en] : [])]);
  const planTrace = { intent: plan.intent, keywords: terms, recent, usePrevious: plan.usePrevious,
    aliases: [...new Set(aliases.flatMap(term => term ? [term.zh + ' / ' + term.en] : []))] };
  tools.push({ name: 'plan_search', status: 'ok', input: JSON.stringify({ question }), output: JSON.stringify(planTrace) });

  const historySources = plan.usePrevious
    ? history.slice(-2).flatMap(turn => turn.sources ?? []).filter(source =>
      allowed.includes(source.version) && (scope.kind === 'version' || source.questId === anchor?.questId)).slice(-2)
    : [];
  const priorPassages = [];
  for (const source of historySources) {
    const quest = await loadQuest(source.questId);
    const index = quest.dialogue.findIndex(line => String(line.id) === source.itemId);
    if (source.section !== 'task' && index < 0) throw new Error('上一轮引用的本地对白已更新，请重新提问。');
    priorPassages.push(passage(quest, source.section === 'task' ? null : index));
  }
  const attached = anchor && current ? passage(current, current.dialogue.findIndex(line => String(line.id) === anchor.itemId)) : null;
  const searched = new Set<string>();

  async function search(keywords: string[], count: number) {
    const pending = storyKeywords(keywords).filter(term => !searched.has(term));
    if (!pending.length) return { status: 'already_searched', keywords, passages: [] };
    checkActive(signal);
    let rankedCandidates: ReturnType<typeof rankStoryCandidates>;
    let queryDiagnostics: Array<{ keyword: string; totalHits: number; returned: number; truncated: boolean }>;
    const pages: Array<{ keyword: string; page: Awaited<ReturnType<StoryAgentDependencies['searchCandidates']>>; offset: number }> = [];
    try {
      if (scope.kind === 'attached') {
        rankedCandidates = [{ questId: anchor!.questId, version: current!.version, matchedKeywords: pending, titleMatches: 0, score: 0 }];
        queryDiagnostics = pending.map(keyword => ({ keyword, totalHits: 1, returned: 1, truncated: false }));
      } else {
        const pageState = new Map<string, { totalHits: number; returned: number }>();
        for (let pageIndex = 0; pageIndex < STORY_SEARCH_MAX_PAGES; pageIndex += 1) {
          const offset = pageIndex * STORY_SEARCH_PAGE_SIZE;
          const active = pending.filter(keyword => {
            const state = pageState.get(keyword);
            return pageIndex === 0 || Boolean(state && state.returned >= offset && state.totalHits > offset);
          });
          if (!active.length) break;
          const batch = await Promise.all(active.map(async keyword => {
            const page = await dependencies.searchCandidates({ keyword, versions: allowed, offset, limit: STORY_SEARCH_PAGE_SIZE, recent });
            if (!page || !Array.isArray(page.hits) || !Number.isSafeInteger(page.totalHits) || page.totalHits < 0
              || page.hits.length > STORY_SEARCH_PAGE_SIZE || page.hits.some(hit => !Number.isSafeInteger(hit.questId)
                || typeof hit.version !== 'string' || typeof hit.titleMatch !== 'boolean')) {
              throw new Error('本地剧情检索返回了无效的候选页。');
            }
            if (page.hits.some(hit => !allowed.includes(hit.version))) throw new Error('本地剧情检索返回了范围外的候选任务。');
            return { keyword, page, offset };
          }));
          pages.push(...batch);
          for (const { keyword, page, offset: pageOffset } of batch) {
            const state = pageState.get(keyword) ?? { totalHits: page.totalHits, returned: 0 };
            if (state.totalHits !== page.totalHits) throw new Error(`本地剧情检索总数在分页期间发生变化（${keyword}）。`);
            if (page.hits.length && pageOffset > state.returned) throw new Error(`本地剧情检索分页缺失（${keyword}）。`);
            state.returned = Math.max(state.returned, pageOffset + page.hits.length);
            pageState.set(keyword, state);
          }
        }
        rankedCandidates = rankStoryCandidates(pages, allowed, recent);
        queryDiagnostics = pending.map(keyword => {
          const state = pageState.get(keyword) ?? { totalHits: 0, returned: 0 };
          return { keyword, totalHits: state.totalHits, returned: state.returned, truncated: state.returned < state.totalHits };
        });
      }
    } catch (error) {
      tools.push({ name: 'search_dialogue', status: 'error', input: JSON.stringify({ keywords: pending, range, recent }),
        output: JSON.stringify({ error: error instanceof Error ? error.message : '本地剧情检索失败。' }) });
      throw error;
    }
    checkActive(signal);
    for (const term of pending) searched.add(term);
    const selection = selectStoryCandidates(pages, rankedCandidates, STORY_DETAIL_CANDIDATE_LIMIT);
    const selected = selection.candidates;
    const quests = await Promise.all(selected.map(candidate => loadQuest(candidate.questId)));
    const rows = quests.map(quest => ({ quest, keywords: pending }));
    const rankedPassages = rankStoryPassages(rows, pending, allowed, recent);
    const passages = rankedPassages.slice(0, count).map(match => ({
      field: match.field, keywords: match.keywords, ...passage(match.quest, match.line),
    }));
    const recall = {
      totalCandidates: rankedCandidates.length,
      loadedTasks: quests.length,
      rankedPassages: rankedPassages.length,
      selectedTasks: selected.slice(0, 8).map(candidate => ({
        questId: candidate.questId, version: candidate.version, matchedKeywords: candidate.matchedKeywords,
      })),
      candidateSelection: {
        detailLimit: STORY_DETAIL_CANDIDATE_LIMIT,
        reservedLanes: selection.reservedLanes,
        selectedQuestIds: selected.map(candidate => candidate.questId),
      },
      queries: queryDiagnostics,
      truncated: queryDiagnostics.some(query => query.truncated),
    };
    return { status: passages.length ? 'matches' : 'no_matches', keywords: pending, recall, passages };
  }

  let initial = null;
  if (terms.length) {
    onStep?.('search_dialogue');
    initial = await search(terms, 6);
    tools.push({ name: 'search_dialogue', status: 'ok', input: JSON.stringify({ keywords: terms, range, recent }), output: JSON.stringify(initial) });
  } else if (plot && !attached && !priorPassages.length) {
    return makeTurn('你想问哪位角色或哪段任务？给我名字、任务名或记得的台词，我可以在你选定的剧情范围内查。');
  }

  const messages: Message[] = [
    { role: 'system', content: ANSWER_PROMPT },
    { role: 'user', content: JSON.stringify({ question, range, plan: planTrace, attached, priorPassages, initial,
      previousQuestions: plan.usePrevious ? previousTopics.map(topic => topic.question) : undefined, preference: preference || undefined }) },
  ];

  for (let step = 0; step <= 2; step += 1) {
    const available = step < 2 && (plot || terms.length > 0 || !!attached);
    onStep?.('compose');
    const output = await ask(messages, available ? { tools: STORY_TOOLS, tool_choice: 'auto' } : {});
    const calls = readToolCalls(output.tool_calls);
    if (!calls.length) {
      const answer = checkedReply(output.content, sources, plot, range);
      return makeTurn(answer.reply, answer.sources);
    }
    if (!available) throw new Error('本轮检索次数已用完，请缩小问题范围后重试。');
    messages.push({ role: 'assistant', content: typeof output.content === 'string' ? output.content : null, tool_calls: calls });
    for (const call of calls) {
      checkActive(signal);
      const { name, arguments: input } = call.function;
      onStep?.(name);
      let trace: StoryToolTrace;
      try {
        let args;
        try { args = readJson(input, '工具参数'); }
        catch { throw new StoryToolInputError('工具参数需要是有效的 JSON。'); }
        let result;
        if (name === 'read_dialogue_context') {
          const source = typeof args.sourceId === 'string' && sources.get(args.sourceId);
          if (!source) throw new StoryToolInputError('请选择本轮已返回的出处 ID。');
          const quest = await loadQuest(source.questId);
          result = passage(quest, source.section === 'task' ? null : quest.dialogue.findIndex(line => String(line.id) === source.itemId), 5);
        } else if (name === 'search_dialogue' && Array.isArray(args.queries) && args.queries.length && args.queries.length <= 3
          && args.queries.every(query => typeof query === 'string' && query.length <= 48)) {
          result = await search(args.queries, 3);
        } else throw new StoryToolInputError('使用可用工具，并提供一至三个简短检索词或有效出处 ID。');
        trace = { name, status: 'ok', input, output: JSON.stringify(result) };
      } catch (error) {
        if (!(error instanceof StoryToolInputError)) throw error;
        trace = { name, status: 'error', input, output: JSON.stringify({ error: error.message }) };
      }
      tools.push(trace);
      messages.push({ role: 'tool', content: trace.output, tool_call_id: call.id });
    }
  }
  throw new Error('本轮对话未完成，请重试。');
  } catch (error) {
    if (error && typeof error === 'object') {
      if (error instanceof StoryCitationError) {
        tools.push({ name: 'validate_citations', status: 'error',
          input: JSON.stringify({ received: error.received, available: [...sources.values()].map(({ id, questId, itemId, dialogId }) => ({ id, questId, itemId, dialogId })) }),
          output: JSON.stringify({ error: error.message }) });
      }
      Object.assign(error, { storyDiagnostics: { tools: [...tools], requests: [...requests], provider, model } });
    }
    throw error;
  }
}
