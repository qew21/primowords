jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('../../lib/web-sqlite', () => {
  const database = {
    execAsync: jest.fn(async () => undefined),
    runAsync: jest.fn(async () => ({ changes: 1 })),
    getFirstAsync: jest.fn(async () => ({ scope: '{"kind":"attached"}', anchor: null, updatedAt: 100 })),
    getAllAsync: jest.fn(async () => []),
    withTransactionAsync: jest.fn(async (operation: () => Promise<void>) => operation()),
    withExclusiveTransactionAsync: jest.fn(async () => {
      throw new Error('withExclusiveTransactionAsync is not supported on web');
    }),
  };
  return { openStoryDatabaseAsync: jest.fn(async () => database), __testDatabase: database };
});

import { memoryErrorMessage, StoryMemoryValidationError, appendStoryTurn, listPracticeQuestionsWithHistory, readStoryScopePreference, readStoryThread, removeStoryThread, saveStoryScopePreference } from '../browser-story-history.web';
import type { StoryTurn } from '../story-agent';

const database = jest.requireMock('../../lib/web-sqlite').__testDatabase as {
  execAsync: jest.Mock;
  runAsync: jest.Mock;
  withTransactionAsync: jest.Mock;
  withExclusiveTransactionAsync: jest.Mock;
  getFirstAsync: jest.Mock;
  getAllAsync: jest.Mock;
};

const turn: StoryTurn = {
  question: 'What happened to Venti?',
  reply: 'The local history test response.',
  scopeKey: 'attached',
  tools: [],
  requests: [],
  provider: 'DeepSeek',
  model: 'deepseek-flash',
};

beforeEach(() => {
  database.execAsync.mockClear();
  database.runAsync.mockClear();
  database.withTransactionAsync.mockClear();
  database.withExclusiveTransactionAsync.mockClear();
  database.getFirstAsync.mockReset().mockResolvedValue({ scope: '{"kind":"attached"}', anchor: null, updatedAt: 100 });
  database.getAllAsync.mockReset().mockResolvedValue([]);
});

test('saves a story turn using the supported web transaction API', async () => {
  await appendStoryTurn('local-user', 'thread-1', 'request-1', { kind: 'attached' }, null, turn, null);

  expect(database.withTransactionAsync).toHaveBeenCalledTimes(1);
  expect(database.withExclusiveTransactionAsync).not.toHaveBeenCalled();
  expect(database.runAsync).toHaveBeenCalledTimes(3);
  expect(database.runAsync.mock.calls[0][0]).toContain('DO NOTHING');
  expect(database.runAsync.mock.calls[1][0]).toContain('DO UPDATE SET payload = excluded.payload');
});

test('reads and preserves failed turns with their retry identity and timestamp', async () => {
  const failed: StoryTurn = {
    ...turn,
    id: 'failed-request',
    status: 'failed',
    createdAt: 1_795_000_000_000,
    updatedAt: 1_795_000_001_000,
    error: '本地任务索引损坏，可以重试。',
    reply: '',
    scope: { kind: 'attached' },
    anchor: null,
  };
  database.getAllAsync.mockResolvedValueOnce([{ request_id: 'failed-request', payload: JSON.stringify(failed) }]);

  const conversation = await readStoryThread('local-user', 'thread-1');

  expect(database.withTransactionAsync).toHaveBeenCalledTimes(1);
  expect(conversation.updatedAt).toBe(100);
  expect(conversation.turns).toEqual([failed]);
  expect(database.getAllAsync.mock.calls[0][0]).toContain('request_id');
});

test('normalizes legacy turns with the database request ID and complete state', async () => {
  database.getAllAsync.mockResolvedValueOnce([{ request_id: 'legacy-request', payload: JSON.stringify(turn) }]);

  const conversation = await readStoryThread('local-user', 'thread-1');

  expect(conversation.turns[0]).toMatchObject({ id: 'legacy-request', status: 'complete' });
});

test('deletes a story thread using the supported web transaction API', async () => {
  await removeStoryThread('local-user', 'thread-1', 100);

  expect(database.withTransactionAsync).toHaveBeenCalledTimes(1);
  expect(database.withExclusiveTransactionAsync).not.toHaveBeenCalled();
  expect(database.runAsync).toHaveBeenCalledTimes(2);
});

