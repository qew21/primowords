export type QuestLocalizedText = { en: string; zh: string; ja?: string; ko?: string };
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
export type QuestTaskType = 'AQ' | 'LQ' | 'WQ' | 'EQ' | 'IQ' | 'Unknown';

export type QuestSummary = {
  id: number;
  version: string;
  type: QuestTaskType;
  title: QuestLocalizedText;
  description: QuestLocalizedText;
  parentTitle?: QuestLocalizedText;
  chapterId?: number;
  seriesId?: number;
  seriesKey?: string;
  seriesTitle?: QuestLocalizedText;
  chapterNumber?: QuestLocalizedText;
  seriesOrder?: number;
  prerequisiteQuestIds?: number[];
  suggestedNextQuestIds?: number[];
  partIndex?: number;
  partCount?: number;
  sceneSummary?: string;
  roleSummary?: Array<QuestLocalizedText | string>;
  stepCount: number;
  dialogueCount: number;
  wordCount: number;
  hasAudio?: boolean;
  searchMatch?: {
    query: string;
    section: 'metadata' | 'dialogue';
    field: 'title' | 'description' | 'parent' | 'chapter' | 'series' | 'scene' | 'step' | 'role' | 'dialogue';
    en: string;
    zh: string;
    ja?: string;
    itemId?: string;
    role?: QuestLocalizedText;
  };
};

export type QuestDetail = Omit<QuestSummary, 'roleSummary'> & {
  roleSummary?: string[];
  dialogueOrderRevision?: string;
  dialogueOrderChangedFromPrevious?: boolean;
  legacyDialogueIds?: string[];
  steps: Array<{ id: number; text: QuestLocalizedText }>;
  dialogue: Array<{
    id: string;
    talkId: number;
    dialogId?: number;
    role: QuestLocalizedText;
    fallbackRole: string;
    text: QuestLocalizedText;
  }>;
  vocabulary: Array<{
    word: string;
    level: CefrLevel;
    examLevel?: 'junior' | 'senior' | 'cet' | 'cet6' | 'postgrad' | 'toefl' | 'ielts' | 'coca_20000';
    count: number;
    partOfSpeech?: string | null;
    definition?: string | null;
  }>;
  qualityWarnings: string[];
};

