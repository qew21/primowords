import { flushStudySyncQueue, setStudySyncAccount, writeOfflineStudySnapshot } from '../study-sync-queue';
import { STUDY_VOCABULARY_REVISION } from '../study-vocabulary-revision.generated';
import type { OfflineStudyBootstrap } from '../../../shared/offline-study';
import { FavoriteState, studySnapshotFavoriteFlags } from '../favorite-state';
import { buildOfflineTodayStudy } from '../offline-study';
import { createNewWordComparator } from '../new-word-order';
import type { WordLevel } from '../../../shared/preferences';

let mockSnapshot: string | null = null;
const mockQueue = new Map<string, string>();
const mockSubmitStudyBatch = jest.fn();
const mockSaveClozeOutcome = jest.fn<Promise<void>, [unknown, unknown]>(() => Promise.resolve());
const mockDatabase = {
  execAsync: jest.fn(),
  getFirstAsync: jest.fn(async (sql: string) => {
    if (sql.includes('FROM offline_study_state')) return mockSnapshot ? { payload: mockSnapshot } : null;
    if (sql.includes('FROM study_sync_metadata')) return { value: '1' };
    return null;
  }),
  getAllAsync: jest.fn(async (sql: string) =>
    sql.includes('FROM study_sync_queue') ? [...mockQueue.values()].map(payload => ({ payload })) : []),
  runAsync: jest.fn(async (sql: string, ...params: unknown[]) => {
    if (sql.includes('INSERT OR REPLACE INTO offline_study_state')) mockSnapshot = String(params[2]);
    if (sql.includes('DELETE FROM study_sync_queue')) mockQueue.delete(String(params[0]));
  }),
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  multiRemove: jest.fn(() => Promise.resolve()),
}), { virtual: true });
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('../api', () => ({ submitStudyBatch: (...args: unknown[]) => mockSubmitStudyBatch(...args) }));
jest.mock('../study-cloze-state', () => ({
  saveClozeOutcome: (attempt: unknown, outcome: unknown) => mockSaveClozeOutcome(attempt, outcome),
}));
jest.mock('../quest-cache', () => ({ clearNativeQuestCaches: jest.fn() }));
jest.mock('../../../shared/ghosun-knowledge', () => ({ canonicalKnowledgeWord: (word: string) => word.toLowerCase() }));
jest.mock('../vocabulary-catalog', () => {
  const catalog: Array<{ word: string; level: WordLevel }> = [
    { word: 'ability', level: 'junior' },
    { word: 'zebra', level: 'junior' },
    { word: 'vulnerability', level: 'senior' },
    { word: 'abacus', level: 'senior' },
  ];
  return { readBundledWordCatalog: (levels?: readonly WordLevel[]) => catalog.filter(({ level }) => !levels || levels.includes(level)) };
});
jest.mock('../word-knowledge', () => {
  const ranks = new Map([['school', 100], ['vulnerability', 500], ['zebra', 1000], ['abacus', 2000]]);
  return { lookupWordFrequency: (word: string) => ranks.has(word) ? { cocaRank: ranks.get(word) } : null };
});
jest.mock('../web-sqlite', () => ({ openAppDatabaseAsync: () => Promise.resolve(mockDatabase) }));
jest.mock('../sqlite-transaction', () => ({
  withPlatformTransactionAsync: (_db: unknown, operation: (db: typeof mockDatabase) => Promise<void>) => operation(mockDatabase),
}));

const userId = 'offline-test-user';
const deck = { id: 'test-deck', name: 'Test', totalCards: 0 };
const makeSnapshot = (progressCursor: string, dailyNewCards: number): OfflineStudyBootstrap => ({
  schemaVersion: 1, userId, deck, decks: [deck], vocabularyRevision: STUDY_VOCABULARY_REVISION,
  identities: [], sources: [], favoriteWords: [], favoriteCardIds: [], introducedTodayCardIds: [],
  dateKey: '2026-12-06', dayBoundary: 'beijing-04', progress: {}, progressCursor,
  preferences: {
    dailyNewCards, studyLevels: [], memoryNotesEnabled: false, schedulerVersion: 'legacy', preferredSourceCode: 'default',
  },
});

