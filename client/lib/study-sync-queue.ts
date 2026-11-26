import AsyncStorage from '@react-native-async-storage/async-storage';
import { type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { openAppDatabaseAsync } from './web-sqlite';
import { withPlatformTransactionAsync } from './sqlite-transaction';
import { submitStudyBatch } from './api';
import { AUTO_SYNC_INTERVAL_MS, STUDY_SYNC_BATCH_SIZE, type StudySyncPayload } from '../../shared/study-sync';
import type { PhraseStudyReviewPayload } from '../../shared/phrase-study';
import { pruneStaleClozeAttemptReceipts, saveClozeOutcome } from './study-cloze-state';
import { clearNativeQuestCaches } from './quest-cache';


const DATABASE_NAME = 'study-sync-v1.db';
const QUEUE_TABLE = 'study_sync_queue';
const DEAD_LETTER_TABLE = 'study_sync_dead_letters';
const METADATA_TABLE = 'study_sync_metadata';
const WIDGET_RECEIPT_TABLE = 'study_widget_review_receipts';
const LEGACY_MIGRATION_KEY = 'legacy_async_storage_migrated_v1';
const LEGACY_QUEUE_KEY = 'studySyncQueue:v1:reviews';
const LEGACY_LAST_SYNC_KEY = 'studySyncQueue:v1:lastSuccessfulSyncAt';
const LEGACY_DEAD_LETTER_KEY = 'studySyncQueue:v1:deadLetters';
const LEGACY_AUTH_REQUIRED_KEY = 'studySyncQueue:v1:authRequired';
const LEGACY_KEYS = [LEGACY_QUEUE_KEY, LEGACY_LAST_SYNC_KEY, LEGACY_DEAD_LETTER_KEY, LEGACY_AUTH_REQUIRED_KEY];
const MAX_DEAD_LETTER_SIZE = 2000;
const STORAGE_RETRY_DELAYS_MS = [150, 400] as const;

let databasePromise: Promise<SQLiteDatabase> | null = null;
let storageOperationChain: Promise<unknown> = Promise.resolve();
let storageOperationActive = false;
let activeFlush: Promise<StudySyncStatus> | null = null;
let syncAccount: string | null = null;
export async function setStudySyncAccount(userId: string | null, recoverLegacy = false) {
  syncAccount = userId;
  if (!userId) return;
  await runStorageExclusive(async () => {
    const db = await getDatabase();
    const owner = await db.getFirstAsync<{ value: string }>(`SELECT value FROM ${METADATA_TABLE} WHERE key = ?`, 'legacy_queue_owner');
    if (!owner) await runDatabaseTransaction('确认旧学习队列账号', async tx => {
      const legacyOwner = recoverLegacy ? userId : 'unconfirmed';
      await tx.runAsync(`INSERT OR IGNORE INTO ${METADATA_TABLE} (key, value) VALUES (?, ?)`, 'legacy_queue_owner', legacyOwner);
      if (legacyOwner !== userId) return;
      for (const table of [QUEUE_TABLE, DEAD_LETTER_TABLE]) {
        const rows = await tx.getAllAsync<{ event_id: string; payload: string }>(`SELECT event_id, payload FROM ${table}`);
        for (const row of rows) {
          const value = parseStudyPayload(JSON.parse(row.payload), '旧学习记录');
          if (!('userId' in value) || !value.userId) await tx.runAsync(`UPDATE ${table} SET payload = ? WHERE event_id = ?`, JSON.stringify({ ...value, userId }), row.event_id);
        }
      }
      console.info('[study-sync] assigned legacy events to the verified signed-in account');
    });
  });
}
const metadataKey = (key: string, owner = syncAccount) => owner ? `${owner}:${key}` : key;
const statusListeners = new Set<(status: StudySyncStatus) => void>();

export type StudySyncStatus = {
  recoveryRequired?: boolean;
  pendingCount: number;
  failedCount: number;
  authRequired: boolean;
  lastSuccessfulSyncAt: string | null;
};

type DeadLetterReview = {
  payload: StudySyncPayload;
  status: number;
  reason: string;
  failedAt: string;
};

type QueueRow = { payload: string };
type DeadLetterRow = { payload: string; status: number; reason: string; failed_at: string };

function runStorageExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const run = async () => {
    storageOperationActive = true;
    try { return await operation(); }
    finally { storageOperationActive = false; }
  };
  const queuedOperation = Platform.OS === 'web' ? run : operation;
  const result = storageOperationChain.then(queuedOperation, queuedOperation);
  storageOperationChain = result.then(() => undefined, () => undefined);
  return result;
}

