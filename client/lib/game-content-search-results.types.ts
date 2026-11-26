import type { GameSettingsResponse, GameVoiceSearchMatch, QuestCatalogResponse } from '../types/genshin';

export type GameContentSearchOptions = {
  query: string;
  page: number;
  pageSize: number;
  archiveAccess: boolean;
  favoritesAccess: boolean;
  accessThroughVersion: string;
};

export type GameContentSearchResponse = {
  quests: Pick<QuestCatalogResponse, 'quests' | 'pagination'>;
  settings: Pick<GameSettingsResponse, 'entries' | 'pagination'>;
  voices: { total: number; totalPages: number; items: GameVoiceSearchMatch[] };
};
