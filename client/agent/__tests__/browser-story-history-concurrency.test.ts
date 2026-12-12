jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('../../lib/web-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const database = new DatabaseSync(':memory:');
  return { database, openStoryDatabaseAsync: async () => ({
    execAsync: async (sql: string) => database.exec(sql),
    getFirstAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).get(...values) ?? null,
    getAllAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).all(...values),
    runAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).run(...values),
    withTransactionAsync: async (operation: () => Promise<void>) => {
      database.exec('BEGIN');
      try { await operation(); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  }) };
});

import {
  appendStoryTurn, assertStoryThreadCurrent, listStoryThreads, readStoryPreference, readStoryThread,
  removeStoryThread, saveStoryPreference, StoryHistoryConflictError, StoryPreferenceConflictError,
} from '../browser-story-history.web';
import type { StoryTurn } from '../story-agent';

const database = jest.requireMock('../../lib/web-sqlite').database;
const turn: StoryTurn = {
  question: 'What did the Traveler gain?', reply: 'Anemo.', status: 'complete', scopeKey: 'attached',
  tools: [], requests: [], provider: 'AMD Radeon', model: 'DeepSeek-V4.1-Flash',
};

function save(account: string, request: string, expected: number | null, payload = turn) {
  return appendStoryTurn(account, 'thread', request, { kind: 'attached' }, null, payload, expected);
}

afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => database.close());

test('a deleted conversation cannot be resent or resurrected by a late answer from another tab', async () => {
  await assertStoryThreadCurrent('deleted', 'thread', null);
  const initial = await save('deleted', 'first', null);
  await assertStoryThreadCurrent('deleted', 'thread', initial);
  await expect(assertStoryThreadCurrent('deleted', 'thread', null)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(save('deleted', 'collision', null)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await removeStoryThread('deleted', 'thread', initial);
  await expect(assertStoryThreadCurrent('deleted', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(save('deleted', 'late', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(readStoryThread('deleted', 'thread')).rejects.toBeInstanceOf(StoryHistoryConflictError);
  expect(await listStoryThreads('deleted')).toEqual([]);
  expect(database.prepare('SELECT request_id FROM story_turns WHERE account = ?').all('deleted')).toEqual([]);
});

test('two tabs retrying one failure cannot replace a successful answer or delete the newer history', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  const failed = { ...turn, reply: '', status: 'failed' as const, error: 'timeout' };
  const initial = await save('retry', 'r1', null, failed);
  const otherTab = await readStoryThread('retry', 'thread');
  const afterRetry = await save('retry', 'r1', initial);
  expect(afterRetry).toBe(initial + 1);
  await expect(save('retry', 'r1', otherTab.updatedAt, failed)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(removeStoryThread('retry', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(assertStoryThreadCurrent('retry', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  now.mockReturnValue(900);
  const next = await save('retry', 'r2', afterRetry, { ...turn, question: 'Why?' });
  expect(next).toBe(afterRetry + 1);
  const history = await readStoryThread('retry', 'thread');
  expect(history.updatedAt).toBe(next);
  expect(history.turns.map(item => [item.id, item.status])).toEqual([['r1', 'complete'], ['r2', 'complete']]);
  expect(await listStoryThreads('retry')).toEqual([{ id: 'thread', title: turn.question, updatedAt: next }]);
});

test('a failed turn insert rolls back the claimed thread revision and permits a local save retry', async () => {
  const initial = await save('rollback', 'r1', null);
  database.exec(`
    CREATE TRIGGER reject_turn BEFORE INSERT ON story_turns
    WHEN NEW.account = 'rollback' BEGIN SELECT RAISE(ABORT, 'write interrupted'); END;
  `);
  try {
    await expect(save('rollback', 'r2', initial)).rejects.toThrow('write interrupted');
    await assertStoryThreadCurrent('rollback', 'thread', initial);
    expect((await readStoryThread('rollback', 'thread')).turns).toHaveLength(1);
  } finally { database.exec('DROP TRIGGER reject_turn'); }
  expect(await save('rollback', 'r2', initial)).toBeGreaterThan(initial);
});

test('a stale preference draft cannot overwrite another tab’s edits or restore a cleared preference', async () => {
  expect(await readStoryPreference('preferences')).toBe('');
  await saveStoryPreference('preferences', 'Keep it short.', '');
  await expect(saveStoryPreference('preferences', 'Old draft', '')).rejects.toBeInstanceOf(StoryPreferenceConflictError);
  await saveStoryPreference('preferences', '', 'Keep it short.');
  await expect(saveStoryPreference('preferences', 'Stale', 'Keep it short.')).rejects.toBeInstanceOf(StoryPreferenceConflictError);
  expect(await readStoryPreference('preferences')).toBe('');
  await saveStoryPreference('preferences', 'Explain in English.', '');
  expect(await readStoryPreference('preferences')).toBe('Explain in English.');
  expect(await readStoryPreference('another-account')).toBe('');
});
