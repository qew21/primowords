import type { CardProgress, DeckSummary, TodayStudyResponse } from '../types/anki';
import { isOfflineStudyCardId, type OfflineStudyBootstrap, type OfflineStudyIdentity } from '../../shared/offline-study';
import { wordLevelsFromStudyLevels, normalizeStudyLevels } from '../../shared/preferences';
import { STUDY_DAY_BOUNDARY, studyDateKey } from '../../shared/study-day';
import { STUDY_API_VOCABULARY_REVISION } from './study-api-vocabulary-revision';
import { favoriteWordKey } from './favorite-state';
import { builtinStudyCatalog } from './builtin-study-catalog';
import { readBundledWordCatalog } from './vocabulary-catalog';
import { selectLocalWordQueue } from './local-word-queue';
import { createNewWordComparator, type NewWordOrder } from './new-word-order';

export type OfflineStudyBuildOptions = {
  dateKey?: string;
  extraNewCards?: number;
  excludedCardIds?: ReadonlySet<number>;
  favoriteOverrides?: Readonly<Record<string, boolean>>;
  newWordOrder?: NewWordOrder;
  minimumNewCards?: number;
};

function normalizeWord(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function validateBootstrap(bootstrap: OfflineStudyBootstrap, dateKey: string) {
  if (!bootstrap || bootstrap.schemaVersion !== 1 || !bootstrap.userId
    || bootstrap.vocabularyRevision !== STUDY_API_VOCABULARY_REVISION
    || bootstrap.dayBoundary !== STUDY_DAY_BOUNDARY
    || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)
    || !bootstrap.deck?.id || !Array.isArray(bootstrap.decks)
    || !Array.isArray(bootstrap.identities) || !Array.isArray(bootstrap.sources)
    || !Array.isArray(bootstrap.favoriteWords) || !Array.isArray(bootstrap.favoriteCardIds)
    || !Array.isArray(bootstrap.preferences?.studyLevels)
    || !Number.isSafeInteger(bootstrap.preferences.dailyNewCards) || bootstrap.preferences.dailyNewCards < 1
    || !['legacy', 'fsrs'].includes(bootstrap.preferences.schedulerVersion)
    || !bootstrap.progress || typeof bootstrap.progress !== 'object' || Array.isArray(bootstrap.progress)) {
    throw new Error('离线学习资料与当前应用不匹配，请联网刷新词库后重试；原学习记录已保留。');
  }

  const ids = new Set<number>();
  const studyIds = new Set<string>();
  for (const card of bootstrap.identities) {
    if (!card || typeof card.word !== 'string' || !normalizeWord(card.word)
      || !isOfflineStudyCardId(card.cardId)
      || typeof card.studyCardId !== 'string' || !card.studyCardId.trim()
      || !Number.isSafeInteger(card.cardOrd) || !Number.isSafeInteger(card.noteId) || !Number.isSafeInteger(card.modelId)
      || !Array.isArray(card.audio) || card.audio.some(filename => typeof filename !== 'string')
      || ids.has(card.cardId) || studyIds.has(card.studyCardId)) {
      throw new Error('离线学习卡片编号缺失、重复或损坏，原学习记录已保留；请联网重新准备。');
    }
    ids.add(card.cardId);
    studyIds.add(card.studyCardId);
  }
  if (bootstrap.favoriteCardIds.some(id => !Number.isSafeInteger(id) || !ids.has(id))) {
    throw new Error('离线收藏与词库卡片不匹配，原学习记录已保留；请联网重新准备。');
  }
  for (const [key, value] of Object.entries(bootstrap.progress)) {
    const cardId = Number(key);
    if (!Number.isSafeInteger(cardId) || !value || value.cardId !== cardId
      || !Number.isFinite(value.easeFactor) || !Number.isFinite(value.interval)
      || !Number.isFinite(value.lastReview) || !Number.isFinite(value.nextReview)
      || !Number.isSafeInteger(value.reviewCount) || value.reviewCount < 0) {
      throw new Error('离线学习进度格式无效，原学习记录已保留；请联网重新准备。');
    }
  }
}

