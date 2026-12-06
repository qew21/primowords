import AsyncStorage from '@react-native-async-storage/async-storage';
import { dictionaryFavoriteKey, favoriteWordKey, FavoriteState } from './favorite-state';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { normalizeSavedSentenceSource, savedSentenceSourceKey } from '../../shared/saved-sentences';
import { getAsyncStorageItemWithRetries, setAsyncStorageItemWithRetries } from './storage-write';

const CACHE_KEY_PREFIX = 'favoriteState:v2:';
const QUEUE_KEY_SUFFIX = ':pendingMutations';
const DEAD_LETTER_SUFFIX = ':deadLetters';
export const favoriteState = new FavoriteState();
let hydration: Promise<void> | null = null;
let generation = 0;
let writes = Promise.resolve();
let accountKey = 'anonymous';

const cacheKey = () => `${CACHE_KEY_PREFIX}${accountKey}`;
const queueKey = () => `${CACHE_KEY_PREFIX}${accountKey}${QUEUE_KEY_SUFFIX}`;
const deadLetterKey = () => `${CACHE_KEY_PREFIX}${accountKey}${DEAD_LETTER_SUFFIX}`;

type FavoriteWordMutation = {
  kind?: 'word';
  mutationId: string;
  action: 'add' | 'remove';
  word: string;
  studyCardId?: string;
  source?: 'sentence' | 'dictionary';
  dictionaryIdentity?: 'headword-v1';
  questId?: number;
  questVersion?: string;
  questTitle?: string;
  section?: 'dialogue' | 'steps';
  itemId?: string;
  contextEn?: string;
  contextZh?: string;
};

type SavedSentenceMutation = {
  kind: 'sentence';
  mutationId: string;
  action: 'add' | 'remove';
  source: SavedSentenceSource;
};

type FavoritePhraseMutation = { kind: 'phrase'; mutationId: string; action: 'add' | 'remove'; phraseId: string };
export type FavoriteMutation = FavoriteWordMutation | SavedSentenceMutation | FavoritePhraseMutation;

function mutationKey(mutation: FavoriteMutation) {
  return mutation.kind === 'sentence'
    ? `sentence:${savedSentenceSourceKey(mutation.source)}`
    : mutation.kind === 'phrase' ? `phrase:${mutation.phraseId}`
      : mutation.dictionaryIdentity === 'headword-v1' ? `dictionary:${dictionaryFavoriteKey(mutation.word)}`
        : `word:${mutation.word}`;
}

export function hydrateFavorites() {
  if (!hydration) {
    const currentGeneration = generation;
    const revision = favoriteState.getSnapshot().revision;
    hydration = getAsyncStorageItemWithRetries(cacheKey(), '读取收藏缓存').then((raw) => {
      if (!raw || generation !== currentGeneration) return;
      const data = JSON.parse(raw);
      if (!data || typeof data.words !== 'object' || data.words === null || Array.isArray(data.words) || Object.values(data.words).some(value => typeof value !== 'boolean')) throw new Error('收藏缓存格式无效，请联系支持；本地记录已保留。');
      const words = data.words as Record<string, boolean>;
      favoriteState.receive(words, revision, data.complete === true);
      if (data.phrases) {
        if (typeof data.phrases !== 'object' || Object.entries(data.phrases).some(([id, value]) => !/^phrase-[a-f0-9]{32}$/.test(id) || typeof value !== 'boolean')) throw new Error('词组收藏缓存格式无效；本地记录已保留。');
        favoriteState.receivePhrases(Object.keys(data.phrases).filter(id => data.phrases[id]), revision, data.phrasesComplete === true);
      }
      if (data.dictionaryWords !== undefined || data.dictionaryIdentitySupported !== undefined) {
        if (data.dictionaryWords !== undefined
          && (typeof data.dictionaryWords !== 'object' || data.dictionaryWords === null || Array.isArray(data.dictionaryWords)
            || Object.values(data.dictionaryWords).some(value => typeof value !== 'boolean'))) {
          throw new Error('单词独立收藏缓存格式无效；本地记录已保留。');
        }
        if (data.dictionaryIdentitySupported !== undefined && typeof data.dictionaryIdentitySupported !== 'boolean') {
          throw new Error('单词收藏兼容状态无效；本地记录已保留。');
        }
        favoriteState.receiveDictionary(
          (data.dictionaryWords ?? {}) as Record<string, boolean>,
          revision,
          data.dictionaryComplete === true,
          data.dictionaryIdentitySupported === true,
        );
      }
      if (typeof data.syncError === 'string') favoriteState.setSyncError(data.syncError);
    }).catch(error => { hydration = null; throw error; });
  }
  return hydration;
}

