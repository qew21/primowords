import type { QueueDifficulty } from './study-session';

export type StudyNavigationVisit<TCard> = {
  key: number;
  card: TCard;
  rating: QueueDifficulty | null;
  mastered?: boolean;
};

export type StudyNavigationState<TCard> = {
  visits: Array<StudyNavigationVisit<TCard>>;
  cursor: number;
  nextKey: number;
};

export function createStudyNavigation<TCard>(card?: TCard | null): StudyNavigationState<TCard> {
  return card
    ? { visits: [{ key: 1, card, rating: null }], cursor: 0, nextKey: 2 }
    : { visits: [], cursor: -1, nextKey: 1 };
}

export function currentStudyVisit<TCard>(state: StudyNavigationState<TCard>) {
  return state.cursor >= 0 && state.cursor < state.visits.length ? state.visits[state.cursor] : null;
}

export function previousStudyVisit<TCard>(state: StudyNavigationState<TCard>): StudyNavigationState<TCard> {
  if (state.visits.length === 0) return state;
  const cursor = state.cursor < 0 || state.cursor >= state.visits.length
    ? state.visits.length - 1
    : Math.max(0, state.cursor - 1);
  return cursor === state.cursor ? state : { ...state, cursor };
}

export function nextStudyVisit<TCard>(state: StudyNavigationState<TCard>, nextCard?: TCard | null): StudyNavigationState<TCard> {
  if (state.cursor >= 0 && state.cursor < state.visits.length - 1) {
    return { ...state, cursor: state.cursor + 1 };
  }
  if (!nextCard) return { ...state, cursor: state.visits.length };
  return {
    visits: [...state.visits, { key: state.nextKey, card: nextCard, rating: null }],
    cursor: state.visits.length,
    nextKey: state.nextKey + 1,
  };
}

export function rateCurrentStudyVisit<TCard>(state: StudyNavigationState<TCard>, rating: QueueDifficulty): StudyNavigationState<TCard> {
  const current = currentStudyVisit(state);
  if (!current || current.rating) return state;
  return rateStudyVisit(state, current.key, rating);
}

export function rateStudyVisit<TCard>(state: StudyNavigationState<TCard>, visitKey: number, rating: QueueDifficulty, mastered = false): StudyNavigationState<TCard> {
  const target = state.visits.find((visit) => visit.key === visitKey);
  if (!target || target.rating) return state;
  return {
    ...state,
    visits: state.visits.map((visit) => visit.key === visitKey ? { ...visit, rating, ...(mastered ? { mastered: true } : {}) } : visit),
  };
}

export function pendingVisitedCardIds<TCard, TId>(state: StudyNavigationState<TCard>, getId: (card: TCard) => TId) {
  return new Set(state.visits.filter((visit) => !visit.rating).map((visit) => getId(visit.card)));
}