function toCardProgress(bootstrap: OfflineStudyBootstrap): Map<number, CardProgress> {
  return new Map(Object.entries(bootstrap.progress).map(([key, value]) => [Number(key), {
    ...value,
    cardId: Number(key),
  }]));
}

function cardFromIdentity(
  identity: OfflineStudyIdentity,
  phase: 'new' | 'learning' | 'review',
  favorite: boolean,
): TodayStudyResponse['cards'][number] {
  const word = identity.word.trim();
  return {
    id: identity.cardId,
    noteId: identity.noteId,
    modelId: identity.modelId,
    cardOrd: identity.cardOrd,
    fields: [word, '', '', '', '', ''],
    front: word,
    back: '',
    audio: identity.audio,
    study: {
      cardId: identity.studyCardId,
      queuePhase: phase,
      isFavorite: favorite,
      builtInMnemonics: [],
      publicComments: [],
      ...(identity.myComment ? { myComment: identity.myComment } : {}),
    },
  };
}

export function withLocalStudyIdentities(bootstrap: OfflineStudyBootstrap, overrides?: Readonly<Record<string, boolean>>): OfflineStudyBootstrap {
  if (bootstrap.progressScope === 'builtin-word-v1' && !bootstrap.identities.length) {
    if (!Array.isArray(bootstrap.builtinNotes)) throw new Error('内置词库的个人笔记快照缺失，请重新同步。');
    const catalog = builtinStudyCatalog();
    const notes = new Map(bootstrap.builtinNotes.map(note => [note.word.toLowerCase(), note]));
    const favoriteCardIds = bootstrap.favoriteWords.flatMap(word => {
      const card = catalog.get(word.toLowerCase());
      return card ? [card.cardId] : [];
    });
    const levels = wordLevelsFromStudyLevels(normalizeStudyLevels(bootstrap.preferences.studyLevels));
    const selected = catalog.candidates(levels);
    const selectedIds = new Set(selected.map(card => card.cardId));
    const extraWords = new Set([...bootstrap.favoriteWords, ...Object.keys(overrides ?? {}).filter(word => overrides?.[word])]);
    const extra = [...extraWords].flatMap(word => {
      const card = catalog.get(word.toLowerCase());
      return card && !selectedIds.has(card.cardId) ? [card] : [];
    });
    return { ...bootstrap, favoriteCardIds, identities: [...selected, ...extra].map(card => {
      const note = notes.get(card.word);
      return note ? { ...card, myComment: note } : card;
    }) };
  }
  return bootstrap;
}

