import { loadQuestDataset, readQuestDetail } from './quest-data.js';
import { QUEST_TYPES, normalizeSearch, searchQuestCatalog } from './quest-search.js';
import { SETTING_CATEGORIES, searchGameSettings } from './game-settings-search.js';
import { VOICE_KINDS, searchGameVoices } from './game-voice-search.js';

const filterKeys = new Set([
  ...[...QUEST_TYPES].map((type) => `quest:${type}`),
  ...[...SETTING_CATEGORIES].map((category) => `setting:${category}`),
  ...[...VOICE_KINDS].map((kind) => `voice:${kind}`),
]);

function combinedFilters(payload) {
  // Preserve the response and ordering for callers using the original request shape.
  if (payload.filters === undefined && payload.audioOnly === undefined) return undefined;
  const { filters = [], audioOnly = false } = payload;
  if (!Array.isArray(filters) || filters.length > filterKeys.size
    || filters.some((key) => !filterKeys.has(key)) || typeof audioOnly !== 'boolean') {
    throw new Error('搜索结果筛选参数无效，请刷新页面后重试。');
  }
  const selected = new Set(filters);
  return {
    audioOnly,
    facetCounts: {},
    includes: (source, value) => !selected.size || selected.has(`${source}:${value}`),
  };
}

export async function searchAllGameContent(request, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('搜索请求格式无效，请刷新页面后重试。');
  }
  if (typeof payload.query !== 'string' || Array.from(payload.query).length > 100) {
    throw new Error('搜索词最多支持 100 个字符。');
  }
  if (!normalizeSearch(payload.query)) throw new Error('需要输入有效的中文或英文搜索词。');

  const filters = combinedFilters(payload);
  const page = Number.isSafeInteger(payload.page) ? Math.max(1, Math.min(10_000, payload.page)) : 1;
  const pageSize = Number.isSafeInteger(payload.pageSize) ? Math.max(1, Math.min(100, payload.pageSize)) : 15;
  const questPayload = {
    query: payload.query,
    version: 'all',
    page,
    pageSize,
    taskType: 'all',
    seriesKeys: [],
  };

  // One worker invocation performs all three scans and returns one combined
  // response. Each source remains backed by its own generated local index.
  const [dataset, settings, voices] = await Promise.all([
    loadQuestDataset(request),
    searchGameSettings(request, { query: payload.query, page, pageSize }, filters),
    searchGameVoices(request, { query: payload.query, page, pageSize }, filters),
  ]);
  const quests = await searchQuestCatalog({
    request,
    payload: questPayload,
    ...dataset,
    loadDetail: readQuestDetail,
    combined: filters,
  });
  return { quests, settings, voices, ...(filters ? { facetCounts: filters.facetCounts } : {}) };
}