function assertStorageOperationActive() {
  if (Platform.OS === 'web' && !storageOperationActive) {
    throw new Error('Web 学习队列数据库操作未经过串行队列，已停止以保护本地记录。');
  }
}

function parseStudyPayload(value: unknown, context: string): StudySyncPayload {
  if (!value || typeof value !== 'object' || typeof (value as { eventId?: unknown }).eventId !== 'string'
    || !(value as { eventId: string }).eventId
    || ('kind' in value && !['cloze', 'phrase'].includes(String((value as { kind?: unknown }).kind)))) {
    throw new Error(`${context}格式无效，请保留应用数据并联系支持。`);
  }
  if ('kind' in value && (value as { kind?: unknown }).kind === 'phrase') {
    const phrase = value as Partial<PhraseStudyReviewPayload>;
    if (typeof phrase.userId !== 'string' || !phrase.userId
      || typeof phrase.phraseId !== 'string' || !/^phrase-[a-f0-9]{32}$/.test(phrase.phraseId)
      || !['again', 'hard', 'good', 'easy'].includes(String(phrase.difficulty))
      || !['new', 'learning', 'review', 'relearning'].includes(String(phrase.phase))
      || typeof phrase.isNew !== 'boolean' || typeof phrase.occurredAt !== 'number'
      || typeof phrase.durationSecs !== 'number' || typeof phrase.dateKey !== 'string'
      || !/^\d{4}-\d{2}-\d{2}$/.test(phrase.dateKey)
      || !['legacy', 'fsrs'].includes(String(phrase.schedulerVersion))) {
      throw new Error(`${context}词组评分记录格式无效，请保留应用数据并联系支持。`);
    }
  }
  return value as StudySyncPayload;
}

function parseLegacyQueue(raw: string | null): StudySyncPayload[] {
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('旧版学习同步队列损坏，未清理旧数据；请联系支持。'); }
  if (!Array.isArray(parsed)) throw new Error('旧版学习同步队列格式无效，未清理旧数据；请联系支持。');
  return parsed.map((item) => parseStudyPayload(item, '旧版学习同步队列'));
}

function parseLegacyDeadLetters(raw: string | null): DeadLetterReview[] {
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('旧版失败学习记录损坏，未清理旧数据；请联系支持。'); }
  if (!Array.isArray(parsed) || parsed.some((item) => !item?.payload || typeof item.payload.eventId !== 'string'
    || typeof item.status !== 'number' || typeof item.reason !== 'string' || typeof item.failedAt !== 'string')) {
    throw new Error('旧版失败学习记录格式无效，未清理旧数据；请联系支持。');
  }
  return parsed as DeadLetterReview[];
}

function isDatabaseFull(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /SQLITE_FULL|database or disk is full|code\s*13/i.test(message);
}

async function reclaimOwnedStorage(): Promise<void> {
  const [queue, deadLetters] = await Promise.all([readQueue(true), readDeadLetters(true)]);
  const preservedEventIds = new Set<string>();
  for (const item of [...queue, ...deadLetters.map((entry) => entry.payload)]) {
    if ('kind' in item && item.kind === 'cloze') preservedEventIds.add(item.eventId);
  }
  const results = await Promise.allSettled([
    clearNativeQuestCaches(),
    pruneStaleClozeAttemptReceipts(preservedEventIds),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') console.warn('[study-sync] storage recovery cleanup failed', result.reason);
  }
}

async function withStorageRetries<T>(
  operation: () => Promise<T>,
  label: string,
  recoverCapacity = true,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= STORAGE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === STORAGE_RETRY_DELAYS_MS.length) break;
      if (recoverCapacity && attempt === 0 && isDatabaseFull(error)) {
        try { await reclaimOwnedStorage(); }
        catch (cleanupError) { console.warn('[study-sync] failed to reclaim owned storage before retry', cleanupError); }
      }
      const delayMs = STORAGE_RETRY_DELAYS_MS[attempt] ?? STORAGE_RETRY_DELAYS_MS[STORAGE_RETRY_DELAYS_MS.length - 1];
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const detail = lastError instanceof Error ? ` ${lastError.message}` : '';
  throw new Error(`${label}失败，系统已自动重试2次；原有记录会保留。请检查设备存储后重试。${detail}`);
}