beforeEach(async () => {
  mockSnapshot = null;
  mockQueue.clear();
  jest.clearAllMocks();
  await setStudySyncAccount(userId);
});

test('a late full snapshot cannot replace newer deck preferences', async () => {
  const old = makeSnapshot('2026-12-06T11:00:00.000Z', 10);
  const current = makeSnapshot('2026-12-06T11:01:00.000Z', 20);
  await writeOfflineStudySnapshot(current, null, 0);
  await writeOfflineStudySnapshot(old, null, 0);
  expect(JSON.parse(mockSnapshot!)).toMatchObject({
    progressCursor: current.progressCursor, preferences: { dailyNewCards: 20 },
  });
  expect(mockDatabase.runAsync.mock.calls.filter(([sql]) => sql.includes('INTO offline_study_state'))).toHaveLength(1);
});

test('a negative quest favorite card ID survives offline preparation and queue creation', async () => {
  const snapshot = makeSnapshot('2026-12-06T11:01:00.000Z', 20);
  const card = { word: 'ability', cardId: -12345, studyCardId: 'quest-favorite-card', cardOrd: 0, noteId: 0, modelId: 0, audio: [] };
  snapshot.identities = [card];
  snapshot.favoriteCardIds = [card.cardId];
  snapshot.favoriteWords = [card.word];

  await writeOfflineStudySnapshot(snapshot, null, 0);
  const saved = JSON.parse(mockSnapshot!) as OfflineStudyBootstrap;
  expect(saved.favoriteCardIds).toEqual([card.cardId]);
  const { response } = buildOfflineTodayStudy({ ...saved, progress: {} }, { dateKey: snapshot.dateKey });
  expect(response.cards.map(item => item.id)).toContain(card.cardId);

  const invalid = { ...snapshot, progressCursor: '2026-12-06T11:02:00.000Z', identities: [{ ...card, cardId: 0 }] };
  await expect(writeOfflineStudySnapshot(invalid, null, 0)).rejects.toThrow('缺失或重复');
});

test('word ordering uses COCA rank, alphabetization, and a stable random order', () => {
  const cards = ['word-without-a-coca-rank', 'zebra', 'school'].map(word => ({ word, studyCardId: word }));
  expect([...cards].sort(createNewWordComparator('frequency', 'deck')).map(card => card.word))
    .toEqual(['school', 'zebra', 'word-without-a-coca-rank']);
  expect([...cards].sort(createNewWordComparator('alphabetical', 'deck')).map(card => card.word))
    .toEqual(['school', 'word-without-a-coca-rank', 'zebra']);
  expect([...cards].sort(createNewWordComparator('random', 'deck')))
    .toEqual([...cards].reverse().sort(createNewWordComparator('random', 'deck')));
});

test('the offline queue ranks across selected levels and keeps the order for extra cards', () => {
  const snapshot = makeSnapshot('2026-12-06T11:01:00.000Z', 1);
  snapshot.preferences.studyLevels = ['junior', 'senior'];
  snapshot.identities = ['zebra', 'vulnerability', 'abacus'].map((word, index) => ({
    word, cardId: index + 1, studyCardId: word, cardOrd: 0, noteId: 0, modelId: 0, audio: [],
  }));
  const dateKey = snapshot.dateKey;
  expect(buildOfflineTodayStudy(snapshot, { dateKey, newWordOrder: 'frequency' }).response.cards.map(card => card.front))
    .toEqual(['vulnerability']);
  expect(buildOfflineTodayStudy(snapshot, { dateKey, newWordOrder: 'alphabetical' }).response.cards.map(card => card.front))
    .toEqual(['abacus']);
  expect(buildOfflineTodayStudy(snapshot, {
    dateKey, newWordOrder: 'frequency', extraNewCards: 2, excludedCardIds: new Set([2]),
  }).response.cards.map(card => card.front)).toEqual(['zebra', 'abacus']);
});

