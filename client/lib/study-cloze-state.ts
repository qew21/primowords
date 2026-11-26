import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StudyClozeAttempt, StudyClozeOutcome } from '../../shared/study-cloze';
import { applyClozeOutcomeToCache, isStudyCacheAccount } from './study-cache';
import { studyDateKey } from '../../shared/study-day';
import { getAsyncStorageItemWithRetries, setAsyncStorageItemWithRetries } from './storage-write';

type AttemptRecord = { attempt: StudyClozeAttempt; outcome?: StudyClozeOutcome };
const ATTEMPT_KEY_PREFIX = 'studyCloze:v1:';
// User-scoped durable receipts outlive logout/cache invalidation, just like the
// pending sync queue. Otherwise a queued correction could lose its audit data.
const keyFor = (attempt: StudyClozeAttempt) => `${ATTEMPT_KEY_PREFIX}${attempt.userId}:${attempt.dateKey}:${encodeURIComponent(attempt.word.trim().toLowerCase())}`;
let storageChain: Promise<unknown> = Promise.resolve();
const listeners = new Set<(record: AttemptRecord & { outcome: StudyClozeOutcome }) => void>();

export function subscribeClozeCorrections(listener: (record: AttemptRecord & { outcome: StudyClozeOutcome }) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function readClozeAttempt(attempt: StudyClozeAttempt): Promise<AttemptRecord | null> {
  const raw = await getAsyncStorageItemWithRetries(keyFor(attempt), '读取填空练习记录');
  if (raw === null) return null;
  let record: AttemptRecord;
  try { record = JSON.parse(raw); } catch { throw new Error('当天填空记录损坏，请联系支持后重试。'); }
  if (!record?.attempt || record.attempt.userId !== attempt.userId || record.attempt.dateKey !== attempt.dateKey
    || record.attempt.word !== attempt.word || typeof record.attempt.eventId !== 'string'
    || !['matched', 'helped', 'revealed'].every(key => typeof record.attempt[key as 'matched'] === 'boolean')) {
    throw new Error('当天填空记录无效，请联系支持后重试。');
  }
  return record;
}

// Persist BEFORE showing a hint or revealing correctness, so leaving/reopening
// the exercise cannot turn an assisted answer into a first independent recall.
export function claimClozeAttempt(attempt: StudyClozeAttempt): Promise<AttemptRecord> {
  const result = storageChain.then(async () => {
    const existing = await readClozeAttempt(attempt);
    if (existing) return existing;
    const record = { attempt };
    await setAsyncStorageItemWithRetries(keyFor(attempt), JSON.stringify(record), '填空练习记录');
    return record;
  });
  storageChain = result.then(() => undefined, () => undefined);
  return result;
}

export async function saveClozeOutcome(attempt: StudyClozeAttempt, outcome: StudyClozeOutcome) {
  const record = await readClozeAttempt(attempt);
  if (!record || record.attempt.eventId !== attempt.eventId) throw new Error('填空首次作答记录不匹配，请重新登录后重试同步。');
  await applyClozeOutcomeToCache(attempt, outcome);
  const updated = { attempt, outcome };
  await setAsyncStorageItemWithRetries(keyFor(attempt), JSON.stringify(updated), '填空练习回执');
  if (isStudyCacheAccount(attempt.userId)) listeners.forEach(listener => listener(updated));
}

// Keep receipts for today's exercises and any event that has not synced yet.
// Older resolved receipts are only audit metadata and otherwise accumulate
// forever in AsyncStorage alongside the durable review queue.
export async function pruneStaleClozeAttemptReceipts(preservedEventIds: ReadonlySet<string>): Promise<number> {
  const keys = await AsyncStorage.getAllKeys();
  const attemptKeys = keys.filter((key) => key.startsWith(ATTEMPT_KEY_PREFIX));
  if (attemptKeys.length === 0) return 0;

  const today = studyDateKey(new Date());
  const staleKeys: string[] = [];
  const entries = await AsyncStorage.multiGet(attemptKeys);
  for (const [key, raw] of entries) {
    if (raw === null) continue;
    let record: AttemptRecord;
    try { record = JSON.parse(raw); } catch { throw new Error('填空记录缓存损坏，未清理；请联系支持。'); }
    const attempt = record?.attempt;
    if (!attempt || typeof attempt.eventId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(attempt.dateKey)) {
      throw new Error('填空记录缓存格式无效，未清理；请联系支持。');
    }
    if (attempt.dateKey < today && !preservedEventIds.has(attempt.eventId)) staleKeys.push(key);
  }

  if (staleKeys.length > 0) await AsyncStorage.multiRemove(staleKeys);
  return staleKeys.length;
}

export function clozeOutcomeMessage(outcome: StudyClozeOutcome) {
  switch (outcome.reason) {
    case 'adjusted': return outcome.difficulty === 'good' ? '首次无提示答对：困难 → 良好，已更新复习安排' : '首次无提示答对：良好 → 简单，已更新复习安排';
    case 'assisted': return '首次作答未独立还原，保留原评分';
    case 'unchanged': return '原评分为重来或简单，保持不变';
    case 'already-attempted': return '今天已练过这个词，本次不再调整评分';
    case 'superseded': return '已有更新的学习记录或已掌握，保留当前复习安排';
    case 'legacy': return '旧学习记录缺少调度快照，本次仅作练习';
  }
}
