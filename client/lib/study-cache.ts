import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CardProgress, DeckSummary, TodayStudyResponse } from '../types/anki';
import type { PhraseStudyProgress } from '../../shared/phrase-study';
import { formatLocalDateKey } from './date-key';
import { studyDateKey, STUDY_DAY_BOUNDARY, type StudyDayBoundary } from '../../shared/study-day';
import type { StudyQueueSnapshot, StudySessionHistoryCard } from '../../shared/study-session';
import type { StudyClozeAttempt, StudyClozeOutcome } from '../../shared/study-cloze';
import { normalizeStudyLevels, PHRASE_LEVELS } from '../../shared/preferences';
import { readStudyPreferencesCache } from './study-preferences-cache';

const CACHE_PREFIX = 'studyCache:v2:';
const DECKS_KEY = `${CACHE_PREFIX}decks`;
const TODAY_PREFIX = `${CACHE_PREFIX}today:`;
const QUEUE_PREFIX = `${CACHE_PREFIX}queue:`;
let accountId: string | null = null;
let accountConfigured = false;
let recoverLegacy = false;
export function setStudyCacheAccount(userId: string | null, recover = false) { accountConfigured = true; accountId = userId; recoverLegacy = recover; }
export const isStudyCacheAccount = (userId: string) => !accountConfigured || accountId === userId;
export const hasStudyCacheAccount = () => accountId !== null;
const ownedKey = (key: string) => accountId ? `${CACHE_PREFIX}account:${encodeURIComponent(accountId)}:${key.slice(CACHE_PREFIX.length)}` : key;
async function readOwned(key: string) {
  const owner = accountId;
  const canRecover = recoverLegacy;
  const target = ownedKey(key);
  let raw = await AsyncStorage.getItem(target);
  if (raw === null && canRecover && owner === accountId && target !== key) {
    raw = await AsyncStorage.getItem(key);
    if (raw !== null) {
      await AsyncStorage.setItem(target, raw);
      if (await AsyncStorage.getItem(target) !== raw) throw new Error('学习缓存迁移回读不一致，原记录已保留。');
      await AsyncStorage.removeItem(key);
      console.info('[study-cache] migrated verified signed-in legacy session');
    }
  }
  if (owner !== accountId) throw new Error('账号已切换，请重新读取学习记录。');
  return raw;
}
export async function clearUnownedStudyCache() {
  const keys = await AsyncStorage.getAllKeys();
  const legacy = keys.filter(key => key.startsWith(CACHE_PREFIX) && !key.startsWith(`${CACHE_PREFIX}account:`));
  const archive = `studyCacheUnowned:v1:${Date.now()}:`;
  for (const key of legacy) {
    const raw = await AsyncStorage.getItem(key);
    if (raw === null) continue;
    const target = archive + key;
    await AsyncStorage.setItem(target, raw);
    if (await AsyncStorage.getItem(target) !== raw) throw new Error('旧学习缓存归档回读不一致，原记录已保留。');
    await AsyncStorage.removeItem(key);
  }
  if (legacy.length) console.warn('[study-cache] archived legacy caches with unverified ownership; originals remain recoverable');
}
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

type CacheEntry<T> = {
  dayBoundary?: StudyDayBoundary;
  savedAt: number;
  localDate: string;
  data: T;
};

function isUsable<T>(entry: CacheEntry<T> | null): entry is CacheEntry<T> {
  return !!entry?.data && Date.now() - entry.savedAt <= MAX_AGE_MS;
}

function hasPhraseLevels(data: Pick<TodayStudyResponse, 'studyLevels'>): boolean {
  return Array.isArray(data.studyLevels)
    && data.studyLevels.some((level) => PHRASE_LEVELS.includes(level as (typeof PHRASE_LEVELS)[number]));
}

function canonicalToday(data: TodayStudyResponse): TodayStudyResponse {
  if (!Array.isArray(data.cards) || !data.cards.some(card => card.study?.kind === 'phrase')) return data;
  if (!data.phraseStudy && (!Array.isArray(data.studyLevels) || hasPhraseLevels(data))) {
    throw new Error('学习缓存包含词组但缺少词组进度，原记录已保留，请联系支持。');
  }
  // If the active range explicitly excludes phrases, unfinished phrase cards
  // belong only to the durable queue snapshot, not this word-oriented cache.
  const words = data.cards.filter(card => card.study.kind !== 'phrase');
  const newCount = words.filter(card => card.study.queuePhase === 'new').length;
  // Phrase cards are rebuilt from bundled content + progress; persisting the
  // expanded cards as server word cards would append them twice on restart.
  return { ...data, cards: words, newCount, reviewCount: words.length - newCount };
}

