export type StudyQueuePhase = 'new' | 'learning' | 'review' | 'relearning';
export type StudyQueueSource = 'new' | 'review';
export type QueueDifficulty = 'again' | 'hard' | 'good' | 'easy';

export type StudyQueueCard<TCard> = {
  card: TCard;
  phase: StudyQueuePhase;
  source: StudyQueueSource;
  learningStep: number;
  availableAfter: number;
  // Optional for version-2 snapshots written before bounded daily reinforcement.
  // An absent counter starts at zero; an absent deferred flag means active.
  sessionAttempts?: number;
  deferred?: boolean;
};

export const MAX_SAME_DAY_STUDY_ATTEMPTS = 3;

export type StudyQueueSnapshot<TCard> = {
  version: 2;
  deckId: string;
  dateKey: string;
  answeredCount: number;
  /** Identifies the content and example filter used to prepare saved cards. */
  preparationRevision?: string;
  cards: Array<StudyQueueCard<TCard>>;
  history?: Array<StudySessionHistoryCard<TCard>>;
};

export type StudySessionHistoryCard<TCard> = {
  card: TCard;
  source: StudyQueueSource;
  latestDifficulty: QueueDifficulty;
  answeredAt: number;
  // Older version-2 histories have no event link and remain practice-only.
  reviewEventId?: string;
};

export type QuickReviewResult = 'forgot' | 'fuzzy' | 'remembered';
export type QuickReviewCard<TCard> = StudySessionHistoryCard<TCard> & { availableAfter: number };

export type StudyQueueCounts = {
  newCount: number;
  learningCount: number;
  reviewCount: number;
};

export function remainingNewCardQuota(dailyGoal: number, studiedToday: number) {
  return Math.max(0, Math.floor(dailyGoal) - Math.max(0, Math.floor(studiedToday)));
}

export function adjustedNewCardQuota(dailyGoal: number, studiedToday: number, dueReviewCount: number) {
  const remaining = remainingNewCardQuota(dailyGoal, studiedToday);
  const reviewPressure = Math.floor(Math.max(0, dueReviewCount) / 2);
  return Math.max(0, remaining - reviewPressure);
}

export function newCardQuotaForRequest(dailyGoal: number, studiedToday: number, extraNewCards = 0, dueReviewCount = 0) {
  const extra = Math.max(0, Math.floor(extraNewCards));
  return extra > 0 ? extra : adjustedNewCardQuota(dailyGoal, studiedToday, dueReviewCount);
}

export function createStudyQueue<TCard extends { study: { queuePhase: StudyQueuePhase } }>(cards: TCard[]): Array<StudyQueueCard<TCard>> {
  return cards.map((card) => ({
    card,
    phase: card.study.queuePhase,
    source: card.study.queuePhase === 'new' ? 'new' : 'review',
    learningStep: 0,
    availableAfter: 0,
  }));
}

export function getStudyQueueCounts<TCard>(cards: Array<StudyQueueCard<TCard>>): StudyQueueCounts {
  return cards.reduce<StudyQueueCounts>((counts, item) => {
    if (item.deferred) return counts;
    if (item.phase === 'new') counts.newCount += 1;
    else if (item.phase === 'review') counts.reviewCount += 1;
    else counts.learningCount += 1;
    return counts;
  }, { newCount: 0, learningCount: 0, reviewCount: 0 });
}

function isAvailable<TCard>(item: StudyQueueCard<TCard>, answeredCount: number) {
  return !item.deferred && item.availableAfter <= answeredCount;
}

export function findNextStudyQueueIndex<TCard>(cards: Array<StudyQueueCard<TCard>>, answeredCount: number) {
  const priorities: StudyQueuePhase[][] = [['learning', 'relearning'], ['review'], ['new']];
  for (const phases of priorities) {
    const index = cards.findIndex((item) => phases.includes(item.phase) && isAvailable(item, answeredCount));
    if (index >= 0) return index;
  }
  return -1;
}

export function deferUnspacedStudyCards<TCard>(
  cards: Array<StudyQueueCard<TCard>>,
  answeredCount: number,
  isEligible: (card: TCard) => boolean = () => true,
) {
  if (findNextStudyQueueIndex(cards.filter(item => isEligible(item.card)), answeredCount) >= 0) return cards;
  // Do not replace actual spacing with an immediate tail repeat. Keep these
  // cards in the day's snapshot so refresh/extra batches cannot reintroduce
  // them. Tomorrow's queue is rebuilt from the normal due-card state.
  return cards.map(item => !item.deferred && isEligible(item.card) && (item.phase === 'learning' || item.phase === 'relearning')
    ? { ...item, deferred: true }
    : item);
}

// Content preferences control admission of untouched new cards, never retention
// of learning/relearning/review cards or cards already answered this session.
// Keep hidden new cards in the full snapshot so disabling the filter restores
// them. Calculate spacing using only the queue the user can actually study.
export function filterNewStudyCards<TCard extends { id: number }>(
  cards: Array<StudyQueueCard<TCard>>,
  history: Array<StudySessionHistoryCard<TCard>>,
  answeredCount: number,
  matchesNewCardFilter: (card: TCard) => boolean,
) {
  const studiedIds = new Set(history.map(item => item.card.id));
  const visible = cards.filter(item => item.phase !== 'new' || item.source !== 'new'
    || (item.sessionAttempts ?? 0) > 0 || studiedIds.has(item.card.id) || matchesNewCardFilter(item.card));
  const visibleCards = deferUnspacedStudyCards(visible, answeredCount);
  const updatedById = new Map(visibleCards.map(item => [item.card.id, item]));
  return { cards: cards.map(item => updatedById.get(item.card.id) ?? item), visibleCards };
}