async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  assertStorageOperationActive();
  await withStorageRetries(() => db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS ${QUEUE_TABLE} (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${DEAD_LETTER_TABLE} (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL,
      status INTEGER NOT NULL,
      reason TEXT NOT NULL,
      failed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${METADATA_TABLE} (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${WIDGET_RECEIPT_TABLE} (
      event_id TEXT PRIMARY KEY NOT NULL,
      receipt TEXT NOT NULL
    );
  `), '初始化学习记录数据库', false);

  const migration = await db.getFirstAsync<{ value: string }>(
    `SELECT value FROM ${METADATA_TABLE} WHERE key = ?`, LEGACY_MIGRATION_KEY,
  );
  if (migration?.value !== '1') {
    const legacy = await withStorageRetries(async () => {
      const [queueRaw, lastSyncAt, deadLettersRaw, authRequired] = await Promise.all(
        LEGACY_KEYS.map((key) => AsyncStorage.getItem(key)),
      );
      return {
        queue: parseLegacyQueue(queueRaw),
        lastSyncAt,
        deadLetters: parseLegacyDeadLetters(deadLettersRaw),
        authRequired: authRequired === 'true',
      };
    }, '读取旧版学习记录', false);

    await withStorageRetries(() => withPlatformTransactionAsync(db, async (txn) => {
      for (const item of legacy.queue) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`,
          item.eventId, JSON.stringify(item),
        );
      }
      for (const item of legacy.deadLetters) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO ${DEAD_LETTER_TABLE} (event_id, payload, status, reason, failed_at) VALUES (?, ?, ?, ?, ?)`,
          item.payload.eventId,
          JSON.stringify(item.payload),
          item.status,
          item.reason,
          item.failedAt,
        );
      }
      if (legacy.lastSyncAt !== null) {
        await txn.runAsync(`INSERT OR REPLACE INTO ${METADATA_TABLE} (key, value) VALUES (?, ?)`, 'lastSuccessfulSyncAt', legacy.lastSyncAt);
      }
      await txn.runAsync(`INSERT OR REPLACE INTO ${METADATA_TABLE} (key, value) VALUES (?, ?)`, 'authRequired', String(legacy.authRequired));
      await txn.runAsync(`INSERT OR REPLACE INTO ${METADATA_TABLE} (key, value) VALUES (?, ?)`, LEGACY_MIGRATION_KEY, '1');
    }), '迁移旧版学习记录', false);
  }

  // The SQLite transaction above marks migration complete atomically. A failed
  // cleanup only leaves a redundant AsyncStorage copy; it can never re-import
  // already-synced events on the next launch.
  try { await withStorageRetries(() => AsyncStorage.multiRemove(LEGACY_KEYS), '清理旧版学习记录', false); }
  catch (error) { console.warn('[study-sync] migrated queue but could not remove legacy AsyncStorage copies', error); }
}

function getDatabase(): Promise<SQLiteDatabase> {
  assertStorageOperationActive();
  if (!databasePromise) {
    databasePromise = openAppDatabaseAsync(DATABASE_NAME)
      .then(async (db) => {
        try {
          await initializeDatabase(db);
          return db;
        } catch (error) {
          await db.closeAsync().catch(() => undefined);
          throw error;
        }
      })
      .catch((error) => {
        databasePromise = null;
        throw error;
      });
  }
  return databasePromise;
}

async function runDatabaseTransaction(label: string, operation: (transaction: SQLiteDatabase) => Promise<void>) {
  assertStorageOperationActive();
  const db = await getDatabase();
  await withStorageRetries(() => withPlatformTransactionAsync(db, operation), label);
}

async function readQueue(allAccounts = false): Promise<StudySyncPayload[]> {
  assertStorageOperationActive();
  const owner = syncAccount;
  const db = await getDatabase();
  const rows = await withStorageRetries(
    () => db.getAllAsync<QueueRow>(`SELECT payload FROM ${QUEUE_TABLE} ORDER BY sequence ASC`),
    '读取学习同步队列',
    false,
  );
  return rows.map((row) => {
    let parsed: unknown;
    try { parsed = JSON.parse(row.payload); } catch { throw new Error('本地学习同步队列损坏，请保留应用数据并联系支持。'); }
    return parseStudyPayload(parsed, '本地学习同步队列');
  }).filter(value => allAccounts || !owner || ('userId' in value && value.userId === owner));
}

async function readDeadLetters(allAccounts = false): Promise<DeadLetterReview[]> {
  assertStorageOperationActive();
  const owner = syncAccount;
  const db = await getDatabase();
  const rows = await withStorageRetries(
    () => db.getAllAsync<DeadLetterRow>(`SELECT payload, status, reason, failed_at FROM ${DEAD_LETTER_TABLE} ORDER BY sequence ASC`),
    '读取失败的学习同步记录',
    false,
  );
  return rows.map((row) => {
    let payload: unknown;
    try { payload = JSON.parse(row.payload); } catch { throw new Error('本地失败学习记录损坏，请保留应用数据并联系支持。'); }
    return {
      payload: parseStudyPayload(payload, '本地失败学习记录'),
      status: row.status,
      reason: row.reason,
      failedAt: row.failed_at,
    };
  }).filter(item => allAccounts || !owner || ('userId' in item.payload && item.payload.userId === owner));
}

async function readMetadata(key: string, owner = syncAccount): Promise<string | null> {
  assertStorageOperationActive();
  const target = metadataKey(key, owner);
  const db = await getDatabase();
  const row = await withStorageRetries(
    () => db.getFirstAsync<{ value: string }>(`SELECT value FROM ${METADATA_TABLE} WHERE key = ?`, target),
    '读取学习同步状态',
    false,
  );
  return row?.value ?? null;
}

async function setMetadata(key: string, value: string, owner = syncAccount): Promise<void> {
  const target = metadataKey(key, owner);
  await runDatabaseTransaction('保存学习同步状态', async (txn) => {
    await txn.runAsync(`INSERT OR REPLACE INTO ${METADATA_TABLE} (key, value) VALUES (?, ?)`, target, value);
  });
}

async function enqueueDatabaseItem(payload: StudySyncPayload): Promise<void> {
  await runDatabaseTransaction('保存复习记录', async (txn) => {
    await txn.runAsync(
      `INSERT OR IGNORE INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`,
      payload.eventId, JSON.stringify(payload),
    );
  });
}

async function moveToDeadLetters(eventId: string, status: number, reason: string): Promise<boolean> {
  let moved = false;
  await runDatabaseTransaction('保存失败的学习记录', async (txn) => {
    moved = false;
    const queued = await txn.getFirstAsync<{ payload: string }>(
      `SELECT payload FROM ${QUEUE_TABLE} WHERE event_id = ?`, eventId,
    );
    if (!queued) {
      moved = true;
      return;
    }
    const count = await txn.getFirstAsync<{ count: number }>(`SELECT COUNT(*) AS count FROM ${DEAD_LETTER_TABLE}`);
    if ((count?.count ?? 0) >= MAX_DEAD_LETTER_SIZE) return;
    await txn.runAsync(
      `INSERT OR IGNORE INTO ${DEAD_LETTER_TABLE} (event_id, payload, status, reason, failed_at) VALUES (?, ?, ?, ?, ?)`,
      eventId, queued.payload, status, reason, new Date().toISOString(),
    );
    await txn.runAsync(`DELETE FROM ${QUEUE_TABLE} WHERE event_id = ?`, eventId);
    moved = true;
  });
  return moved;
}

async function removeSyncedItem(eventId: string): Promise<StudySyncPayload[]> {
  await runDatabaseTransaction('更新已同步学习记录', async (txn) => {
    await txn.runAsync(`DELETE FROM ${QUEUE_TABLE} WHERE event_id = ?`, eventId);
    await txn.runAsync(`DELETE FROM ${DEAD_LETTER_TABLE} WHERE event_id = ?`, eventId);
  });
  return readQueue();
}

async function buildStatus(queue?: StudySyncPayload[], authRequired?: boolean): Promise<StudySyncStatus> {
  const [pending, failed, lastSuccessfulSyncAt, storedAuthRequired] = await Promise.all([
    queue ? Promise.resolve(queue) : readQueue(),
    readDeadLetters(),
    readMetadata('lastSuccessfulSyncAt'),
    readMetadata('authRequired'),
  ]);
  return {
    recoveryRequired: Boolean(syncAccount && (await readQueue(true)).some(event => !('userId' in event) || !event.userId)),
    pendingCount: pending.length,
    failedCount: failed.length,
    authRequired: pending.length > 0 && (authRequired ?? storedAuthRequired === 'true'),
    lastSuccessfulSyncAt,
  };
}

function notifyStatus(status: StudySyncStatus) {
  statusListeners.forEach((listener) => listener(status));
}

export function subscribeStudySyncStatus(listener: (status: StudySyncStatus) => void): () => void {
  let active = true;
  statusListeners.add(listener);
  void getStudySyncStatus().then((status) => {
    if (active) listener(status);
  }).catch((error) => {
    console.warn('[study-sync] failed to read queue status', error);
  });
  return () => {
    active = false;
    statusListeners.delete(listener);
  };
}

export async function enqueueStudyReview(payload: StudySyncPayload): Promise<void> {
  try {
    await runStorageExclusive(async () => {
      const queue = await readQueue();
      if (queue.some((item) => item.eventId === payload.eventId)) return;
      await enqueueDatabaseItem(payload);
    });
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`本次评分尚未提交；当前卡片仍保留，可在存储恢复后重试。${detail}`);
  }
  void getStudySyncStatus().catch(() => undefined);
}

/**
 * A widget review needs a replayable local progress result as well as its sync
 * event. Commit both together so a process death between cache writes can
 * resume the exact same rating without recalculating or advancing twice.
 */
export async function enqueueWidgetStudyReview<TReceipt extends { eventId: string }>(
  payload: StudySyncPayload,
  receipt: TReceipt,
): Promise<TReceipt> {
  if (receipt.eventId !== payload.eventId) throw new Error('桌面评分恢复记录与同步事件编号不一致。');
  try {
    return await runStorageExclusive(async () => {
      const db = await getDatabase();
      let persisted: TReceipt | null = null;
      await withStorageRetries(() => withPlatformTransactionAsync(db, async (txn) => {
        const existingReceipt = await txn.getFirstAsync<{ receipt: string }>(
          `SELECT receipt FROM ${WIDGET_RECEIPT_TABLE} WHERE event_id = ?`, payload.eventId,
        );
        if (existingReceipt) {
          try { persisted = JSON.parse(existingReceipt.receipt) as TReceipt; }
          catch { throw new Error('桌面评分恢复记录损坏；原学习记录已保留，请打开应用检查。'); }
          return;
        }
        const existingEvent = await txn.getFirstAsync<{ payload: string }>(
          `SELECT payload FROM ${QUEUE_TABLE} WHERE event_id = ?`, payload.eventId,
        );
        if (existingEvent) throw new Error('桌面评分事件已存在，但缺少恢复记录；原队列已保留，请打开应用检查。');
        await txn.runAsync(
          `INSERT INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`,
          payload.eventId, JSON.stringify(payload),
        );
        await txn.runAsync(
          `INSERT INTO ${WIDGET_RECEIPT_TABLE} (event_id, receipt) VALUES (?, ?)`,
          receipt.eventId, JSON.stringify(receipt),
        );
        persisted = receipt;
      }), '保存桌面评分及恢复记录');
      if (!persisted) throw new Error('桌面评分恢复记录没有写入，请保留当前卡片后重试。');
      return persisted;
    });
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`桌面评分尚未完整保存；卡片仍保留，可重试。${detail}`);
  }
}

export async function getWidgetStudyReviewReceipt<TReceipt extends { eventId: string }>(eventId: string): Promise<TReceipt | null> {
  return runStorageExclusive(async () => {
    const db = await getDatabase();
    const row = await withStorageRetries(
      () => db.getFirstAsync<{ receipt: string }>(`SELECT receipt FROM ${WIDGET_RECEIPT_TABLE} WHERE event_id = ?`, eventId),
      '读取桌面评分恢复记录', false,
    );
    if (!row) return null;
    let receipt: unknown;
    try { receipt = JSON.parse(row.receipt); }
    catch { throw new Error('桌面评分恢复记录损坏；原学习记录已保留，请打开应用检查。'); }
    if (!receipt || typeof receipt !== 'object' || (receipt as { eventId?: unknown }).eventId !== eventId) {
      throw new Error('桌面评分恢复记录格式无效；原学习记录已保留，请打开应用检查。');
    }
    return receipt as TReceipt;
  });
}

export async function removeWidgetStudyReviewReceipt(eventId: string): Promise<void> {
  await runStorageExclusive(async () => {
    await runDatabaseTransaction('清理已应用的桌面评分恢复记录', async (txn) => {
      await txn.runAsync(`DELETE FROM ${WIDGET_RECEIPT_TABLE} WHERE event_id = ?`, eventId);
    });
  });
}

export async function getStudySyncStatus(): Promise<StudySyncStatus> {
  return runStorageExclusive(async () => {
    const status = await buildStatus();
    notifyStatus(status);
    return status;
  });
}

export async function pruneStaleStudyClozeReceipts(): Promise<number> {
  return runStorageExclusive(async () => {
    const [queue, deadLetters] = await Promise.all([readQueue(true), readDeadLetters(true)]);
    const preservedEventIds = new Set<string>();
    for (const item of [...queue, ...deadLetters.map((entry) => entry.payload)]) {
      if ('kind' in item && item.kind === 'cloze') preservedEventIds.add(item.eventId);
    }
    return pruneStaleClozeAttemptReceipts(preservedEventIds);
  });
}

export async function getStudySyncFailure(eventId: string): Promise<string | null> {
  return runStorageExclusive(async () => (await readDeadLetters()).find((item) => item.payload.eventId === eventId)?.reason ?? null);
}

async function readSyncNumber(key: string, owner = syncAccount) {
  const raw = await readMetadata(key, owner);
  if (raw === null) return 0;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || raw.trim() === '') throw new Error('学习同步状态格式无效，记录已保留，请联系支持。');
  return value;
}

async function performFlush(force: boolean): Promise<StudySyncStatus> {
  const owner = syncAccount;
  let queue = await runStorageExclusive(() => readQueue());
  if (owner !== syncAccount) return getStudySyncStatus();
  if (queue.length === 0) return getStudySyncStatus();
  const readSyncTiming = async () => [
    await readSyncNumber('nextRetryAt', owner),
    await readSyncNumber('nextAutoSyncAt', owner),
  ];
  const [retryAt, readyAt] = await (Platform.OS === 'web'
    ? runStorageExclusive(readSyncTiming)
    : readSyncTiming());
  if (Platform.OS === 'web' && owner !== syncAccount) return getStudySyncStatus();
  if (!force && (Date.now() < retryAt || Date.now() < readyAt)) return getStudySyncStatus();
  if (!force && readyAt === 0) {
    await runStorageExclusive(() => setMetadata('nextAutoSyncAt', String(Date.now() + AUTO_SYNC_INTERVAL_MS), owner));
    return getStudySyncStatus();
  }
  let syncedAny = false, authRequired = false;
  let remaining = queue.length;
  do {
    const batch = queue.slice(0, STUDY_SYNC_BATCH_SIZE);
    try {
      if (owner !== syncAccount) return getStudySyncStatus();
      const results = await submitStudyBatch(batch);
      if (owner !== syncAccount) return getStudySyncStatus();
      for (let index = 0; index < results.length; index++) {
        const result = results[index], event = batch[index];
        if (result.status >= 200 && result.status < 300) {
          if ('kind' in event && event.kind === 'cloze') {
            const outcome = result.data as import('../../shared/study-cloze').StudyClozeOutcome;
            if (!['adjusted', 'assisted', 'unchanged', 'already-attempted', 'superseded', 'legacy'].includes(outcome.reason)) throw new Error('填空评分确认无效，记录已保留。');
            await saveClozeOutcome(event, outcome);
            if (owner !== syncAccount) return getStudySyncStatus();
          }
          await runStorageExclusive(() => removeSyncedItem(event.eventId));
          syncedAny = true;
        } else if ([400, 404].includes(result.status)) {
          if (!await runStorageExclusive(() => moveToDeadLetters(event.eventId, result.status, result.data.error || 'Permanent sync error'))) throw new Error('失败记录存储已满，待同步记录已保留。');
        } else throw Object.assign(new Error(result.data.error || '学习同步尚未完成'), { status: result.status });
      }
      if (results.length < batch.length) throw new Error('部分学习记录尚未确认，已保留待同步记录。');
      remaining -= batch.length;
      await runStorageExclusive(() => setMetadata('failureCount', '0', owner));
      await runStorageExclusive(() => setMetadata('nextRetryAt', '0', owner));
    } catch (error) {
      if (owner !== syncAccount) return getStudySyncStatus();
      const status = Number((error as { status?: number }).status ?? 0);
      authRequired = status === 401;
      await runStorageExclusive(async () => {
        if (authRequired) await setMetadata('authRequired', 'true', owner);
        const failures = (await readSyncNumber('failureCount', owner)) + 1;
        await setMetadata('failureCount', String(failures), owner);
        await setMetadata('nextRetryAt', String(Date.now() + Math.min(3_600_000, AUTO_SYNC_INTERVAL_MS * 2 ** Math.min(failures - 1, 4))), owner);
      });
      console.warn('[study-sync] pending records retained', error);
      break;
    }
    queue = await runStorageExclusive(() => readQueue());
  } while (queue.length > 0 && (force || remaining > 0));
  if (owner !== syncAccount) return getStudySyncStatus();
  return runStorageExclusive(async () => {
    await setMetadata('nextAutoSyncAt', String(Date.now() + AUTO_SYNC_INTERVAL_MS), owner);
    if (syncedAny) {
      await setMetadata('lastSuccessfulSyncAt', new Date().toISOString(), owner);
      if (!authRequired) await setMetadata('authRequired', 'false', owner);
    }
    const status = await buildStatus(undefined, authRequired || undefined);
    notifyStatus(status);
    return status;
  });
}

export async function retryFailedStudyReviews(): Promise<StudySyncStatus> {
  return runStorageExclusive(async () => {
    const [queue, deadLetters] = await Promise.all([readQueue(), readDeadLetters()]);
    const queuedIds = new Set(queue.map((item) => item.eventId));
    await runDatabaseTransaction('重新加入失败的学习记录', async (txn) => {
      for (const item of deadLetters) {
        if (!queuedIds.has(item.payload.eventId)) {
          await txn.runAsync(
            `INSERT OR IGNORE INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`,
            item.payload.eventId, JSON.stringify(item.payload),
          );
        }
        await txn.runAsync(`DELETE FROM ${DEAD_LETTER_TABLE} WHERE event_id = ?`, item.payload.eventId);
      }
    });
    const status = await buildStatus();
    notifyStatus(status);
    return status;
  });
}

export async function discardFailedStudyReviews(): Promise<StudySyncStatus> {
  return runStorageExclusive(async () => {
    const failed = await readDeadLetters();
    await runDatabaseTransaction('清除失败的学习记录', async (txn) => {
      for (const item of failed) await txn.runAsync(`DELETE FROM ${DEAD_LETTER_TABLE} WHERE event_id = ?`, item.payload.eventId);
    });
    const status = await buildStatus();
    notifyStatus(status);
    return status;
  });
}

export function flushStudySyncQueue(force = false): Promise<StudySyncStatus> {
  if (activeFlush) return force ? activeFlush.then(() => flushStudySyncQueue(true)) : activeFlush;
  activeFlush = performFlush(force).finally(() => {
    activeFlush = null;
  });
  return activeFlush;
}
