import { openStoryDatabaseAsync } from '../lib/web-sqlite';
import type { StoryAnchor, StoryScope, StoryTurn } from './story-agent';
import type { StoryScopePreference } from './story-scope';
import { withPlatformTransactionAsync } from '../lib/sqlite-transaction';
import { storyInterestTopic, storyMemoryNote, storyMemoryTextKey, storyMemoryTextLimit, STORY_MEMORY_TEXT_LIMIT, STORY_MEMORY_TOTAL_LIMIT, type StoryMemory, type StoryMemoryEntry } from './story-memory';
import { practiceQuestPrefix, storyThreadTitle, threadForRoute, validateThreadPractice } from './reading-conversations';
import { storyKeywords } from './story-retrieval';
import { lightTurnProjection, loadTurnDiagnostics, migrateDiagnosticBatch, pruneDiagnostics, saveTurnDiagnostics, storyDiagnosticSchema } from './story-diagnostics.web';

export { STORY_DIAGNOSTIC_LIMITS } from './story-diagnostics.web';
export const STORY_THREAD_PAGE_SIZE = 30;
export const STORY_TURN_PAGE_SIZE = 20;
export type StoryThread = { id: string; title: string; updatedAt: number };
export type StoryConversation = {
  scope: StoryScope; anchor: StoryAnchor | null; turns: StoryTurn[]; updatedAt: number; beforePosition: number | null;
};
export class StoryMemoryValidationError extends Error {}

export function memoryErrorMessage(error: unknown) {
  return error instanceof StoryMemoryValidationError ? error.message : '请稍后重试。';
}

export class StoryHistoryConflictError extends Error {
  constructor() {
    super('这条对话已在其他页面更新或删除，请重新打开历史。');
  }
}
export class StoryPreferenceConflictError extends Error {
  constructor() {
    super('通用对话偏好已在其他页面更改，请重新打开偏好后再编辑。');
  }
}
let database: ReturnType<typeof openStoryDatabaseAsync> | undefined;
let operations: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const work = operations.then(operation);
  operations = work.catch(() => undefined);
  return work;
}

