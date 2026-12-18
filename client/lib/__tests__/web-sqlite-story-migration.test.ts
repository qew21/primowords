import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { openStoryDatabaseAsync } from '../../agent/story-database.web';
import { openAppDatabaseAsync } from '../web-sqlite';

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }), { virtual: true });

const open = jest.requireMock('expo-sqlite').openDatabaseAsync as jest.Mock;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const lock = jest.fn(async (_name: string, _options: object, run: () => Promise<unknown>) => run());

function database() {
  const db = new DatabaseSync(':memory:');
  const beforeCommit = jest.fn();
  return {
    db, beforeCommit,
    // Keep each simulated file alive between opens, even when a handle is closed.
    closeAsync: jest.fn(async () => undefined),
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args),
    getFirstAsync: async (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args),
    withTransactionAsync: async (run: () => Promise<void>) => {
      db.exec('BEGIN');
      try { await run(); beforeCommit(); db.exec('COMMIT'); }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}

let legacy: ReturnType<typeof database>;
let current: ReturnType<typeof database>;
beforeEach(() => {
  legacy = database();
  current = database();
  lock.mockClear();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: { getDirectory: jest.fn() }, locks: { request: lock } } });
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  open.mockReset().mockImplementation(async (name: string) => {
    if (name === 'debug-story-ai-v1.db') return legacy;
    if (name === 'story-ai-v2.db') return current;
    throw new Error('Unexpected database ' + name);
  });
});

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
  current.db.close();
  legacy.db.close();
});

function seedHistory() {
  legacy.db.exec(`
    CREATE TABLE story_threads (account TEXT, id TEXT, title TEXT, PRIMARY KEY (account, id));
    CREATE TABLE story_turns (position INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, request_id TEXT, payload TEXT);
    CREATE INDEX story_turns_order ON story_turns(thread_id, position);
    CREATE TABLE story_preferences (account TEXT PRIMARY KEY, preference TEXT);
    INSERT INTO story_preferences VALUES ('user', '用英文解释');
    INSERT INTO story_threads VALUES ('user', 'practice:353:q1:abc', '读后练习 · 异常的权柄 · 第 1 题');
    INSERT INTO story_turns VALUES (4, 'practice:353:q1:abc', 'turn-4', '{"reply":"Anemo"}');
    INSERT INTO story_turns VALUES (8, 'practice:353:q1:abc', 'turn-8', '{}');
    DELETE FROM story_turns WHERE position = 8;
  `);
}

test('missing OPFS selects IndexedDB for every store and stays there after an upgrade', async () => {
  Reflect.deleteProperty(navigator.storage, 'getDirectory');
  open.mockResolvedValue(current);
  await openAppDatabaseAsync('study-sync-v1.db');
  Object.assign(navigator.storage, { getDirectory: jest.fn() });
  await openAppDatabaseAsync('study-sync-v1.db');
  await openAppDatabaseAsync('reading-progress-v1.db');
  await openStoryDatabaseAsync();
  expect(open.mock.calls.map(([name, , directory]) => [name, directory])).toEqual([
    ['study-sync-v1.db', 'idb-new'], ['study-sync-v1.db', 'idb-use'],
    ['reading-progress-v1.db', 'idb-new'], ['story-ai-v2.db', 'idb-new'],
  ]);
  expect(lock).not.toHaveBeenCalled();
});

test('missing worker sync handles select IndexedDB but permission failures never switch stores', async () => {
  open.mockRejectedValueOnce(new Error('NotAllowedError'));
  await expect(openStoryDatabaseAsync()).rejects.toThrow('NotAllowedError');
  expect(open).toHaveBeenCalledTimes(1);
  open.mockRejectedValueOnce(new Error('Error: ANKI_OPFS_UNSUPPORTED'));
  await openStoryDatabaseAsync();
  expect(open).toHaveBeenLastCalledWith('story-ai-v2.db', expect.anything(), 'idb-new');
});

test('a migrated OPFS installation cannot silently switch to a blank database', async () => {
  localStorage.setItem('custom-anki:web-sqlite-vfs-migration-v1', 'complete');
  Reflect.deleteProperty(navigator.storage, 'getDirectory');
  await expect(openAppDatabaseAsync('study-sync-v1.db')).rejects.toThrow('已有 OPFS');
  expect(open).not.toHaveBeenCalled();
});

