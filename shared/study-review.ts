export type StudyReviewPayload = {
  userId?: string;
  eventId: string;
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
  difficulty: 'again' | 'hard' | 'good' | 'easy';
  mastered?: boolean;
  phase?: 'new' | 'learning' | 'review' | 'relearning';
  isNew: boolean;
  durationSecs: number;
  dateKey: string;
  dayBoundary?: import('./study-day').StudyDayBoundary;
  schedulerVersion?: 'legacy' | 'fsrs';
  fsrsState?: import('./fsrs-scheduling').PersistedFsrsState | null;
};

export function createStudyReviewEventId(now = Date.now(), random = Math.random()): string {
  return `review-${now.toString(36)}-${random.toString(36).slice(2, 12)}`;
}
