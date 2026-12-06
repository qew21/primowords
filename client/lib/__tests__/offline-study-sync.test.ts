import { flushStudySyncQueue, setStudySyncAccount, writeOfflineStudySnapshot } from '../study-sync-queue';
import { STUDY_VOCABULARY_REVISION } from '../study-vocabulary-revision.generated';
import type { OfflineStudyBootstrap } from '../../../shared/offline-study';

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
  runAsync: jest.fn(async (sql: string, ...params: string[]) => {
    if (sql.includes('INSERT OR REPLACE INTO offline_study_state')) mockSnapshot = params[2];
    if (sql.includes('DELETE FROM study_sync_queue')) mockQueue.delete(params[0]);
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
