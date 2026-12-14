import type { QuestDetail } from '../types/genshin';
import type { StoryEvidence } from './story-evidence';
import { groupLabel, relatedGroupLabel, type StoryFocus } from './story-focus';
import type { StorySession } from './story-model';
import { rankStoryCandidates, rankStoryPassages, selectStoryCandidates, storyKeywords } from './story-retrieval';
import { checkActive, type StoryAgentDependencies, type StorySearchPage } from './story-turn';

const STORY_SEARCH_PAGE_SIZE = 32;
const STORY_SEARCH_MAX_PAGES = 3;
const STORY_DETAIL_CANDIDATE_LIMIT = 48;
const HISTORICAL_FOLLOWING_LINES = 8;

export type OpenStoryScope = Awaited<ReturnType<typeof openStoryScope>>;

export async function openStoryScope({ input, dependencies, english }: StorySession) {
  const { scope, anchor, access, signal } = input;
  const range = scope.kind === 'version' ? (english ? 'Through ' : '截至 ') + scope.through
    : english ? 'Attached quest' : '所选任务';
  const versions = (await dependencies.readVersions(access)).map(entry => entry.version);
  const limit = scope.kind === 'version' ? versions.indexOf(scope.through) : 0;
  if (!versions.length || limit < 0) throw new Error('已选剧情范围不可用，请重新确认版本。');
  if (scope.kind === 'attached' && !anchor) throw new Error('请先选择最近听读的对白或确认一个剧情版本。');
  const allowed = versions.slice(limit);
  const loaded = new Map<number, QuestDetail>();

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

  const current = anchor ? await loadQuest(anchor.questId) : null;
  return { allowed, current, loadQuest, range };
}

async function readCandidatePages(pending: string[], allowed: string[], recent: boolean, dependencies: StoryAgentDependencies,
  groups: Map<string, string>) {
  const pages: Array<{ keyword: string; group?: string; page: StorySearchPage; offset: number }> = [];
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
      if (page.hits.length !== Math.min(STORY_SEARCH_PAGE_SIZE, Math.max(0, page.totalHits - offset))) {
        throw new Error(`本地剧情检索分页数量不一致（${keyword}，offset=${offset}，total=${page.totalHits}，returned=${page.hits.length}），请检查本地内容索引。`);
      }
      return { keyword, page, offset, group: groups.get(keyword) };
    }));
    pages.push(...batch);
    for (const { keyword, page, offset: pageOffset } of batch) {
      const state = pageState.get(keyword) ?? { totalHits: page.totalHits, returned: 0 };
      if (state.totalHits !== page.totalHits) throw new Error(`本地剧情检索总数在分页期间发生变化（${keyword}）。`);
      const seen = new Set(pages.filter(previous => previous.keyword === keyword && previous.offset < pageOffset)
        .flatMap(previous => previous.page.hits.map(hit => hit.questId)));
      for (const hit of page.hits) {
        if (seen.has(hit.questId)) throw new Error(`本地剧情检索分页返回重复任务（${keyword}，任务 #${hit.questId}），请检查本地内容索引。`);
        seen.add(hit.questId);
      }
      if (page.hits.length && pageOffset > state.returned) throw new Error(`本地剧情检索分页缺失（${keyword}）。`);
      state.returned = Math.max(state.returned, pageOffset + page.hits.length);
      pageState.set(keyword, state);
    }
  }
  const rankedCandidates = rankStoryCandidates(pages, allowed, recent);
  const queryDiagnostics = pending.map(keyword => {
    const state = pageState.get(keyword) ?? { totalHits: 0, returned: 0 };
    return { keyword, totalHits: state.totalHits, returned: state.returned, truncated: state.returned < state.totalHits };
  });
  return { pages, rankedCandidates, queryDiagnostics };
}

