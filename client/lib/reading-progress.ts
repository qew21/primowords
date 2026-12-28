import { type SQLiteDatabase } from 'expo-sqlite';
import { openAppDatabaseAsync } from './web-sqlite';
import { withPlatformTransactionAsync } from './sqlite-transaction';
import { recordAppLog } from './app-logger';

export type ReadingPosition = { index?: number; itemId?: string; offset?: number; fraction?: number; geometry?: string; orderRevision?: string };
export type ReadingProgress = {
  kind: 'quest'; id: string; progress: number; completed: boolean; updatedAt: number;
  reader?: ReadingPosition; audio?: ReadingPosition; mode?: 'read' | 'listen';
  lastReadAt?: number;
};
type Snapshot = { account: string | null; ready: boolean; error: string | null; records: ReadonlyMap<string, ReadingProgress> };
let snapshot: Snapshot = { account: null, ready: false, error: null, records: new Map() };
let database: Promise<SQLiteDatabase> | null = null;
let loading: Promise<void> | null = null;
let accountRevision = 0;
let writeRevision = 0;
let operations: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const failedWrites = new Map<string, { account: string; kind: 'quest'; id: string; patch: ProgressUpdate; reset: boolean }>();
export const readingProgressKey = (kind: 'quest', id: string | number) => `${kind}:${id}`;
export const getReadingProgressSnapshot = () => snapshot;
export function subscribeReadingProgress(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function publish(next: Snapshot) { snapshot = next; listeners.forEach(listener => listener()); }

function getDatabase() {
  if (!database) database = openAppDatabaseAsync('reading-progress-v1.db').then(async db => {
    await db.execAsync(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS reading_progress (
        account_id TEXT NOT NULL, content_kind TEXT NOT NULL, content_id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (account_id, content_kind, content_id)
      ) WITHOUT ROWID;`);
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if ((version?.user_version ?? 0) < 2) {
      await withPlatformTransactionAsync(db, async transaction => {
        // Remove progress written by earlier versions for game settings and voices.
        await transaction.runAsync("DELETE FROM reading_progress WHERE content_kind <> 'quest'");
        await transaction.execAsync('PRAGMA user_version = 2');
      });
    }
    return db;
  }).catch(error => { database = null; throw error; });
  return database;
}

export function setReadingProgressAccount(account: string | null) {
  if (snapshot.account === account) return;
  accountRevision++;
  loading = null;
  publish({ account, ready: false, error: null, records: new Map() });
}

function parseProgress(raw: string): ReadingProgress {
  const value = JSON.parse(raw) as ReadingProgress;
  if (!value || value.kind !== 'quest' || typeof value.id !== 'string' || !value.id
    || !Number.isFinite(value.progress) || value.progress < 0 || value.progress > 1
    || typeof value.completed !== 'boolean' || !Number.isFinite(value.updatedAt)
    || (value.lastReadAt !== undefined && !Number.isFinite(value.lastReadAt))
    || (value.mode !== undefined && value.mode !== 'read' && value.mode !== 'listen')) throw new Error('阅读进度格式无效');
  for (const position of [value.reader, value.audio]) {
    if (position === undefined) continue;
    if (!position || typeof position !== 'object'
      || (position.index !== undefined && (!Number.isSafeInteger(position.index) || position.index < 0))
      || (position.offset !== undefined && (!Number.isFinite(position.offset) || position.offset < 0))
      || (position.fraction !== undefined && (!Number.isFinite(position.fraction) || position.fraction < 0 || position.fraction > 1))
      || ['itemId', 'geometry', 'orderRevision'].some(key => key in position && typeof position[key as keyof ReadingPosition] !== 'string')) throw new Error('阅读位置格式无效');
  }
  return value;
}

export function loadReadingProgress(): Promise<void> {
  if (snapshot.ready) return Promise.resolve();
  if (loading) return loading;
  const account = snapshot.account;
  const revision = accountRevision;
  if (!account) return Promise.reject(new Error('请登录后保存阅读进度。'));
  const work = (async () => {
    try {
      const db = await getDatabase();
      let revisionBeforeRead: number;
      let rows: Array<{ content_kind: string; content_id: string; payload: string }>;
      do {
        revisionBeforeRead = writeRevision;
        rows = await db.getAllAsync('SELECT content_kind, content_id, payload FROM reading_progress WHERE account_id = ?', account);
      } while (revisionBeforeRead !== writeRevision);
      const records = new Map<string, ReadingProgress>();
      for (const row of rows) {
        const value = parseProgress(row.payload);
        if (value.kind !== row.content_kind || value.id !== row.content_id) throw new Error('阅读进度归属不一致');
        records.set(readingProgressKey(value.kind, value.id), value);
      }
      if (snapshot.account === account && accountRevision === revision) publish({ account, ready: true,
        error: [...failedWrites.values()].some(value => value.account === account) ? '上次阅读进度未能保存，请点击圆环重试。' : null, records });
    } catch (error) {
      recordAppLog('warn', ['[reading-progress] load', error]);
      const message = '暂时无法读取阅读进度，请点击圆环重试。';
      if (snapshot.account === account && accountRevision === revision) publish({ ...snapshot, error: message });
      throw new Error(message);
    }
  })();
  loading = work;
  void work.finally(() => { if (loading === work) loading = null; }).catch(() => undefined);
  return work;
}

export type ProgressUpdate = Partial<Omit<ReadingProgress, 'kind' | 'id' | 'updatedAt'>>;
export function saveReadingProgress(account: string, kind: 'quest', id: string, patch: ProgressUpdate, reset = false): Promise<void> {
  if ((kind as string) !== 'quest') return Promise.reject(new Error('只支持保存任务阅读进度。'));
  const operationKey = `${account}:${readingProgressKey(kind, id)}`;
  const operation = operations.then(async () => {
    // A blur/logout flush still belongs to its captured owner. Persist to that
    // owner's row even if authentication changes before the write is executed.
    if (snapshot.account === account) await loadReadingProgress();
    const key = readingProgressKey(kind, id);
    const db = await getDatabase();
    const ownerSnapshot = snapshot.account === account && snapshot.ready ? snapshot : null;
    const stored = ownerSnapshot ? undefined : await db.getFirstAsync<{ payload: string }>(
      'SELECT payload FROM reading_progress WHERE account_id = ? AND content_kind = ? AND content_id = ?', account, kind, id);
    const previous = ownerSnapshot ? ownerSnapshot.records.get(key) : stored ? parseProgress(stored.payload) : undefined;
    if (previous && (previous.kind !== kind || previous.id !== id)) throw new Error('阅读进度归属不一致，原记录已保留。');
    const failed = failedWrites.get(operationKey);
    if (failed?.reset && !reset) throw new Error('上次重置未能保存，请先点击圆环重试。');
    const effectivePatch = reset ? patch : { ...failed?.patch, ...patch,
      progress: Math.max(failed?.patch.progress ?? 0, patch.progress ?? 0),
      completed: failed?.patch.completed || patch.completed };
    const completed = Boolean(previous?.completed || effectivePatch.completed);
    const now = Date.now();
    const value: ReadingProgress = reset
      ? { kind, id, progress: 0, completed: false, updatedAt: now }
      : { ...previous, ...effectivePatch, kind, id, completed, progress: completed ? 1 : Math.min(0.99, Math.max(previous?.progress ?? 0, effectivePatch.progress ?? 0)),
        updatedAt: now, lastReadAt: effectivePatch.mode === 'read' ? now : previous?.lastReadAt ?? (previous?.mode === 'read' ? previous.updatedAt : undefined) };
    parseProgress(JSON.stringify(value));
    await db.runAsync('INSERT INTO reading_progress (account_id, content_kind, content_id, payload) VALUES (?, ?, ?, ?) ON CONFLICT (account_id, content_kind, content_id) DO UPDATE SET payload = excluded.payload', account, kind, id, JSON.stringify(value));
    writeRevision++;
    failedWrites.delete(operationKey);
    if (snapshot.account !== account || !snapshot.ready) return;
    const records = new Map(snapshot.records);
    records.set(key, value);
    publish({ ...snapshot, error: [...failedWrites.values()].some(value => value.account === account) ? snapshot.error : null, records });
  }).catch(error => {
    const previousFailure = failedWrites.get(operationKey);
    if (!previousFailure?.reset || reset) failedWrites.set(operationKey, { account, kind, id, reset, patch: { ...previousFailure?.patch, ...patch } });
    recordAppLog('warn', ['[reading-progress] save', error]);
    if (snapshot.account === account) {
      publish({ ...snapshot, error: '阅读进度未保存，请点击圆环重试。' });
    }
    throw error;
  });
  operations = operation.catch(() => undefined);
  return operation;
}

export async function retryReadingProgress() {
  await loadReadingProgress();
  const account = snapshot.account;
  for (const value of [...failedWrites.values()].filter(value => value.account === account)) {
    await saveReadingProgress(value.account, value.kind, value.id, value.patch, value.reset);
  }
}
