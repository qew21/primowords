import { calculateStudySchedule, type StudyDifficulty, type StudyScheduleState } from './study-scheduling';
import { calculateFsrsSchedule, type PersistedFsrsState } from './fsrs-scheduling';
import type { StudyQueuePhase } from './study-session';

// Captured by the server before the original rating, never supplied by a client.
export type ClozeSchedulingContext = {
  before: (StudyScheduleState & { fsrsState?: PersistedFsrsState | null }) | null;
  phase?: StudyQueuePhase;
};

export type StudyClozeAttempt = {
  kind: 'cloze';
  eventId: string;
  reviewEventId: string;
  userId: string;
  deckId: string;
  word: string;
  dateKey: string;
  dayBoundary?: import('./study-day').StudyDayBoundary;
  occurredAt: number;
  timezoneOffsetMinutes: number;
  matched: boolean;
  helped: boolean;
  revealed: boolean;
};

export type StudyClozeOutcome = {
  reason: 'adjusted' | 'assisted' | 'unchanged' | 'already-attempted' | 'superseded' | 'legacy';
  difficulty?: StudyDifficulty;
  progress?: {
    cardId: number;
    easeFactor: number;
    interval: number;
    reviewCount: number;
    lastReview: number;
    nextReview: number;
    difficulty: StudyDifficulty;
    schedulerVersion: 'legacy' | 'fsrs';
    fsrsState?: PersistedFsrsState;
  };
};

export function clozeAdjustedDifficulty(difficulty: StudyDifficulty, attempt: Pick<StudyClozeAttempt, 'matched' | 'helped' | 'revealed'>): StudyDifficulty | null {
  if (!attempt.matched || attempt.helped || attempt.revealed) return null;
  return difficulty === 'hard' ? 'good' : difficulty === 'good' ? 'easy' : null;
}

export function recalculateClozeSchedule(context: ClozeSchedulingContext, difficulty: StudyDifficulty, scheduler: string, occurredAt: number, dateKey: string, boundary?: import('./study-day').StudyDayBoundary) {
  if (!context || !Object.hasOwn(context, 'before') || (context.before !== null &&
    (!context.before || !Number.isFinite(context.before.easeFactor) || !Number.isFinite(context.before.intervalDays) || !Number.isFinite(context.before.reviewCount)))
    || (context.phase !== undefined && !['new', 'learning', 'review', 'relearning'].includes(context.phase))) {
    throw new Error('原评分的调度快照损坏，无法修正，请联系支持。');
  }
  const saved = context.before?.fsrsState;
  if (saved && (!['stability', 'difficulty', 'scheduled_days', 'learning_steps', 'reps', 'lapses', 'state'].every(key => Number.isFinite(saved[key as 'reps']))
    || !Number.isFinite(Date.parse(saved.due)) || (saved.last_review !== null && !Number.isFinite(Date.parse(saved.last_review))))) {
    throw new Error('原评分的 FSRS 快照损坏，无法修正，请联系支持。');
  }
  if (scheduler === 'fsrs') return calculateFsrsSchedule(difficulty, context.before, occurredAt);
  if (scheduler !== 'legacy') throw new Error('不支持的复习调度版本，请更新应用后重试。');
  return { ...calculateStudySchedule(difficulty, context.before, occurredAt, context.phase, dateKey, boundary), fsrsState: undefined };
}
