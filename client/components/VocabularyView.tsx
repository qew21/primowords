import { useVocabularyAudio } from '../hooks/useVocabularyAudio';
import { hasWordRecording, useExampleRecording } from '../lib/recording-availability';
import { vocabularyExamples, formatQuestExampleSourceLabel } from '../lib/study-examples';
import { splitStudyExampleHighlight } from '../lib/study-example-highlight';
import { lookupStudyMnemonics } from '../lib/study-mnemonics';
import type { SelectedExample } from '../types/anki';
import Feather from '@expo/vector-icons/Feather';
import { MasteryDialog } from '../components/MasteryDialog';
import { useAppPreferences } from '../lib/app-preferences';
import { useSearchKeyboard } from '../components/KeyboardViewport';
import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cancelCompletedVocabulary, fetchCompletedVocabulary, fetchFavoriteCatalog, fetchPhraseFavorites, updatePhraseFavorite, updateQuestWordStudy } from '../lib/api';
import type { CompletedVocabularyResponse, VocabularyBrowserItem } from '../types/genshin';
import type { AppLocale } from '../../shared/preferences';
import { PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO, STUDY_LEVEL_LABELS, WORD_LEVELS, WORD_LEVEL_LABELS, normalizeStudyLevels, wordLevelsFromStudyLevels, type PhraseStudyLevel, type StudyLevel, type WordLevel } from '../../shared/preferences';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { useFavorites } from '../hooks/useFavorites';
import { AppBottomNav } from './AppBottomNav';
import { localListMaintainPosition, localListViewabilityConfig, useLocalListPosition } from '../hooks/useLocalListPosition';
import { dictionaryFavoriteKey, dictionaryFavoriteValue, favoriteValue } from '../lib/favorite-state';
import { favoriteState } from '../lib/favorite-sync';
import { WordKnowledge } from '../components/WordKnowledge';
import { WebContentDataGate } from '../components/WebContentDataGate';
import { lookupStudyDefinitions, lookupStudySearchDefinition } from '../lib/study-definitions';
import { FavoriteIcon } from '../components/FavoriteIcon';
import { DialoguePlaybackButton } from '../components/DialoguePlaybackButton';
import { lookupWordKnowledge } from '../lib/word-knowledge';
import type { PhraseStudyItem } from '../lib/phrase-catalog';
import { levelsForWord } from '../../shared/word-levels';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';
import { hasVocabularyExample } from '../lib/vocabulary-example-index';
import { searchLookupCatalog } from '../../shared/vocabulary-search';
import { filterVocabularyEntries, getVocabularyInitials, readBundledWordCatalog, readBundledPhraseCatalog, searchBundledVocabulary, type LocalVocabularyEntry } from '../lib/vocabulary-catalog';
import { PERF_DEBUG_ENABLED, recordAppLog } from '../lib/app-logger';
import { readStudyQueueCache, readTodayStudyCache } from '../lib/study-cache';
import { extractWord } from '../lib/progress';
import type { TodayStudyResponse } from '../types/anki';

type VocabularyScope = 'selected' | 'all' | 'completed' | 'favorites';
type VocabularyKind = 'word' | 'phrase';
type BrowseItem = Omit<VocabularyBrowserItem, 'word' | 'learningStatus'> & {
  word: string;
  kind: VocabularyKind;
  level: WordLevel | PhraseStudyLevel | null;
  learningStatus?: VocabularyBrowserItem['learningStatus'];
  phraseId?: string;
  phraseStudyItem?: PhraseStudyItem;
  searchText?: string;
  lastReview?: string | null;
  mastered?: boolean;
};

const PHRASE_LEVELS: PhraseStudyLevel[] = [PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO];
const PAGE_SIZE = 80;

// Catalogs and completion snapshots are immutable. Reuse the same filtered
// array for pagination and the initial-letter index until the source changes.
const exampleSelections = new WeakMap<object, unknown[]>();
function withExamples<T extends { word: string }>(entries: T[]): T[] {
  const cached = exampleSelections.get(entries);
  if (cached) return cached as T[];
  const selection = entries.filter(entry => hasVocabularyExample(entry.word));
  exampleSelections.set(entries, selection);
  return selection;
}
const browserInputStyle: object = Platform.OS === 'web' ? { outlineStyle: 'none' } : {};
const ALPHABET = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const vocabularyItemSeparatorStyle = { height: spacing.sm };

function vocabularyItemPositionKey(item: Pick<BrowseItem, 'word' | 'phraseId'>) {
  return item.phraseId ?? item.word.toLocaleLowerCase();
}

function pageVocabularyItems<T extends Pick<BrowseItem, 'word' | 'phraseId'>>(
  items: T[],
  requestedPage: number,
  savedPosition: { page: number; index: number; itemKey: string } | null,
  loadPrefix: boolean,
) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  let page = requestedPage;
  if (loadPrefix) {
    const matchingIndex = savedPosition
      ? items.findIndex((item) => vocabularyItemPositionKey(item) === savedPosition.itemKey)
      : -1;
    const targetIndex = matchingIndex >= 0 ? matchingIndex : savedPosition?.index ?? 0;
    page = Math.min(Math.floor(Math.max(0, targetIndex) / PAGE_SIZE) + (savedPosition ? 2 : 1), totalPages);
  }
  const start = loadPrefix ? 0 : (requestedPage - 1) * PAGE_SIZE;
  const end = loadPrefix ? page * PAGE_SIZE : requestedPage * PAGE_SIZE;
  return { page, totalPages, items: items.slice(start, end) };
}

function VocabularyItemSeparator() {
  return <View pointerEvents="none" style={vocabularyItemSeparatorStyle} />;
}

function isSearchQueryLongEnough(query: string) {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const chineseCharacters = trimmed.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  if (chineseCharacters > 0) return chineseCharacters >= 2;
  const englishCharacters = trimmed.match(/[a-z]/gi)?.length ?? 0;
  if (englishCharacters > 0) return englishCharacters > 3;
  return [...trimmed].length > 1;
}

const STATUS_LABELS = {
  new: { zh: '待学习', en: 'New' },
  learning: { zh: '学习中', en: 'Learning' },
  review: { zh: '复习中', en: 'Review' },
  mastered: { zh: '已掌握', en: 'Mastered' },
} as const;

type AudioControls = ReturnType<typeof useVocabularyAudio>;
type CardStyles = ReturnType<typeof createStyles>;

function WordExample({ example, word, audio, en, styles, index }: {
  example: SelectedExample; word: string; audio: AudioControls; en: boolean; styles: CardStyles; index: number;
}) {
  const id = `example:${word}:${index}`;
  const playing = audio.playing === id;
  const available = useExampleRecording(word, example.exampleEn, example);
  const source = example.questTarget ? formatQuestExampleSourceLabel(example.questTarget, en)
    : example.audioTarget?.type === 'character' ? example.contextTitle : null;
  return <View style={styles.exampleBlock}>
    <View style={styles.exampleEnglishRow}>
      <Text selectable style={styles.exampleEnglish}>
        {splitStudyExampleHighlight(example.exampleEn, word).map((part, i) =>
          <Text key={i} style={part.highlighted ? styles.highlight : undefined}>{part.text}</Text>)}
      </Text>
      {available && <DialoguePlaybackButton isPlaying={playing} loading={audio.loading === id}
        accessibilityLabel={en ? `${playing ? 'Stop' : 'Play'} example ${index + 1} for ${word}`
          : `${playing ? '停止' : '播放'} ${word} 例句 ${index + 1}`}
        onPress={() => void audio.toggle({ id, word, example })} />}
    </View>
    {!!example.exampleZh && <Text selectable style={styles.exampleChinese}>{example.exampleZh}</Text>}
    {!!source && <Text style={styles.meta}>{source}</Text>}
  </View>;
}