export function withLocalStudyProgress(data: TodayStudyResponse, word: CardProgress | null, phrase: PhraseStudyProgress | null, introducedPhrase: boolean): TodayStudyResponse {
  const phraseLevelsEnabled = hasPhraseLevels(data);
  if (phrase && !data.phraseStudy && (!Array.isArray(data.studyLevels) || phraseLevelsEnabled)) {
    throw new Error('当前学习范围包含词组，但今日进度容器缺失；本机评分队列已保留，请刷新学习范围后重试。');
  }
  // A same-day queue can still contain unfinished phrases after the user
  // removes phrase levels from the active range. Their rating and updated
  // phrase progress are persisted in the SQLite sync queue and study queue;
  // this word-only server snapshot intentionally has no phrase container.
  return {
    ...data,
    ...(word ? { progress: { ...data.progress, [word.cardId]: word } } : {}),
    ...(phrase && data.phraseStudy ? { phraseStudy: {
      ...data.phraseStudy,
      progress: [...data.phraseStudy.progress.filter(item => item.phraseId !== phrase.phraseId), phrase],
      introducedTodayPhraseIds: introducedPhrase ? [...new Set([...data.phraseStudy.introducedTodayPhraseIds, phrase.phraseId])] : data.phraseStudy.introducedTodayPhraseIds,
    } } : {}),
  };
}

async function readEntry<T>(key: string): Promise<CacheEntry<T> | null> {
  const owner = accountId;
  const target = ownedKey(key);
  const raw = await readOwned(key);
  if (owner !== accountId) throw new Error('账号已切换，请重新读取学习记录。');
  if (raw === null) return null;
  let entry: CacheEntry<T>;
  try { entry = JSON.parse(raw); } catch { throw new Error('本地学习缓存损坏、无法解析，原记录已保留，请联系支持。'); }
  if (!entry?.data || !Number.isFinite(entry.savedAt) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.localDate)) throw new Error('本地学习缓存格式无效，原记录已保留。');
  if (entry.dayBoundary === undefined) {
    // Explicit one-time migration of the previous local-midnight format. Keep
    // the existing queue/history, including an empty completed queue.
    const localDate = studyDateKey(entry.savedAt);
    const data = key.startsWith(QUEUE_PREFIX)
      ? { ...entry.data, dateKey: localDate } : entry.data;
    entry = { ...entry, data, localDate, dayBoundary: STUDY_DAY_BOUNDARY };
    await AsyncStorage.setItem(target, JSON.stringify(entry));
    console.info('[study-cache] migrated local-midnight snapshot to Beijing 04:00; existing queue retained');
  } else if (entry.dayBoundary !== STUDY_DAY_BOUNDARY) throw new Error('学习缓存的日期规则不受支持，原记录已保留，请更新应用。');
  return isUsable(entry) ? entry : null;
}
async function writeEntry<T>(key: string, data: T): Promise<void> {
  await AsyncStorage.setItem(ownedKey(key), JSON.stringify({ savedAt: Date.now(), localDate: studyDateKey(), dayBoundary: STUDY_DAY_BOUNDARY, data } satisfies CacheEntry<T>));
}

export async function readDecksCache(): Promise<DeckSummary[] | null> {
  return (await readEntry<DeckSummary[]>(DECKS_KEY))?.data ?? null;
}

export async function writeDecksCache(decks: DeckSummary[]): Promise<void> {
  await writeEntry(DECKS_KEY, decks);
}

export async function readTodayStudyCache(
  deckId: string,
  sameDayOnly = true
): Promise<TodayStudyResponse | null> {
  const owner = accountId;
  const target = ownedKey(`${TODAY_PREFIX}${deckId}`);
  const entry = await readEntry<TodayStudyResponse>(`${TODAY_PREFIX}${deckId}`);
  if (!entry) return null;
  if (sameDayOnly && entry.localDate !== studyDateKey()) return null;
  if (accountId) {
    const preferences = await readStudyPreferencesCache(accountId);
    if (owner !== accountId) throw new Error('账号已切换，请重新读取学习记录。');
    if (preferences) {
      const expected = preferences.value;
      if (entry.data.dailyNewCards !== expected.dailyNewCards
        || entry.data.schedulerVersion !== expected.schedulerVersion
        || Boolean(entry.data.memoryNotesEnabled) !== Boolean(expected.memoryNotesEnabled)
        || JSON.stringify(normalizeStudyLevels(entry.data.studyLevels)) !== JSON.stringify(normalizeStudyLevels(expected.studyLevels ?? expected.wordLevels))) return null;
    }
  }
  const canonical = canonicalToday(entry.data);
  if (canonical !== entry.data) {
    await AsyncStorage.setItem(target, JSON.stringify({ ...entry, data: canonical }));
    console.info('[study-cache] normalized legacy expanded phrase cards; progress retained');
  }
  return canonical;
}

export async function writeTodayStudyCache(data: TodayStudyResponse): Promise<void> {
  await writeEntry(`${TODAY_PREFIX}${data.deck.id}`, canonicalToday(data));
}