test('a failed first IndexedDB open is retryable and does not pin an unusable store', async () => {
  Reflect.deleteProperty(navigator, 'locks');
  open.mockRejectedValueOnce(new Error('QuotaExceededError'));
  await expect(openAppDatabaseAsync('study-sync-v1.db')).rejects.toThrow('QuotaExceededError');
  expect(localStorage.getItem('custom-anki:web-sqlite-backend-v1')).toBeNull();
  open.mockResolvedValueOnce(current);
  await openAppDatabaseAsync('study-sync-v1.db');
  expect(localStorage.getItem('custom-anki:web-sqlite-backend-v1')).toBe('indexeddb');
});

test('migrates AI history once and preserves deleted turn IDs and later edits across reopens', async () => {
  seedHistory();
  const threads = legacy.db.prepare('SELECT * FROM story_threads').all();
  const turns = legacy.db.prepare('SELECT * FROM story_turns').all();
  const first = await openStoryDatabaseAsync();
  expect(lock).toHaveBeenCalledWith(expect.any(String), { mode: 'exclusive' }, expect.any(Function));
  expect(open).toHaveBeenCalledWith('story-ai-v2.db', expect.objectContaining({ enableMultiTabSupport: true }));
  expect(open).toHaveBeenCalledWith('debug-story-ai-v1.db', expect.objectContaining({ closeVfsWhenIdle: true }));
  expect(legacy.closeAsync).toHaveBeenCalled();
  expect(await first.getAllAsync('SELECT * FROM story_threads')).toEqual(threads);
  expect(await first.getAllAsync('SELECT * FROM story_turns INDEXED BY story_turns_order')).toEqual(turns);
  expect(await first.getFirstAsync('SELECT preference FROM story_preferences')).toEqual({ preference: '用英文解释' });
  await first.runAsync("INSERT INTO story_turns(thread_id, request_id, payload) VALUES ('practice:353:q1:abc', 'next', '{}')");
  expect(await first.getFirstAsync("SELECT position FROM story_turns WHERE request_id = 'next'")).toEqual({ position: 9 });
  await first.execAsync("UPDATE story_threads SET title = '更名'");
  await first.closeAsync();

  open.mockClear();
  const reopened = await openStoryDatabaseAsync();
  expect(open.mock.calls.map(([name]) => name)).toEqual(['story-ai-v2.db']);
  expect(await reopened.getFirstAsync('SELECT title FROM story_threads')).toEqual({ title: '更名' });
  expect(legacy.db.prepare('SELECT * FROM story_threads').all()).toEqual(threads);
  expect(legacy.db.prepare('SELECT * FROM story_turns').all()).toEqual(turns);
});

test('interruption rolls back the copied schema, history and completion marker together so retry is safe', async () => {
  seedHistory();
  current.beforeCommit.mockImplementationOnce(() => { throw new Error('Interrupted'); });
  await expect(openStoryDatabaseAsync()).rejects.toThrow();
  expect(current.closeAsync).toHaveBeenCalled();
  expect(current.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 0 });
  expect(current.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([]);
  expect(legacy.db.prepare('SELECT request_id FROM story_turns').all()).toEqual([{ request_id: 'turn-4' }]);
  const retried = await openStoryDatabaseAsync();
  expect(await retried.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 1 });
  expect(await retried.getAllAsync('SELECT request_id FROM story_turns')).toEqual([{ request_id: 'turn-4' }]);
});

test('a clean install records completion without requiring a pre-existing story table', async () => {
  const first = await openStoryDatabaseAsync();
  expect(await first.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 1 });
  await first.closeAsync();
  open.mockClear();
  await openStoryDatabaseAsync();
  expect(open.mock.calls.map(([name]) => name)).toEqual(['story-ai-v2.db']);
});

test('an unmarked nonempty target stays untouched and cannot silently revert to the legacy copy', async () => {
  seedHistory();
  current.db.exec("CREATE TABLE story_threads(title TEXT); INSERT INTO story_threads VALUES ('现有记录')");
  await expect(openStoryDatabaseAsync()).rejects.toThrow();
  expect(open.mock.calls.map(([name]) => name)).toEqual(['story-ai-v2.db']);
  expect(current.db.prepare('SELECT title FROM story_threads').all()).toEqual([{ title: '现有记录' }]);
});
