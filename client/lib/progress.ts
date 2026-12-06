import type { CardProgress, Difficulty, AnkiCard } from '../types/anki';
import { getProgress, saveProgress } from './api';
import type { StudyReviewPayload } from '../../shared/study-review';
import type { StudyQueuePhase } from '../../shared/study-session';
import { calculateStudySchedule } from '../../shared/study-scheduling';
import { calculateFsrsSchedule, type PersistedFsrsState } from '../../shared/fsrs-scheduling';
import { studyDateKey, STUDY_DAY_BOUNDARY } from '../../shared/study-day';

export type SchedulingStage = 'new' | 'learning' | 'review';

function isResetFence(progress?: CardProgress) {
  return Boolean(progress && progress.reviewCount === 0 && !progress.mastered);
}

export function getSchedulingStage(existing?: CardProgress): SchedulingStage {
  if (!existing || isResetFence(existing)) return 'new';
  if (existing.interval < 1 || existing.reviewCount < 2) return 'learning';
  return 'review';
}

export function getDifficultyLabels(existing?: CardProgress, queuePhase?: StudyQueuePhase) {
  const stage = queuePhase === 'review' ? 'review' : queuePhase ? 'learning' : getSchedulingStage(existing);

  if (queuePhase === 'relearning') {
    return { again: '10词', hard: '1天', good: '1天', easy: '3天' };
  }

  if (stage === 'review') {
    return {
      again: '10词',
      hard: '1.2x',
      good: 'review',
      easy: '1.3x',
    };
  }

  if (queuePhase === 'learning') {
    return { again: '3词', hard: '1天', good: '1天', easy: '3天' };
  }

  return {
    again: '3词',
    hard: '8词',
    good: '15词',
    easy: '3天',
  };
}

export function extractWord(card: AnkiCard): string {
  if (card.fields?.length) {
    const word = (card.fields[0] ?? '')
      .replace(/\[sound:[^\]]+]/g, '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/\b\d+-[A-Za-z0-9_-]+\.(png|jpe?g|gif|webp)\b/gi, '')
      .trim();
    if (word) return word;
  }
  return card.front?.replace(/<[^>]*>/g, '').trim() || `card-${card.id}`;
}

export async function loadProgress(deckId?: string): Promise<Map<number, CardProgress>> {
  const raw = await getProgress(deckId);
  const map = new Map<number, CardProgress>();
  for (const [k, v] of Object.entries(raw)) {
    const progress = v as CardProgress;
    // Zero-review rows are durable server reset fences, not learning progress.
    if (!isResetFence(progress)) map.set(Number(k), progress);
  }
  return map;
}

export function calculateCardProgress(
  card: AnkiCard,
  difficulty: Difficulty,
  progress: Map<number, CardProgress>,
  phase?: StudyQueuePhase,
  schedulerVersion: 'legacy' | 'fsrs' = 'legacy',
  mastered = false,
  now = Date.now(),
): CardProgress {
  const storedProgress = progress.get(card.id);
  const existing = isResetFence(storedProgress) ? undefined : storedProgress;
  const legacyState = existing ? {
    easeFactor: existing.easeFactor,
    intervalDays: existing.interval,
    reviewCount: existing.reviewCount,
  } : null;
  const fsrsSchedule = schedulerVersion === 'fsrs'
    ? calculateFsrsSchedule(difficulty, existing ? {
      ...legacyState!,
      fsrsState: existing.fsrsState as PersistedFsrsState | null | undefined,
    } : null, now)
    : null;
  const schedule = fsrsSchedule || calculateStudySchedule(difficulty, legacyState, now, phase, studyDateKey(now), STUDY_DAY_BOUNDARY);
  const updated: CardProgress = {
    cardId: card.id,
    easeFactor: schedule.easeFactor,
    interval: schedule.intervalDays,
    lastReview: now,
    nextReview: schedule.nextReviewMs,
    reviewCount: schedule.reviewCount,
    difficulty,
    mastered,
    schedulerVersion,
    ...(fsrsSchedule ? { fsrsState: fsrsSchedule.fsrsState } : {}),
  };
  progress.set(card.id, updated);
  return updated;
}

export function createStudyReviewPayload(
  card: AnkiCard,
  studyCardId: string,
  deckId: string,
  difficulty: Difficulty,
  progress: CardProgress,
  options: {
    eventId: string;
    isNew: boolean;
    durationSecs: number;
    dateKey: string;
    phase: StudyQueuePhase;
    mastered?: boolean;
  }
): StudyReviewPayload {
  return {
    eventId: options.eventId,
    deckId,
    studyCardId,
    cardId: card.id,
    word: extractWord(card),
    noteId: card.noteId,
    easeFactor: progress.easeFactor,
    intervalDays: progress.interval,
    lastReview: progress.lastReview,
    nextReview: progress.nextReview,
    reviewCount: progress.reviewCount,
    difficulty,
    phase: options.phase,
    schedulerVersion: progress.schedulerVersion,
    isNew: options.isNew,
    durationSecs: options.durationSecs,
    dateKey: options.dateKey,
    ...(options.mastered ? { mastered: true } : {}),
    ...(progress.fsrsState ? { fsrsState: progress.fsrsState as PersistedFsrsState } : {}),
  };
}

export async function updateCardProgress(
  card: AnkiCard,
  studyCardId: string,
  deckId: string,
  difficulty: Difficulty,
  progress: Map<number, CardProgress>
): Promise<CardProgress> {
  const updated = calculateCardProgress(card, difficulty, progress);
  await saveProgress({
    deckId,
    studyCardId,
    cardId: card.id,
    word: extractWord(card),
    noteId: card.noteId,
    easeFactor: updated.easeFactor,
    intervalDays: updated.interval,
    lastReview: updated.lastReview,
    nextReview: updated.nextReview,
    reviewCount: updated.reviewCount,
    difficulty,
  });
  return updated;
}

export function getDueCards(
  cardIds: number[],
  progress: Map<number, CardProgress>,
  now: number = Date.now()
): number[] {
  return cardIds.filter((id) => {
    const p = progress.get(id);
    if (!p || isResetFence(p)) return true;
    if (p.mastered) return false;
    return now >= p.nextReview;
  });
}
