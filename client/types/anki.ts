import type { QuestTaskType } from './genshin';

export interface AnkiCard {
  id: number;
  noteId: number;
  modelId: number;
  cardOrd: number;
  fields: string[];
  fieldNames?: string[];
  front: string;
  back: string;
  audio?: string[];
  tags?: string[];
}

export interface AnkiDeck {
  id?: string;
  name: string;
  cards: AnkiCard[];
}

export interface DeckSummary {
  id: string;
  name: string;
  tag?: string | null;
  sourceFileName?: string | null;
  totalCards: number;
}

export interface ExampleSourceOption {
  id: string;
  code: string;
  name: string;
  description?: string | null;
}

export interface StudyComment {
  id: string;
  content: string;
  userName: string;
  updatedAt: string;
}

export interface SelectedExample {
  sourceCode: string;
  sourceName: string;
  exampleEn: string;
  exampleZh?: string | null;
  contextTitle?: string | null;
  isFallback: boolean;
  canOpenQuest?: boolean;
  questTarget?: {
    questId: number;
    version: string;
    questTitle: string;
    speakerNameZh?: string | null;
    section: 'dialogue';
    itemId: string;
    taskType?: QuestTaskType;
    seriesTitle?: string;
  } | null;
  audioTarget?: { type: 'quest'; dialogId: number } | { type: 'character'; characterId: string; lineId: string } | null;
}

export type StudyExampleMetadata = Omit<SelectedExample, 'exampleEn' | 'exampleZh'>;

export interface StudyCardDetails {
  cardId: string;
  queuePhase: 'new' | 'learning' | 'review' | 'relearning';
  isFavorite: boolean;
  kind?: 'phrase';
  phraseId?: string;
  phraseLevel?: import('../../shared/preferences').PhraseStudyLevel;
  phraseProgress?: import('../../shared/phrase-study').PhraseStudyProgress;
  originQuestTarget?: {
    questId: number;
    version: string;
    questTitle: string;
    section: 'dialogue' | 'steps';
    itemId: string;
  } | null;
  builtInMnemonics: string[];
  selectedExample?: SelectedExample | StudyExampleMetadata | null;
  localExampleRevision?: string;
  publicComments: StudyComment[];
  myComment?: {
    id: string;
    content: string;
    isPublic: boolean;
    updatedAt: string;
  } | null;
}

export interface CardProgress {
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
}

export type Difficulty = 'again' | 'hard' | 'good' | 'easy';

export interface ProgressSavePayload {
  deckId: string;
  studyCardId: string;
  cardId: number;
  word: string;
  noteId?: number;
  easeFactor: number;
  intervalDays: number;
  lastReview: number;
  nextReview: number;
  reviewCount: number;
  difficulty: Difficulty;
}

export interface TodayStudyResponse {
  dayBoundary?: import('../../shared/study-day').StudyDayBoundary;
  dateKey?: string;
  deck: {
    id: string;
    name: string;
    totalCards: number;
    tag?: string | null;
  };
  sources: ExampleSourceOption[];
  preferredSourceCode: string;
  dailyNewCards: number;
  newWordOrder?: import('../lib/new-word-order').NewWordOrder;
  memoryNotesEnabled?: boolean;
  schedulerVersion?: 'legacy' | 'fsrs';
  studyLevels?: import('../../shared/preferences').StudyLevel[];
  reviewCount: number;
  newCount: number;
  favoriteWords?: string[];
  cards: Array<AnkiCard & { study: StudyCardDetails }>;
  progress: Record<number, CardProgress>;
  /** User-scoped phrase progress only; phrase content stays bundled on mobile. */
  phraseStudy?: import('../../shared/phrase-study').PhraseStudyProgressResponse;
}
