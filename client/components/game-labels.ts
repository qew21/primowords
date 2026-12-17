import archive from '../../shared/archive-categories.json';
import type { GameSettingCategoryCode, QuestTaskType } from '../types/genshin';
import { GAME_SETTING_LABELS } from '../lib/game-content-search';

export const questTypeLabels: Record<QuestTaskType | 'all', { zh: string; en: string }> = {
  all: { zh: '全部', en: 'All' },
  AQ: { zh: '主线任务', en: 'Archon Quests' },
  LQ: { zh: '传说任务', en: 'Story Quests' },
  WQ: { zh: '世界任务', en: 'World Quests' },
  EQ: { zh: '活动任务', en: 'Event Quests' },
  IQ: { zh: '委托任务', en: 'Commission Quests' },
  Unknown: { zh: '其他任务', en: 'Other Quests' },
};

export const gameSettingLabels = {
  zh: GAME_SETTING_LABELS,
  en: {
    characters: 'Character voices', npcs: 'NPCs', skills: 'Skills and talents', equipment: 'Weapons',
    ...Object.fromEntries(Object.entries(archive).map(([k,v])=>[k,v[1]])) as Record<keyof typeof archive,string>,
    books: 'Books', documents: 'Documents', sceneTexts: 'Scene text', interactions: 'World interactions', system: 'System UI',
  } satisfies Record<GameSettingCategoryCode, string>,
};
