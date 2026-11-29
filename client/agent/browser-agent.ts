import { searchBrowserContent } from '../lib/browser-content-search.web';
import { lookupLocalGenshinTerm, readLocalQuestDetail, readLocalQuestVersions } from '../lib/quest-content-store.web';
import type { StoryAgentDependencies } from './story-agent';
import { readDeepSeekApiKey } from './browser-ai-credential.web';

const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';

export const browserStoryAgent: StoryAgentDependencies = {
  readVersions: async () => (await readLocalQuestVersions()).slice().sort((a, b) =>
    b.version.localeCompare(a.version, undefined, { numeric: true })),
  readQuest: readLocalQuestDetail,
  lookupTerm: lookupLocalGenshinTerm,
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
    const key = await readDeepSeekApiKey();
    if (!key) throw new Error('请先保存当前浏览器的 DeepSeek API Key。');

    const response = await fetch(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model: DEEPSEEK_MODEL, stream: false, max_tokens: 2048 }),
    }).catch(() => {
      if (signal.aborted) throw new Error('已停止本轮请求。');
      throw new Error('浏览器无法连接 DeepSeek。请检查网络；如果开发者工具显示 CORS 跨域错误，当前网页来源暂不受 DeepSeek 允许。');
    });
    if (response.status === 401 || response.status === 403) throw new Error('DeepSeek 拒绝访问，请检查 API Key 和模型权限。');
    if (response.status === 429) throw new Error('DeepSeek 请求受限，请检查额度或稍后重试。');
    if (!response.ok) throw new Error(`DeepSeek 返回 HTTP ${response.status}，请检查额度或服务状态。`);
    const data = await response.json().catch(() => { throw new Error('DeepSeek 返回的内容不是有效 JSON。'); });
    const message = data?.choices?.[0]?.message;
    if (!message || typeof message !== 'object') throw new Error('DeepSeek 没有返回有效的对话消息。');
    return message;
  },
};