export type QuestCatalogResponse = {
  generatedAt: string;
  latestSnapshot: string;
  archiveAccess: boolean;
  favoritesAccess: boolean;
  accessThroughVersion: string;
  versions: Array<{ version: string; date: string; addedCount: number; questCount: number }>;
  quests: QuestSummary[];
  filters?: {
    types: Array<{ type: QuestTaskType; count: number }>;
    series: Array<{
      key: string;
      type: QuestTaskType;
      title: QuestLocalizedText;
      chapterNumber?: QuestLocalizedText;
      count: number;
    }>;
  };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

export type QuestWordStudyStatus = 'queued' | 'known' | 'learned' | null;

export type QuestWordStudyResponse = {
  word: string;
  status: QuestWordStudyStatus;
  cardFound: boolean;
  updatedAt?: string | null;
  addedToToday?: boolean;
  occurrences?: Array<{
    en: string;
    zh: string;
    target: {
      questId: number;
      version: string;
      questTitle: string;
      section: 'dialogue';
      itemId: string;
    };
  }>;
};

export type VocabularyBrowserItem = {
  word: string;
  definition: string | null;
  learningStatus?: 'new' | 'learning' | 'review';
  reviewCount: number;
  nextReview: string | null;
  difficulty: 'again' | 'hard' | 'good' | 'easy' | null;
  questTitle: string | null;
  questVersion: string | null;
  addedAt: string | null;
  updatedAt: string;
  isFavorite: boolean;
};

export type VocabularyBrowserResponse = {
  scope: 'selected' | 'all' | 'favorites';
  level?: import('../../shared/preferences').WordLevel;
  levels?: import('../../shared/preferences').WordLevel[];
  deck?: { id: string; name: string };
  total: number;
  pagination: { page: number; pageSize: number; totalPages: number };
  words: VocabularyBrowserItem[];
  phraseIds?: string[];
};

export type CompletedVocabularyEntry = {
  word: string;
  reviewCount: number;
  mastered: true;
  lastReview: string | null;
  nextReview: string | null;
  updatedAt: string;
} | {
  phraseId: string;
  reviewCount: number;
  mastered: true;
  lastReview: string | null;
  nextReview: string | null;
  updatedAt: string;
};

export type CompletedVocabularyChange = {
  revision: string;
  itemId: string;
  mastered: boolean;
  reviewCount: number;
  lastReview: string | null;
  updatedAt: string;
};

export type CompletedVocabularyDeltaResponse = {
  kind: 'word' | 'phrase';
  mode: 'delta';
  deckId: string | null;
  changes: CompletedVocabularyChange[];
  cursor: string;
  hasMore: boolean;
};

export type CompletedVocabularyResponse = {
  kind: 'word';
  complete: true;
  mode?: 'snapshot';
  /** True only on the client when the local complete snapshot is used after a failed reconciliation. */
  stale?: true;
  /** Client-only request-cache timestamp used to prefer later local ratings. */
  snapshotAt?: number;
  /** Server-issued opaque cursor for the next incremental reconciliation. */
  cursor?: string;
  deckId: string;
  entries: Array<Extract<CompletedVocabularyEntry, { word: string }>>;
} | {
  kind: 'phrase';
  complete: true;
  mode?: 'snapshot';
  /** True only on the client when the local complete snapshot is used after a failed reconciliation. */
  stale?: true;
  /** Client-only request-cache timestamp used to prefer later local ratings. */
  snapshotAt?: number;
  /** Server-issued opaque cursor for the next incremental reconciliation. */
  cursor?: string;
  deckId: string | null;
  entries: Array<Extract<CompletedVocabularyEntry, { phraseId: string }>>;
};

import type archive from '../../shared/archive-categories.json';
export type GameSettingCategoryCode =
  | keyof typeof archive
  | 'characters'
  | 'npcs'
  | 'skills'
  | 'equipment'
  | 'books'
  | 'documents'
  | 'sceneTexts'
  | 'interactions'
  | 'system';

export type GameSettingTextLanguage = 'CHS' | 'EN' | 'JP' | 'KR';

export type GameSettingText = {
  language: GameSettingTextLanguage;
  title: string;
  content: string;
};

export type LocalGameSettingText = {
  entry: GameSettingEntry;
  texts: GameSettingText[];
};

export type GameSettingReaderCategoryCode = Exclude<GameSettingCategoryCode, 'characters' | 'npcs' | 'interactions' | 'system'>;

export type GameSettingCategory = {
  code: GameSettingCategoryCode;
  labelZh: string;
  labelEn: string;
  labelJa?: string;
  count: number;
};

export type GameSettingEntry = {
  id: string;
  category: GameSettingCategoryCode;
  en: string;
  zh: string;
  ja?: string;
  kind?: string;
  kindJa?: string;
  meta?: string;
  metaJa?: string;
  searchMatch?: { query: string; field: 'title' | 'content' | 'metadata'; en?: string; zh?: string };
  contentByLanguage?: Partial<Record<GameSettingTextLanguage, { title: string; content: string }>>;
};

export type GameSettingsResponse = {
  generatedAt: string;
  game: 'Genshin';
  categories: GameSettingCategory[];
  entries: GameSettingEntry[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

export type GameVoiceSearchMatch = {
  voiceKind: 'character' | 'battle';
  characterId: string;
  lineId: string;
  name: { en: string; zh: string; ja?: string; ko?: string };
  section: string;
  query: string;
  en: string;
  zh: string;
};

export type CharacterVoiceLine = {
  id: string;
  key: string;
  sectionZh: string;
  sectionEn: string;
  sectionJa?: string;
  sectionKo?: string;
  sectionOrder: number;
  sourcePath: string;
  en: string;
  zh: string;
  ja?: string;
  ko?: string;
  audio: string;
  audioAvailable?: boolean;
};

export type CharacterVoice = {
  id: string;
  name: { en: string; zh: string; ja?: string; ko?: string };
  lines: CharacterVoiceLine[];
};