test('reads the remembered story range and acknowledged content version', async () => {
  database.getFirstAsync.mockResolvedValueOnce({ through: '7.1.0', acknowledgedLatest: '7.2.0' });

  await expect(readStoryScopePreference('local-user')).resolves.toEqual({ through: '7.1.0', acknowledgedLatest: '7.2.0' });
});

test('persists an explicit story range selection for the account', async () => {
  await saveStoryScopePreference('local-user', { through: '7.1.0', acknowledgedLatest: '7.2.0' });

  expect(database.runAsync).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO story_scope_preferences'), 'local-user', '7.1.0', '7.2.0',
  );
  expect(database.runAsync.mock.calls[0][0]).toContain('ON CONFLICT(account) DO UPDATE');
});

const exercise = {
  questId: 353, questTitle: '异常的权柄', questionId: 'q1', question: 'What power did the Traveler gain?',
  translation: '旅行者获得了什么力量？', reference: 'Anemo.', evidence: ['Paimon: Anemo!'],
};

test('stores a reading conversation with a recognizable title and reopens it in tutor mode', async () => {
  const id = 'practice:353:q1:unique';
  const message = { ...turn, question: '风元素', practice: exercise, scopeKey: 'practice:353:q1', id: 'u1', status: 'complete' as const };
  await appendStoryTurn('local-user', id, 'u1', { kind: 'version', through: '≤1.4.0' }, null, message, null);
  expect(database.runAsync.mock.calls[0][3]).toBe('读后练习 · 异常的权柄 · 第 1 题');
  database.getAllAsync.mockResolvedValueOnce([{ request_id: 'u1', payload: JSON.stringify(message) }]);
  expect((await readStoryThread('local-user', id)).turns).toEqual([message]);
});

test('blocks a broken exercise record instead of switching to story chat', async () => {
  database.getAllAsync.mockResolvedValueOnce([{ request_id: 'u1', payload: JSON.stringify(turn) }]);
  await expect(readStoryThread('local-user', 'practice:353:q1:unique')).rejects.toThrow('练习对话');
  await expect(appendStoryTurn('local-user', 'practice:353:q2:unique', 'u1', { kind: 'attached' }, null,
    { ...turn, practice: exercise }, null)).rejects.toThrow('练习对话');
  expect(database.runAsync).not.toHaveBeenCalled();
});

test('checks all six continue buttons in one account and quest scoped query', async () => {
  database.getAllAsync.mockResolvedValueOnce([{ questionId: 'q2' }, { questionId: 'q5' }]);
  await expect(listPracticeQuestionsWithHistory('local-user', 353)).resolves.toEqual(new Set(['q2', 'q5']));
  expect(database.getAllAsync).toHaveBeenCalledTimes(1);
  expect(database.getAllAsync).toHaveBeenCalledWith(
    expect.stringContaining('SELECT DISTINCT'), 'practice:353:'.length + 1, 'local-user', 'practice:353:q[1-6]:*',
  );
});

test('only memory validation errors expose their messages in the editor', () => {
  expect(memoryErrorMessage(new StoryMemoryValidationError('已有相同的记忆。'))).toBe('已有相同的记忆。');
  expect(memoryErrorMessage(new Error('sqlite3_open_v2: private diagnostic'))).toBe('请稍后重试。');
});

test('saves the current thread and account together, preserving a concrete retrieval version', async () => {
  const preference = { through: '7.3.0', acknowledgedLatest: '7.3.0', followLatest: true as const };
  const scope = { kind: 'version' as const, through: '7.3.0', followLatest: true as const };
  const current = { id: 'thread', updatedAt: 100, scope, anchor: null };
  const revision = await saveStoryScopePreference('user', preference, current);
  expect(revision).toBeGreaterThan(100);
  expect(database.runAsync).toHaveBeenNthCalledWith(1, expect.stringContaining('UPDATE story_threads'),
    revision, JSON.stringify(scope), null, 'user', 'thread', 100);
  expect(database.runAsync).toHaveBeenNthCalledWith(2, expect.stringContaining('INSERT INTO story_scope_preferences'),
    'user', '@latest', '7.3.0');
  database.getFirstAsync.mockResolvedValueOnce({ through: '@latest', acknowledgedLatest: '7.3.0' });
  await expect(readStoryScopePreference('user')).resolves.toEqual(preference);
  database.runAsync.mockClear().mockResolvedValueOnce({ changes: 0 });
  await expect(saveStoryScopePreference('user', preference, current)).rejects.toThrow();
  expect(database.runAsync).toHaveBeenCalledTimes(1);
});
