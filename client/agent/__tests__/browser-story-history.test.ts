jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('expo-sqlite', () => {
  const database = {
    execAsync: jest.fn(async () => undefined),
    runAsync: jest.fn(async () => ({ changes: 1 })),
    getFirstAsync: jest.fn(async () => ({ scope: '{"kind":"attached"}', anchor: null })),
    getAllAsync: jest.fn(async () => []),
    withTransactionAsync: jest.fn(async (operation: () => Promise<void>) => operation()),
    withExclusiveTransactionAsync: jest.fn(async () => {
      throw new Error('withExclusiveTransactionAsync is not supported on web');
    }),
  };
  return { openDatabaseAsync: jest.fn(async () => database), __testDatabase: database };
}, { virtual: true });

import { appendStoryTurn, readStoryScopePreference, readStoryThread, removeStoryThread, saveStoryScopePreference } from '../browser-story-history.web';
import type { StoryTurn } from '../story-agent';

const database = jest.requireMock('expo-sqlite').__testDatabase as {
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
  database.getFirstAsync.mockReset().mockResolvedValue({ scope: '{"kind":"attached"}', anchor: null });
  database.getAllAsync.mockReset().mockResolvedValue([]);
});

test('saves a story turn using the supported web transaction API', async () => {
  await appendStoryTurn('local-user', 'thread-1', 'request-1', { kind: 'attached' }, null, turn);

  expect(database.withTransactionAsync).toHaveBeenCalledTimes(1);
  expect(database.withExclusiveTransactionAsync).not.toHaveBeenCalled();
  expect(database.runAsync).toHaveBeenCalledTimes(2);
  expect(database.runAsync.mock.calls[0][0]).toContain('DO UPDATE SET payload = excluded.payload');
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

  expect(conversation.turns).toEqual([failed]);
  expect(database.getAllAsync.mock.calls[0][0]).toContain('request_id');
});

test('normalizes legacy turns with the database request ID and complete state', async () => {
  database.getAllAsync.mockResolvedValueOnce([{ request_id: 'legacy-request', payload: JSON.stringify(turn) }]);

  const conversation = await readStoryThread('local-user', 'thread-1');

  expect(conversation.turns[0]).toMatchObject({ id: 'legacy-request', status: 'complete' });
});

test('deletes a story thread using the supported web transaction API', async () => {
  await removeStoryThread('local-user', 'thread-1');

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
