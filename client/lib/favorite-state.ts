import { canonicalKnowledgeWord } from '../../shared/ghosun-knowledge';

export type FavoriteSnapshot = {
  revision: number;
  mutationRevision: number;
  complete: boolean;
  words: Record<string, boolean>;
  dictionaryWords?: Record<string, boolean>;
  dictionaryComplete?: boolean;
  dictionaryIdentitySupported?: boolean;
  phrases?: Record<string, boolean>;
  phrasesComplete?: boolean;
  syncError?: string | null;
};
export const favoriteWordKey = (word: string) => canonicalKnowledgeWord(word.replace(/<[^>]*>/g, ''));
export const dictionaryFavoriteKey = (word: string) => word.replace(/<[^>]*>/g, '').normalize('NFKC').trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');

/** A study snapshot is authoritative only for its own covered words. */
export function studySnapshotFavoriteFlags(
  identities: ReadonlyArray<{ word: string; cardId: number }>,
  favoriteCardIds: readonly number[],
  overrides: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  const favoriteIds = new Set(favoriteCardIds);
  const words: Record<string, boolean> = Object.create(null);
  for (const identity of identities) {
    const key = favoriteWordKey(identity.word);
    words[key] = Object.hasOwn(overrides, key) ? overrides[key] : words[key] === true || favoriteIds.has(identity.cardId);
  }
  return words;
}

export function favoriteValue(snapshot: FavoriteSnapshot, word: string, fallback = false) {
  const value = snapshot.words[favoriteWordKey(word)];
  return typeof value === 'boolean' ? value : snapshot.complete ? false : fallback;
}

export function dictionaryFavoriteValue(snapshot: FavoriteSnapshot, word: string, fallback = false) {
  const value = snapshot.dictionaryWords?.[dictionaryFavoriteKey(word)];
  return typeof value === 'boolean' ? value : snapshot.dictionaryComplete ? false : fallback;
}

