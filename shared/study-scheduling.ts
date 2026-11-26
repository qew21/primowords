import { studyDateKey, studyDayStart, type StudyDayBoundary } from './study-day';
export type StudyDifficulty = 'again' | 'hard' | 'good' | 'easy';

export type StudyScheduleState = {
  easeFactor: number;
  intervalDays: number;
  reviewCount: number;
};

const DAY = 24 * 60 * 60 * 1000;

function studyDayTimestamp(occurredAtMs: number, intervalDays: number, dateKey?: string, boundary?: StudyDayBoundary) {
  const normalizedDateKey = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
    ? dateKey
    : boundary ? studyDateKey(occurredAtMs) : new Date(occurredAtMs).toISOString().slice(0, 10);
  return (boundary ? studyDayStart(normalizedDateKey) : Date.parse(`${normalizedDateKey}T00:00:00.000Z`)) + intervalDays * DAY;
}

export function calculateStudySchedule(
  difficulty: StudyDifficulty,
  existing: StudyScheduleState | null | undefined,
  occurredAtMs: number,
  phase?: 'new' | 'learning' | 'review' | 'relearning',
  dateKey?: string,
  boundary?: StudyDayBoundary,
) {
  const schedulingPhase = phase ?? (existing?.intervalDays && existing.intervalDays >= 1 ? 'review' : existing ? 'learning' : 'new');
  let easeFactor = existing?.easeFactor ?? 2.5;
  let intervalDays = existing?.intervalDays ?? 0;
  const reviewCount = (existing?.reviewCount ?? 0) + 1;

  if (schedulingPhase === 'new') {
    if (difficulty === 'again') {
      easeFactor = Math.max(1.3, easeFactor - 0.2);
      intervalDays = 1;
    } else if (difficulty === 'hard') {
      easeFactor = Math.max(1.3, easeFactor - 0.1);
      intervalDays = 1;
    } else if (difficulty === 'good') {
      intervalDays = 1;
    } else {
      easeFactor = Math.min(2.5, easeFactor + 0.15);
      intervalDays = 3;
    }
  } else if (schedulingPhase === 'learning') {
    if (difficulty === 'again') {
      easeFactor = Math.max(1.3, easeFactor - 0.2);
      intervalDays = 1;
    } else if (difficulty === 'hard') {
      easeFactor = Math.max(1.3, easeFactor - 0.1);
      intervalDays = 1;
    } else if (difficulty === 'good') {
      intervalDays = 1;
    } else {
      easeFactor = Math.min(2.5, easeFactor + 0.15);
      intervalDays = 3;
    }
  } else if (schedulingPhase === 'relearning') {
    if (difficulty === 'again') {
      easeFactor = Math.max(1.3, easeFactor - 0.2);
      intervalDays = 1;
    } else if (difficulty === 'easy') {
      easeFactor = Math.min(2.5, easeFactor + 0.1);
      intervalDays = 3;
    } else {
      intervalDays = 1;
    }
  } else {
    const previousInterval = Math.max(1, Math.round(existing?.intervalDays ?? 1));
    if (difficulty === 'again') {
      easeFactor = Math.max(1.3, easeFactor - 0.2);
      intervalDays = 1;
    } else if (difficulty === 'hard') {
      easeFactor = Math.max(1.3, easeFactor - 0.15);
      intervalDays = Math.max(previousInterval + 1, Math.round(previousInterval * 1.2));
    } else if (difficulty === 'good') {
      intervalDays = Math.max(previousInterval + 1, Math.round(previousInterval * easeFactor));
    } else {
      easeFactor = Math.min(2.5, easeFactor + 0.15);
      intervalDays = Math.max(previousInterval + 2, Math.round(previousInterval * easeFactor * 1.3));
    }
  }

  const nextReviewMs = studyDayTimestamp(occurredAtMs, intervalDays, dateKey, boundary);

  return { easeFactor, intervalDays, reviewCount, nextReviewMs };
}