function WordDetails({ word, audio, en, styles, detailed }: {
  word: string; audio: AudioControls; en: boolean; styles: CardStyles; detailed: string | null;
}) {
  const examples = useMemo(() => vocabularyExamples(word), [word]);
  const notes = useMemo(() => lookupStudyMnemonics(word), [word]);
  const [more, setMore] = useState(false);
  return <>
    {examples.length ? <WordExample example={examples[0]} {...{ word, audio, en, styles }} index={0} />
      : <Text style={styles.meta}>{en ? 'No example available' : '暂无例句'}</Text>}
    {examples.length > 1 && <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: more }}
      onPress={() => { if (more) audio.stop(); setMore(!more); }} style={styles.detailToggle}>
      <Text style={styles.detailLabel}>{more ? (en ? 'Fewer examples' : '收起例句')
        : en ? `More examples (${examples.length - 1})` : `更多例句（${examples.length - 1}）`}</Text>
      <Feather name={more ? 'chevron-up' : 'chevron-down'} size={16} color={styles.detailLabel.color} />
    </TouchableOpacity>}
    {more && examples.slice(1).map((example, i) =>
      <WordExample key={i} {...{ example, word, audio, en, styles }} index={i + 1} />)}
    {!!notes.length && <View style={styles.exampleBlock}>
      <WordKnowledge learningNotes={notes} showMissingPhonetic={false} />
    </View>}
    {!!detailed && <View style={styles.exampleBlock}>
      <Text style={styles.detailLabel}>{en ? 'Detailed meanings' : '详细释义'}</Text>
      <Text selectable style={styles.definition}>{detailed}</Text>
    </View>}
  </>;
}

function PhraseExampleBlock({ item, locale, styles, audio }: {
  item: PhraseStudyItem; locale: AppLocale; styles: CardStyles; audio: AudioControls;
}) {
  const playing = audio.playing === item.id;
  return <View style={styles.exampleBlock}>
    <View style={styles.exampleEnglishRow}>
      <Text style={styles.exampleEnglish}>{item.exampleText.en}</Text>
      <DialoguePlaybackButton isPlaying={playing} loading={audio.loading === item.id}
        accessibilityLabel={locale === 'zh' ? (playing ? '停止例句配音' : '播放例句配音') : (playing ? 'Stop example audio' : 'Play example audio')}
        onPress={() => void audio.toggle({ id: item.id, word: item.phrase, example: {
          exampleEn: item.exampleText.en, audioTarget: { type: 'quest', dialogId: item.exampleTarget.dialogId },
        } })}
      />
    </View>
    {!!item.exampleText.zh && <Text style={styles.exampleChinese}>{item.exampleText.zh}</Text>}
  </View>;
}

type VocabularyProps = { lookup: true; goBack?: never; routeScope?: never }
  | { lookup?: false; goBack: () => void; routeScope?: string };

export function VocabularyView(props: VocabularyProps) {
  return <WebContentDataGate><VocabularyContent {...props} /></WebContentDataGate>;
}