export function buildOfflineTodayStudy(
  bootstrap: OfflineStudyBootstrap,
  options: OfflineStudyBuildOptions = {},
): { response: TodayStudyResponse; progress: Map<number, CardProgress> } {
  bootstrap = withLocalStudyIdentities(bootstrap, options.favoriteOverrides);
  const dateKey = options.dateKey ?? studyDateKey();
  validateBootstrap(bootstrap, dateKey);
  const studyLevels = normalizeStudyLevels(bootstrap.preferences.studyLevels);
  const wordLevels = wordLevelsFromStudyLevels(studyLevels);
  const byWord = bootstrap.progressScope === 'builtin-word-v1' ? null
    : new Set(readBundledWordCatalog().map(entry => normalizeWord(entry.word)));
  const builtIn = bootstrap.progressScope === 'builtin-word-v1' ? builtinStudyCatalog() : null;
  const activeWords = builtIn ? null : new Set(readBundledWordCatalog(wordLevels).map(entry => normalizeWord(entry.word)));
  const identitiesById = new Map(bootstrap.identities.map(identity => [identity.cardId, identity]));

  for (const identity of bootstrap.identities) {
    const word = normalizeWord(identity.word);
    if (byWord && !byWord.has(word)) {
      throw new Error(`服务端离线词库包含本机内容包没有的词「${identity.word}」，请更新内容包后重新准备。原学习记录已保留。`);
    }
  }

  const override = (word: string) => options.favoriteOverrides?.[favoriteWordKey(word)];
  const serverFavoriteIds = new Set(bootstrap.favoriteCardIds);
  const isFavorite = (identity: OfflineStudyIdentity) => {
    const value = override(identity.word);
    return typeof value === 'boolean' ? value : serverFavoriteIds.has(identity.cardId);
  };
  const favoriteIds = new Set<number>();
  const favorites: Array<OfflineStudyIdentity & { id: number }> = [];
  for (const cardId of bootstrap.favoriteCardIds) {
    const identity = identitiesById.get(cardId)!;
    if (!isFavorite(identity)) continue;
    favoriteIds.add(cardId);
    favorites.push({ ...identity, id: identity.cardId });
  }
  for (const identity of bootstrap.identities) {
    if (favoriteIds.has(identity.cardId) || override(identity.word) !== true) continue;
    favoriteIds.add(identity.cardId);
    favorites.push({ ...identity, id: identity.cardId });
  }

  const catalog = bootstrap.identities
    .filter(identity => {
      if (activeWords) return activeWords.has(normalizeWord(identity.word));
      const level = builtIn!.level(identity.word);
      return level !== undefined && wordLevels.includes(level);
    })
    .map(identity => ({ ...identity, id: identity.cardId }));
  const progress = toCardProgress(bootstrap);
  const newWordOrder = options.newWordOrder ?? 'original';
  const selected = selectLocalWordQueue({
    dateKey,
    catalog,
    favorites,
    progress,
    introducedToday: new Set(bootstrap.introducedTodayCardIds),
    dailyNewCards: bootstrap.preferences.dailyNewCards,
    extraNewCards: options.extraNewCards ?? 0,
    minimumNewCards: options.minimumNewCards,
    excludedCardIds: options.excludedCardIds,
    compareNewCards: newWordOrder === 'original' ? undefined
      : createNewWordComparator(newWordOrder, `${bootstrap.userId}\0${bootstrap.deck.id}`),
  });
  const cards = selected.cards.map(item => cardFromIdentity(item.card, item.phase, isFavorite(item.card)));
  const favoriteWords = new Map<string, string>();
  for (const word of bootstrap.favoriteWords) favoriteWords.set(favoriteWordKey(word), word);
  for (const identity of bootstrap.identities) {
    const key = favoriteWordKey(identity.word);
    if (isFavorite(identity)) favoriteWords.set(key, identity.word);
    else if (override(identity.word) === false) favoriteWords.delete(key);
  }

  const deck: DeckSummary = bootstrap.deck;
  const response: TodayStudyResponse = {
    dayBoundary: STUDY_DAY_BOUNDARY,
    dateKey,
    deck: { ...deck },
    sources: bootstrap.sources.map(source => ({ ...source })),
    preferredSourceCode: bootstrap.preferences.preferredSourceCode,
    dailyNewCards: bootstrap.preferences.dailyNewCards,
    newWordOrder,
    memoryNotesEnabled: bootstrap.preferences.memoryNotesEnabled,
    schedulerVersion: bootstrap.preferences.schedulerVersion,
    studyLevels,
    reviewCount: selected.reviewCount,
    newCount: selected.newCount,
    favoriteWords: [...favoriteWords.values()],
    cards,
    progress: Object.fromEntries(progress),
    ...(bootstrap.phraseStudy ? { phraseStudy: {
      ...bootstrap.phraseStudy,
      dayBoundary: STUDY_DAY_BOUNDARY,
      progress: bootstrap.phraseStudy.progress.map(item => ({ ...item })),
      introducedTodayPhraseIds: [...bootstrap.phraseStudy.introducedTodayPhraseIds],
    } } : {}),
  };
  return { response, progress };
}
