import AsyncStorage from '@react-native-async-storage/async-storage';
import { type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { openAppDatabaseAsync } from './web-sqlite';
import { withPlatformTransactionAsync } from './sqlite-transaction';
import { builtinStudyCatalog } from './builtin-study-catalog';
import { submitStudyBatch } from './api';
import { AUTO_SYNC_INTERVAL_MS, STUDY_SYNC_BATCH_SIZE, type StudySyncPayload, type StudySyncResult } from '../../shared/study-sync';
import type { PhraseStudyReviewPayload } from '../../shared/phrase-study';
import { isOfflineStudyCardId, type OfflineStudyBootstrap, type OfflineStudySnapshot, type OfflineWordProgress } from '../../shared/offline-study';
import { pruneStaleClozeAttemptReceipts, saveClozeOutcome } from './study-cloze-state';
import { clearNativeQuestCaches } from './quest-cache';
import { STUDY_API_VOCABULARY_REVISION } from './study-api-vocabulary-revision';


const DATABASE_NAME = 'study-sync-v1.db';
const QUEUE_TABLE = 'study_sync_queue';
const DEAD_LETTER_TABLE = 'study_sync_dead_letters';
const METADATA_TABLE = 'study_sync_metadata';
const WIDGET_RECEIPT_TABLE = 'study_widget_review_receipts';
const OFFLINE_STATE_TABLE = 'offline_study_state';
const OFFLINE_PROGRESS_TABLE = 'offline_study_progress';
const OFFLINE_INTRODUCTIONS_TABLE = 'offline_study_introductions';
const OFFLINE_PHRASES_TABLE = 'offline_study_phrases';
const OFFLINE_PHRASE_INTRODUCTIONS_TABLE = 'offline_study_phrase_introductions';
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
      || (phrase.deckId !== undefined && (typeof phrase.deckId !== 'string' || !phrase.deckId))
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
    CREATE TABLE IF NOT EXISTS ${OFFLINE_STATE_TABLE} (
      user_id TEXT NOT NULL,
      deck_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (user_id, deck_id)
    );
    CREATE TABLE IF NOT EXISTS ${OFFLINE_PROGRESS_TABLE} (
      user_id TEXT NOT NULL,
      deck_id TEXT NOT NULL,
      card_id INTEGER NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (user_id, deck_id, card_id)
    );
    CREATE TABLE IF NOT EXISTS ${OFFLINE_INTRODUCTIONS_TABLE} (
      user_id TEXT NOT NULL,
      deck_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      card_id INTEGER NOT NULL,
      PRIMARY KEY (user_id, deck_id, date_key, card_id)
    );
    CREATE TABLE IF NOT EXISTS ${OFFLINE_PHRASES_TABLE} (
      user_id TEXT NOT NULL,
      deck_id TEXT NOT NULL,
      phrase_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (user_id, deck_id, phrase_id)
    );
    CREATE TABLE IF NOT EXISTS ${OFFLINE_PHRASE_INTRODUCTIONS_TABLE} (
      user_id TEXT NOT NULL,
      deck_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      phrase_id TEXT NOT NULL,
      PRIMARY KEY (user_id, deck_id, date_key, phrase_id)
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

async function readQueue(allAccounts = false, forUpload = false): Promise<StudySyncPayload[]> {
  assertStorageOperationActive();
  const owner = syncAccount;
  const db = await getDatabase();
  const rows = await withStorageRetries(
    () => db.getAllAsync<QueueRow>(`SELECT payload FROM ${QUEUE_TABLE} ORDER BY sequence ASC`),
    '读取学习同步队列',
    false,
  );
  const queue: StudySyncPayload[] = [];
  for (const row of rows) {
    let parsed: unknown;
    try { parsed = JSON.parse(row.payload); } catch { throw new Error('本地学习同步队列损坏，请保留应用数据并联系支持。'); }
    const event = parseStudyPayload(parsed, '本地学习同步队列');
    if (!allAccounts && owner && (!('userId' in event) || event.userId !== owner)) continue;
    if ('localUndoUntil' in event) {
      const { localUndoUntil, ...review } = event;
      if (!('mastered' in review) || !review.mastered || typeof localUndoUntil !== 'number' || !Number.isSafeInteger(localUndoUntil)) {
        throw new Error('本机已掌握记录的撤销期限无效，请保留应用数据并联系支持。');
      }
      if (forUpload) {
        // A killed app leaves the same durable review behind. On expiry, claim it
        // atomically before sending so a concurrent undo cannot also succeed.
        if (Date.now() < localUndoUntil || !await releaseMastery(review, row.payload)) break;
      }
      queue.push(review);
    } else queue.push(event);
  }
  return queue;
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

async function updateOfflineProgressForReview(
  transaction: SQLiteDatabase,
  payload: StudySyncPayload,
  phraseProgress?: import('../../shared/phrase-study').PhraseStudyProgress,
) {
  const userId = 'userId' in payload ? payload.userId : undefined;
  const deckId = 'deckId' in payload ? payload.deckId : undefined;
  if (!userId || userId !== syncAccount || !deckId) return;

  if ('kind' in payload && payload.kind === 'phrase') {
    if (phraseProgress) {
      if (phraseProgress.phraseId !== payload.phraseId) throw new Error('离线词组进度与评分记录不匹配，原记录已保留。');
      await transaction.runAsync(
        `INSERT OR REPLACE INTO ${OFFLINE_PHRASES_TABLE} (user_id, deck_id, phrase_id, payload) VALUES (?, ?, ?, ?)`,
        userId, deckId, phraseProgress.phraseId, JSON.stringify(phraseProgress),
      );
    }
    if (payload.isNew) {
      await transaction.runAsync(
        `INSERT OR IGNORE INTO ${OFFLINE_PHRASE_INTRODUCTIONS_TABLE} (user_id, deck_id, date_key, phrase_id) VALUES (?, ?, ?, ?)`,
        userId, deckId, payload.dateKey, payload.phraseId,
      );
    }
    return phraseProgress;
  }

  if ('kind' in payload && payload.kind === 'cloze') return;
  const review = payload as import('../../shared/study-review').StudyReviewPayload;
  const progress: OfflineWordProgress = {
    cardId: review.cardId,
    easeFactor: review.easeFactor,
    interval: review.intervalDays,
    lastReview: review.lastReview,
    nextReview: review.nextReview,
    reviewCount: review.reviewCount,
    difficulty: review.difficulty,
    ...(review.mastered ? { mastered: true } : {}),
    ...(review.schedulerVersion ? { schedulerVersion: review.schedulerVersion } : {}),
    ...(review.fsrsState ? { fsrsState: review.fsrsState } : {}),
  };
  await transaction.runAsync(
    `INSERT OR REPLACE INTO ${OFFLINE_PROGRESS_TABLE} (user_id, deck_id, card_id, payload) VALUES (?, ?, ?, ?)`,
    userId, deckId, review.cardId, JSON.stringify(progress),
  );
  if (review.isNew) {
    await transaction.runAsync(
      `INSERT OR IGNORE INTO ${OFFLINE_INTRODUCTIONS_TABLE} (user_id, deck_id, date_key, card_id) VALUES (?, ?, ?, ?)`,
      userId, deckId, review.dateKey, review.cardId,
    );
  }
  return progress;
}

// Only the current study visit owns this short undo window. No server API,
// scheduler recalculation or "study again" operation is involved.
export const MASTERY_UNDO_MS = 5_000;
type MasteryReview = Exclude<StudySyncPayload, { kind: 'cloze' }>;
async function releaseMastery(review: MasteryReview, held: string) {
  let released = false;
  await runDatabaseTransaction('确认掌握记录', async txn => {
    const result = await txn.runAsync(`UPDATE ${QUEUE_TABLE} SET payload = ? WHERE event_id = ? AND payload = ?`,
      JSON.stringify(review), review.eventId, held);
    released = result.changes === 1;
  });
  return released;
}

export async function enqueueUndoableMastery(review: MasteryReview, phraseProgress?: import('../../shared/phrase-study').PhraseStudyProgress) {
  const { userId, deckId, dateKey, eventId } = review;
  if (!userId || !deckId || !review.mastered || !eventId) throw new Error('掌握记录缺少账号、牌组或评分信息。');
  const phrase = 'phraseId' in review;
  const table = phrase ? OFFLINE_PHRASES_TABLE : OFFLINE_PROGRESS_TABLE;
  const introductions = phrase ? OFFLINE_PHRASE_INTRODUCTIONS_TABLE : OFFLINE_INTRODUCTIONS_TABLE;
  const column = phrase ? 'phrase_id' : 'card_id';
  const id = phrase ? review.phraseId : review.cardId;
  const match = `user_id = ? AND deck_id = ? AND ${column} = ?`;
  const checkOwner = () => {
    if (syncAccount !== userId) throw new Error('学习账号已切换，请重新打开学习页。');
  };
  let previous: QueueRow | null = null;
  let insertedIntroduction = false;
  let applied = '';
  let held = '';
  let deadline = 0;
  await runStorageExclusive(() => runDatabaseTransaction('保存已掌握记录', async txn => {
    checkOwner();
    previous = await txn.getFirstAsync<QueueRow>(`SELECT payload FROM ${table} WHERE ${match}`, userId, deckId, id);
    insertedIntroduction = review.isNew && !await txn.getFirstAsync(
      `SELECT 1 FROM ${introductions} WHERE ${match} AND date_key = ?`, userId, deckId, id, dateKey);
    const progress = await updateOfflineProgressForReview(txn, review, phraseProgress);
    if (!progress?.mastered) throw new Error('已掌握进度未保存。');
    applied = JSON.stringify(progress);
    deadline = Date.now() + MASTERY_UNDO_MS;
    held = JSON.stringify({ ...review, localUndoUntil: deadline });
    await txn.runAsync(`INSERT INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`, eventId, held);
    checkOwner();
  }));
  void getStudySyncStatus().catch(error => console.warn('[mastery] status', error));
  return {
    deadline,
    finish: () => runStorageExclusive(() => releaseMastery(review, held)),
    async undo() {
      await runStorageExclusive(() => runDatabaseTransaction('撤销已掌握', async txn => {
        checkOwner();
        const removed = await txn.runAsync(`DELETE FROM ${QUEUE_TABLE} WHERE event_id = ? AND payload = ?`, eventId, held);
        if (!removed.changes) throw new Error('这条掌握记录已提交，不能撤销。');
        const restored = await txn.runAsync(`DELETE FROM ${table} WHERE ${match} AND payload = ?`, userId, deckId, id, applied);
        if (!restored.changes) throw new Error('学习进度已变更，请重新打开学习页。');
        if (previous) await txn.runAsync(`INSERT INTO ${table} (user_id, deck_id, ${column}, payload) VALUES (?, ?, ?, ?)`,
          userId, deckId, id, previous.payload);
        if (insertedIntroduction) await txn.runAsync(`DELETE FROM ${introductions} WHERE ${match} AND date_key = ?`,
          userId, deckId, id, dateKey);
        checkOwner();
      }));
      void getStudySyncStatus().catch(error => console.warn('[mastery] status', error));
    },
  };
}

// The Mastered list can come from a warm cache, without a sync. Relearning
// must then reach the server after the matching local mark, never before it.
export async function syncBeforeMasteryReset(userId: string, target: { kind: 'word'; word: string } | { kind: 'phrase'; phraseId: string }) {
  const matches = (event: StudySyncPayload) => 'mastered' in event && event.mastered && (
    target.kind === 'phrase' ? 'phraseId' in event && event.phraseId === target.phraseId
      : 'word' in event && event.word.trim().toLowerCase() === target.word.trim().toLowerCase()
  );
  const hasUnsentMark = () => runStorageExclusive(async () => {
    if (!userId || syncAccount !== userId) throw new Error('学习账号已切换，请重新打开词库。');
    const [queued, failed] = await Promise.all([readQueue(), readDeadLetters()]);
    if (syncAccount !== userId) throw new Error('学习账号已切换，请重新打开词库。');
    return queued.some(matches) || failed.some(row => matches(row.payload));
  });
  if (!await hasUnsentMark()) return;
  await flushStudySyncQueue(true);
  if (await hasUnsentMark()) throw new Error('这项掌握记录尚未同步，请同步后再重新学习。');
}

async function enqueueDatabaseItem(
  payload: StudySyncPayload,
  phraseProgress?: import('../../shared/phrase-study').PhraseStudyProgress,
): Promise<void> {
  await runDatabaseTransaction('保存复习记录', async (txn) => {
    await txn.runAsync(
      `INSERT OR IGNORE INTO ${QUEUE_TABLE} (event_id, payload) VALUES (?, ?)`,
      payload.eventId, JSON.stringify(payload),
    );
    await updateOfflineProgressForReview(txn, payload, phraseProgress);
  });
}

export async function readOfflineStudyCacheVersion(userId: string, deckId: string) {
  if (syncAccount !== userId) throw new Error('离线学习账号已切换，请重试。');
  return runStorageExclusive(async () => {
    const db = await getDatabase();
    return db.getFirstAsync<{
      feedCursor: string | null; identityKey: string | null; progressScope: string | null; progressCursor: string | null; fullProgressAt: string | null; hasPhraseProgress: number;
    }>(
      `SELECT json_extract(payload, '$.identityKey') AS identityKey, json_extract(payload, '$.feedCursor') AS feedCursor,
        json_extract(payload, '$.progressScope') AS progressScope,
        json_extract(payload, '$.progressCursor') AS progressCursor,
        json_extract(payload, '$.fullProgressAt') AS fullProgressAt,
        CASE WHEN json_type(payload, '$.phraseStudy') = 'object' THEN 1 ELSE 0 END AS hasPhraseProgress
       FROM ${OFFLINE_STATE_TABLE} WHERE user_id = ? AND deck_id = ?
       AND json_extract(payload, '$.vocabularyRevision') = ?`,
      userId, deckId, STUDY_API_VOCABULARY_REVISION,
    );
  });
}

export async function writeOfflineStudySnapshot(
  snapshot: OfflineStudyBootstrap,
  cached: Awaited<ReturnType<typeof readOfflineStudyCacheVersion>>,
  startedAt: number,
): Promise<boolean> {
  if (!snapshot) throw new Error('离线学习快照缺失，本机记录未覆盖。');
  if (snapshot.userId !== syncAccount) throw new Error('离线学习记录属于其他账号，请重新登录后同步。');
  if (!Number.isFinite(Date.parse(snapshot.progressCursor ?? ''))) {
    throw new Error('离线学习快照缺少有效版本，本机记录未覆盖。');
  }
  if (snapshot.progressScope !== undefined && (typeof snapshot.progressScope !== 'string' || !snapshot.progressScope.trim())) {
    throw new Error('离线学习快照的数据来源无效，本机记录未覆盖。');
  }
  const { progress, progressDelta, identitiesUnchanged, deletedWords, deletedPhrases, ...incoming } = snapshot;
  return runStorageExclusive(async () => {
    const owner = syncAccount;
    if (owner !== snapshot.userId) throw new Error('离线学习账号已切换，请重试。');
    if (progressDelta || identitiesUnchanged) {
      const db = await getDatabase();
      const base = await db.getFirstAsync<{ payload: string }>(
        `SELECT payload FROM ${OFFLINE_STATE_TABLE} WHERE user_id = ? AND deck_id = ?`, owner, snapshot.deck.id,
      );
      const saved: OfflineStudySnapshot | null = base ? JSON.parse(base.payload) : null;
      if (isOlderOfflineSnapshot(saved, snapshot)) return false;
      if (!saved || saved.vocabularyRevision !== snapshot.vocabularyRevision
        || saved.progressScope !== snapshot.progressScope
        || (progressDelta && (!cached?.progressCursor || saved.progressCursor !== cached.progressCursor
          || (saved.feedCursor ?? null) !== (cached.feedCursor ?? null)))
        || (identitiesUnchanged && (!cached?.identityKey || saved.identityKey !== cached.identityKey || snapshot.identityKey !== saved.identityKey))) {
        throw new Error('离线学习快照已变化，请重新同步。');
      }
      if (identitiesUnchanged) {
        incoming.identities = saved.identities;
        incoming.favoriteCardIds = saved.favoriteCardIds;
      }
    }
    return persistOfflineStudySnapshot(incoming, progress, progressDelta === true, identitiesUnchanged === true, cached, startedAt, deletedWords, deletedPhrases);
  });
}

function isOlderOfflineSnapshot(saved: OfflineStudySnapshot | null, incoming: OfflineStudySnapshot) {
  return saved?.vocabularyRevision === incoming.vocabularyRevision
    && Date.parse(saved.progressCursor ?? '') >= Date.parse(incoming.progressCursor ?? '');
}

async function persistOfflineStudySnapshot(
  snapshot: OfflineStudySnapshot, progress: Record<number, OfflineWordProgress>, progressDelta: boolean,
  identitiesUnchanged: boolean, cached: Awaited<ReturnType<typeof readOfflineStudyCacheVersion>>, startedAt: number,
  deletedWords: number[] = [], deletedPhrases: string[] = [],
) {
  if (snapshot.schemaVersion !== 1 || !snapshot.deck?.id || snapshot.vocabularyRevision !== STUDY_API_VOCABULARY_REVISION
    || !Array.isArray(snapshot.identities)
    || !Array.isArray(snapshot.favoriteWords) || snapshot.favoriteWords.some(word => typeof word !== 'string')
    || !Array.isArray(snapshot.favoriteCardIds) || !Array.isArray(snapshot.decks)
    || !Array.isArray(snapshot.preferences?.studyLevels)
    || !Number.isSafeInteger(snapshot.preferences.dailyNewCards) || snapshot.preferences.dailyNewCards < 1
    || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.dateKey)
    || !Array.isArray(snapshot.introducedTodayCardIds)
    || snapshot.introducedTodayCardIds.some(cardId => !Number.isSafeInteger(cardId))
    || snapshot.dayBoundary !== 'beijing-04') {
    throw new Error('离线学习快照格式无效，本机记录已保留。');
  }
  if (snapshot.progressScope === 'builtin-word-v1' && (!Array.isArray(snapshot.builtinNotes)
    || snapshot.identities.length || snapshot.builtinNotes.some(note => !note || typeof note.word !== 'string'
      || typeof note.content !== 'string' || typeof note.id !== 'string'))) {
    throw new Error('内置词库的个人笔记或卡片快照无效，原学习记录已保留。');
  }
  const cardIds = new Set<number>();
  const studyCardIds = new Set<string>();
  for (const card of snapshot.identities) {
    const word = typeof card?.word === 'string' ? card.word.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') : '';
    if (!word || !isOfflineStudyCardId(card.cardId)
      || typeof card.studyCardId !== 'string' || !card.studyCardId.trim()
      || !Number.isSafeInteger(card.cardOrd) || !Array.isArray(card.audio)
      || card.audio.some(filename => typeof filename !== 'string')
      || cardIds.has(card.cardId) || studyCardIds.has(card.studyCardId)) {
      throw new Error('离线学习词库包含缺失或重复的卡片编号，本机数据未覆盖。');
    }
    cardIds.add(card.cardId);
    studyCardIds.add(card.studyCardId);
  }
  if (snapshot.favoriteCardIds.some(cardId => !Number.isSafeInteger(cardId) || !cardIds.has(cardId))) {
    throw new Error('离线收藏卡片缺少对应编号，本机数据未覆盖。');
  }
  if (snapshot.phraseStudy && (!Array.isArray(snapshot.phraseStudy.progress)
    || snapshot.phraseStudy.progress.some(row => !row || !/^phrase-[a-f0-9]{32}$/.test(row.phraseId)
      || !Number.isFinite(row.easeFactor) || !Number.isFinite(row.intervalDays)
      || !Number.isFinite(row.lastReview) || !Number.isFinite(row.nextReview)
      || !Number.isSafeInteger(row.reviewCount) || row.reviewCount < 0)
    || !Array.isArray(snapshot.phraseStudy.introducedTodayPhraseIds)
    || !Array.isArray(snapshot.phraseStudy.selectedLevels))) {
    throw new Error('离线词组学习快照格式无效，本机记录未覆盖。');
  }
  for (const [key, value] of Object.entries(progress)) {
    if (!Number.isSafeInteger(Number(key)) || !value || value.cardId !== Number(key)
      || !Number.isFinite(value.easeFactor) || !Number.isFinite(value.interval)
      || !Number.isFinite(value.lastReview) || !Number.isFinite(value.nextReview)
      || !Number.isSafeInteger(value.reviewCount) || value.reviewCount < 0) {
      throw new Error('离线学习进度包含无效记录，本机数据未覆盖。');
    }
  }

  const persisted = {
    ...snapshot,
    introducedTodayCardIds: [],
    ...(snapshot.phraseStudy ? { phraseStudy: { ...snapshot.phraseStudy, progress: [], introducedTodayPhraseIds: [] } } : {}),
  };
  const [queued, failed] = await Promise.all([readQueue(), readDeadLetters()]);
  const pending = [...queued, ...failed.map(item => item.payload)];
  const pendingWords = new Map<number, number>();
  const pendingBuiltinIds = new Map<number, number>();
  const pendingPhrases = new Map<string, number>();
  const pendingWordIntroductions = new Set<number>();
  const pendingPhraseIntroductions = new Set<string>();
  for (const event of pending) {
    if (!('deckId' in event) || event.deckId !== snapshot.deck.id) continue;
    if ('kind' in event && event.kind === 'phrase') {
      pendingPhrases.set(event.phraseId, Math.max(event.occurredAt, pendingPhrases.get(event.phraseId) ?? 0));
      if (event.isNew && event.dateKey === snapshot.dateKey) pendingPhraseIntroductions.add(event.phraseId);
    } else if (!('kind' in event)) {
      const localId = snapshot.progressScope === 'builtin-word-v1' ? builtinStudyCatalog().get(event.word.toLowerCase())?.cardId : undefined;
      if (localId !== undefined && localId !== event.cardId) {
        pendingBuiltinIds.set(event.cardId, localId);
        pendingWords.set(localId, Math.max(event.lastReview, pendingWords.get(localId) ?? 0));
        if (event.isNew && event.dateKey === snapshot.dateKey) pendingWordIntroductions.add(localId);
      }
      pendingWords.set(event.cardId, Math.max(event.lastReview, pendingWords.get(event.cardId) ?? 0));
      if (event.isNew && event.dateKey === snapshot.dateKey) pendingWordIntroductions.add(event.cardId);
    }
  }
    let previewScopeChanged = false;
    await runDatabaseTransaction('保存离线学习快照', async (txn) => {
      previewScopeChanged = false;
      const row = await txn.getFirstAsync<{ payload: string }>(
        `SELECT payload FROM ${OFFLINE_STATE_TABLE} WHERE user_id = ? AND deck_id = ?`, snapshot.userId, snapshot.deck.id,
      );
      const current = row ? JSON.parse(row.payload) as OfflineStudySnapshot : null;
      if (isOlderOfflineSnapshot(current, snapshot)) return;
      if ((progressDelta && (current?.progressCursor !== cached?.progressCursor
        || (current?.feedCursor ?? null) !== (cached?.feedCursor ?? null)))
        || (identitiesUnchanged && current?.identityKey !== cached?.identityKey)
        || ((progressDelta || identitiesUnchanged) && (current?.vocabularyRevision !== snapshot.vocabularyRevision
          || current?.progressScope !== snapshot.progressScope))) {
        throw new Error('离线学习快照已变化，请重新同步。');
      }
      const resetIntroductions = Boolean(current && current.progressScope !== snapshot.progressScope);
      const [oldProgressRows, oldIntroductions, oldPhraseRows, oldPhraseIntroductions] = await Promise.all([
        txn.getAllAsync<{ payload: string }>(`SELECT payload FROM ${OFFLINE_PROGRESS_TABLE} WHERE user_id = ? AND deck_id = ?
          AND (json_extract(payload, '$.lastReview') >= ? OR card_id IN (SELECT value FROM json_each(?)))`,
          snapshot.userId, snapshot.deck.id, startedAt, JSON.stringify([...pendingWords.keys()])),
        txn.getAllAsync<{ card_id: number }>(`SELECT card_id FROM ${OFFLINE_INTRODUCTIONS_TABLE} WHERE user_id = ? AND deck_id = ? AND date_key = ?`, snapshot.userId, snapshot.deck.id, snapshot.dateKey),
        txn.getAllAsync<{ payload: string }>(`SELECT payload FROM ${OFFLINE_PHRASES_TABLE} WHERE user_id = ? AND deck_id = ?
          AND (json_extract(payload, '$.lastReview') >= ? OR phrase_id IN (SELECT value FROM json_each(?)))`,
          snapshot.userId, snapshot.deck.id, startedAt, JSON.stringify([...pendingPhrases.keys()])),
        txn.getAllAsync<{ phrase_id: string }>(`SELECT phrase_id FROM ${OFFLINE_PHRASE_INTRODUCTIONS_TABLE} WHERE user_id = ? AND deck_id = ? AND date_key = ?`, snapshot.userId, snapshot.deck.id, snapshot.dateKey),
      ]);
      const previousWordIntroductions = new Set(oldIntroductions.map(item => item.card_id));
      const previousPhraseIntroductions = new Set(oldPhraseIntroductions.map(item => item.phrase_id));
      const mergedProgress = new Map(Object.values(progress).map(item => [item.cardId, item]));
      for (const row of oldProgressRows) {
        let previous: OfflineWordProgress;
        try { previous = JSON.parse(row.payload) as OfflineWordProgress; }
        catch { throw new Error('现有离线单词进度已损坏，快照未覆盖，原同步记录已保留。'); }
        if (!previous || !Number.isSafeInteger(previous.cardId) || !Number.isFinite(previous.lastReview)
          || !Number.isFinite(previous.nextReview) || !Number.isSafeInteger(previous.reviewCount) || previous.reviewCount < 0) {
          throw new Error('现有离线单词进度格式无效，快照未覆盖，原同步记录已保留。');
        }
        const publicId = pendingBuiltinIds.get(previous.cardId);
        if (publicId !== undefined) previous = { ...previous, cardId: publicId };
        const current = mergedProgress.get(previous.cardId);
        if ((previous.lastReview >= startedAt || pendingWords.get(previous.cardId) === previous.lastReview)
          && (!current || previous.lastReview > current.lastReview)) {
          mergedProgress.set(previous.cardId, previous);
          if (previous.lastReview >= startedAt && previousWordIntroductions.has(previous.cardId)) {
            pendingWordIntroductions.add(previous.cardId);
          }
        }
      }
      const mergedIntroductions = new Set([
        ...snapshot.introducedTodayCardIds, ...pendingWordIntroductions,
        ...(resetIntroductions ? [] : previousWordIntroductions),
      ]);
      const mergedPhraseProgress = new Map((snapshot.phraseStudy?.progress ?? []).map(item => [item.phraseId, item]));
      for (const row of oldPhraseRows) {
        let previous: import('../../shared/phrase-study').PhraseStudyProgress;
        try { previous = JSON.parse(row.payload) as typeof previous; }
        catch { throw new Error('现有离线词组进度已损坏，快照未覆盖，原同步记录已保留。'); }
        if (!previous || !/^phrase-[a-f0-9]{32}$/.test(previous.phraseId)
          || !Number.isFinite(previous.lastReview) || !Number.isFinite(previous.nextReview)
          || !Number.isSafeInteger(previous.reviewCount) || previous.reviewCount < 0) {
          throw new Error('现有离线词组进度格式无效，快照未覆盖，原同步记录已保留。');
        }
        const current = mergedPhraseProgress.get(previous.phraseId);
        if ((previous.lastReview >= startedAt || pendingPhrases.get(previous.phraseId) === previous.lastReview)
          && (!current || previous.lastReview > current.lastReview)) {
          mergedPhraseProgress.set(previous.phraseId, previous);
          if (previous.lastReview >= startedAt && previousPhraseIntroductions.has(previous.phraseId)) {
            pendingPhraseIntroductions.add(previous.phraseId);
          }
        }
      }
      const mergedPhraseIntroductions = new Set([
        ...(snapshot.phraseStudy?.introducedTodayPhraseIds ?? []),
        ...pendingPhraseIntroductions,
        ...(resetIntroductions ? [] : previousPhraseIntroductions),
      ]);
      await txn.runAsync(
        `INSERT OR REPLACE INTO ${OFFLINE_STATE_TABLE} (user_id, deck_id, payload) VALUES (?, ?, ?)`,
        snapshot.userId, snapshot.deck.id, JSON.stringify(persisted),
      );
      if (!progressDelta) {
        for (const table of [OFFLINE_PROGRESS_TABLE, OFFLINE_PHRASES_TABLE]) {
          await txn.runAsync(`DELETE FROM ${table} WHERE user_id = ? AND deck_id = ?`, snapshot.userId, snapshot.deck.id);
        }
      }
      if (progressDelta && deletedWords.length) {
        await txn.runAsync(`DELETE FROM ${OFFLINE_PROGRESS_TABLE} WHERE user_id = ? AND deck_id = ?
          AND card_id IN (SELECT value FROM json_each(?))`, snapshot.userId, snapshot.deck.id,
          JSON.stringify(deletedWords.filter(id => !pendingWords.has(id))));
      }
      if (progressDelta && deletedPhrases.length) {
        await txn.runAsync(`DELETE FROM ${OFFLINE_PHRASES_TABLE} WHERE user_id = ? AND deck_id = ?
          AND phrase_id IN (SELECT value FROM json_each(?))`, snapshot.userId, snapshot.deck.id,
          JSON.stringify(deletedPhrases.filter(id => !pendingPhrases.has(id))));
      }
      if (resetIntroductions) {
        for (const table of [OFFLINE_INTRODUCTIONS_TABLE, OFFLINE_PHRASE_INTRODUCTIONS_TABLE]) {
          await txn.runAsync(`DELETE FROM ${table} WHERE user_id = ? AND deck_id = ? AND date_key = ?`,
            snapshot.userId, snapshot.deck.id, snapshot.dateKey);
        }
      }
      const progressRows = [...mergedProgress.values()];
      for (let start = 0; start < progressRows.length; start += 200) {
        const batch = progressRows.slice(start, start + 200);
        const placeholders = batch.map(() => '(?, ?, ?, ?)').join(', ');
        const values = batch.flatMap(item => [snapshot.userId, snapshot.deck.id, item.cardId, JSON.stringify(item)]);
        await txn.runAsync(
          `INSERT OR REPLACE INTO ${OFFLINE_PROGRESS_TABLE} (user_id, deck_id, card_id, payload) VALUES ${placeholders}`,
          values,
        );
      }
      const introductions = [...mergedIntroductions];
      for (let start = 0; start < introductions.length; start += 200) {
        const batch = introductions.slice(start, start + 200);
        const placeholders = batch.map(() => '(?, ?, ?, ?)').join(', ');
        const values = batch.flatMap(cardId => [snapshot.userId, snapshot.deck.id, snapshot.dateKey, cardId]);
        await txn.runAsync(
          `INSERT OR IGNORE INTO ${OFFLINE_INTRODUCTIONS_TABLE} (user_id, deck_id, date_key, card_id) VALUES ${placeholders}`,
          values,
        );
      }
      const phrases = [...mergedPhraseProgress.values()];
      for (let start = 0; start < phrases.length; start += 200) {
        const batch = phrases.slice(start, start + 200);
        const placeholders = batch.map(() => '(?, ?, ?, ?)').join(', ');
        const values = batch.flatMap(item => [snapshot.userId, snapshot.deck.id, item.phraseId, JSON.stringify(item)]);
        await txn.runAsync(
          `INSERT OR REPLACE INTO ${OFFLINE_PHRASES_TABLE} (user_id, deck_id, phrase_id, payload) VALUES ${placeholders}`, values,
        );
      }
      const phraseIntroductions = [...mergedPhraseIntroductions];
      for (let start = 0; start < phraseIntroductions.length; start += 200) {
        const batch = phraseIntroductions.slice(start, start + 200);
        const placeholders = batch.map(() => '(?, ?, ?, ?)').join(', ');
        const values = batch.flatMap(phraseId => [snapshot.userId, snapshot.deck.id, snapshot.dateKey, phraseId]);
        await txn.runAsync(
          `INSERT OR IGNORE INTO ${OFFLINE_PHRASE_INTRODUCTIONS_TABLE} (user_id, deck_id, date_key, phrase_id) VALUES ${placeholders}`,
          values,
        );
      }
      previewScopeChanged = resetIntroductions;
    });
    return previewScopeChanged;
}

export async function readOfflineStudyNotes(userId: string, deckId: string) {
  return runStorageExclusive(async () => {
    if (syncAccount !== userId) return null;
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ payload: string }>(
      `SELECT payload FROM ${OFFLINE_STATE_TABLE} WHERE user_id = ? AND deck_id = ?`, userId, deckId,
    );
    if (!row) return null;
    const snapshot: OfflineStudySnapshot = JSON.parse(row.payload);
    if (snapshot.userId !== userId || snapshot.deck?.id !== deckId || !Array.isArray(snapshot.identities)
      || snapshot.vocabularyRevision !== STUDY_API_VOCABULARY_REVISION) {
      throw new Error('本机笔记快照无效，请重新同步学习资料。');
    }
    if (!snapshot.preferences.memoryNotesEnabled) return null;
    if (snapshot.progressScope === 'builtin-word-v1') {
      if (!Array.isArray(snapshot.builtinNotes)) throw new Error('内置词库笔记快照缺失，请重新同步。');
      return new Map(snapshot.builtinNotes.map(note => [note.word, note.content]));
    }
    return new Map(snapshot.identities.map(card => [card.word, card.myComment?.content ?? null]));
  });
}

export async function readOfflineStudySnapshot(userId: string, deckId: string, dateKey: string): Promise<OfflineStudyBootstrap | null> {
  if (syncAccount !== userId) throw new Error('离线学习记录属于其他账号，请重新登录后同步。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('学习日期无效，请检查设备时间。');
  return runStorageExclusive(async () => {
    if (syncAccount !== userId) throw new Error('离线学习账号已切换，请重试。');
    const db = await getDatabase();
    const row = await withStorageRetries(
      () => db.getFirstAsync<{ payload: string }>(
        `SELECT payload FROM ${OFFLINE_STATE_TABLE} WHERE user_id = ? AND deck_id = ?`, userId, deckId,
      ),
      '读取离线学习快照',
      false,
    );
    if (!row) return null;
    let snapshot: OfflineStudySnapshot;
    try { snapshot = JSON.parse(row.payload) as OfflineStudySnapshot; }
    catch { throw new Error('离线学习快照已损坏，原同步记录已保留；请联网重新准备。'); }
    if (!snapshot || snapshot.schemaVersion !== 1 || snapshot.userId !== userId || !snapshot.deck || snapshot.deck.id !== deckId
      || !snapshot.vocabularyRevision || !Array.isArray(snapshot.identities)
      || !Array.isArray(snapshot.favoriteCardIds) || !Array.isArray(snapshot.favoriteWords)
      || snapshot.dayBoundary !== 'beijing-04') {
      throw new Error('离线学习快照格式无效，原同步记录已保留；请联网重新准备。');
    }
    if (snapshot.phraseStudy && (!Array.isArray(snapshot.phraseStudy.progress)
      || snapshot.phraseStudy.progress.some(row => !row || !/^phrase-[a-f0-9]{32}$/.test(row.phraseId)
      || !Number.isFinite(row.easeFactor) || !Number.isFinite(row.intervalDays)
      || !Number.isFinite(row.lastReview) || !Number.isFinite(row.nextReview)
      || !Number.isSafeInteger(row.reviewCount) || row.reviewCount < 0)
    || !Array.isArray(snapshot.phraseStudy.introducedTodayPhraseIds)
      || !Array.isArray(snapshot.phraseStudy.selectedLevels))) {
      throw new Error('离线词组学习快照格式无效，原同步记录已保留；请联网重新准备。');
    }
    if (!Array.isArray(snapshot.decks) || !Array.isArray(snapshot.sources)
      || !Array.isArray(snapshot.preferences?.studyLevels) || !Number.isSafeInteger(snapshot.preferences.dailyNewCards)
      || snapshot.preferences.dailyNewCards < 1) {
      throw new Error('离线学习设置格式无效，原同步记录已保留；请联网重新准备。');
    }
    const [progressRows, introductions, phraseRows, phraseIntroductions] = await Promise.all([
      withStorageRetries(() => db.getAllAsync<{ payload: string }>(
        `SELECT payload FROM ${OFFLINE_PROGRESS_TABLE} WHERE user_id = ? AND deck_id = ?`, userId, deckId,
      ), '读取离线学习进度', false),
      withStorageRetries(() => db.getAllAsync<{ card_id: number }>(
        `SELECT card_id FROM ${OFFLINE_INTRODUCTIONS_TABLE} WHERE user_id = ? AND deck_id = ? AND date_key = ?`, userId, deckId, dateKey,
      ), '读取今日新学记录', false),
      withStorageRetries(() => db.getAllAsync<{ payload: string }>(
        `SELECT payload FROM ${OFFLINE_PHRASES_TABLE} WHERE user_id = ? AND deck_id = ?`, userId, deckId,
      ), '读取离线词组进度', false),
      withStorageRetries(() => db.getAllAsync<{ phrase_id: string }>(
        `SELECT phrase_id FROM ${OFFLINE_PHRASE_INTRODUCTIONS_TABLE} WHERE user_id = ? AND deck_id = ? AND date_key = ?`, userId, deckId, dateKey,
      ), '读取今日词组新学记录', false),
    ]);
    const progress: Record<number, OfflineWordProgress> = {};
    for (const item of progressRows) {
      let value: OfflineWordProgress;
      try { value = JSON.parse(item.payload) as OfflineWordProgress; }
      catch { throw new Error('离线单词进度已损坏，原同步记录已保留。'); }
      if (!value || !Number.isSafeInteger(value.cardId) || !Number.isFinite(value.easeFactor)
        || !Number.isFinite(value.interval) || !Number.isFinite(value.lastReview) || !Number.isFinite(value.nextReview)
        || !Number.isSafeInteger(value.reviewCount) || value.reviewCount < 0) {
        throw new Error('离线单词进度格式无效，原同步记录已保留。');
      }
      progress[value.cardId] = value;
    }
    const phraseProgress = new Map((snapshot.phraseStudy?.progress ?? []).map(item => [item.phraseId, item]));
    for (const item of phraseRows) {
      let value: import('../../shared/phrase-study').PhraseStudyProgress;
      try { value = JSON.parse(item.payload) as typeof value; }
      catch { throw new Error('离线词组进度已损坏，原同步记录已保留。'); }
      if (!value || !/^phrase-[a-f0-9]{32}$/.test(value.phraseId)
        || !Number.isFinite(value.lastReview) || !Number.isFinite(value.nextReview)
        || !Number.isSafeInteger(value.reviewCount) || value.reviewCount < 0) {
        throw new Error('离线词组进度格式无效，原同步记录已保留。');
      }
      phraseProgress.set(value.phraseId, value);
    }
    if (syncAccount !== userId) throw new Error('离线学习账号已切换，请重试。');
    return {
      ...snapshot,
      dateKey,
      progress,
      introducedTodayCardIds: introductions.map(item => item.card_id),
      ...(snapshot.phraseStudy ? { phraseStudy: {
        ...snapshot.phraseStudy,
        progress: [...phraseProgress.values()],
        introducedTodayPhraseIds: phraseIntroductions.map(item => item.phrase_id),
      } } : {}),
    };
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

async function removeSyncedItem(event: StudySyncPayload, confirmed?: StudySyncResult['data']['confirmed'], expired = false) {
  const { eventId } = event;
  await runDatabaseTransaction('更新已同步学习记录', async (txn) => {
    await txn.runAsync(`DELETE FROM ${QUEUE_TABLE} WHERE event_id = ?`, eventId);
    await txn.runAsync(`DELETE FROM ${DEAD_LETTER_TABLE} WHERE event_id = ?`, eventId);
    if (expired && 'deckId' in event && event.deckId && event.userId) {
      await txn.runAsync(`UPDATE ${OFFLINE_STATE_TABLE} SET payload = json_remove(payload, '$.feedCursor')
        WHERE user_id = ? AND deck_id = ?`, event.userId, event.deckId);
    }
    if (!confirmed || !('deckId' in event) || !event.deckId || !event.userId || event.userId !== syncAccount) return;
    let persisted = confirmed;
    const phrase = 'phraseId' in confirmed;
    let id = phrase ? confirmed.phraseId : confirmed.cardId;
    if ((phrase ? !('phraseId' in event) || event.phraseId !== id : !('cardId' in event) || event.cardId !== id)
      || !Number.isFinite(confirmed.easeFactor) || !Number.isFinite(phrase ? confirmed.intervalDays : confirmed.interval)
      || !Number.isSafeInteger(confirmed.reviewCount) || confirmed.reviewCount < 0
      || !Number.isFinite(confirmed.lastReview) || !Number.isFinite(confirmed.nextReview)) {
      throw new Error('服务端确认的学习进度无效，已保留待同步评分。');
    }
    const table = phrase ? OFFLINE_PHRASES_TABLE : OFFLINE_PROGRESS_TABLE;
    const column = phrase ? 'phrase_id' : 'card_id';
    let field = phrase ? 'phraseId' : 'cardId';
    let pendingKey = id;
    if ('cardId' in event && 'cardId' in confirmed) {
      const state = await txn.getFirstAsync<{ scope: string | null }>(
        `SELECT json_extract(payload, '$.progressScope') AS scope FROM ${OFFLINE_STATE_TABLE}
          WHERE user_id = ? AND deck_id = ?`, event.userId, event.deckId);
      if (state?.scope === 'builtin-word-v1') {
        const local = builtinStudyCatalog().get(event.word.toLowerCase());
        if (local) {
          id = local.cardId;
          persisted = { ...confirmed, cardId: local.cardId };
          field = 'word';
          pendingKey = event.word;
        }
      }
    }
    const pending = [QUEUE_TABLE, DEAD_LETTER_TABLE].map(source =>
      `SELECT 1 FROM ${source} WHERE json_extract(payload, '$.userId') = ?
        AND json_extract(payload, '$.deckId') = ? AND json_extract(payload, '$.${field}') = ?`).join(' UNION ALL ');
    // Keep any later local rating that has not yet been acknowledged.
    await txn.runAsync(`INSERT OR REPLACE INTO ${table} (user_id, deck_id, ${column}, payload)
      SELECT ?, ?, ?, ? WHERE NOT EXISTS (${pending})`, event.userId, event.deckId, id, JSON.stringify(persisted),
      event.userId, event.deckId, pendingKey, event.userId, event.deckId, pendingKey);
  });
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

export async function enqueueStudyReview(
  payload: StudySyncPayload,
  phraseProgress?: import('../../shared/phrase-study').PhraseStudyProgress,
): Promise<void> {
  try {
    await runStorageExclusive(async () => {
      const queue = await readQueue();
      if (queue.some((item) => item.eventId === payload.eventId)) return;
      await enqueueDatabaseItem(payload, phraseProgress);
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
        await updateOfflineProgressForReview(txn, payload);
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
  let queue = await runStorageExclusive(() => readQueue(false, true));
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
      const serverBatch = batch.filter(event => !('kind' in event) || event.kind !== 'cloze');
      // Older versions may have queued these as score corrections. Complete
      // them as local practice so an older backend cannot change a rating.
      for (const event of batch) {
        if (!('kind' in event) || event.kind !== 'cloze') continue;
        await saveClozeOutcome(event, { reason: 'unchanged' });
        if (owner !== syncAccount) return getStudySyncStatus();
        await runStorageExclusive(() => removeSyncedItem(event));
      }
      const results = serverBatch.length ? await submitStudyBatch(serverBatch) : [];
      if (owner !== syncAccount) return getStudySyncStatus();
      for (let index = 0; index < results.length; index++) {
        const result = results[index], event = serverBatch[index];
        if (result.status >= 200 && result.status < 300) {
          await runStorageExclusive(() => removeSyncedItem(event, result.data.confirmed));
          syncedAny = true;
        } else if (result.status === 400 && result.data.code === 'review_expired') {
          await runStorageExclusive(() => removeSyncedItem(event, undefined, true));
          console.info('[study-sync] removed a review older than 365 days');
        } else if ([400, 404].includes(result.status)) {
          if (!await runStorageExclusive(() => moveToDeadLetters(event.eventId, result.status, result.data.error || 'Permanent sync error'))) throw new Error('失败记录存储已满，待同步记录已保留。');
        } else throw Object.assign(new Error(result.data.error || '学习同步尚未完成'), { status: result.status });
      }
      if (results.length < serverBatch.length) throw new Error('部分学习记录尚未确认，已保留待同步记录。');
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
    queue = await runStorageExclusive(() => readQueue(false, true));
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