test('a new preview instance clears old daily counters and retains a pending introduction', async () => {
  await writeOfflineStudySnapshot({ ...makeSnapshot('2026-12-06T11:00:00.000Z', 10), progressScope: 'old-preview' }, null, 0);
  mockDatabase.runAsync.mockClear();
  mockQueue.set('pending-word', JSON.stringify({
    eventId: 'pending-word', userId, deckId: deck.id, cardId: 51, isNew: true,
    dateKey: '2026-12-06', lastReview: 100,
  }));

  await expect(writeOfflineStudySnapshot(
    { ...makeSnapshot('2026-12-06T11:01:00.000Z', 10), progressScope: 'new-preview' }, null, 101,
  )).resolves.toBe(true);

  const writes = mockDatabase.runAsync.mock.calls;
  expect(writes).toContainEqual([expect.stringContaining('DELETE FROM offline_study_introductions'), userId, deck.id, '2026-12-06']);
  expect(writes).toContainEqual([expect.stringContaining('INSERT OR IGNORE INTO offline_study_introductions'), [userId, deck.id, '2026-12-06', 51]]);
  expect(mockQueue.has('pending-word')).toBe(true);
});

test('a study snapshot clears an old favorite only for covered words and respects pending changes', () => {
  const state = new FavoriteState();
  state.receive({ ability: true, unrelated: true, pendingRemove: true }, 0);
  const checkpoint = state.getSnapshot().revision;
  state.mutate('duringread', true);
  const identities = [
    { word: 'ability', cardId: 1 }, { word: 'pendingadd', cardId: 2 }, { word: 'pendingremove', cardId: 3 },
    { word: 'duringread', cardId: 4 },
  ];
  const words = studySnapshotFavoriteFlags(identities, [3], {
    pendingadd: true, pendingremove: false, ...state.wordOverridesSince(checkpoint),
  });
  state.receive(words, checkpoint);
  expect(state.getSnapshot().words).toEqual({
    ability: false, unrelated: true, pendingadd: true, pendingremove: false, duringread: true,
  });
});

test('previously queued cloze attempts finish locally without uploading a rating change', async () => {
  const attempt = {
    kind: 'cloze', eventId: 'cloze-test', reviewEventId: 'review-test', userId, deckId: deck.id,
    word: 'ability', dateKey: '2026-12-06', occurredAt: 1, timezoneOffsetMinutes: 0,
    matched: true, helped: false, revealed: false,
  };
  mockQueue.set(attempt.eventId, JSON.stringify(attempt));

  await flushStudySyncQueue(true);

  expect(mockSaveClozeOutcome).toHaveBeenCalledWith(attempt, { reason: 'unchanged' });
  expect(mockSubmitStudyBatch).not.toHaveBeenCalled();
  expect(mockQueue.size).toBe(0);
  expect(mockDatabase.runAsync.mock.calls.some(([sql]) => sql.includes('offline_study_progress'))).toBe(false);
});

test('delta deletion advances the cursor while keeping the pending card', async () => {
  const base = makeSnapshot('2026-12-06T11:00:00.000Z', 10);
  await writeOfflineStudySnapshot({ ...base, feedCursor: 'base' }, null, 0);
  mockQueue.set('offline-rating', JSON.stringify({
    eventId: 'offline-rating', userId, deckId: deck.id, cardId: 51, isNew: true,
    dateKey: base.dateKey, lastReview: 100,
  }));
  const cached = { identityKey: null, progressScope: null, progressCursor: base.progressCursor!,
    fullProgressAt: null, feedCursor: 'base', hasPhraseProgress: 0 };
  await writeOfflineStudySnapshot({
    ...makeSnapshot('2026-12-06T11:01:00.000Z', 10), feedCursor: 'next',
    progressDelta: true, deletedWords: [51, 52],
  }, cached, 101);
  expect(JSON.parse(mockSnapshot!).feedCursor).toBe('next');
  expect(mockDatabase.runAsync.mock.calls).toContainEqual([
    expect.stringContaining('AND card_id IN'), userId, deck.id, '[52]',
  ]);
  expect(mockQueue.has('offline-rating')).toBe(true);
});