export function createStorySearch(session: StorySession, local: OpenStoryScope, evidence: StoryEvidence,
  { recent, historicalExpansionRequired, focus, aliasGroups = [] }: {
    recent: boolean; historicalExpansionRequired: boolean; focus?: StoryFocus; aliasGroups?: string[][];
  }) {
  const { input: { scope, anchor, signal }, dependencies, recordTool } = session;
  const { allowed, current, loadQuest, range } = local;
  const { passage } = evidence;
  const searched = new Set<string>();
  const groups = new Map(aliasGroups.flatMap(aliases => aliases.map(term => [term, aliases[0]] as const)));

  async function search(keywords: string[], count: number, expandLeadingHistory = false) {
    const pending = storyKeywords(keywords).filter(term => !searched.has(term));
    if (!pending.length) return { status: 'already_searched', keywords, passages: [] };
    checkActive(signal);
    let candidates;
    const inspected = new Set<number>();
    try {
      if (scope.kind === 'attached') {
        candidates = {
          pages: [],
          rankedCandidates: [{ questId: anchor!.questId, version: current!.version, matchedKeywords: pending, titleMatches: 0, score: 0 }],
          queryDiagnostics: pending.map(keyword => ({ keyword, totalHits: 1, returned: 1, truncated: false })),
        };
      } else {
        candidates = await readCandidatePages(pending, allowed, recent, dependencies, groups);
        const labels = candidates.queryDiagnostics.filter(row => groupLabel(row.keyword));
        if (focus === 'members' && !searched.size && labels.length && labels.every(row => !row.totalHits)) {
          const sample = candidates.rankedCandidates.slice(0, 12);
          sample.forEach(row => inspected.add(row.questId));
          const related = relatedGroupLabel(pending, await Promise.all(sample.map(row => loadQuest(row.questId))));
          if (related && !pending.includes(related)) {
            checkActive(signal);
            const extra = await readCandidatePages([related], allowed, recent, dependencies, groups);
            candidates.pages.push(...extra.pages);
            candidates.queryDiagnostics.push(...extra.queryDiagnostics);
            candidates.rankedCandidates = rankStoryCandidates(candidates.pages, allowed, recent);
            pending.unshift(related);
          }
        }
      }
    } catch (error) {
      recordTool({ name: 'search_dialogue', status: 'error', input: JSON.stringify({ keywords: pending, range, recent }),
        output: JSON.stringify({ error: error instanceof Error ? error.message : '本地剧情检索失败。' }) });
      throw error;
    }
    checkActive(signal);
    for (const term of pending) searched.add(term);
    const { pages, rankedCandidates, queryDiagnostics } = candidates;
    // If the group itself has enough hits, an owner/region name should not
    // trigger dozens more detail loads. Keep those names for in-task matching.
    const targeted = focus === 'members' ? pages.filter(page => groupLabel(page.keyword)) : [];
    const direct = new Set(targeted.flatMap(page => page.page.hits.map(hit => hit.questId)));
    const selection = direct.size >= count
      ? selectStoryCandidates(targeted, rankedCandidates.filter(row => direct.has(row.questId)), STORY_DETAIL_CANDIDATE_LIMIT)
      : selectStoryCandidates(pages, rankedCandidates, STORY_DETAIL_CANDIDATE_LIMIT);
    const selected = selection.candidates.filter(({ questId }) => {
      if (inspected.size === STORY_DETAIL_CANDIDATE_LIMIT && !inspected.has(questId)) return false;
      inspected.add(questId);
      return true;
    });
    const quests = await Promise.all(selected.map(candidate => loadQuest(candidate.questId)));
    const rows = quests.map(quest => ({ quest, keywords: pending }));
    const totals = new Map(queryDiagnostics.map(query => [query.keyword, query.totalHits]));
    const rankedPassages = rankStoryPassages(rows, pending, allowed, recent, { focus, groups, totals });
    const shortlist = rankedPassages.slice(0, count);
    // Let the leading dialogue establish who was involved without widening every history hit.
    const leadingDialogue = expandLeadingHistory ? shortlist.find(match => match.line !== null) : undefined;
    const radius = historicalExpansionRequired || focus === 'cause' ? 3 : 2;
    const passages = shortlist.map(match => ({
      field: match.field, keywords: match.keywords,
      ...passage(match.quest, match.line, radius, match.taskField, pending, false,
        match === leadingDialogue ? HISTORICAL_FOLLOWING_LINES : radius, match.indexes),
    }));
    const recall = {
      totalCandidates: rankedCandidates.length,
      loadedTasks: inspected.size,
      rankedPassages: rankedPassages.length,
      selectedTasks: selected.slice(0, 8).map(candidate => ({
        questId: candidate.questId, version: candidate.version, matchedKeywords: candidate.matchedKeywords,
      })),
      candidateSelection: {
        detailLimit: STORY_DETAIL_CANDIDATE_LIMIT,
        ...(inspected.size > selected.length ? { inspectedQuestIds: [...inspected] } : {}),
        reservedLanes: selection.reservedLanes,
        selectedQuestIds: selected.map(candidate => candidate.questId),
      },
      queries: queryDiagnostics,
      truncated: queryDiagnostics.some(query => query.truncated),
    };
    return { status: passages.length ? 'matches' : 'no_matches', keywords: pending, recall, passages };
  }

  return { search, searched };
}
