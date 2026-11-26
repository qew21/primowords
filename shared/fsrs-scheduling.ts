import { createEmptyCard, fsrs, Rating, State, type Card as FsrsCard } from 'ts-fsrs';

export type PersistedFsrsState = {
  due: string;
  stability: number;
  difficulty: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: string | null;
};

export type FsrsScheduleState = {
  easeFactor?: number;
  intervalDays: number;
  reviewCount: number;
  fsrsState?: PersistedFsrsState | null;
};

const ratings = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

function legacyCard(existing: FsrsScheduleState | null | undefined, now: Date): FsrsCard {
  const card = createEmptyCard(now);
  const interval = Math.max(0, existing?.intervalDays ?? 0);
  const reviewCount = Math.max(0, existing?.reviewCount ?? 0);
  return {
    ...card,
    due: existing?.fsrsState?.due ? new Date(existing.fsrsState.due) : now,
    stability: Math.max(0.1, interval || 1),
    difficulty: 5,
    scheduled_days: interval,
    reps: reviewCount,
    state: interval > 0 ? State.Review : reviewCount > 0 ? State.Learning : State.New,
    last_review: now,
  };
}

function restoreCard(existing: FsrsScheduleState | null | undefined, now: Date): FsrsCard {
  const saved = existing?.fsrsState;
  if (!saved || !Number.isFinite(saved.stability) || !Number.isFinite(saved.difficulty)
    || !Number.isFinite(saved.scheduled_days) || !Number.isFinite(saved.reps)
    || !Number.isFinite(saved.lapses) || !Number.isFinite(saved.state)
    || Number.isNaN(new Date(saved.due).getTime())) {
    return legacyCard(existing, now);
  }
  const card = createEmptyCard(now);
  return {
    ...card,
    due: new Date(saved.due),
    stability: saved.stability,
    difficulty: saved.difficulty,
    scheduled_days: saved.scheduled_days,
    learning_steps: saved.learning_steps,
    reps: saved.reps,
    lapses: saved.lapses,
    state: saved.state as State,
    last_review: saved.last_review && !Number.isNaN(new Date(saved.last_review).getTime())
      ? new Date(saved.last_review)
      : undefined,
  };
}

function persistCard(card: FsrsCard): PersistedFsrsState {
  return {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.last_review?.toISOString() ?? null,
  };
}

export function calculateFsrsSchedule(
  difficulty: keyof typeof ratings,
  existing: FsrsScheduleState | null | undefined,
  occurredAtMs: number,
  desiredRetention = 0.9,
) {
  const now = new Date(occurredAtMs);
  const scheduler = fsrs({
    request_retention: Math.min(0.99, Math.max(0.8, desiredRetention)),
    enable_fuzz: false,
  });
  const result = scheduler.next(restoreCard(existing, now), now, ratings[difficulty]);
  return {
    easeFactor: existing?.easeFactor ?? 2.5,
    intervalDays: Math.max(0, Math.floor(result.card.scheduled_days)),
    reviewCount: Math.max(0, existing?.reviewCount ?? 0) + 1,
    nextReviewMs: result.card.due.getTime(),
    fsrsState: persistCard(result.card),
  };
}
