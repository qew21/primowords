import links from '../lib/archive-links.json';
import { getQuestOfflineStatus, readLocalGameSettingText, searchLocalGameSettings } from '../lib/quest-content-store';
import type { ArchiveHost } from './story-archive';

export const archiveHost: ArchiveHost = {
  async latest() {
    const status = await getQuestOfflineStatus();
    if (!status.latestSnapshot) throw new Error('游戏设定缺少本地版本，请更新内容包。');
    return status.latestSnapshot;
  },
  async search(query) {
    const result = await searchLocalGameSettings({ query, page: 1, pageSize: 16 });
    if (!result) throw new Error('本地设定索引不可用，请更新内容包。');
    return result.entries;
  },
  read: readLocalGameSettingText,
  linked(id) {
    const rows = (links.quests as Record<string, string[][]>)[id];
    return rows ? rows.map(row => row[0]) : [];
  },
};
