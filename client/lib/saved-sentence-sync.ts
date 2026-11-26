import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeSavedSentenceSource, type SavedSentenceRef, type SavedSentenceSource } from '../../shared/saved-sentences';
import { savedSentenceSourceKey } from '../../shared/saved-sentences';

const CACHE_KEY_PREFIX = 'savedSentences:v1:';
const cacheKey = () => `${CACHE_KEY_PREFIX}${accountKey}`;
let accountKey = 'anonymous';
let generation = 0;
let hydration: Promise<void> | null = null;
let writes = Promise.resolve();

export type SavedSentenceSnapshot = {
  revision: number;
  mutationRevision: number;
  complete: boolean;
  sentences: Record<string, SavedSentenceRef>;
};

class SavedSentenceState {
  private snapshot: SavedSentenceSnapshot = { revision: 0, mutationRevision: 0, complete: false, sentences: {} };
  private mutations = new Map<string, number>();
  private listeners = new Set<() => void>();

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  private publish(sentences: Record<string, SavedSentenceRef>, complete = this.snapshot.complete, mutationRevision = this.snapshot.mutationRevision) {
    this.snapshot = { sentences, complete, revision: this.snapshot.revision + 1, mutationRevision };
    this.listeners.forEach((listener) => listener());
  }

  mutate(source: SavedSentenceSource, action: 'add' | 'remove', createdAt = new Date().toISOString()) {
    const key = savedSentenceSourceKey(source);
    const sentences = { ...this.snapshot.sentences };
    if (action === 'add') sentences[key] = { source, createdAt };
    else delete sentences[key];
    this.mutations.set(key, this.snapshot.revision + 1);
    this.publish(sentences, this.snapshot.complete, this.snapshot.revision + 1);
  }

  rollback(source: SavedSentenceSource, previous: SavedSentenceRef | null, mutationRevision: number) {
    const key = savedSentenceSourceKey(source);
    const sentences = { ...this.snapshot.sentences };
    if (previous) sentences[key] = previous;
    else delete sentences[key];
    this.mutations.delete(key);
    this.publish(sentences, this.snapshot.complete, mutationRevision);
  }

  receive(refs: SavedSentenceRef[], startedAtRevision: number, complete = false) {
    const next = complete ? {} as Record<string, SavedSentenceRef> : { ...this.snapshot.sentences };
    for (const ref of refs) next[savedSentenceSourceKey(ref.source)] = ref;
    for (const [key, revision] of this.mutations) {
      if (revision > startedAtRevision) {
        const local = this.snapshot.sentences[key];
        if (local) next[key] = local;
        else delete next[key];
      }
    }
    this.publish(next, complete || this.snapshot.complete);
  }

  applyPending(source: SavedSentenceSource, action: 'add' | 'remove') {
    const key = savedSentenceSourceKey(source);
    const sentences = { ...this.snapshot.sentences };
    if (action === 'add') sentences[key] = sentences[key] ?? { source, createdAt: new Date().toISOString() };
    else delete sentences[key];
    this.publish(sentences);
  }

  reset() {
    this.mutations.clear();
    this.publish({}, false, 0);
  }
}

export const savedSentenceState = new SavedSentenceState();

function validateCachedSnapshot(value: unknown): SavedSentenceSnapshot {
  if (!value || typeof value !== 'object') throw new Error('本地收藏句子缓存格式无效，请联网刷新或重新登录');
  const data = value as Partial<SavedSentenceSnapshot>;
  if (!data.sentences || typeof data.sentences !== 'object' || Array.isArray(data.sentences)) {
    throw new Error('本地收藏句子缓存格式无效，请联网刷新或重新登录');
  }
  const sentences: Record<string, SavedSentenceRef> = {};
  for (const [key, value] of Object.entries(data.sentences)) {
    const ref = value as Partial<SavedSentenceRef> | null;
    if (!ref || typeof ref !== 'object' || typeof ref.createdAt !== 'string'
      || !Number.isFinite(new Date(ref.createdAt).getTime()) || !ref.source) {
      throw new Error('本地收藏句子缓存包含无效词条，请联网刷新或重新登录');
    }
    const source = normalizeSavedSentenceSource(ref.source);
    if (!source || savedSentenceSourceKey(source) !== key) {
      throw new Error('本地收藏句子缓存包含无效编号，请联网刷新或重新登录');
    }
    sentences[key] = { source, createdAt: ref.createdAt };
  }
  return {
    revision: Number(data.revision) || 0,
    mutationRevision: Number(data.mutationRevision) || 0,
    complete: data.complete === true,
    sentences,
  };
}

export function hydrateSavedSentences() {
  if (!hydration) {
    const currentGeneration = generation;
    hydration = AsyncStorage.getItem(cacheKey()).then((raw) => {
      if (!raw || generation !== currentGeneration) return;
      let parsed: unknown;
      try { parsed = JSON.parse(raw); }
      catch { throw new Error('本地收藏句子缓存无法解析，请联网刷新或重新登录'); }
      const snapshot = validateCachedSnapshot(parsed);
      if (generation === currentGeneration) savedSentenceState.receive(Object.values(snapshot.sentences), 0, snapshot.complete);
    });
  }
  return hydration;
}

export function persistSavedSentences() {
  const key = cacheKey();
  const data = JSON.stringify(savedSentenceState.getSnapshot());
  const operation = writes.then(() => AsyncStorage.setItem(key, data));
  writes = operation.then(() => undefined, () => undefined);
  return operation;
}

export function setSavedSentenceAccount(userId: string | null) {
  const nextAccountKey = userId || 'anonymous';
  if (nextAccountKey === accountKey) return;
  accountKey = nextAccountKey;
  generation += 1;
  hydration = null;
  savedSentenceState.reset();
}

export function resetSavedSentences() {
  generation += 1;
  savedSentenceState.reset();
  hydration = writes;
  return writes;
}