type RepeatRule = { phase: 'learning' | 'relearning'; learningStep: number; cardGap: number };

function repeatRule<TCard>(item: StudyQueueCard<TCard>, difficulty: QueueDifficulty): RepeatRule | null {
  if (item.phase === 'review') return difficulty === 'again' ? { phase: 'relearning', learningStep: 0, cardGap: 10 } : null;
  if (item.phase === 'relearning') return difficulty === 'again' ? { phase: 'relearning', learningStep: 0, cardGap: 10 } : null;
  if (item.phase === 'learning') {
    if (difficulty === 'again') return { phase: 'learning', learningStep: 0, cardGap: 3 };
    // Hard is successful recall. After one reinforcement it finishes today's
    // learning, while the recorded Hard grade still controls the next review.
    if (difficulty === 'hard') return null;
    return null;
  }
  if (difficulty === 'again') return { phase: 'learning', learningStep: 0, cardGap: 3 };
  if (difficulty === 'hard') return { phase: 'learning', learningStep: 0, cardGap: 8 };
  if (difficulty === 'good') return { phase: 'learning', learningStep: 1, cardGap: 15 };
  return null;
}

export function answerStudyQueueCard<TCard>(cards: Array<StudyQueueCard<TCard>>, currentIndex: number, answeredCount: number, difficulty: QueueDifficulty) {
  const current = cards[currentIndex];
  if (!current || current.deferred) return { cards, answeredCount, answered: null };
  const previousAttempts = current.sessionAttempts ?? 0;
  if (!Number.isInteger(previousAttempts) || previousAttempts < 0) throw new Error('当日巩固次数无效，请重新打开学习页。');
  const nextAnsweredCount = answeredCount + 1;
  const remaining = cards.filter((_, index) => index !== currentIndex);
  const rule = repeatRule(current, difficulty);
  if (rule) remaining.push({ ...current, phase: rule.phase, learningStep: rule.learningStep,
    availableAfter: nextAnsweredCount + rule.cardGap, sessionAttempts: previousAttempts + 1,
    deferred: previousAttempts + 1 >= MAX_SAME_DAY_STUDY_ATTEMPTS,
  });
  return { cards: deferUnspacedStudyCards(remaining, nextAnsweredCount), answeredCount: nextAnsweredCount, answered: current };
}

export function mergeStudyQueue<TCard extends { id: number }>(saved: StudyQueueSnapshot<TCard> | null, incomingCards: Array<StudyQueueCard<TCard>>, admitAdditionalCards = true) {
  if (!saved) return { cards: incomingCards, answeredCount: 0, history: [] as Array<StudySessionHistoryCard<TCard>> };
  if (!admitAdditionalCards) return { cards: saved.cards, answeredCount: saved.answeredCount, history: saved.history ?? [] };
  // The caller restores only today's snapshot. Completed cards must also be
  // excluded when a stale response or a short FSRS due time returns them again.
  const savedIds = new Set([...saved.cards.map((item) => item.card.id), ...(saved.history ?? []).map(item => item.card.id)]);
  return {
    cards: [...saved.cards, ...incomingCards.filter((item) => !savedIds.has(item.card.id))],
    answeredCount: saved.answeredCount,
    history: saved.history ?? [],
  };
}

export function recordStudyHistory<TCard extends { id: number }>(
  history: Array<StudySessionHistoryCard<TCard>>,
  answered: StudyQueueCard<TCard>,
  difficulty: QueueDifficulty,
  answeredAt: number,
  reviewEventId?: string,
) {
  const previous = history.find((item) => item.card.id === answered.card.id);
  const updated: StudySessionHistoryCard<TCard> = {
    card: answered.card,
    source: previous?.source ?? answered.source,
    latestDifficulty: difficulty,
    answeredAt,
    ...(reviewEventId ? { reviewEventId } : {}),
  };
  return previous
    ? history.map((item) => item.card.id === answered.card.id ? updated : item)
    : [...history, updated];
}

export function createQuickReviewQueue<TCard>(history: Array<StudySessionHistoryCard<TCard>>): Array<QuickReviewCard<TCard>> {
  return [...history]
    .sort((left, right) => left.source === right.source ? left.answeredAt - right.answeredAt : left.source === 'new' ? -1 : 1)
    .map((item) => ({ ...item, availableAfter: 0 }));
}

export function findNextQuickReviewIndex<TCard>(cards: Array<QuickReviewCard<TCard>>, answeredCount: number) {
  const available = cards.findIndex((item) => item.availableAfter <= answeredCount);
  return available >= 0 ? available : cards.length > 0 ? 0 : -1;
}

export function answerQuickReviewCard<TCard>(
  cards: Array<QuickReviewCard<TCard>>,
  currentIndex: number,
  answeredCount: number,
  result: QuickReviewResult,
) {
  const current = cards[currentIndex];
  if (!current) return { cards, answeredCount };
  const nextAnsweredCount = answeredCount + 1;
  const remaining = cards.filter((_, index) => index !== currentIndex);
  if (result !== 'remembered') {
    remaining.push({ ...current, availableAfter: nextAnsweredCount + (result === 'forgot' ? 3 : 8) });
  }
  return { cards: remaining, answeredCount: nextAnsweredCount };
}
