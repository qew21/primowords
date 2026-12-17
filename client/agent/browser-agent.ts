import { archiveHost } from './archive-host';
import { searchBrowserContent } from '../lib/browser-content-search.web';
import { lookupLocalGenshinTerm, readLocalQuestDetail, readLocalQuestSummaries, readLocalQuestVersions } from '../lib/quest-content-store.web';
import type { StoryAgentDependencies } from './story-agent';
import { readDialogueAiSettings, requestDialogueAi } from './browser-debug-dialogue-ai.web';
import { deleteStoryModelResponseCache } from './browser-story-model-cache.web';

let reportedLegacySearch = false;

export const browserStoryAgent: StoryAgentDependencies = {
  archive: archiveHost,
  readVersions: async () => (await readLocalQuestVersions()).slice().sort((a, b) =>
    b.version.localeCompare(a.version, undefined, { numeric: true })),
  readQuest: readLocalQuestDetail,
  readQuestSummaries: readLocalQuestSummaries,
  lookupTerm: lookupLocalGenshinTerm,
  invalidateModelCache: deleteStoryModelResponseCache,
  async searchCandidates({ keyword, versions, offset, limit, recent }) {
    if (!keyword.trim() || !versions.length || versions.some(v => !v || v === 'all')
      || new Set(versions).size !== versions.length || !Number.isSafeInteger(offset) || offset < 0
      || !Number.isSafeInteger(limit) || limit < 1 || offset + limit > 100) {
      throw new Error('浏览器剧情候选分页参数无效。');
    }
    const order = recent ? versions : versions.slice().reverse();
    // Existing versioned Workers ignore storyCandidates. Give them a valid
    // first-version request, never an unrestricted query outside the scope.
    const pageSize = offset + limit;
    const first = await searchBrowserContent('quests', {
      query: keyword, version: order[0], page: 1, pageSize,
      storyCandidates: { versions: order, offset, limit },
    });
    if ('storyCandidates' in first) {
      const page = first.storyCandidates;
      if (!Array.isArray(page?.hits) || page.hits.some(hit => !order.includes(hit.version))) {
        throw new Error('浏览器剧情检索返回了无效或超出范围的候选任务。');
      }
      return page;
    }
    if (!reportedLegacySearch) {
      console.info('当前内容包使用旧版任务搜索，按剧情版本分别检索。');
      reportedLegacySearch = true;
    }
    let totalHits = 0;
    const hits: Array<{ questId: number; version: string; titleMatch: boolean }> = [];
    for (const version of order) {
      const result = version === order[0] ? first : await searchBrowserContent('quests', { query: keyword, version, page: 1, pageSize });
      if (!Number.isSafeInteger(result.pagination?.total) || result.pagination.total < 0 || !Array.isArray(result.quests)
        || result.quests.length !== Math.min(pageSize, result.pagination.total)) {
        throw new Error('旧版任务搜索结果分页无效，请检查内容包。');
      }
      totalHits += result.pagination.total;
      for (const quest of result.quests) {
        if (quest.version !== version) throw new Error('浏览器搜索返回了范围外的任务。');
        hits.push({ questId: quest.id, version: quest.version, titleMatch: quest.searchMatch?.field === 'title' });
      }
    }
    return { hits: hits.slice(offset, offset + limit), totalHits };
  },
  async requestModel(body, signal) {
    const settings = await readDialogueAiSettings();
    if (!settings) throw new Error('请先在「我的 → AI」中开启并配置 AI。');
    return requestDialogueAi(settings, body, signal);
  },
};
