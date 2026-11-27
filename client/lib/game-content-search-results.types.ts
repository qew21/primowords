import type {
  GameSettingCategoryCode,
  GameSettingsResponse,
  GameVoiceSearchMatch,
  QuestCatalogResponse,
  QuestTaskType,
} from '../types/genshin';

export type GameContentFilterKey =
  | `quest:${QuestTaskType}`
  | `setting:${GameSettingCategoryCode}`
  | `voice:${GameVoiceSearchMatch['voiceKind']}`;

export type GameContentSearchOptions = {
  query: string;
  page: number;
  pageSize: number;
  archiveAccess: boolean;
  favoritesAccess: boolean;
  accessThroughVersion: string;
  filters?: GameContentFilterKey[];
  audioOnly?: boolean;
};

export type GameContentSearchResponse = {
  quests: Pick<QuestCatalogResponse, 'quests' | 'pagination'>;
  settings: Pick<GameSettingsResponse, 'entries' | 'pagination'>;
  voices: { total: number; totalPages: number; items: GameVoiceSearchMatch[] };
  facetCounts?: Partial<Record<GameContentFilterKey, number>>;
};