function storyDatabase() {
  database ??= openStoryDatabaseAsync().then(async db => {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS story_threads (
        account TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, updated_at INTEGER NOT NULL,
        scope TEXT NOT NULL, anchor TEXT,
        PRIMARY KEY (account, id)
      );
      CREATE INDEX IF NOT EXISTS story_threads_recency ON story_threads(account, updated_at DESC);
      CREATE INDEX IF NOT EXISTS story_threads_page ON story_threads(account, updated_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS story_turns (
        position INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, thread_id TEXT NOT NULL,
        request_id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(account, thread_id, request_id)
      );
      CREATE INDEX IF NOT EXISTS story_turns_order ON story_turns(account, thread_id, position);
      ${storyDiagnosticSchema}
      CREATE TABLE IF NOT EXISTS story_preferences (account TEXT PRIMARY KEY NOT NULL, preference TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS story_scope_preferences (
        account TEXT PRIMARY KEY NOT NULL, through_version TEXT NOT NULL, acknowledged_latest_version TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS story_memory_entries (
        account TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('interest', 'english')),
        text TEXT NOT NULL, text_key TEXT NOT NULL, entity_id TEXT,
        PRIMARY KEY (account, id), UNIQUE (account, kind, text_key), UNIQUE (account, kind, entity_id)
      );
      CREATE TABLE IF NOT EXISTS story_memory_settings (
        account TEXT PRIMARY KEY NOT NULL, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
      );
    `);
    // Defer the first legacy batch until the foreground operation has
    // completed. A failed background pass is retried by explicit requests.
    if (typeof window !== 'undefined') {
      void finishDiagnosticMigration().catch(error => console.warn('[AI] 旧版处理记录迁移暂停，请重新打开处理过程重试。', error));
    }
    return db;
  }).catch(error => { database = undefined; throw error; });
  return database;
}

let migration: Promise<void> | undefined;
function finishDiagnosticMigration() {
  migration ??= (async () => {
    while (await serialize(async () => migrateDiagnosticBatch(await storyDatabase()))) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  })().finally(() => { migration = undefined; });
  return migration;
}

export async function readStoryDiagnostics(account: string, threadId: string, requestId: string) {
  await finishDiagnosticMigration();
  return serialize(async () => loadTurnDiagnostics(await storyDatabase(), account, threadId, requestId));
}

export async function readStoryDiagnosticStats(account: string) {
  await finishDiagnosticMigration();
  return serialize(async () => {
    const db = await storyDatabase();
    await pruneDiagnostics(db, account);
    const row = await db.getFirstAsync<{ count: number; bytes: number }>(
      'SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS bytes FROM story_diagnostics WHERE account = ?', account,
    );
    if (!row || !Number.isSafeInteger(row.count) || !Number.isSafeInteger(row.bytes)) {
      throw new Error('无法确认本机处理记录用量，请重试。');
    }
    return row;
  });
}

export async function clearStoryDiagnostics(account: string) {
  await finishDiagnosticMigration();
  await serialize(async () => (await storyDatabase()).runAsync('DELETE FROM story_diagnostics WHERE account = ?', account));
}

export async function listStoryThreadPage(account: string, after?: StoryThread) {
  return serialize(async () => {
    const rows = await (await storyDatabase()).getAllAsync<StoryThread>(`
      SELECT id, title, updated_at AS updatedAt FROM story_threads WHERE account = ?
      ${after ? 'AND (updated_at, id) < (?, ?)' : ''}
      ORDER BY updated_at DESC, id DESC LIMIT ?
    `, account, ...(after ? [after.updatedAt, after.id] : []), STORY_THREAD_PAGE_SIZE + 1);
    return { threads: rows.slice(0, STORY_THREAD_PAGE_SIZE), hasMore: rows.length > STORY_THREAD_PAGE_SIZE };
  });
}

export async function resolveStoryThread(account: string, target?: { questId: number; questionId: string }, conversation?: string) {
  if (conversation === 'new') return;
  return serialize(async () => {
    const predicate = conversation !== undefined ? 'id = ?' : target ? 'id GLOB ?' : 'id NOT GLOB ?';
    const value = conversation ?? (target ? practiceQuestPrefix(target.questId) + target.questionId + ':*' : 'practice:*');
    const rows = await (await storyDatabase()).getAllAsync<{ id: string }>(`
      SELECT id FROM story_threads WHERE account = ? AND ${predicate} ORDER BY updated_at DESC, id DESC LIMIT 1
    `, account, value);
    return threadForRoute(rows, target, conversation);
  });
}

// One indexed lookup for the current quest. Do not load the conversation
// payloads or copy a separate completion flag that could outlive a deletion.
export async function listPracticeQuestionsWithHistory(account: string, questId: number) {
  const prefix = practiceQuestPrefix(questId);
  const rows = await serialize(async () => (await storyDatabase()).getAllAsync<{ questionId: string }>(
    'SELECT DISTINCT substr(id, ?, 2) AS questionId FROM story_threads WHERE account = ? AND id GLOB ?',
    prefix.length + 1, account, prefix + 'q[1-6]:*',
  ));
  return new Set(rows.map(row => row.questionId));
}

function checkRevision(updatedAt: number) {
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0 || updatedAt >= Number.MAX_SAFE_INTEGER) {
    throw new Error('对话版本无法读取，原记录已保留。');
  }
}

// Check before sending any existing context. The write transaction checks
// again because another tab can change the thread while the model is running.
export async function assertStoryThreadCurrent(account: string, id: string, expectedUpdatedAt: number | null) {
  if (expectedUpdatedAt !== null) checkRevision(expectedUpdatedAt);
  return serialize(async () => {
    const current = await (await storyDatabase()).getFirstAsync<{ updatedAt: number }>(
      'SELECT updated_at AS updatedAt FROM story_threads WHERE account = ? AND id = ?', account, id,
    );
    if ((current === null ? null : current.updatedAt) !== expectedUpdatedAt) throw new StoryHistoryConflictError();
  });
}

type StoredTurn = { position: number; request_id: string; payload: string };

function decodeTurns(id: string, rows: StoredTurn[]): StoryTurn[] {
  const turns = rows.map(({ request_id, payload }) => {
    const turn = JSON.parse(payload) as StoryTurn;
    if (!turn || typeof turn.question !== 'string' || typeof turn.reply !== 'string'
      || typeof turn.scopeKey !== 'string' || !Array.isArray(turn.tools) || !Array.isArray(turn.requests)
      || (turn.status !== undefined && turn.status !== 'complete' && turn.status !== 'failed')
      || (turn.status === 'failed' && typeof turn.error !== 'string')
      || (turn.status !== 'failed' && !turn.reply.trim())) {
      throw new Error('对话记录无法读取，原记录已保留。');
    }
    return { ...turn, id: request_id, status: turn.status ?? 'complete' };
  });
  if (turns.length) validateThreadPractice(id, turns);
  return turns;
}

// The visible page is not the context window. Skip failures and unrelated
// scopes in SQLite, and cut off a retry at the original position.
export async function readStoryContext(
  account: string, id: string, expectedUpdatedAt: number | null, pending: StoryTurn, retryRequestId?: string,
): Promise<StoryTurn[]> {
  validateThreadPractice(id, [pending]);
  if (expectedUpdatedAt !== null) checkRevision(expectedUpdatedAt);
  return serialize(async () => {
    const db = await storyDatabase();
    let rows: StoredTurn[] = [];
    await withPlatformTransactionAsync(db, async txn => {
      const current = await txn.getFirstAsync<{ updatedAt: number }>(
        'SELECT updated_at AS updatedAt FROM story_threads WHERE account = ? AND id = ?', account, id,
      );
      if ((current === null ? null : current.updatedAt) !== expectedUpdatedAt) throw new StoryHistoryConflictError();
      if (!current) {
        if (retryRequestId !== undefined) throw new StoryHistoryConflictError();
        return;
      }
      let before: number | undefined;
      if (retryRequestId !== undefined) {
        const retry = await txn.getFirstAsync<{ position: number }>(`
          SELECT position FROM story_turns WHERE account = ? AND thread_id = ? AND request_id = ?
          AND json_extract(payload, '$.status') = 'failed'
        `, account, id, retryRequestId);
        if (!retry) throw new StoryHistoryConflictError();
        before = retry.position;
      }
      const item = pending.practice;
      const match = item
        ? "json_extract(payload, '$.practice.questId') = ? AND json_extract(payload, '$.practice.questionId') = ? AND json_extract(payload, '$.practice.question') = ?"
        : "json_extract(payload, '$.practice') IS NULL AND json_extract(payload, '$.anchorItemId') IS ?";
      rows = await txn.getAllAsync<StoredTurn>(`
        SELECT ${lightTurnProjection} FROM story_turns WHERE account = ? AND thread_id = ?
        ${before === undefined ? '' : 'AND position < ?'}
        AND COALESCE(json_extract(payload, '$.status'), 'complete') = 'complete'
        AND json_extract(payload, '$.scopeKey') = ? AND ${match}
        ORDER BY position DESC LIMIT ?
      `, account, id, ...(before === undefined ? [] : [before]), pending.scopeKey,
      ...(item ? [item.questId, item.questionId, item.question] : [pending.anchorItemId ?? null]), item ? 2 : 4);
    });
    return decodeTurns(id, rows.reverse());
  });
}

export async function readStoryThread(
  account: string, id: string, older?: { beforePosition: number; expectedUpdatedAt: number },
): Promise<StoryConversation> {
  if (older && (!Number.isSafeInteger(older.beforePosition) || older.beforePosition < 1)) {
    throw new Error('对话位置无效，请重新打开历史。');
  }
  return serialize(async () => {
    const db = await storyDatabase();
    // The revision must identify the exact snapshot used for follow-up questions.
    let thread!: { scope: string; anchor: string | null; updatedAt: number };
    let turns!: StoredTurn[];
    await withPlatformTransactionAsync(db, async txn => {
      const row = await txn.getFirstAsync<typeof thread>(
        'SELECT scope, anchor, updated_at AS updatedAt FROM story_threads WHERE account = ? AND id = ?', account, id,
      );
      if (!row || (older && row.updatedAt !== older.expectedUpdatedAt)) throw new StoryHistoryConflictError();
      checkRevision(row.updatedAt);
      thread = row;
      turns = await txn.getAllAsync<StoredTurn>(`
        SELECT ${lightTurnProjection} FROM story_turns WHERE account = ? AND thread_id = ?
        ${older ? 'AND position < ?' : ''} ORDER BY position DESC LIMIT ?
      `, account, id, ...(older ? [older.beforePosition] : []), STORY_TURN_PAGE_SIZE + 1);
    });
    const scope: StoryScope = JSON.parse(thread.scope);
    const anchor: StoryAnchor | null = thread.anchor === null ? null : JSON.parse(thread.anchor);
    if ((scope?.kind !== 'attached' && (scope?.kind !== 'version' || !scope.through))
      || (scope.kind === 'version' && scope.followLatest !== undefined && scope.followLatest !== true)
      || (anchor && (!Number.isSafeInteger(anchor.questId) || !anchor.itemId))) {
      throw new Error('对话的剧情范围无法读取，原记录已保留。');
    }
    if (!turns.length) throw new Error('找不到对话内容，请重新打开历史。');
    const beforePosition = turns.length > STORY_TURN_PAGE_SIZE ? turns[STORY_TURN_PAGE_SIZE - 1].position : null;
    const messages = decodeTurns(id, turns.slice(0, STORY_TURN_PAGE_SIZE).reverse());
    return { scope, anchor, turns: messages, updatedAt: thread.updatedAt, beforePosition };
  });
}

export async function appendStoryTurn(
  account: string, id: string, requestId: string, scope: StoryScope, anchor: StoryAnchor | null, turn: StoryTurn,
  expectedUpdatedAt: number | null,
) {
  return serialize(async () => {
    validateThreadPractice(id, [turn]);
    if (expectedUpdatedAt !== null) checkRevision(expectedUpdatedAt);
    const updatedAt = expectedUpdatedAt === null ? Date.now() : Math.max(Date.now(), expectedUpdatedAt + 1);
    const savedScope = JSON.stringify(scope);
    const savedAnchor = anchor ? JSON.stringify(anchor) : null;
    const db = await storyDatabase();
    await withPlatformTransactionAsync(db, async txn => {
      // Acquire the revision before touching any turns. Never upsert an
      // existing thread: a concurrent deletion must win over a late reply.
      const write = expectedUpdatedAt === null
        ? await txn.runAsync(`
          INSERT INTO story_threads(account, id, title, updated_at, scope, anchor) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(account,id) DO NOTHING
        `, account, id, storyThreadTitle(turn), updatedAt, savedScope, savedAnchor)
        : await txn.runAsync(`
          UPDATE story_threads SET updated_at = ?, scope = ?, anchor = ?
          WHERE account = ? AND id = ? AND updated_at = ?
        `, updatedAt, savedScope, savedAnchor, account, id, expectedUpdatedAt);
      if (write.changes !== 1) throw new StoryHistoryConflictError();
      await txn.runAsync(
        'INSERT INTO story_turns(account, thread_id, request_id, payload) VALUES (?, ?, ?, ?) ON CONFLICT(account, thread_id, request_id) DO UPDATE SET payload = excluded.payload',
        account, id, requestId, JSON.stringify({ ...turn, id: requestId, tools: [], requests: [] }),
      );
      await saveTurnDiagnostics(txn, account, id, requestId, turn);
    });
    return updatedAt;
  });
}

export async function removeStoryThread(account: string, id: string, expectedUpdatedAt: number) {
  checkRevision(expectedUpdatedAt);
  return serialize(async () => {
    const db = await storyDatabase();
    await withPlatformTransactionAsync(db, async txn => {
      const removed = await txn.runAsync(
        'DELETE FROM story_threads WHERE account = ? AND id = ? AND updated_at = ?', account, id, expectedUpdatedAt,
      );
      if (removed.changes !== 1) throw new StoryHistoryConflictError();
      await txn.runAsync('DELETE FROM story_turns WHERE account = ? AND thread_id = ?', account, id);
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

export async function saveStoryPreference(account: string, preference: string, expectedPreference: string) {
  return serialize(async () => {
    const db = await storyDatabase();
    // An absent row and an explicitly cleared preference both read as ''.
    const write = expectedPreference === ''
      ? await db.runAsync(`
        INSERT INTO story_preferences(account, preference) VALUES (?, ?)
        ON CONFLICT(account) DO UPDATE SET preference = excluded.preference WHERE story_preferences.preference = ''
      `, account, preference)
      : await db.runAsync(
        'UPDATE story_preferences SET preference = ? WHERE account = ? AND preference = ?', preference, account, expectedPreference,
      );
    if (write.changes !== 1) throw new StoryPreferenceConflictError();
  });
}

// This non-version token is confined to the preference row. Threads and turns
// always store the concrete version used for retrieval.
const FOLLOW_LATEST = '@latest';

export async function readStoryScopePreference(account: string): Promise<StoryScopePreference | null> {
  return serialize(async () => {
    const row = await (await storyDatabase()).getFirstAsync<{ through: string; acknowledgedLatest: string }>(
      'SELECT through_version AS through, acknowledged_latest_version AS acknowledgedLatest FROM story_scope_preferences WHERE account = ?', account,
    );
    if (!row) return null;
    if (typeof row.through !== 'string' || !row.through || typeof row.acknowledgedLatest !== 'string' || !row.acknowledgedLatest) {
      throw new Error('已保存的剧情范围格式无效，原记录已保留。');
    }
    if (row.through === FOLLOW_LATEST) {
      return { through: row.acknowledgedLatest, acknowledgedLatest: row.acknowledgedLatest, followLatest: true };
    }
    return { through: row.through, acknowledgedLatest: row.acknowledgedLatest };
  });
}

export async function saveStoryScopePreference(
  account: string, preference: StoryScopePreference,
  current?: { id: string; updatedAt: number; scope: StoryScope; anchor: StoryAnchor | null },
) {
  return serialize(async () => {
    const through = preference.through.trim();
    const acknowledgedLatest = preference.acknowledgedLatest.trim();
    if (!through || !acknowledgedLatest) throw new Error('剧情范围版本无效，未保存。');
    if (through === FOLLOW_LATEST) throw new Error('请指定真实的剧情版本。');
    const db = await storyDatabase();
    let updatedAt: number | null = null;
    await withPlatformTransactionAsync(db, async txn => {
      if (current) {
        checkRevision(current.updatedAt);
        updatedAt = Math.max(Date.now(), current.updatedAt + 1);
        const write = await txn.runAsync(
          'UPDATE story_threads SET updated_at = ?, scope = ?, anchor = ? WHERE account = ? AND id = ? AND updated_at = ?',
          updatedAt, JSON.stringify(current.scope), current.anchor ? JSON.stringify(current.anchor) : null,
          account, current.id, current.updatedAt,
        );
        if (write.changes !== 1) throw new StoryHistoryConflictError();
      }
      await txn.runAsync(
        'INSERT INTO story_scope_preferences(account, through_version, acknowledged_latest_version) VALUES (?, ?, ?) ON CONFLICT(account) DO UPDATE SET through_version = excluded.through_version, acknowledged_latest_version = excluded.acknowledged_latest_version',
        account, preference.followLatest ? FOLLOW_LATEST : through, acknowledgedLatest,
      );
    });
    return updatedAt;
  });
}

export function readStoryMemory(account: string): Promise<StoryMemory> {
  return serialize(async () => {
    const db = await storyDatabase();
    const settings = await db.getFirstAsync<{ enabled: number }>('SELECT enabled FROM story_memory_settings WHERE account = ?', account);
    const entries = await db.getAllAsync<StoryMemoryEntry>(
      'SELECT id, kind, text, entity_id AS entityId FROM story_memory_entries WHERE account = ? ORDER BY rowid DESC', account,
    );
    if (settings && settings.enabled !== 0 && settings.enabled !== 1) throw new Error('已保存的记忆开关无效。');
    return { enabled: settings === null || settings.enabled === 1, entries: entries.map(entry => ({
      ...entry, text: storyMemoryNote(entry.kind, entry.text),
    })) };
  });
}

export function saveStoryMemoryEntry(account: string, entry: StoryMemoryEntry, editing: boolean) {
  return serialize(async () => {
    const text = storyMemoryNote(entry.kind, entry.text);
    const topic = entry.kind === 'interest' ? storyInterestTopic(text) : text;
    const limit = storyMemoryTextLimit(entry.kind);
    if (text.includes('\0')) throw new StoryMemoryValidationError('记忆包含无效字符，请修改后重试。');
    if (text.length > STORY_MEMORY_TEXT_LIMIT) throw new StoryMemoryValidationError(`每条记忆最多 ${STORY_MEMORY_TEXT_LIMIT} 字。`);
    if (!topic || topic.length > limit) throw new StoryMemoryValidationError(`请输入 1 至 ${limit} 字的${entry.kind === 'interest' ? '剧情主题' : '英语学习记忆'}。`);
    if (entry.kind === 'interest' && !storyKeywords([topic]).length) throw new StoryMemoryValidationError('请输入可检索的角色名、地名或剧情主题。');
    const db = await storyDatabase();
    await withPlatformTransactionAsync(db, async txn => {
      const textKey = storyMemoryTextKey(topic);
      const duplicate = await txn.getFirstAsync<{ id: string }>(
        'SELECT id FROM story_memory_entries WHERE account = ? AND kind = ? AND id <> ? AND (text_key = ? OR entity_id = ?)',
        account, entry.kind, entry.id, textKey, entry.entityId,
      );
      if (duplicate) throw new StoryMemoryValidationError('已有相同的记忆，可直接编辑该条目。');
      const budget = await txn.getFirstAsync<{ used: number }>(
        'SELECT COALESCE(SUM(length(text)), 0) AS used FROM story_memory_entries WHERE account = ? AND id <> ?', account, entry.id,
      );
      if (!budget || !Number.isSafeInteger(budget.used) || budget.used < 0) throw new StoryMemoryValidationError('无法确认本机记忆用量，请重试。');
      if (budget.used + Array.from(text).length > STORY_MEMORY_TOTAL_LIMIT) {
        throw new StoryMemoryValidationError(`记忆总长度最多 ${STORY_MEMORY_TOTAL_LIMIT} 字，保存前请缩短或删除一条旧记忆。`);
      }
      if (editing) {
        const write = await txn.runAsync(
          'UPDATE story_memory_entries SET text = ?, text_key = ?, entity_id = ? WHERE account = ? AND id = ? AND kind = ?',
          text, textKey, entry.entityId, account, entry.id, entry.kind,
        );
        if (!write.changes) throw new StoryMemoryValidationError('这条记忆已删除，请重新添加。');
        return;
      }
      await txn.runAsync('INSERT INTO story_memory_entries(account, id, kind, text, text_key, entity_id) VALUES (?, ?, ?, ?, ?, ?)',
        account, entry.id, entry.kind, text, textKey, entry.entityId);
    });
  });
}

export function removeStoryMemoryEntry(account: string, id: string) {
  return serialize(async () => {
    await (await storyDatabase()).runAsync('DELETE FROM story_memory_entries WHERE account = ? AND id = ?', account, id);
  });
}

export function setStoryMemoryEnabled(account: string, enabled: boolean) {
  return serialize(async () => {
    await (await storyDatabase()).runAsync(`INSERT INTO story_memory_settings(account, enabled) VALUES (?, ?)
      ON CONFLICT(account) DO UPDATE SET enabled = excluded.enabled`, account, Number(enabled));
  });
}
