import type { AppLocale, PhraseStudyLevel } from './preferences';
import type { PhraseStudyProgress } from './phrase-study';
import type { StudyDayBoundary } from './study-day';

// Imported cards use positive IDs; cards generated for quest favorites can use negative IDs.
export function isOfflineStudyCardId(value: number): boolean {
  return Number.isSafeInteger(value) && value !== 0;
}

export type OfflineStudyIdentity = {
  word: string;
  cardId: number;
  studyCardId: string;
  cardOrd: number;
  noteId: number;
  modelId: number;
  audio: string[];
  myComment?: {
    id: string;
    content: string;
    isPublic: boolean;
    updatedAt: string;
  } | null;
};

export type OfflineWordProgress = {
  cardId: number;
  easeFactor: number;
  interval: number;
  lastReview: number;
  nextReview: number;
  reviewCount: number;
  difficulty: 'again' | 'hard' | 'good' | 'easy' | null;
  mastered?: boolean;
  schedulerVersion?: 'legacy' | 'fsrs';
  fsrsState?: Record<string, unknown> | null;
};

export type OfflineStudyPreferences = {
  // Older snapshots predate account-level study visibility.
  hasStudyPreferences?: boolean;
  wordStudyEnabled?: boolean;
  locale?: AppLocale;
  dailyNewCards: number;
  memoryNotesEnabled: boolean;
  schedulerVersion: 'legacy' | 'fsrs';
  studyLevels: string[];
  preferredSourceCode: string;
};

export type OfflineStudySnapshot = {
  schemaVersion: 1;
  userId: string;
  vocabularyRevision: string;
  identityKey?: string;
  progressScope?: string;
  feedCursor?: string;
  builtinNotes?: Array<NonNullable<OfflineStudyIdentity['myComment']> & { word: string }>;
  progressCursor?: string;
  fullProgressAt?: string;
  deck: { id: string; name: string; totalCards: number; tag?: string | null };
  decks: Array<{ id: string; name: string; totalCards: number; tag?: string | null; sourceFileName?: string | null }>;
  identities: OfflineStudyIdentity[];
  preferences: OfflineStudyPreferences;
  sources: Array<{ id: string; code: string; name: string; description?: string | null }>;
  favoriteWords: string[];
  favoriteCardIds: number[];
  introducedTodayCardIds: number[];
  dateKey: string;
  dayBoundary: StudyDayBoundary;
  phraseStudy?: {
    selectedLevels: PhraseStudyLevel[];
    dailyNewCards: number;
    schedulerVersion: 'legacy' | 'fsrs';
    progress: PhraseStudyProgress[];
    introducedTodayPhraseIds: string[];
  };
};

export type OfflineStudyBootstrap = OfflineStudySnapshot & {
  progress: Record<number, OfflineWordProgress>;
  progressDelta?: boolean;
  deletedWords?: number[];
  deletedPhrases?: string[];
  identitiesUnchanged?: boolean;
};
