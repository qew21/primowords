import { loadQuestDataset, readQuestDetail } from './quest-data.js';
import { normalizeSearch, searchQuestCatalog } from './quest-search.js';
import { searchGameSettings } from './game-settings-search.js';
import { searchGameVoices } from './game-voice-search.js';

export async function searchAllGameContent(request, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('搜索请求格式无效，请刷新页面后重试。');
  }
  if (typeof payload.query !== 'string' || Array.from(payload.query).length > 100) {
    throw new Error('搜索词最多支持 100 个字符。');
  }
  if (!normalizeSearch(payload.query)) throw new Error('需要输入有效的中文或英文搜索词。');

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
    searchGameSettings(request, { query: payload.query, page, pageSize }),
    searchGameVoices(request, { query: payload.query, page, pageSize }),
  ]);
  const quests = await searchQuestCatalog({
    request,
    payload: questPayload,
    ...dataset,
    loadDetail: readQuestDetail,
  });
  return { quests, settings, voices };
}
