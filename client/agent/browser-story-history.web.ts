import { openDatabaseAsync } from 'expo-sqlite';
import type { StoryAnchor, StoryScope, StoryTurn } from './story-agent';
import type { StoryScopePreference } from './story-scope';
import { withPlatformTransactionAsync } from '../lib/sqlite-transaction';

export type StoryThread = { id: string; title: string; updatedAt: number };
export type StoryConversation = { scope: StoryScope; anchor: StoryAnchor | null; turns: StoryTurn[] };
let database: ReturnType<typeof openDatabaseAsync> | undefined;
let operations: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const work = operations.then(operation);
  operations = work.catch(() => undefined);
  return work;
}

function storyDatabase() {
  database ??= openDatabaseAsync('debug-story-ai-v1.db').then(async db => {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS story_threads (
        account TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, updated_at INTEGER NOT NULL,
        scope TEXT NOT NULL, anchor TEXT,
        PRIMARY KEY (account, id)
      );
      CREATE INDEX IF NOT EXISTS story_threads_recency ON story_threads(account, updated_at DESC);
      CREATE TABLE IF NOT EXISTS story_turns (
        position INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, thread_id TEXT NOT NULL,
        request_id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(account, thread_id, request_id)
      );
      CREATE INDEX IF NOT EXISTS story_turns_order ON story_turns(account, thread_id, position);
      CREATE TABLE IF NOT EXISTS story_preferences (account TEXT PRIMARY KEY NOT NULL, preference TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS story_scope_preferences (
        account TEXT PRIMARY KEY NOT NULL, through_version TEXT NOT NULL, acknowledged_latest_version TEXT NOT NULL
      );
    `);
    return db;
  }).catch(error => { database = undefined; throw error; });
  return database;
}

export async function listStoryThreads(account: string) {
  return serialize(async () => (await storyDatabase()).getAllAsync<StoryThread>(
    'SELECT id, title, updated_at AS updatedAt FROM story_threads WHERE account = ? ORDER BY updated_at DESC', account,
  ));
}

export async function readStoryThread(account: string, id: string): Promise<StoryConversation> {
  return serialize(async () => {
    const db = await storyDatabase();
    const thread = await db.getFirstAsync<{ scope: string; anchor: string | null }>(
      'SELECT scope, anchor FROM story_threads WHERE account = ? AND id = ?', account, id,
    );
    if (!thread) throw new Error('找不到这条对话，请刷新历史。');
    const turns = await db.getAllAsync<{ request_id: string; payload: string }>(
      'SELECT request_id, payload FROM story_turns WHERE account = ? AND thread_id = ? ORDER BY position', account, id,
    );
    const scope: StoryScope = JSON.parse(thread.scope);
    const anchor: StoryAnchor | null = thread.anchor === null ? null : JSON.parse(thread.anchor);
    if ((scope?.kind !== 'attached' && (scope?.kind !== 'version' || !scope.through))
      || (anchor && (!Number.isSafeInteger(anchor.questId) || !anchor.itemId))) {
      throw new Error('对话的剧情范围无法读取，原记录已保留。');
    }
    return {
      scope, anchor, turns: turns.map(({ request_id, payload }) => {
        const turn = JSON.parse(payload) as StoryTurn;
        if (!turn || typeof turn.question !== 'string' || typeof turn.reply !== 'string'
          || typeof turn.scopeKey !== 'string' || !Array.isArray(turn.tools) || !Array.isArray(turn.requests)
          || (turn.status !== undefined && turn.status !== 'complete' && turn.status !== 'failed')
          || (turn.status === 'failed' && typeof turn.error !== 'string')
          || (turn.status !== 'failed' && !turn.reply.trim())) {
          throw new Error('对话记录无法读取，原记录已保留。');
        }
        return { ...turn, id: turn.id || request_id, status: turn.status ?? 'complete' };
      }),
    };
  });
}

export async function appendStoryTurn(
  account: string, id: string, requestId: string, scope: StoryScope, anchor: StoryAnchor | null, turn: StoryTurn,
) {
  return serialize(async () => {
    const db = await storyDatabase();
    await withPlatformTransactionAsync(db, async txn => {
      const write = await txn.runAsync(
        'INSERT INTO story_turns(account, thread_id, request_id, payload) VALUES (?, ?, ?, ?) ON CONFLICT(account, thread_id, request_id) DO UPDATE SET payload = excluded.payload',
        account, id, requestId, JSON.stringify(turn),
      );
      if (!write.changes) return;
      await txn.runAsync(`
        INSERT INTO story_threads(account, id, title, updated_at, scope, anchor) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(account,id) DO UPDATE SET updated_at=excluded.updated_at, scope=excluded.scope, anchor=excluded.anchor
      `, account, id, turn.question.slice(0, 60), Date.now(), JSON.stringify(scope), anchor ? JSON.stringify(anchor) : null);
    });
  });
}

export async function removeStoryThread(account: string, id: string) {
  return serialize(async () => {
    const db = await storyDatabase();
    await withPlatformTransactionAsync(db, async txn => {
      await txn.runAsync('DELETE FROM story_turns WHERE account = ? AND thread_id = ?', account, id);
      await txn.runAsync('DELETE FROM story_threads WHERE account = ? AND id = ?', account, id);
    });
  });
}

export async function readStoryPreference(account: string) {
  return serialize(async () => {
    const row = await (await storyDatabase()).getFirstAsync<{ preference: string }>(
      'SELECT preference FROM story_preferences WHERE account = ?', account,
    );
    return row?.preference ?? '';
  });
}

export async function saveStoryPreference(account: string, preference: string) {
  return serialize(async () => {
    const db = await storyDatabase();
    await db.runAsync(
      'INSERT INTO story_preferences(account, preference) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET preference = excluded.preference',
      account, preference,
    );
  });
}

export async function readStoryScopePreference(account: string): Promise<StoryScopePreference | null> {
  return serialize(async () => {
    const row = await (await storyDatabase()).getFirstAsync<{ through: string; acknowledgedLatest: string }>(
      'SELECT through_version AS through, acknowledged_latest_version AS acknowledgedLatest FROM story_scope_preferences WHERE account = ?', account,
    );
    if (!row) return null;
    if (typeof row.through !== 'string' || !row.through || typeof row.acknowledgedLatest !== 'string' || !row.acknowledgedLatest) {
      throw new Error('已保存的剧情范围格式无效，原记录已保留。');
    }
    return { through: row.through, acknowledgedLatest: row.acknowledgedLatest };
  });
}

export async function saveStoryScopePreference(account: string, preference: StoryScopePreference) {
  return serialize(async () => {
    const through = preference.through.trim();
    const acknowledgedLatest = preference.acknowledgedLatest.trim();
    if (!through || !acknowledgedLatest) throw new Error('剧情范围版本无效，未保存。');
    await (await storyDatabase()).runAsync(
      'INSERT INTO story_scope_preferences(account, through_version, acknowledged_latest_version) VALUES (?, ?, ?) ON CONFLICT(account) DO UPDATE SET through_version = excluded.through_version, acknowledged_latest_version = excluded.acknowledged_latest_version',
      account, through, acknowledgedLatest,
    );
  });
}
