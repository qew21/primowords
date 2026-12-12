import { searchBrowserContent } from '../lib/browser-content-search.web';
import { lookupLocalGenshinTerm, readLocalQuestDetail, readLocalQuestSummaries, readLocalQuestVersions } from '../lib/quest-content-store.web';
import type { StoryAgentDependencies } from './story-agent';
import { readDialogueAiSettings, requestDialogueAi } from './browser-debug-dialogue-ai.web';
import { deleteStoryModelResponseCache } from './browser-story-model-cache.web';

export const browserStoryAgent: StoryAgentDependencies = {
  readVersions: async () => (await readLocalQuestVersions()).slice().sort((a, b) =>
    b.version.localeCompare(a.version, undefined, { numeric: true })),
  readQuest: readLocalQuestDetail,
  readQuestSummaries: readLocalQuestSummaries,
  lookupTerm: lookupLocalGenshinTerm,
  invalidateModelCache: deleteStoryModelResponseCache,
  async searchCandidates({ keyword, versions, offset, limit, recent }) {
    if (!keyword.trim() || !versions.length || offset < 0 || limit < 1 || offset + limit > 100) {
      throw new Error('浏览器剧情候选分页参数无效。');
    }
    const order = recent ? versions : versions.slice().reverse();
    // The browser preview bundle currently contains one snapshot. Keeping page
    // selection here handles additional bundled versions without reintroducing
    // per-keyword candidate pruning in the adapter.
    let totalHits = 0;
    const hits: Array<{ questId: number; version: string; titleMatch: boolean }> = [];
    for (const version of order) {
      const result = await searchBrowserContent('quests', { query: keyword, version, page: 1, pageSize: offset + limit });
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
