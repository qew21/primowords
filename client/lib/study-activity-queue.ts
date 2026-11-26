import type { StudyActivityPayload } from '../../shared/study-activity';
import { submitStudyActivityBatch } from './api';
import { getAsyncStorageItemWithRetries, setAsyncStorageItemWithRetries } from './storage-write';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { readRequestCache, writeRequestCache } from './request-cache';
import { AUTO_SYNC_INTERVAL_MS } from '../../shared/study-sync';

type Activity = StudyActivityPayload & { userId: string };
const LEGACY_KEY = 'studyActivityQueue:v1';
let account: string | null = null;
let operationChain: Promise<unknown> = Promise.resolve();
let activeFlush: Promise<void> | null = null;
function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const work = operationChain.then(operation, operation);
  operationChain = work.then(() => undefined, () => undefined);
  return work;
}
const queueKey = (user: string) => `${LEGACY_KEY}:${user}`;
function parseQueue(raw: string | null): StudyActivityPayload[] {
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('学习时长队列损坏，记录已保留，请联系支持。'); }
  if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.eventId !== 'string' || item.activityType !== 'quest_detail' || !Number.isSafeInteger(item.contextId) || !Number.isFinite(item.durationSecs) || item.durationSecs <= 0 || !Number.isFinite(item.occurredAt) || !/^\d{4}-\d{2}-\d{2}$/.test(item.dateKey))) throw new Error('学习时长队列格式无效，记录已保留。');
  return parsed;
}
async function readQueue(user: string): Promise<Activity[]> {
  const values = parseQueue(await getAsyncStorageItemWithRetries(queueKey(user), '读取时长队列')) as Activity[];
  if (values.some(value => value.userId !== user)) throw new Error('时长队列包含其他账号记录，已停止同步。');
  return values;
}
const writeQueue = (user: string, values: Activity[]) => setAsyncStorageItemWithRetries(queueKey(user), JSON.stringify(values), '保存时长队列');
export async function setStudyActivityAccount(user: string | null, recoverLegacy = false) {
  account = user;
  if (!user) return;
  await runExclusive(async () => {
    const owner = await AsyncStorage.getItem(`${LEGACY_KEY}:owner`);
    if (owner === null) await AsyncStorage.setItem(`${LEGACY_KEY}:owner`, recoverLegacy ? user : 'unconfirmed');
    if (!(owner === user || (owner === null && recoverLegacy))) return;
    const raw = await getAsyncStorageItemWithRetries(LEGACY_KEY, '读取旧时长队列');
    if (raw === null) return;
    const legacy = parseQueue(raw);
    const current = await readQueue(user);
    const ids = new Set(current.map(item => item.eventId));
    await writeQueue(user, [...current, ...legacy.filter(item => !ids.has(item.eventId)).map(item => ({ ...item, userId: user }))]);
    const migrated = await readQueue(user);
    if (legacy.some(item => !migrated.some(saved => saved.eventId === item.eventId))) throw new Error('旧时长队列迁移回读不一致，原记录已保留。');
    await AsyncStorage.removeItem(LEGACY_KEY);
    console.info('[study-activity] migrated legacy queue for verified account');
  });
}
export async function enqueueStudyActivity(payload: StudyActivityPayload) {
  const user = account;
  if (!user) throw new Error('请登录后保存学习时长。');
  await runExclusive(async () => {
    const queue = await readQueue(user);
    if (!queue.some(item => item.eventId === payload.eventId)) await writeQueue(user, [...queue, { ...payload, userId: user }]);
  });
  void flushStudyActivityQueue().catch(error => console.warn('[study-activity] pending records retained', error));
}
export function flushStudyActivityQueue(force = false): Promise<void> {
  if (activeFlush) return force ? activeFlush.then(() => flushStudyActivityQueue(true)) : activeFlush;
  const user = account;
  if (!user) return Promise.resolve();
  activeFlush = (async () => {
    let queue = await runExclusive(() => readQueue(user));
    if (!queue.length) return;
    const key = `activity-sync:${user}`;
    const clock = (await readRequestCache<{ readyAt: number; failures: number; syncedAt?: string }>(key))?.value;
    if (clock && [clock.readyAt, clock.failures].some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('时长同步状态无效，记录已保留，请联系支持。');
    if (!force && (!clock || Date.now() < clock.readyAt)) {
      if (!clock) await writeRequestCache(key, { readyAt: Date.now() + AUTO_SYNC_INTERVAL_MS, failures: 0 });
      return;
    }
    try {
      let syncedAt = clock?.syncedAt;
      let remaining = queue.length;
      do {
        if (user !== account) return;
        const results = await submitStudyActivityBatch(queue.slice(0, 20));
        if (user !== account) return;
        const accepted = results.filter(item => item.status >= 200 && item.status < 300).map(item => item.eventId);
        await runExclusive(async () => {
          const current = await readQueue(user);
          await writeQueue(user, current.filter(item => !accepted.includes(item.eventId)));
        });
        if (accepted.length) {
          syncedAt = new Date().toISOString();
          await writeRequestCache(key, { readyAt: Date.now() + AUTO_SYNC_INTERVAL_MS, failures: 0, syncedAt });
        }
        if (results.some(item => item.status >= 300)) throw new Error('部分时长记录未被接受，已保留原记录。');
        if (results.length < Math.min(queue.length, 20)) throw new Error('部分时长记录尚未确认，原记录已保留。');
        remaining -= Math.min(queue.length, 20);
        queue = await runExclusive(() => readQueue(user));
      } while (queue.length > 0 && (force || remaining > 0));
      await writeRequestCache(key, { readyAt: Date.now() + AUTO_SYNC_INTERVAL_MS, failures: 0, syncedAt: new Date().toISOString() });
    } catch (error) {
      if (user !== account) return;
      const failures = (clock?.failures ?? 0) + 1;
      const latest = await readRequestCache<{ syncedAt?: string }>(key);
      await writeRequestCache(key, { syncedAt: latest?.value.syncedAt, readyAt: Date.now() + Math.min(3_600_000, AUTO_SYNC_INTERVAL_MS * 2 ** Math.min(failures - 1, 4)), failures });
      throw error;
    }
  })().finally(() => { activeFlush = null; });
  return activeFlush;
}

export async function getLastStudyActivitySyncAt(): Promise<string | null> {
  return account ? (await readRequestCache<{ syncedAt?: string }>(`activity-sync:${account}`))?.value.syncedAt ?? null : null;
}

export async function hasUnownedStudyActivity(): Promise<boolean> {
  const raw = await getAsyncStorageItemWithRetries(LEGACY_KEY, '读取旧时长队列');
  return parseQueue(raw).length > 0;
}
