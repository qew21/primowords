import type { GameSettingsResponse, LocalGameSettingText, QuestCatalogResponse, QuestDetail, GameSettingCategoryCode, GameSettingReaderCategoryCode, QuestTaskType } from '../types/genshin';

export type QuestContentPack = {
  version: string;
  fileName: string;
  sha256: string;
  questCount: number;
  questIds: number[];
  compressedBytes: number;
  uncompressedBytes: number;
};

export type QuestContentPackManifest = {
  schemaVersion: number;
  generatedAt: string;
  latestSnapshot: string;
  audioIndex?: {
    fileName: string;
    sha256: string;
    compressedBytes: number;
    dialogCount: number;
  };
  settingsGeneratedAt?: string;
  packs: QuestContentPack[];
};

export type QuestContentSyncState = {
  operation?: 'startup' | 'first-install' | 'data-update';
  phase?: 'checking' | 'copying' | 'decompressing' | 'activating' | 'validating' | 'audio-index' | 'cleaning-up';
  message?: string;
  status: 'checking' | 'downloading' | 'installing' | 'ready' | 'error';
  version?: string;
  questCount?: number;
  completedPacks?: number;
  totalPacks?: number;
  completedBytes?: number;
  totalBytes?: number;
  error?: string;
};

export type QuestOfflineStatus = {
  supported: boolean;
  complete: boolean;
  installedPacks: number;
  totalPacks: number;
  questCount: number;
  compressedBytes: number;
  latestSnapshot?: string;
  lastCompletedAt?: number;
};

export type LocalQuestCatalogOptions = {
  readingFilter?: { mode: 'unread' | 'completed'; ids: string[] };
  query?: string;
  version?: string;
  page?: number;
  pageSize?: number;
  favoritesAccess?: boolean;
  archiveAccess?: boolean;
  accessThroughVersion?: string;
  taskType?: QuestTaskType | 'all';
  seriesKeys?: string[];
};

export type LocalGameSettingsOptions = {
  category?: GameSettingCategoryCode | null;
  excludedEntryIds?: readonly string[];
  query?: string;
  page?: number;
  pageSize?: number;
};

export type QuestContentStore = {
  initializeBundledQuestContent(onState?: (state: QuestContentSyncState) => void): Promise<void>;
  getQuestOfflineStatus(onState?: (state: QuestContentSyncState) => void): Promise<QuestOfflineStatus>;
  syncAllQuestContent(onState?: (state: QuestContentSyncState) => void, force?: boolean): Promise<boolean>;
  syncQuestContentPack(version: string, onState?: (state: QuestContentSyncState) => void, force?: boolean): Promise<boolean>;
  searchLocalQuestCatalog(options?: LocalQuestCatalogOptions): Promise<QuestCatalogResponse | null>;
  readLocalQuestVersions(options?: Pick<LocalQuestCatalogOptions, 'archiveAccess' | 'accessThroughVersion'>): Promise<QuestCatalogResponse['versions']>;
  readLocalQuestDetail(questId: number): Promise<QuestDetail | null>;
  cacheQuestDetail(detail: QuestDetail): Promise<void>;
  syncLocalGameSettings(force?: boolean): Promise<boolean>;
  searchLocalGameSettings(options?: LocalGameSettingsOptions): Promise<GameSettingsResponse | null>;
  readLocalGameSettingText(id: string, category: GameSettingReaderCategoryCode): Promise<LocalGameSettingText | null>;
};
export type LocalGenshinTerm = { id: string; en: string; zh: string; ja: string | null; notesZh: string | null };