export async function readStudyQueueCache<TCard>(deckId: string): Promise<StudyQueueSnapshot<TCard> | null> {
  const entry = await readEntry<StudyQueueSnapshot<TCard>>(`${QUEUE_PREFIX}${deckId}`);
  if (!entry || entry.localDate !== studyDateKey()) return null;
  if (entry.data.version !== 2 || entry.data.deckId !== deckId || entry.data.dateKey !== entry.localDate) return null;
  if (!Array.isArray(entry.data.cards) || !Number.isSafeInteger(entry.data.answeredCount) || entry.data.answeredCount < 0
    || (entry.data.history !== undefined && !Array.isArray(entry.data.history))) {
    throw new Error('本机学习队列格式无效，原记录已保留。');
  }
  return entry.data;
}

export async function writeStudyQueueCache<TCard>(snapshot: StudyQueueSnapshot<TCard>): Promise<void> {
  await writeEntry(`${QUEUE_PREFIX}${snapshot.deckId}`, snapshot);
}

// Review exercises require actual answers from the current local day. Unlike
// optional prefetch caches, unreadable history must be reported to the user.
export async function readTodayStudyHistory(deckId: string): Promise<Array<StudySessionHistoryCard<TodayStudyResponse['cards'][number]>>> {
  const entry = await readEntry<StudyQueueSnapshot<TodayStudyResponse['cards'][number]>>(`${QUEUE_PREFIX}${deckId}`);
  if (entry === null) return [];
  if (!entry || !entry.data || !Number.isFinite(entry.savedAt) || typeof entry.localDate !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(entry.localDate)
    || formatLocalDateKey(new Date(`${entry.localDate}T12:00:00`)) !== entry.localDate) throw new Error('今日学习记录格式无效，请返回学习页后重试。');
  const today = studyDateKey();
  if (entry.localDate !== today) return [];
  const snapshot = entry.data;
  if (snapshot.version !== 2 || snapshot.deckId !== deckId || snapshot.dateKey !== today || !Array.isArray(snapshot.history)
    || snapshot.history.some(item => !item || !Number.isFinite(item.answeredAt) || item.answeredAt <= 0 || !item.card || !Number.isFinite(item.card.id) || !Array.isArray(item.card.fields) || !item.card.fields.every(field => typeof field === 'string') || !['new', 'review'].includes(item.source))) {
    throw new Error('今日作答记录不完整，请返回学习页后重试。');
  }
  return snapshot.history;
}

export async function clearStudyQueueCache(deckId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(ownedKey(`${QUEUE_PREFIX}${deckId}`));
  } catch {
    // Queue persistence failures must not block studying.
  }
}

export async function applyClozeOutcomeToCache(attempt: StudyClozeAttempt, outcome: StudyClozeOutcome): Promise<void> {
  if (!isStudyCacheAccount(attempt.userId)) return;
  if (outcome.reason !== 'adjusted' || !outcome.difficulty) return;
  const key = `${QUEUE_PREFIX}${attempt.deckId}`;
  const queueTarget = ownedKey(key);
  const todayTarget = ownedKey(`${TODAY_PREFIX}${attempt.deckId}`);
  const raw = await readOwned(key);
  if (raw === null) return; // The queue may have been intentionally cleared.
  const entry = JSON.parse(raw) as CacheEntry<StudyQueueSnapshot<TodayStudyResponse['cards'][number]>>;
  if (entry.localDate !== attempt.dateKey) return;
  if (!entry.data || !Array.isArray(entry.data.history)) throw new Error('今日学习记录损坏，评分已保存，请返回学习页重试同步。');
  if (!entry.data.history.some(item => item.reviewEventId === attempt.reviewEventId)) return;
  entry.data.history = entry.data.history.map(item => item.reviewEventId === attempt.reviewEventId ? { ...item, latestDifficulty: outcome.difficulty! } : item);
  await AsyncStorage.setItem(queueTarget, JSON.stringify(entry));
  const todayKey = `${TODAY_PREFIX}${attempt.deckId}`;
  const todayRaw = await readOwned(todayKey);
  if (todayRaw !== null && outcome.progress) {
    const today = JSON.parse(todayRaw) as CacheEntry<TodayStudyResponse>;
    if (today.localDate !== attempt.dateKey) return;
    if (!today.data?.progress) throw new Error('学习进度缓存损坏，评分已保存，请返回学习页重试同步。');
    const corrected = outcome.progress;
    const existing = today.data.progress[corrected.cardId];
    if (!existing || existing.lastReview <= corrected.lastReview) {
      today.data.progress[corrected.cardId] = corrected;
      await AsyncStorage.setItem(todayTarget, JSON.stringify(today));
    }
  }
}

export async function invalidateTodayStudyCache(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const todayKeys = keys.filter((key) => key.startsWith(ownedKey(TODAY_PREFIX)));
  if (todayKeys.length > 0) await AsyncStorage.multiRemove(todayKeys);
}

export async function clearStudyCache(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const studyKeys = keys.filter((key) => key.startsWith(accountId ? `${CACHE_PREFIX}account:${encodeURIComponent(accountId)}:` : CACHE_PREFIX));
    if (studyKeys.length > 0) await AsyncStorage.multiRemove(studyKeys);
  } catch {
    // The secure login state is still cleared even if cache storage is unavailable.
  }
}