export function persistFavorites() {
  const key = cacheKey();
  const data = JSON.stringify(favoriteState.getSnapshot());
  const operation = writes.then(() => setAsyncStorageItemWithRetries(key, data, '保存收藏缓存'));
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

async function readFavoriteMutations(key = queueKey()): Promise<FavoriteMutation[]> {
  const raw = await getAsyncStorageItemWithRetries(key, '读取收藏同步队列');
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('收藏同步队列损坏，未修改队列；请联系支持。'); }
  if (!Array.isArray(parsed)) throw new Error('收藏同步队列格式无效，未修改队列；请联系支持。');
  const mutations: FavoriteMutation[] = [];
  for (const value of parsed) {
    if (!value || typeof value !== 'object') throw new Error('收藏同步队列格式无效，未修改队列；请联系支持。');
    const item = value as Record<string, unknown>;
    if (typeof item.mutationId !== 'string' || !item.mutationId
      || (item.action !== 'add' && item.action !== 'remove')) {
      throw new Error('收藏同步队列格式无效，未修改队列；请联系支持。');
    }
    if (item.kind === 'sentence') {
      const source = normalizeSavedSentenceSource(item.source);
      if (!source) throw new Error('收藏句子同步记录无效，未修改队列；请联系支持。');
      mutations.push({ kind: 'sentence', mutationId: item.mutationId, action: item.action, source });
      continue;
    }
    if (item.kind === 'phrase') {
      if (typeof item.phraseId !== 'string' || !/^phrase-[a-f0-9]{32}$/.test(item.phraseId)) throw new Error('词组收藏同步记录无效；本地记录已保留。');
      mutations.push(item as FavoritePhraseMutation);
      continue;
    }
    if ((item.kind !== undefined && item.kind !== 'word') || typeof item.word !== 'string' || !item.word.trim()) {
      throw new Error('收藏单词同步记录无效，未修改队列；请联系支持。');
    }
    if (item.dictionaryIdentity !== undefined
      && (item.dictionaryIdentity !== 'headword-v1' || item.source !== 'dictionary')) {
      throw new Error('单词收藏身份版本无效，未修改队列；请联系支持。');
    }
    mutations.push(item as unknown as FavoriteWordMutation);
  }
  return mutations;
}

export function enqueueFavoriteMutation(mutation: FavoriteMutation) {
  const key = queueKey();
  const operation = writes.then(async () => {
    const queue = await readFavoriteMutations(key);
    const identity = mutationKey(mutation);
    const coalesced = queue.filter((item) => mutationKey(item) !== identity);
    coalesced.push(mutation);
    await setAsyncStorageItemWithRetries(key, JSON.stringify(coalesced), '收藏同步记录');
  });
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function getFavoriteMutations(): Promise<FavoriteMutation[]> {
  return readFavoriteMutations();
}

export async function readPendingStudyFavoriteOverrides(): Promise<Record<string, boolean>> {
  const overrides: Record<string, boolean> = Object.create(null);
  for (const mutation of await getFavoriteMutations()) {
    if (mutation.kind === 'sentence' || mutation.kind === 'phrase' || mutation.dictionaryIdentity === 'headword-v1') continue;
    overrides[favoriteWordKey(mutation.word)] = mutation.action === 'add';
  }
  return overrides;
}

export function removeFavoriteMutations(mutationIds: string[]) {
  const key = queueKey();
  const ids = new Set(mutationIds);
  const operation = writes.then(async () => {
    const queue = await readFavoriteMutations(key);
    await setAsyncStorageItemWithRetries(key, JSON.stringify(queue.filter((item) => !ids.has(item.mutationId))), '收藏同步记录');
  });
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

export function removeQueuedSavedSentenceMutations(source: SavedSentenceSource) {
  const key = `sentence:${savedSentenceSourceKey(source)}`;
  const target = queueKey();
  const operation = writes.then(async () => {
    const queue = await readFavoriteMutations(target);
    await setAsyncStorageItemWithRetries(target, JSON.stringify(queue.filter((item) => mutationKey(item) !== key)), '收藏同步记录');
  });
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

export function addFavoriteDeadLetters(items: Array<FavoriteMutation & { status: number; failedAt: string }>) {
  const key = deadLetterKey();
  const operation = writes.then(async () => {
    const raw = await AsyncStorage.getItem(key);
    let existing: unknown = [];
    if (raw !== null) {
      try { existing = JSON.parse(raw); } catch { throw new Error('失败的收藏同步记录损坏，未修改记录；请联系支持。'); }
    }
    if (!Array.isArray(existing)) throw new Error('失败的收藏同步记录格式无效，未修改记录；请联系支持。');
    if (existing.length + items.length > 2000) throw new Error('失败的收藏同步记录已达容量限制，待同步操作已保留，请联系支持。');
    await setAsyncStorageItemWithRetries(key, JSON.stringify([...existing, ...items]), '失败的收藏同步记录');
  });
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

export function setFavoriteAccount(userId: string | null) {
  const nextAccountKey = userId ? userId : 'anonymous';
  if (nextAccountKey === accountKey) return;
  accountKey = nextAccountKey;
  generation += 1;
  hydration = null;
  favoriteState.reset();
}

export function resetFavorites() {
  generation += 1;
  favoriteState.reset();
  // A screen mounting during logout must not rehydrate the previous account
  // from disk while the account context is being cleared. Pending mutations
  // intentionally remain under their old account key for a later retry.
  hydration = writes;
  return writes;
}
