import { searchAllGameContent } from './game-content-search.js';
import { searchGameSettings } from './game-settings-search.js';
import { searchGameVoices } from './game-voice-search.js';
import { loadQuestDataset, readQuestDetail } from './quest-data.js';
import { searchQuestCatalog } from './quest-search.js';

const search = {
  all: (payload) => searchAllGameContent(null, payload),
  settings: (payload) => searchGameSettings(null, payload),
  voices: (payload) => searchGameVoices(null, payload),
  quests: async (payload) => searchQuestCatalog({
    payload,
    ...await loadQuestDataset(null),
    loadDetail: readQuestDetail,
  }),
};

self.addEventListener('message', async ({ data: { id, scope, payload } }) => {
  try {
    if (!Object.hasOwn(search, scope)) throw new Error('搜索范围无效。');
    const result = await search[scope](payload);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