export class FavoriteState {
  private snapshot: FavoriteSnapshot = { revision: 0, mutationRevision: 0, complete: false, words: {} };
  private mutations = new Map<string, number>();
  private phraseMutations = new Map<string, number>();
  private dictionaryMutations = new Map<string, number>();
  private listeners = new Set<() => void>();
  getSnapshot = () => this.snapshot;
  wordOverridesSince(revision: number): Record<string, boolean> {
    const overrides: Record<string, boolean> = Object.create(null);
    for (const [word, mutationRevision] of this.mutations) {
      const value = this.snapshot.words[word];
      if (mutationRevision > revision && typeof value === 'boolean') overrides[word] = value;
    }
    return overrides;
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(words: Record<string, boolean>, complete = this.snapshot.complete, mutationRevision = this.snapshot.mutationRevision) {
    this.snapshot = { ...this.snapshot, words, complete, revision: this.snapshot.revision + 1, mutationRevision };
    this.listeners.forEach((listener) => listener());
  }
  mutate(word: string, favorite: boolean) {
    const key = favoriteWordKey(word);
    this.mutations.set(key, this.snapshot.revision + 1);
    this.publish({ ...this.snapshot.words, [key]: favorite }, this.snapshot.complete, this.snapshot.revision + 1);
  }
  rollback(word: string, favorite: boolean, mutationRevision: number) {
    const key = favoriteWordKey(word);
    const words = { ...this.snapshot.words, [key]: favorite };
    this.mutations.delete(key);
    this.publish(words, this.snapshot.complete, mutationRevision);
  }
  receive(words: Record<string, boolean>, startedAtRevision: number, complete = false) {
    const next = complete ? {} as Record<string, boolean> : { ...this.snapshot.words };
    for (const [word, value] of Object.entries(words)) next[favoriteWordKey(word)] = value;
    for (const [word, revision] of this.mutations) {
      if (revision > startedAtRevision) next[word] = this.snapshot.words[word];
    }
    this.publish(next, complete || this.snapshot.complete);
  }
  mutateDictionary(word: string, favorite: boolean) {
    const key = dictionaryFavoriteKey(word);
    this.dictionaryMutations.set(key, this.snapshot.revision + 1);
    this.snapshot = {
      ...this.snapshot,
      dictionaryWords: { ...this.snapshot.dictionaryWords, [key]: favorite },
      revision: this.snapshot.revision + 1,
      mutationRevision: this.snapshot.revision + 1,
    };
    this.listeners.forEach((listener) => listener());
  }
  receiveDictionary(words: Record<string, boolean>, startedAtRevision: number, complete: boolean, supported: boolean) {
    const next = supported
      ? complete ? {} as Record<string, boolean> : { ...this.snapshot.dictionaryWords }
      : {} as Record<string, boolean>;
    if (supported) {
      for (const [word, value] of Object.entries(words)) next[dictionaryFavoriteKey(word)] = value;
      for (const [word, revision] of this.dictionaryMutations) {
        if (revision > startedAtRevision) {
          const current = this.snapshot.dictionaryWords?.[word];
          if (typeof current === 'boolean') next[word] = current;
          else delete next[word];
        }
      }
    }
    this.snapshot = {
      ...this.snapshot,
      dictionaryWords: next,
      dictionaryComplete: supported && (complete || this.snapshot.dictionaryComplete === true),
      dictionaryIdentitySupported: supported,
      revision: this.snapshot.revision + 1,
    };
    this.listeners.forEach((listener) => listener());
  }
  mutatePhrase(id: string, favorite: boolean) {
    this.phraseMutations.set(id, this.snapshot.revision + 1);
    this.snapshot = { ...this.snapshot, phrases: { ...this.snapshot.phrases, [id]: favorite } };
    this.publish(this.snapshot.words, this.snapshot.complete, this.snapshot.revision + 1);
  }
  receivePhrases(ids: string[], startedAtRevision: number, complete = true) {
    const phrases = complete ? {} as Record<string, boolean> : { ...this.snapshot.phrases };
    for (const id of ids) phrases[id] = true;
    for (const [id, revision] of this.phraseMutations) {
      if (revision > startedAtRevision) phrases[id] = this.snapshot.phrases?.[id] === true;
    }
    this.snapshot = { ...this.snapshot, phrases, phrasesComplete: complete || this.snapshot.phrasesComplete };
    this.publish(this.snapshot.words);
  }
  setSyncError(message: string | null) {
    this.snapshot = { ...this.snapshot, syncError: message };
    this.publish(this.snapshot.words);
  }
  reset() {
    this.mutations.clear();
    this.phraseMutations.clear();
    this.dictionaryMutations.clear();
    this.snapshot = { ...this.snapshot, dictionaryWords: {}, dictionaryComplete: false, dictionaryIdentitySupported: undefined, phrases: {}, phrasesComplete: false, syncError: null };
    this.publish({}, false, 0);
  }
}

type FavoriteStudyCard = { front: string; fields: string[]; study: { isFavorite: boolean; kind?: 'word' | 'phrase'; phraseId?: string } };

export function updateStudyFavorite<T extends FavoriteStudyCard>(card: T, snapshot: FavoriteSnapshot): T {
  let isFavorite: boolean;
  if (card.study.kind === 'phrase') {
    if (!card.study.phraseId) throw new Error('词组卡片缺少稳定 ID，无法读取收藏状态，请更新应用内容。');
    const value = snapshot.phrases?.[card.study.phraseId];
    isFavorite = typeof value === 'boolean' ? value : snapshot.phrasesComplete ? false : card.study.isFavorite;
  } else isFavorite = favoriteValue(snapshot, card.fields?.[0] || card.front, card.study.isFavorite);
  return isFavorite === card.study.isFavorite ? card : { ...card, study: { ...card.study, isFavorite } };
}

export function updateQueueFavorites<T extends { card: FavoriteStudyCard }>(queue: T[], snapshot: FavoriteSnapshot): T[] {
  let changed = false;
  const next = queue.map((item) => {
    const card = updateStudyFavorite(item.card, snapshot);
    if (card === item.card) return item;
    changed = true;
    return { ...item, card };
  });
  return changed ? next : queue;
}
