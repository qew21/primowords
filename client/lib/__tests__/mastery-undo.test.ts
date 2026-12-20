import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { enqueueUndoableMastery, flushStudySyncQueue, getStudySyncStatus, setStudySyncAccount, syncBeforeMasteryReset } from '../study-sync-queue';
import { hasSeenMasteryPrompt, rememberMasteryPrompt } from '../mastery-prompt';

const db = new DatabaseSync(':memory:');
const mockStorage = new Map<string, string>();
const mockSend = jest.fn(async (reviews: { eventId: string }[]) =>
  reviews.map(({ eventId }) => ({ eventId, status: 200, data: {} })));
const mockDatabase = {
  execAsync: async (sql: string) => db.exec(sql),
  getFirstAsync: async (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) ?? null,
  getAllAsync: async (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params),
  runAsync: async (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params),
  withTransactionAsync: async (run: () => Promise<void>) => {
    db.exec('BEGIN');
    try { await run(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockStorage.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockStorage.set(key, value); },
  multiRemove: jest.fn(),
}), { virtual: true });
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('../web-sqlite', () => ({ openAppDatabaseAsync: async () => mockDatabase }));
jest.mock('../api', () => ({ submitStudyBatch: (reviews: { eventId: string }[]) => mockSend(reviews) }));
jest.mock('../quest-cache', () => ({}));
jest.mock('../study-cloze-state', () => ({}));
jest.mock('../builtin-study-catalog', () => ({}));
jest.mock('../study-api-vocabulary-revision', () => ({}));

const word = {
  eventId: 'w1', userId: 'a', deckId: 'deck', dateKey: '2026-12-20', difficulty: 'easy', isNew: true,
  durationSecs: 10, mastered: true, lastReview: 50, nextReview: 200, reviewCount: 1,
  word: 'ability', cardId: 12, studyCardId: 'w12', intervalDays: 3, easeFactor: 2.5,
} as const;
const phraseId = 'phrase-' + 'a'.repeat(32);
const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
beforeEach(async () => {
  await setStudySyncAccount('a');
  mockSend.mockClear();
  mockStorage.clear();
  for (const table of ['study_sync_queue', 'offline_study_progress', 'offline_study_introductions',
    'offline_study_phrases', 'offline_study_phrase_introductions']) db.exec('DELETE FROM ' + table);
});
afterEach(async () => { jest.restoreAllMocks(); await getStudySyncStatus(); });
afterAll(() => db.close());

test('only an explicit confirmation is remembered for the active account', async () => {
  expect(await hasSeenMasteryPrompt('a')).toBe(false);
  expect(await hasSeenMasteryPrompt('a')).toBe(false);
  await rememberMasteryPrompt('a');
  expect(await hasSeenMasteryPrompt('a')).toBe(true);
  expect(await hasSeenMasteryPrompt('b')).toBe(false);
  mockStorage.set([...mockStorage.keys()][0], 'broken');
  await expect(hasSeenMasteryPrompt('a')).rejects.toThrow('无效');
});

test('a forced flush cannot upload a reversible word, undo also restores the daily quota', async () => {
  const receipt = await enqueueUndoableMastery(word);
  expect((await flushStudySyncQueue(true)).pendingCount).toBe(1);
  expect(mockSend).not.toHaveBeenCalled();
  expect(count('offline_study_introductions')).toBe(1);
  await receipt.undo();
  expect(count('offline_study_progress')).toBe(0);
  expect(count('offline_study_introductions')).toBe(0);
  expect((await flushStudySyncQueue(true)).pendingCount).toBe(0);
  expect(mockSend).not.toHaveBeenCalled();
});

test('relearning from a warm list waits for the matching mark, without flushing for unrelated words', async () => {
  const receipt = await enqueueUndoableMastery(word);
  const target = { kind: 'word', word: 'Ability' } as const;
  await syncBeforeMasteryReset('a', { kind: 'word', word: 'other' });
  await expect(syncBeforeMasteryReset('a', target)).rejects.toThrow('尚未同步');
  expect(mockSend).not.toHaveBeenCalled();
  await receipt.finish();
  await syncBeforeMasteryReset('a', target);
  expect(mockSend).toHaveBeenCalledWith([word]);
  expect(count('study_sync_queue')).toBe(0);
});

test('undo restores exact prior FSRS data without removing an earlier introduction', async () => {
  const before = JSON.stringify({ cardId: word.cardId, reviewCount: 11, fsrsState: { stability: 2.5 }, nextReview: 22 });
  db.prepare('INSERT INTO offline_study_progress VALUES (?,?,?,?)').run('a', 'deck', word.cardId, before);
  db.prepare('INSERT INTO offline_study_introductions VALUES (?,?,?,?)').run('a', 'deck', word.dateKey, word.cardId);
  await (await enqueueUndoableMastery(word)).undo();
  expect(db.prepare('SELECT payload FROM offline_study_progress').get()?.payload).toBe(before);
  expect(count('offline_study_introductions')).toBe(1);
});

test('phrases restore their own progress and do not modify another account', async () => {
  const phrase = { kind: 'phrase', phraseId, phase: 'new', schedulerVersion: 'fsrs', occurredAt: 50,
    eventId: 'p1', userId: 'a', deckId: 'deck', dateKey: word.dateKey, difficulty: 'easy', isNew: true,
    durationSecs: 10, mastered: true } as const;
  const progress = { phraseId, lastReview: 50, nextReview: 200, reviewCount: 1, intervalDays: 3,
    easeFactor: 2.5, difficulty: 'easy', mastered: true, schedulerVersion: 'fsrs' } as const;
  const receipt = await enqueueUndoableMastery(phrase, progress);
  await setStudySyncAccount('b');
  await expect(receipt.undo()).rejects.toThrow('切换');
  expect(count('study_sync_queue')).toBe(1);
  await setStudySyncAccount('a');
  await receipt.undo();
  expect(count('offline_study_phrases')).toBe(0);
  expect(count('offline_study_phrase_introductions')).toBe(0);
});

test('a more recent change prevents undo and rolls back deletion of the queued event', async () => {
  const receipt = await enqueueUndoableMastery(word);
  db.exec("UPDATE offline_study_progress SET payload = 'newer'");
  await expect(receipt.undo()).rejects.toThrow('已变更');
  expect(count('study_sync_queue')).toBe(1);
  expect(db.prepare('SELECT payload FROM offline_study_progress').get()?.payload).toBe('newer');
});

test.each(['deadline', 'next rating'])('on %s sync sends the original payload exactly once without a UI marker', async mode => {
  const receipt = await enqueueUndoableMastery(word);
  if (mode === 'deadline') jest.spyOn(Date, 'now').mockReturnValue(receipt.deadline);
  else await receipt.finish();
  await flushStudySyncQueue(true);
  await flushStudySyncQueue(true);
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(mockSend).toHaveBeenCalledWith([word]);
  await expect(receipt.undo()).rejects.toThrow('已提交');
  expect(count('offline_study_progress')).toBe(1);
});