function VocabularyContent({ lookup, goBack, routeScope }: VocabularyProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const favoriteSnapshot = useFavorites();
  const loadedMutation = useRef<number | null>(null);
  const router = useRouter();
  const [history, setHistory] = useState<Record<VocabularyKind, string[]>>({ word: [], phrase: [] });
  const scopeParam = lookup ? 'all' : routeScope;
  const insets = useSafeAreaInsets();
  const requestId = useRef(0);
  const isFavoritesPage = scopeParam === 'favorites';
  const { locale, preferences } = useAppPreferences();
  const [browseScope, setBrowseScope] = useState<'selected' | 'all' | 'completed'>(scopeParam === 'all' || scopeParam === 'completed' ? scopeParam : 'selected');
  const scope: VocabularyScope = isFavoritesPage ? 'favorites' : browseScope;
  const [kind, setKind] = useState<VocabularyKind>('word');
  const recent = history[kind];
  const initialKindResolved = useRef(false);
  const [kindPreferenceResolved, setKindPreferenceResolved] = useState(false);
  const phraseFavoriteIds = useMemo(() => new Set(Object.entries(favoriteSnapshot.phrases ?? {}).filter(([, value]) => value).map(([id]) => id)), [favoriteSnapshot.phrases]);

  const [updatingFavorite, setUpdatingFavorite] = useState<string | null>(null);
  const [words, setWords] = useState<BrowseItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pageInfo, setPageInfo] = useState({ page: 1, totalPages: 1 });
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [initialLetter, setInitialLetter] = useState<string | null>(null);
  const searchInputRef = useRef<TextInput | null>(null);
  const searchKeyboard = useSearchKeyboard();
  const [searchFocused, setSearchFocused] = useState(false);
  const [examplesOnly, setExamplesOnly] = useState(false);
  const showExampleFilter = !isFavoritesPage && kind === 'word';
  const searching = Boolean(query.trim() || debouncedQuery);
  const filterActive = showExampleFilter && examplesOnly && !searching;
  const rememberBrowsePosition = !lookup && !searching && initialLetter === null;
  const displayedWords = useMemo(() => words.map((item) => ({
    ...item,
    isFavorite: item.kind === 'phrase'
      ? Boolean(item.phraseId && phraseFavoriteIds.has(item.phraseId))
      : favoriteSnapshot.dictionaryIdentitySupported === true
        ? dictionaryFavoriteValue(favoriteSnapshot, item.word, item.isFavorite)
        : favoriteValue(favoriteSnapshot, item.word, item.isFavorite),
  })).filter(item => (scope !== 'favorites' || item.isFavorite)
    && (scope !== 'favorites' || item.kind !== 'word' || isStandardVocabularyWord(item.word))), [words, phraseFavoriteIds, favoriteSnapshot, scope]);
  const listPosition = useLocalListPosition(
    `vocabulary:${scope}:${kind}${filterActive ? ':genshin' : ''}`,
    rememberBrowsePosition,
    displayedWords,
    vocabularyItemPositionKey,
    PAGE_SIZE,
  );
  const readListPosition = listPosition.readPosition;
  const restoreListPosition = listPosition.restorePosition;
  const [availableInitials, setAvailableInitials] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const favoritesAccess = preferences.capabilities.favorites;
  const [resetTarget, setResetTarget] = useState<BrowseItem | null>(null);
  const [showSavedList, setShowSavedList] = useState(false);
  useFocusEffect(useCallback(() => () => setResetTarget(null), []));
  const [progressUpdating, setProgressUpdating] = useState<string | null>(null);
  const [studyLevels, setStudyLevels] = useState<StudyLevel[]>([]);
  const phraseCatalogRef = useRef<import('../lib/phrase-catalog').PhraseStudyItem[] | null>(null);
  const completedSnapshotsRef = useRef<Partial<Record<VocabularyKind, CompletedVocabularyResponse>>>({});
  const completedBrowseItemsRef = useRef<Partial<Record<VocabularyKind, BrowseItem[]>>>({});
  const favoritesBrowseRef = useRef<{
    mutation: number;
    snapshot: Awaited<ReturnType<typeof fetchFavoriteCatalog>>;
    words?: BrowseItem[];
    phrases?: LocalVocabularyEntry[];
  } | null>(null);
  const resultKey = JSON.stringify([scope, kind, initialLetter, debouncedQuery, filterActive, scope === 'selected' ? studyLevels : null]);
  const loadedKey = useRef<string | null>(null);
  const audio = useVocabularyAudio(locale === 'en', resultKey);
  // Only direct actions need feedback. Reuse the subtitle instead of moving
  // the list, hiding its index or leaving a warning above every result.
  useEffect(() => { setActionMessage(null); }, [resultKey]);
  useEffect(() => {
    if (audio.problem) setActionMessage(audio.problem);
  }, [audio.problem]);
  useEffect(() => {
    if (!actionMessage) return;
    const timer = setTimeout(() => setActionMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [actionMessage]);
  const favoritesRejected = isFavoritesPage && favoriteSnapshot.syncError?.startsWith('部分收藏未被服务器接受');
  useEffect(() => {
    if (favoritesRejected) setActionMessage(locale === 'zh' ? '部分收藏未保存，请重新收藏。' : 'Some favorites were not saved. Try adding them again.');
  }, [favoritesRejected, locale]);
  // An exact lookup opens immediately. A manual collapse lasts for this result set only.
  const [selection, setSelection] = useState<{ key: string; word: string | null } | null>(null);
  useEffect(() => setSelection(null), [resultKey]);
  const exact = displayedWords[0]?.word;
  const expandedWord = selection?.key === resultKey ? selection.word
    : exact && exact.toLowerCase() === debouncedQuery.trim().toLowerCase() ? exact : null;

  useEffect(() => {
    if (scopeParam === 'selected' || scopeParam === 'all' || scopeParam === 'completed') setBrowseScope(scopeParam);
  }, [scopeParam]);

  useFocusEffect(useCallback(() => {
    if (scopeParam === 'sentences') router.replace('/saved-sentences');
  }, [scopeParam, router]));

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    if (trimmed === submittedQuery) {
      setDebouncedQuery(trimmed);
      return;
    }
    if (!lookup && !isSearchQueryLongEnough(trimmed)) {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 250);
    return () => clearTimeout(timer);
  }, [lookup, query, submittedQuery]);

  useEffect(() => {
    const levels = normalizeStudyLevels(preferences.studyLevels ?? preferences.wordLevels);
    setStudyLevels(previous => previous.length === levels.length && previous.every((level, i) => level === levels[i]) ? previous : levels);
    if (!lookup && !initialKindResolved.current) {
      const selectedWords = wordLevelsFromStudyLevels(levels);
      const selectedPhrases = levels.filter((level) => PHRASE_LEVELS.includes(level as PhraseStudyLevel));
      setKind(selectedWords.length === 0 && selectedPhrases.length > 0 ? 'phrase' : 'word');
      initialKindResolved.current = true;
    }
    setKindPreferenceResolved(true);
    if (isFavoritesPage && !preferences.capabilities.favorites) {
      requestId.current++;
      loadedKey.current = null;
      setWords([]);
      setTotal(0);
      setError(preferences.locale === 'zh' ? '当前账号暂不能使用收藏词库，请检查账号权限。' : 'Favorites are unavailable for this account.');
      setLoading(false);
    }
  }, [isFavoritesPage, lookup, preferences]);

  // One shared word/phrase snapshot; never block bundled list rendering on it.
  // Star lookups below are in-memory map/Set reads, with no per-row API calls.
  useEffect(() => {
    if (!favoritesAccess || isFavoritesPage) return;
    void fetchPhraseFavorites().catch(caught => recordAppLog('warn', ['[vocabulary] read favorites', caught]));
  }, [favoritesAccess, isFavoritesPage]);

  const load = useCallback(async (page = 1, refresh = false, manual = false) => {
    if (!kindPreferenceResolved) return;
    if ((scope === 'selected' || scope === 'favorites') && favoritesAccess === null) return;
    if (scope === 'favorites' && !favoritesAccess) return;
    if (refresh && scope !== 'favorites' && favoritesAccess) {
      void fetchPhraseFavorites({ forceRefresh: true }).catch(caught => recordAppLog('warn', ['[vocabulary] refresh favorites', caught]));
    }
    const currentRequest = ++requestId.current;
    const startedAt = Date.now();
    const mutation = favoriteState.getSnapshot().mutationRevision;
    // Never reuse rows from a different search, level selection or list.
    const sameResult = loadedKey.current === resultKey;
    if (manual) setActionMessage(null);
    if (page === 1) setFailedPage(null);
    if (refresh && manual) setRefreshing(true);
    if (page > 1) setLoadingMore(true);
    else if (!sameResult) setLoading(true);
    const loadSavedPosition = page === 1 && rememberBrowsePosition;
    let savedPosition: { page: number; index: number; itemKey: string } | null = null;
    try {
      if (loadSavedPosition) savedPosition = await readListPosition();
      if (currentRequest !== requestId.current) return;
      if (page === 1 && !loadSavedPosition) restoreListPosition(null);
      let resultPage = page;
      let pageWords: BrowseItem[];
      let resultTotal: number;
      let totalPages: number;
      let browse = scope === 'favorites' ? favoritesBrowseRef.current : null;
      if (scope === 'favorites' && (refresh || !browse || browse.mutation !== mutation)) {
        favoritesBrowseRef.current = null;
        const snapshot = await fetchFavoriteCatalog(refresh);
        if (currentRequest !== requestId.current) return;
        favoritesBrowseRef.current = browse = { mutation, snapshot };
      }
      if (scope === 'completed') {
        let snapshot = refresh ? null : completedSnapshotsRef.current[kind] ?? null;
        if (!snapshot) {
          snapshot = await fetchCompletedVocabulary(kind, { forceRefresh: refresh });
          if (currentRequest !== requestId.current) return;
          completedSnapshotsRef.current[kind] = snapshot;
          completedBrowseItemsRef.current[kind] = undefined;
        }
        let items = completedBrowseItemsRef.current[kind];
        if (!items) {
          let missing = 0;
          const localQueue = snapshot.deckId ? await readStudyQueueCache<TodayStudyResponse['cards'][number]>(snapshot.deckId) : null;
          const localToday = snapshot.deckId ? await readTodayStudyCache(snapshot.deckId) : null;
          if (currentRequest !== requestId.current) return;
          const activeWordIds = new Set<number>();
          const activePhraseIds = new Set<string>();
          const localCardById = new Map<number, TodayStudyResponse['cards'][number]>();
          for (const card of localToday?.cards ?? []) localCardById.set(card.id, card);
          for (const queued of localQueue?.cards ?? []) {
            if (queued.card.study.kind === 'phrase') {
              if (queued.card.study.phraseId) activePhraseIds.add(queued.card.study.phraseId);
            } else activeWordIds.add(queued.card.id);
            localCardById.set(queued.card.id, queued.card);
          }
          for (const history of localQueue?.history ?? []) localCardById.set(history.card.id, history.card);
          if (kind === 'word' && snapshot.kind === 'word') {
            const catalog = readBundledWordCatalog([...WORD_LEVELS]);
            const byWord = new Map(catalog.map((entry) => [entry.word.toLocaleLowerCase(), entry]));
            const recordsByWord = new Map(snapshot.entries.map((record) => [record.word.toLocaleLowerCase(), record]));
            if (localToday) {
              for (const progress of Object.values(localToday.progress)) {
                if (!progress.mastered || activeWordIds.has(progress.cardId)) continue;
                if (!Number.isFinite(progress.lastReview) || progress.lastReview <= 0 || !Number.isSafeInteger(progress.reviewCount) || progress.reviewCount < 1) {
                  throw new Error('本机已掌握单词进度格式无效，原学习记录已保留；请重新打开学习页同步后重试。');
                }
                if (snapshot.snapshotAt !== undefined && progress.lastReview <= snapshot.snapshotAt) continue;
                const localCard = localCardById.get(progress.cardId);
                const word = localCard ? extractWord(localCard).toLocaleLowerCase() : null;
                if (!word) throw new Error(`本机已掌握单词卡片 ${progress.cardId} 缺少单词内容，请更新学习数据后重试。`);
                if (!isStandardVocabularyWord(word)) { missing += 1; continue; }
                const current = recordsByWord.get(word);
                if (current && current.lastReview && Date.parse(current.lastReview) >= progress.lastReview) continue;
                recordsByWord.set(word, {
                  word, reviewCount: progress.reviewCount, mastered: true,
                  lastReview: new Date(progress.lastReview).toISOString(),
                  nextReview: null,
                  updatedAt: new Date(progress.lastReview).toISOString(),
                });
              }
            }
            items = [...recordsByWord.values()].flatMap((record) => {
              const entry = byWord.get(record.word.toLocaleLowerCase());
              if (!entry) { missing += 1; return []; }
              return [{
                word: entry.word, kind: 'word' as const, level: entry.level, definition: entry.definition,
                reviewCount: record.reviewCount, nextReview: record.nextReview, difficulty: null, questTitle: null,
                questVersion: null, addedAt: null, updatedAt: record.updatedAt, lastReview: record.lastReview,
                mastered: record.mastered, isFavorite: false, searchText: entry.searchText,
              }];
            });
          } else if (kind === 'phrase' && snapshot.kind === 'phrase') {
            if (!phraseCatalogRef.current) {
              const catalogModule = await import('../lib/phrase-catalog');
              await catalogModule.initializePhraseStudyCatalog();
              phraseCatalogRef.current = catalogModule.phraseStudyCatalog;
            }
            if (currentRequest !== requestId.current) return;
            const catalog = readBundledPhraseCatalog(phraseCatalogRef.current, PHRASE_LEVELS);
            const byId = new Map(catalog.flatMap((entry) => entry.phraseId ? [[entry.phraseId, entry] as const] : []));
            const recordsByPhraseId = new Map(snapshot.entries.map((record) => [record.phraseId, record]));
            for (const progress of localToday?.phraseStudy?.progress ?? []) {
              if (!progress.mastered || activePhraseIds.has(progress.phraseId)) continue;
              if (!/^phrase-[a-f0-9]{32}$/.test(progress.phraseId)) throw new Error('本机已掌握词组进度包含无效编号，原学习记录已保留；请更新应用后重试。');
              if (!Number.isFinite(progress.lastReview) || progress.lastReview <= 0 || !Number.isSafeInteger(progress.reviewCount) || progress.reviewCount < 1) {
                throw new Error(`本机已掌握词组「${progress.phraseId}」进度格式无效，原学习记录已保留；请重新打开学习页同步后重试。`);
              }
              if (snapshot.snapshotAt !== undefined && progress.lastReview <= snapshot.snapshotAt) continue;
              const current = recordsByPhraseId.get(progress.phraseId);
              if (current && current.lastReview && Date.parse(current.lastReview) >= progress.lastReview) continue;
              recordsByPhraseId.set(progress.phraseId, {
                phraseId: progress.phraseId, reviewCount: progress.reviewCount, mastered: true,
                lastReview: new Date(progress.lastReview).toISOString(),
                nextReview: null,
                updatedAt: new Date(progress.lastReview).toISOString(),
              });
            }
            items = [...recordsByPhraseId.values()].flatMap((record) => {
              const entry = byId.get(record.phraseId);
              if (!entry) { missing += 1; return []; }
              return [{
                word: entry.word, kind: 'phrase' as const, level: entry.level, definition: entry.definition,
                phraseId: entry.phraseId, phraseStudyItem: entry.phraseStudyItem,
                reviewCount: record.reviewCount, nextReview: record.nextReview, difficulty: null, questTitle: null,
                questVersion: null, addedAt: null, updatedAt: record.updatedAt, lastReview: record.lastReview,
                mastered: record.mastered, isFavorite: favoriteState.getSnapshot().phrases?.[entry.phraseId!] === true, searchText: entry.searchText,
              }];
            });
          } else {
            throw new Error('已学完词库类型与当前单词/词组页不一致，请下拉刷新。');
          }
          // Completion history may outlive a catalog entry. Keep the full
          // account snapshot intact and count only browsable results.
          if (missing) recordAppLog('info', ['[vocabulary] outside current catalog', { kind, missing }]);
          completedBrowseItemsRef.current[kind] = items;
        }
        setShowSavedList(Boolean(snapshot.stale));
        if (filterActive) items = withExamples(items);
        setAvailableInitials(getVocabularyInitials(items));
        const filtered = filterVocabularyEntries(items, debouncedQuery, initialLetter);
        resultTotal = filtered.length;
        const paged = pageVocabularyItems(filtered, page, savedPosition, loadSavedPosition);
        totalPages = paged.totalPages;
        resultPage = paged.page;
        pageWords = paged.items;
      } else if (browse && kind === 'word') {
        const favoriteWords = browse.snapshot.dictionaryIdentity === 'headword-v1'
          ? browse.snapshot.dictionaryWords ?? []
          : browse.snapshot.words;
        const entries = browse.words ??= favoriteWords
          .filter(item => isStandardVocabularyWord(item.word))
          // Older local acknowledgments can lack a date until the next sync.
          .map(item => ({ item, time: item.addedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(item.addedAt) }))
          // Equal dates (including undated entries) retain the snapshot order.
          .sort((left, right) => left.time === right.time ? 0 : right.time - left.time)
          .map(({ item }) => ({
            ...item, kind: 'word' as const, level: null,
            searchText: `${item.word}\n${lookupStudySearchDefinition(item.word) ?? item.definition ?? ''}`.toLocaleLowerCase(),
          }));
        setAvailableInitials(getVocabularyInitials(entries));
        const filtered = filterVocabularyEntries(entries, debouncedQuery, initialLetter);
        resultTotal = filtered.length;
        const paged = pageVocabularyItems(filtered, page, savedPosition, loadSavedPosition);
        totalPages = paged.totalPages;
        resultPage = paged.page;
        pageWords = paged.items
          .map(item => ({ ...item, level: levelsForWord(item.word)[0] ?? null }));
      } else {
        let catalog: LocalVocabularyEntry[];
        if (kind === 'word') {
          const levels = scope === 'all' ? [...WORD_LEVELS] : wordLevelsFromStudyLevels(studyLevels);
          catalog = readBundledWordCatalog(levels);
        } else {
          if (!phraseCatalogRef.current) {
            const catalogModule = await import('../lib/phrase-catalog');
            await catalogModule.initializePhraseStudyCatalog();
            phraseCatalogRef.current = catalogModule.phraseStudyCatalog;
          }
          const levels = scope === 'all' || scope === 'favorites' ? PHRASE_LEVELS : studyLevels.filter((level): level is PhraseStudyLevel => PHRASE_LEVELS.includes(level as PhraseStudyLevel));
          catalog = readBundledPhraseCatalog(phraseCatalogRef.current, levels);
        }
        if (browse) {
          if (!browse.phrases) {
            const byId = new Map(catalog.map(item => [item.phraseId, item]));
            browse.phrases = browse.snapshot.phraseIds.flatMap(id => {
              const item = byId.get(id);
              return item ? [item] : [];
            });
          }
          catalog = browse.phrases;
        }
        if (currentRequest !== requestId.current) return;
        if (filterActive) catalog = withExamples(catalog);
        setAvailableInitials(getVocabularyInitials(catalog));
        const filtered = lookup
          ? searchLookupCatalog(catalog, debouncedQuery, initialLetter, kind, lookupStudySearchDefinition)
          : searchBundledVocabulary(catalog, debouncedQuery, initialLetter);
        resultTotal = filtered.length;
        const paged = pageVocabularyItems(filtered, page, savedPosition, loadSavedPosition);
        totalPages = paged.totalPages;
        resultPage = paged.page;
        const pageCatalog = paged.items;
        if (currentRequest !== requestId.current) return;
        pageWords = pageCatalog.map((item) => {
          return {
            word: item.word,
            kind,
            level: item.level,
            definition: item.definition,
            phraseId: item.phraseId,
            phraseStudyItem: item.phraseStudyItem,
            reviewCount: 0,
            nextReview: null,
            difficulty: null,
            questTitle: null,
            questVersion: null,
            addedAt: null,
            updatedAt: '',
            isFavorite: kind === 'phrase' && item.phraseId ? favoriteState.getSnapshot().phrases?.[item.phraseId] === true : false,
          };
        });
      }
      if (currentRequest !== requestId.current) return;
      loadedMutation.current = mutation;
      loadedKey.current = resultKey;
      setFailedPage(null);
      setTotal(resultTotal);
      setPageInfo({ page: resultPage, totalPages });
      setWords((current) => page === 1 ? pageWords : [...current, ...pageWords]);
      if (page === 1) restoreListPosition(loadSavedPosition ? savedPosition : null);
      if (PERF_DEBUG_ENABLED) console.info(`[perf][vocabulary] kind=${kind} scope=${scope} page=${resultPage} rows=${pageWords.length} elapsedMs=${Date.now() - startedAt} content=${scope === 'favorites' ? 'favorite-snapshot' : 'bundled'} exampleSqlReads=0`);
      setError(null);
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      recordAppLog('error', ['[vocabulary] load failed', caught]);
      if (sameResult) {
        if (page > 1) setFailedPage(page);
        else if (manual) setActionMessage(locale === 'zh' ? '未能刷新，请稍后重试。' : 'Could not refresh. Try again later.');
      } else {
        loadedKey.current = null;
        setError(locale === 'zh' ? '词库暂时无法加载。' : 'Could not load vocabulary.');
        setWords([]);
        setTotal(0);
        setPageInfo({ page: 1, totalPages: 1 });
        restoreListPosition(null);
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [filterActive, lookup, debouncedQuery, favoritesAccess, initialLetter, kind, kindPreferenceResolved, readListPosition, rememberBrowsePosition, restoreListPosition, locale, resultKey, scope, studyLevels]);

  useEffect(() => { void load(); }, [load]);
  const loadRef = useRef(load);
  const scopeRef = useRef(scope);
  const kindRef = useRef(kind);
  useEffect(() => {
    loadRef.current = load;
    scopeRef.current = scope;
    kindRef.current = kind;
  }, [kind, load, scope]);
  useFocusEffect(useCallback(() => {
    // Only a real favorite mutation while away invalidates this list. A query
    // edit must not rebuild the full completed snapshot while the page stays focused.
    const focusedScope = scopeRef.current;
    const focusedKind = kindRef.current;
    if (focusedScope === 'favorites' && loadedMutation.current !== null && loadedMutation.current < favoriteState.getSnapshot().mutationRevision) void loadRef.current();
    if (focusedScope === 'completed' && completedBrowseItemsRef.current[focusedKind]) {
      completedSnapshotsRef.current[focusedKind] = undefined;
      completedBrowseItemsRef.current[focusedKind] = undefined;
      void loadRef.current();
    }
  }, []));

  const switchScope = (next: 'selected' | 'all' | 'completed') => {
    if (next === scope) return;
    loadedKey.current = null;
    setBrowseScope(next);
    setInitialLetter(null);
    setAvailableInitials([]);
    setWords([]);
    setTotal(0);
    setPageInfo({ page: 1, totalPages: 1 });
    setError(null);
    setShowSavedList(false);
  };

  const switchKind = (next: VocabularyKind) => {
    if (next === kind) return;
    loadedKey.current = null;
    initialKindResolved.current = true;
    setKindPreferenceResolved(true);
    setKind(next);
    setInitialLetter(null);
    setAvailableInitials([]);
    setWords([]);
    setTotal(0);
    setPageInfo({ page: 1, totalPages: 1 });
    setError(null);
    setShowSavedList(false);
  };

  const toggleFavorite = useCallback(async (item: BrowseItem, refreshOnly: boolean) => {
    const favoriteKey = item.phraseId ?? item.word;
    if (updatingFavorite) return;
    setUpdatingFavorite(favoriteKey);
    setActionMessage(null);
    try {
      let nextFavorite = !item.isFavorite;
      if (item.kind === 'phrase' && item.phraseId) {
        if (refreshOnly || !favoriteState.getSnapshot().phrasesComplete) {
          // An unknown star is not an unfavorited item. Refresh without
          // submitting a mutation on behalf of the user.
          await fetchPhraseFavorites({ forceRefresh: true });
          return;
        }
        await updatePhraseFavorite(item.phraseId, nextFavorite ? 'add' : 'remove');
      } else {
        const catalog = await fetchFavoriteCatalog();
        if (catalog.dictionaryIdentity !== 'headword-v1' || !catalog.dictionaryWords) {
          throw new Error('Favorite catalog does not support headword-v1');
        }
        const isFavorite = catalog.dictionaryWords.some(word => dictionaryFavoriteKey(word.word) === dictionaryFavoriteKey(item.word));
        nextFavorite = !isFavorite;
        await updateQuestWordStudy({ action: nextFavorite ? 'add' : 'remove', source: 'dictionary', dictionaryIdentity: 'headword-v1', word: item.word });
      }
      if (scopeRef.current === 'favorites' && kindRef.current === item.kind && !nextFavorite) void loadRef.current();
    } catch (caught) {
      recordAppLog('warn', ['[vocabulary] favorite', caught]);
      if (scopeRef.current === scope && kindRef.current === item.kind) {
        setActionMessage(locale === 'zh' ? '收藏未更新，请稍后重试。' : 'Could not update favorites. Try again.');
      }
    } finally {
      setUpdatingFavorite(null);
    }
  }, [locale, scope, updatingFavorite]);

  const submitSearch = useCallback(() => {
    const trimmed = query.trim();
    if (lookup && trimmed) {
      setHistory(previous => ({
        ...previous,
        [kind]: [trimmed, ...previous[kind].filter(item => item.toLowerCase() !== trimmed.toLowerCase())].slice(0, 8),
      }));
    }
    setSubmittedQuery(trimmed);
    setDebouncedQuery(trimmed);
    if (trimmed) setInitialLetter(null);
    searchInputRef.current?.blur();
  }, [kind, lookup, query]);

  const resetCompletedProgress = useCallback((item: BrowseItem) => {
    const itemId = item.phraseId ?? item.word.toLocaleLowerCase();
    if (progressUpdating) return;
    setResetTarget(null);
    void (async () => {
      setProgressUpdating(itemId);
      setActionMessage(null);
      try {
        const result = item.kind === 'phrase' && item.phraseId
          ? await cancelCompletedVocabulary({ kind: 'phrase', phraseId: item.phraseId })
          : await cancelCompletedVocabulary({ kind: 'word', word: item.word });
        completedBrowseItemsRef.current[item.kind] = completedBrowseItemsRef.current[item.kind]?.filter((entry) => (entry.phraseId ?? entry.word.toLocaleLowerCase()) !== itemId);
        const snapshot = completedSnapshotsRef.current[item.kind];
        if (snapshot?.kind === 'phrase' && item.kind === 'phrase') {
          completedSnapshotsRef.current.phrase = { ...snapshot, entries: snapshot.entries.filter((entry) => entry.phraseId !== itemId) };
        } else if (snapshot?.kind === 'word' && item.kind === 'word') {
          completedSnapshotsRef.current.word = { ...snapshot, entries: snapshot.entries.filter((entry) => entry.word !== itemId) };
        }
        if (scopeRef.current !== 'completed' || kindRef.current !== item.kind) return;
        setWords((current) => current.filter((entry) => (entry.phraseId ?? entry.word.toLocaleLowerCase()) !== itemId));
        const nextTotal = Math.max(0, total - 1);
        const nextTotalPages = Math.max(1, Math.ceil(nextTotal / PAGE_SIZE));
        setTotal(nextTotal);
        setPageInfo((current) => ({ page: Math.min(current.page, nextTotalPages), totalPages: nextTotalPages }));
        if (words.length === 1 && pageInfo.page > nextTotalPages && pageInfo.page > 1) void load(nextTotalPages);
        if (result.cacheWarning) {
          recordAppLog('warn', ['[vocabulary] reset refresh', result.cacheWarning]);
          await loadRef.current(1, true);
        }
      } catch (caught) {
        recordAppLog('warn', ['[vocabulary] reset', caught]);
        if (scopeRef.current === 'completed' && kindRef.current === item.kind) setActionMessage(locale === 'zh' ? '未能确认学习状态，请刷新后重试。' : 'Could not confirm this change. Refresh and try again.');
      } finally {
        setProgressUpdating(null);
      }
    })();
  }, [load, locale, pageInfo.page, progressUpdating, total, words.length]);

  const selectedWordLevels = wordLevelsFromStudyLevels(studyLevels);
  const selectedPhraseLevels = studyLevels.filter((level): level is PhraseStudyLevel => PHRASE_LEVELS.includes(level as PhraseStudyLevel));
  const selectedLevelNames = kind === 'word'
    ? selectedWordLevels.map((level) => WORD_LEVEL_LABELS[level][locale])
    : selectedPhraseLevels.map((level) => STUDY_LEVEL_LABELS[level][locale]);
  const allWordsLabel = filterActive
    ? (locale === 'zh' ? '原神例句' : 'Genshin')
    : (locale === 'zh' ? '全部单词' : 'All words');
  const scopeSubtitle = filterActive
    ? (locale === 'zh' ? `有原神例句 · ${total} 个词` : `Genshin examples · ${total} words`)
    : showExampleFilter && debouncedQuery
    ? (locale === 'zh' ? `搜索结果 · ${total} 个词` : `Search results · ${total} words`)
    : scope === 'favorites'
    ? (kind === 'word'
      ? (locale === 'zh' ? `${total} 个单词 · 刷新学习内容后优先加入` : `${total} words · Prioritized when study content is refreshed`)
      : (locale === 'zh' ? `${total} 个已收藏词组` : `${total} favorite phrases`))
    : scope === 'completed'
      ? (locale === 'zh' ? `${total} 个已掌握的${kind === 'word' ? '单词' : '词组'}` : `${total} mastered ${kind === 'word' ? 'words' : 'phrases'}`)
    : `${scope === 'selected' ? (selectedLevelNames.join('、') || (locale === 'zh' ? `当前未选${kind === 'word' ? '单词' : '词组'}级别` : 'No matching level selected')) : (locale === 'zh' ? `全部${kind === 'word' ? '单词' : '词组'}` : `All ${kind === 'word' ? 'words' : 'phrases'}`)} · ${total} ${locale === 'zh' ? (kind === 'word' ? '个词' : '个词组') : (kind === 'word' ? 'words' : 'phrases')}`;
  const subtitle = initialLetter
    ? `${initialLetter}${locale === 'zh' ? ' 开头 · ' : ' · '}${scopeSubtitle}`
    : scopeSubtitle;
  const showInitialRail = (!lookup || !query.trim()) && (initialLetter !== null || availableInitials.length > 0) && !error;
  const shortQueryNeedsSubmit = !lookup && Boolean(query.trim() && !isSearchQueryLongEnough(query) && submittedQuery !== query.trim());
  const savedList = scope === 'completed' && showSavedList;
  const checkPhraseFavorites = kind === 'phrase' && !favoriteSnapshot.phrasesComplete;
  const emptyCompleted = initialLetter || debouncedQuery
    ? (locale === 'zh' ? '没有匹配的结果' : 'No matches')
    : locale === 'zh' ? '暂无可显示的已掌握内容' : 'No mastered items to display';

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: lookup ? 0 : insets.bottom }]}>
      {resetTarget && <MasteryDialog reset word={resetTarget.word} en={locale === 'en'}
        onCancel={() => setResetTarget(null)} onConfirm={() => resetCompletedProgress(resetTarget)} />}
      <View style={[styles.header, searchKeyboard.open && { display: 'none' }]}>
        {!lookup && <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Go back'} onPress={goBack} style={styles.backButton}><Text style={styles.backText}>‹</Text></TouchableOpacity>}
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{lookup ? (locale === 'zh' ? '查词' : 'Lookup') : locale === 'zh' ? (isFavoritesPage ? '收藏词库' : '浏览词库') : (isFavoritesPage ? 'Favorite vocabulary' : 'Vocabulary')}</Text>
          {actionMessage ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{actionMessage}</Text>
            : savedList && !loading && !error ? <TouchableOpacity accessibilityRole="button" onPress={() => void load(1, true, true)}>
                <Text style={styles.subtitle}>{locale === 'zh' ? '上次同步的记录 · 刷新' : 'Last synced list · Refresh'}</Text>
              </TouchableOpacity>
            : <Text style={styles.subtitle}>{loading || error ? null : subtitle}</Text>}
        </View>
        <View style={styles.kindSwitch}>
          {(['word', 'phrase'] as const).map((value) => <TouchableOpacity
            key={value}
            accessibilityRole="button"
            accessibilityState={{ selected: kind === value }}
            onPress={() => switchKind(value)}
            style={[styles.kindOption, kind === value && styles.kindOptionActive]}
          ><Text style={[styles.kindOptionText, kind === value && styles.kindOptionTextActive]}>{locale === 'zh' ? (value === 'word' ? '单词' : '词组') : (value === 'word' ? 'Words' : 'Phrases')}</Text></TouchableOpacity>)}
        </View>
      </View>
      {!lookup && !isFavoritesPage && !searchKeyboard.open && <View style={styles.tabs}>
        <TouchableOpacity onPress={() => switchScope('selected')} style={[styles.tab, scope === 'selected' && styles.tabActive]}>
          <Text style={[styles.tabText, scope === 'selected' && styles.tabTextActive]}>{locale === 'zh' ? `所选${kind === 'word' ? '单词' : '词组'}` : 'Selected'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => switchScope('all')} style={[styles.tab, scope === 'all' && styles.tabActive]}>
          <Text style={[styles.tabText, scope === 'all' && styles.tabTextActive]}>{kind === 'word' ? allWordsLabel : (locale === 'zh' ? '全部词组' : 'All phrases')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => switchScope('completed')} style={[styles.tab, scope === 'completed' && styles.tabActive]}>
          <Text style={[styles.tabText, scope === 'completed' && styles.tabTextActive]}>{locale === 'zh' ? '已掌握' : 'Mastered'}</Text>
        </TouchableOpacity>
      </View>}
      <View style={styles.searchRow}>
        <View style={[styles.searchBox, searchFocused && { borderColor: colors.primary }]}>
          <TextInput
            ref={searchInputRef}
            onFocus={() => { setSearchFocused(true); searchKeyboard.onFocus(); }}
            onBlur={() => { setSearchFocused(false); searchKeyboard.onBlur(); }}
            value={query}
            onChangeText={value => {
              setQuery(value);
              setSubmittedQuery('');
              if (value.trim()) setInitialLetter(null);
              if (!lookup && value.trim() && !isSearchQueryLongEnough(value)) setDebouncedQuery('');
            }}
            returnKeyType="search"
            onSubmitEditing={submitSearch}
            placeholder={locale === 'zh'
              ? (kind === 'word' ? '搜索英文单词或中文释义' : '搜索英文词组或中文释义')
              : (kind === 'word' ? 'Search words or Chinese meanings' : 'Search phrases or Chinese meanings')}
            placeholderTextColor={colors.mutedForeground}
            style={[styles.searchInput, browserInputStyle]}
          />
          {!!query && <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '清空输入' : 'Clear input'}
            style={styles.clearInput} onPress={() => {
              setQuery('');
              setSubmittedQuery('');
              setDebouncedQuery('');
              searchInputRef.current?.focus();
            }}><Text style={styles.clearText}>×</Text></TouchableOpacity>}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={locale === 'zh' ? '搜索词库' : 'Search vocabulary'}
            onPress={submitSearch}
            style={styles.searchButton}
          ><Text style={styles.searchButtonText}>{locale === 'zh' ? '搜索' : 'Search'}</Text></TouchableOpacity>
        </View>
        {showExampleFilter && <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={locale === 'zh' ? '只看有原神例句的单词' : 'Only words with Genshin examples'}
          accessibilityState={{ selected: filterActive, disabled: searching }}
          disabled={searching}
          onPress={() => setExamplesOnly(value => !value)}
          style={[styles.exampleFilter, filterActive && styles.exampleFilterActive, searching && { opacity: 0.45 }]}
        >
          <Feather name="filter" size={20} color={filterActive ? colors.primaryForeground : colors.mutedForeground} />
        </TouchableOpacity>}
      </View>
      {showExampleFilter && examplesOnly && searching && <Text style={styles.searchHint}>
        {locale === 'zh' ? '搜索时不限例句，清空后恢复筛选。' : 'Search ignores the example filter. Clear to restore it.'}
      </Text>}
      {lookup && !query.trim() && recent.length > 0 && <View style={styles.recent}>
        <Text style={styles.subtitle}>{locale === 'zh' ? '最近查询' : 'Recent'}</Text>
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
          {recent.map(term => <TouchableOpacity key={term} accessibilityRole="button" style={styles.recentTerm}
            onPress={() => {
              setInitialLetter(null);
              setQuery(term);
              setSubmittedQuery(term);
              setDebouncedQuery(term);
              searchInputRef.current?.blur();
            }}><Text numberOfLines={1} style={styles.tabText}>{term}</Text></TouchableOpacity>)}
        </ScrollView>
        <TouchableOpacity accessibilityRole="button" onPress={() => setHistory(previous => ({ ...previous, [kind]: [] }))} style={styles.clearInput}>
          <Text style={styles.tabText}>{locale === 'zh' ? '清除' : 'Clear'}</Text>
        </TouchableOpacity>
      </View>}
      {shortQueryNeedsSubmit && <Text style={styles.searchHint}>{locale === 'zh' ? '短词输入完成后，点“搜索”或键盘搜索键。' : 'For short words, press Search or the keyboard search key.'}</Text>}

      <View style={styles.listRegion}>
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : (
        <FlatList
          key={listPosition.listKey}
          ref={listPosition.listRef}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          keyboardShouldPersistTaps="handled"
          data={listPosition.items}
          keyExtractor={vocabularyItemPositionKey}
          ItemSeparatorComponent={VocabularyItemSeparator}
          CellRendererComponent={listPosition.CellRendererComponent}
          maintainVisibleContentPosition={localListMaintainPosition}
          onLayout={listPosition.onLayout}
          onContentSizeChange={listPosition.onContentSizeChange}
          onViewableItemsChanged={listPosition.onViewableItemsChanged}
          viewabilityConfig={localListViewabilityConfig}
          onScroll={listPosition.onScroll}
          onScrollBeginDrag={listPosition.onScrollBeginDrag}
          onTouchStart={listPosition.onTouchStart}
          onTouchEnd={listPosition.onTouchEnd}
          onScrollEndDrag={listPosition.onScrollStop}
          onMomentumScrollBegin={listPosition.onMomentumScrollBegin}
          onMomentumScrollEnd={listPosition.onScrollStop}
          scrollEventThrottle={32}
          contentContainerStyle={[styles.list, showInitialRail && styles.listWithInitialRail]}
          refreshControl={<RefreshControl enabled={!listPosition.hasEarlierItems} refreshing={refreshing} onRefresh={() => {
            if (!listPosition.hasEarlierItems) void load(1, true, true);
          }} tintColor={colors.primary} />}
          onEndReached={() => {
            if (!loadingMore && !refreshing && !failedPage && pageInfo.page < pageInfo.totalPages) void load(pageInfo.page + 1);
          }}
          onEndReachedThreshold={0.35}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.wordRow}>
                <View style={styles.wordTitle}>
                  <Text style={styles.word}>{item.word}</Text>
                  <View style={styles.wordMeta}>
                  {item.level ? <View style={styles.levelBadge}><Text style={styles.levelBadgeText}>{STUDY_LEVEL_LABELS[item.level][locale]}</Text></View> : null}
                  {favoritesAccess && (item.kind === 'phrase' || isStandardVocabularyWord(item.word)) && <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={checkPhraseFavorites ? (locale === 'zh' ? '刷新收藏状态' : 'Refresh favorites')
                      : locale === 'zh' ? `${item.isFavorite ? '取消收藏' : '收藏'} ${item.word}` : `${item.isFavorite ? 'Remove' : 'Add'} ${item.word} ${item.isFavorite ? 'from' : 'to'} favorites`}
                    accessibilityState={{ selected: checkPhraseFavorites ? undefined : item.isFavorite, disabled: updatingFavorite !== null }}
                    disabled={updatingFavorite !== null}
                    onPress={() => void toggleFavorite(item, checkPhraseFavorites)}
                    style={styles.favoriteButton}
                  >
                    {checkPhraseFavorites && updatingFavorite !== item.phraseId
                      ? <Feather name="refresh-cw" size={16} color={colors.primary} />
                      : <FavoriteIcon selected={item.isFavorite} loading={updatingFavorite === (item.phraseId ?? item.word)} />}
                  </TouchableOpacity>}
                  </View>
                </View>
                <View style={styles.wordActions}>
                  {item.kind === 'word' && hasWordRecording(item.word) && !audio.missing.has(item.word) ? <DialoguePlaybackButton
                    source="speech"
                    isPlaying={audio.playing === `word:${item.word}`}
                    accessibilityLabel={audio.playing === `word:${item.word}` ? `停止 ${item.word} 发音` : `播放 ${item.word} 发音`}
                    loading={audio.loading === `word:${item.word}`}
                    onPress={() => void audio.toggle({ id: `word:${item.word}`, word: item.word })}
                  /> : null}
                  {scope === 'favorites' && item.learningStatus ? <View style={[styles.status, styles[`status_${item.learningStatus}`]]}>
                    <Text style={styles.statusText}>{STATUS_LABELS[item.learningStatus][locale]}</Text>
                  </View> : null}
                  {scope === 'completed' ? <View style={[styles.status, styles.status_mastered]}>
                    <Text style={styles.statusText}>{locale === 'zh' ? '已掌握' : 'Mastered'}</Text>
                  </View> : null}
                </View>
              </View>
              {item.kind === 'phrase' ? <>
                <Text style={styles.definition}>{item.definition || (locale === 'zh' ? '释义暂缺' : 'Definition unavailable')}</Text>
                {item.phraseStudyItem ? <PhraseExampleBlock
                  item={item.phraseStudyItem}
                  locale={locale}
                  styles={styles}
                  audio={audio}
                /> : null}
              </> : (() => {
                const localKnowledge = lookupWordKnowledge(item.word);
                const definitions = lookupStudyDefinitions(item.word);
                const expanded = expandedWord === item.word;
                const en = locale === 'en';
                const label = expanded ? (en ? 'Collapse card' : '收起卡片') : (en ? 'View full card' : '查看完整卡片');
                return <>
                  <WordKnowledge
                    phonetic={localKnowledge.phonetic}
                    partOfSpeech={localKnowledge.partOfSpeech}
                    definition={definitions?.brief ?? (item.definition || localKnowledge.definition)}
                    frequency={localKnowledge.frequency}
                    showMissingFrequency
                  />
                  {expanded && <WordDetails key={item.word} word={item.word} audio={audio} en={en} styles={styles}
                    detailed={definitions?.detailed && definitions.detailed !== definitions.brief ? definitions.detailed : null} />}
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${label} ${item.word}`}
                    accessibilityState={{ expanded }} style={styles.detailToggle} onPress={() => {
                      audio.stop();
                      setSelection({ key: resultKey, word: expanded ? null : item.word });
                    }}>
                    <Text style={styles.detailLabel}>{label}</Text>
                    <Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primary} />
                  </TouchableOpacity>
                </>;
              })()}
              {(scope === 'favorites' && item.questTitle) || item.reviewCount > 0 || scope === 'completed' ? <Text style={styles.meta} numberOfLines={1}>
                {scope === 'completed' && item.lastReview ? (locale === 'zh'
                  ? `掌握于 ${new Date(item.lastReview).toLocaleDateString('zh-CN')}`
                  : `Mastered ${new Date(item.lastReview).toLocaleDateString('en-US')}`) : ''}
                {scope === 'favorites' && item.questTitle ? (locale === 'zh' ? `来自 ${item.questTitle}` : `From ${item.questTitle}`) : ''}
                {item.reviewCount > 0 ? `${(scope === 'favorites' && item.questTitle) || (scope === 'completed' && item.lastReview) ? ' · ' : ''}${locale === 'zh' ? `已学习 ${item.reviewCount} 次` : `${item.reviewCount} reviews`}` : ''}
              </Text> : null}
              {scope === 'completed' ? <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={locale === 'zh' ? `取消 ${item.word} 的已掌握状态并按新${item.kind === 'word' ? '词' : '词组'}学习` : `Reset ${item.word} as new`}
                accessibilityState={{ disabled: progressUpdating !== null }}
                disabled={progressUpdating !== null}
                onPress={() => setResetTarget(item)}
                style={styles.resetButton}
              >
                {progressUpdating === (item.phraseId ?? item.word.toLocaleLowerCase())
                  ? <ActivityIndicator size="small" color={colors.primary} />
                  : <Text style={styles.resetButtonText}>{locale === 'zh' ? '重新学习' : 'Reset and relearn'}</Text>}
              </TouchableOpacity> : null}
            </View>
          )}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.footer} color={colors.primary} />
            : failedPage ? <TouchableOpacity accessibilityRole="button" onPress={() => void load(failedPage)}>
              <Text style={styles.empty}>{locale === 'zh' ? '重新加载更多' : 'Retry loading more'}</Text>
            </TouchableOpacity> : null}
          ListEmptyComponent={error ? <View>
            <Text accessibilityRole="alert" style={styles.empty}>{error}</Text>
            {(!isFavoritesPage || favoritesAccess) && <TouchableOpacity accessibilityRole="button" onPress={() => void load(1, true, true)}>
              <Text style={styles.empty}>{locale === 'zh' ? '重新加载' : 'Retry'}</Text>
            </TouchableOpacity>}
          </View> : <Text style={styles.empty}>{filterActive && !(scope === 'selected' && !selectedWordLevels.length)
            ? (locale === 'zh' ? '当前范围没有带原神例句的单词，可关闭例句筛选。' : 'No words with Genshin examples here. Try turning off the example filter.')
            : scope === 'completed'
            ? emptyCompleted
            : scope === 'favorites'
            ? (initialLetter || debouncedQuery
              ? (locale === 'zh' ? '没有匹配的收藏' : 'No matching favorites')
              : (locale === 'zh' ? `还没有收藏${kind === 'word' ? '单词' : '词组'}` : `No favorite ${kind === 'word' ? 'words' : 'phrases'} yet`))
            : scope === 'selected' && (kind === 'phrase' ? selectedPhraseLevels.length === 0 : selectedWordLevels.length === 0)
              ? (locale === 'zh' ? `当前学习范围未选择${kind === 'word' ? '单词' : '词组'}级别，可切换“全部${kind === 'word' ? '单词' : '词组'}”浏览。` : `No ${kind === 'word' ? 'word' : 'phrase'} levels are selected. Switch to all ${kind === 'word' ? 'words' : 'phrases'} to browse the bundled catalog.`)
              : kind === 'phrase'
                ? (locale === 'zh' ? '没有找到匹配的词组' : 'No matching phrases')
                : scope === 'all'
                  ? (locale === 'zh' ? '没有找到匹配的单词' : 'No matching words')
                  : (locale === 'zh' ? '所选级别暂无可显示的单词' : 'No words in the selected levels')}</Text>}
        />
      )}
      {showInitialRail ? <ScrollView
        style={styles.initialRail}
        contentContainerStyle={styles.initialRailContent}
        showsVerticalScrollIndicator={false}
        accessibilityLabel={locale === 'zh' ? '首字母导航' : 'Alphabetical navigation'}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={locale === 'zh' ? '显示全部词条' : 'Show all entries'}
          accessibilityState={{ selected: initialLetter === null }}
          onPress={() => setInitialLetter(null)}
          style={[styles.initialOption, styles.initialOptionAll, initialLetter === null && styles.initialOptionActive]}
        ><Text style={[styles.initialOptionText, styles.initialOptionAllText, initialLetter === null && styles.initialOptionTextActive]}>{locale === 'zh' ? '全' : 'All'}</Text></TouchableOpacity>
        {[...ALPHABET, ...(initialLetter === '#' || availableInitials.includes('#') ? ['#'] : [])].map((letter) => {
          const selected = initialLetter === letter;
          // A selected initial must remain clearable even when the intersection is empty.
          const available = selected || availableInitials.includes(letter);
          return <TouchableOpacity
            key={letter}
            accessibilityRole="button"
            accessibilityLabel={locale === 'zh' ? (selected ? '清除首字母定位' : `定位到${letter}开头的${kind === 'word' ? '单词' : '词组'}`) : (selected ? 'Clear initial selection' : `Jump to ${kind === 'word' ? 'words' : 'phrases'} beginning with ${letter}`)}
            accessibilityState={{ selected, disabled: !available }}
            disabled={!available}
            onPress={() => setInitialLetter((current) => current === letter ? null : letter)}
            style={[styles.initialOption, selected && styles.initialOptionActive, !available && styles.initialOptionDisabled]}
          ><Text style={[styles.initialOptionText, selected && styles.initialOptionTextActive, !available && styles.initialOptionTextDisabled]}>{letter}</Text></TouchableOpacity>;
        })}
      </ScrollView> : null}
      </View>
      {lookup && !searchKeyboard.open && <AppBottomNav active="lookup" />}
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.md, gap: spacing.sm },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.surface },
  backText: { marginTop: -3, color: colors.foreground, fontSize: 34, lineHeight: 38 },
  headerCopy: { flex: 1, marginLeft: spacing.sm },
  title: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  subtitle: { marginTop: 2, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  kindSwitch: { flexDirection: 'row', padding: 3, gap: 2, borderRadius: borderRadius.full, backgroundColor: colors.muted },
  kindOption: { paddingHorizontal: spacing.sm, paddingVertical: 7, borderRadius: borderRadius.full },
  kindOptionActive: { backgroundColor: colors.surface, ...shadows.sm },
  kindOptionText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  kindOptionTextActive: { color: colors.foreground },
  tabs: { flexDirection: 'row', marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: 4, gap: 4, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: borderRadius.md },
  tabActive: { backgroundColor: colors.surface, ...shadows.sm },
  tabText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  tabTextActive: { color: colors.foreground },
  recent: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.md, marginBottom: spacing.sm },
  recentTerm: { maxWidth: 160, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginRight: spacing.xs, borderRadius: borderRadius.full, backgroundColor: colors.surface },
  clearInput: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  clearText: { color: colors.mutedForeground, fontSize: 22 },
  searchRow: { flexDirection: 'row', marginHorizontal: spacing.md, marginBottom: spacing.sm, gap: spacing.sm },
  exampleFilter: { height: 48, width: 48, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  exampleFilterActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  searchBox: { flex: 1, minWidth: 0, height: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchInput: { flex: 1, minWidth: 0, height: '100%', color: colors.foreground, fontSize: typography.sizes.sm },
  searchButton: { minWidth: 52, height: 34, paddingHorizontal: spacing.sm, marginLeft: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  searchButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  searchHint: { marginHorizontal: spacing.lg, marginTop: -spacing.xs, marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  listRegion: { flex: 1, position: 'relative' },
  listWithInitialRail: { paddingRight: spacing.xl },
  initialRail: { position: 'absolute', top: 0, bottom: 0, right: 0, width: 24, borderRadius: borderRadius.full, backgroundColor: colors.background, opacity: 0.96, ...shadows.sm },
  initialRailContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
  initialOption: { width: 22, height: 15, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.sm },
  initialOptionAll: { height: 19, marginBottom: 2, backgroundColor: colors.muted },
  initialOptionAllText: { fontSize: 9 },
  initialOptionActive: { backgroundColor: colors.primarySoft },
  initialOptionDisabled: { backgroundColor: 'transparent' },
  initialOptionText: { color: colors.foreground, fontSize: 10, fontWeight: typography.weights.semibold },
  initialOptionTextActive: { color: colors.primary },
  initialOptionTextDisabled: { color: colors.border },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing['2xl'] },
  card: { padding: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  wordRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  wordTitle: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  wordMeta: { maxWidth: '100%', flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  wordActions: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  word: { flexShrink: 1, maxWidth: '100%', color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  levelBadge: { maxWidth: '100%', flexShrink: 0, paddingHorizontal: spacing.xs, paddingVertical: 3, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  levelBadgeText: { color: colors.primary, fontSize: 10, fontWeight: typography.weights.semibold },
  favoriteButton: { flexShrink: 0, width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  detailToggle: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingTop: spacing.xs },
  detailLabel: { color: colors.primary, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  highlight: { color: colors.primaryDark, fontWeight: typography.weights.bold },
  exampleBlock: { marginTop: spacing.md, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  exampleEnglishRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  exampleEnglish: { flex: 1, color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 21 },
  exampleChinese: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  status: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: borderRadius.full },
  status_new: { backgroundColor: colors.primarySoft },
  status_learning: { backgroundColor: colors.warningLight },
  status_review: { backgroundColor: colors.successLight },
  status_mastered: { backgroundColor: colors.successLight },
  statusText: { color: colors.foreground, fontSize: 11, fontWeight: typography.weights.semibold },
  definition: { marginTop: spacing.sm, color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 20 },
  meta: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  resetButton: { alignSelf: 'flex-start', minHeight: 38, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  resetButtonText: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  footer: { paddingVertical: spacing.md },
  empty: { padding: spacing.xl, textAlign: 'center', color: colors.mutedForeground, fontSize: typography.sizes.sm },
});
