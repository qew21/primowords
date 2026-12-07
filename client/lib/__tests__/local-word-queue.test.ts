import type { CardProgress } from '../../types/anki';
import { studyDayStart } from '../../../shared/study-day';
import { selectLocalWordQueue } from '../local-word-queue';

const dateKey = '2026-12-05';
const start = studyDayStart(dateKey);
const card = (id: number) => ({ id, studyCardId: `existing-${id}` });
const record = (cardId: number, changes: Partial<CardProgress> = {}): CardProgress => ({
  cardId, easeFactor: 2.5, interval: 1, lastReview: start - 1, nextReview: start,
  reviewCount: 1, difficulty: 'good', ...changes,
});

test('keeps favorite and deck order, counts due pressure, and excludes mastery and completed reviews', () => {
  const result = selectLocalWordQueue({
    dateKey,
    catalog: [1, 2, 3, 4, 5, 6, 7, 8].map(card),
    favorites: [card(3), card(9), card(1)],
    progress: new Map([
      [1, record(1, { interval: 0 })],
      [2, record(2, { mastered: true })],
      [4, record(4, { lastReview: start })],
      [5, record(5, { nextReview: start + 24 * 3_600_000 })],
      [6, record(6)],
      [7, record(7, { reviewCount: 0 })],
    ]),
    introducedToday: new Set([4]),
    dailyNewCards: 5,
  });
  expect(result.cards.map(({ card, phase }) => [card.id, phase])).toEqual([
    [1, 'learning'], [6, 'review'], [3, 'new'], [9, 'new'], [7, 'new'],
  ]);
  expect(result.reviewCount).toBe(2);
  expect(result.newCount).toBe(3);
});

test('makes the 04:00 Beijing boundary eligible the next day', () => {
  const input = {
    catalog: [card(1)], favorites: [], introducedToday: new Set<number>(),
    dailyNewCards: 1, progress: new Map([[1, record(1, { lastReview: studyDayStart('2026-12-04') - 1, nextReview: start })]]),
  };
  expect(selectLocalWordQueue({ ...input, dateKey: '2026-12-04' }).reviewCount).toBe(0);
  expect(selectLocalWordQueue({ ...input, dateKey }).reviewCount).toBe(1);
});

test('an explicit append skips queued cards and ignores the normal daily quota', () => {
  const catalog = [card(1), card(2), card(3), card(4)];
  const result = selectLocalWordQueue({
    dateKey, catalog, favorites: [card(1), card(3)],
    progress: new Map(), introducedToday: new Set([8]), dailyNewCards: 1,
    extraNewCards: 2, excludedCardIds: new Set([1, 2]),
  });
  expect(result.cards.map(({ card }) => card.id)).toEqual([3, 4]);
});

test('ranks eligible new words before taking the quota and keeps review and favorite priority', () => {
  const result = selectLocalWordQueue({
    dateKey,
    catalog: [1, 2, 3, 4, 5, 6, 7].map(card),
    favorites: [card(1), card(4)],
    progress: new Map([[2, record(2)]]),
    introducedToday: new Set([6]),
    dailyNewCards: 2,
    extraNewCards: 3,
    excludedCardIds: new Set([5]),
    compareNewCards: (left, right) => right.id - left.id,
  });
  expect(result.cards.map(({ card: item, phase }) => [item.id, phase])).toEqual([
    [2, 'review'], [4, 'new'], [1, 'new'], [7, 'new'],
  ]);
});

test('replanning preserves the number of unstarted words already scheduled', () => {
  const result = selectLocalWordQueue({
    dateKey, catalog: [1, 2, 3].map(card), favorites: [], progress: new Map(), introducedToday: new Set(),
    dailyNewCards: 1, minimumNewCards: 2, compareNewCards: (a, b) => b.id - a.id,
  });
  expect(result.cards.map(({ card: item }) => item.id)).toEqual([3, 2]);
});

test('surfaces inconsistent or duplicate legacy identities and malformed progress', () => {
  const input = {
    dateKey, favorites: [card(1)], progress: new Map<number, CardProgress>(),
    introducedToday: new Set<number>(), dailyNewCards: 1,
  };
  expect(() => selectLocalWordQueue({ ...input, catalog: [{ id: 1, studyCardId: 'different' }] })).toThrow(/卡片编号/u);
  expect(() => selectLocalWordQueue({ ...input, catalog: [card(2), card(2)] })).toThrow(/卡片编号/u);
  expect(() => selectLocalWordQueue({
    ...input, catalog: [card(1)], progress: new Map([[1, record(1, { nextReview: NaN })]]),
  })).toThrow(/单词进度/u);
});
