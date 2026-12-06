import type { PersistedFsrsState } from './fsrs-scheduling';
import type { PhraseStudyLevel } from './preferences';

export type PhraseStudyReviewPayload = {
  kind: 'phrase';
  eventId: string;
  userId: string;
  /** Local offline progress is partitioned by the active deck. */
  deckId?: string;
  phraseId: string;
  difficulty: 'again' | 'hard' | 'good' | 'easy';
  phase: 'new' | 'learning' | 'review' | 'relearning';
  isNew: boolean;
  mastered?: boolean;
  occurredAt: number;
  durationSecs: number;
  dateKey: string;
  dayBoundary?: import('./study-day').StudyDayBoundary;
  schedulerVersion: 'legacy' | 'fsrs';
  localPhraseProgress?: PhraseStudyProgress;
};

export type PhraseStudyProgress = {
  phraseId: string;
  easeFactor: number;
  intervalDays: number;
  lastReview: number;
  nextReview: number;
  reviewCount: number;
  difficulty: 'again' | 'hard' | 'good' | 'easy' | null;
  mastered: boolean;
  schedulerVersion: 'legacy' | 'fsrs';
  fsrsState?: PersistedFsrsState | null;
};

export type PhraseStudyProgressResponse = {
  dayBoundary?: import('./study-day').StudyDayBoundary;
  selectedLevels: PhraseStudyLevel[];
  dailyNewCards: number;
  schedulerVersion: 'legacy' | 'fsrs';
  progress: PhraseStudyProgress[];
  introducedTodayPhraseIds: string[];
};
