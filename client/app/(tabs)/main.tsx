import { readVoicePlaybackRate, VoicePlaybackRateError } from '../../lib/voice-playback-rate';
import { MasteryDialog } from '../../components/MasteryDialog';
import { hasSeenMasteryPrompt, rememberMasteryPrompt } from '../../lib/mastery-prompt';
import { useMasteryUndo } from '../../hooks/useMasteryUndo';
import { KeyboardViewport, FormScrollView, FormInput } from '../../components/KeyboardViewport';
import { desktopShortcut, useWebDesktopPreferences } from '../../lib/web-desktop';
import { useIsFocused } from '@react-navigation/native';
import { ensureShortPlaybackAudioMode } from '../../lib/playback-audio-mode';
import { withLocalStudyProgress } from '../../lib/study-cache';
import { clearStudyWidgetCard, getLastStudyWidgetRatingEventId, getPendingStudyWidgetRatingEventId, getPendingStudyWidgetRatingRecoveryInfo, publishStudyWidgetCard } from '../../lib/study-widget-native';
import { flushStudyActivityQueue } from '../../lib/study-activity-queue';
import { useThemeStyles, useAppTheme } from '../../components/AppThemeProvider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Modal,
  AppState,
  Platform,
  Pressable,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Speech from '../../lib/short-speech';
import Ionicons from '@expo/vector-icons/Ionicons';
import { DialoguePlaybackButton } from '../../components/DialoguePlaybackButton';
import { StudyMnemonic } from '../../components/StudyMnemonic';
import { stripQuestRuby } from '../../lib/quest-text-format';
import {
  ApiResponseError,
  fetchStudyBootstrap,
  fetchOfflineStudyBootstrap,
  fetchTodayStudy,
  getCharacterVoiceAudioUrl,
  saveMemoryNote,
  getStoredUser,
  restoreAuthentication,
  updateQuestWordStudy,
  updatePhraseFavorite,
  fetchPhraseFavorites,
  updateCompletedVocabularyCacheAfterReview,
} from '../../lib/api';
import {
  hasStudyCacheAccount,
  isStudyCacheAccount,
  readDecksCache,
  readStudyQueueCache,
  readTodayStudyCache,
  writeDecksCache,
  writeStudyQueueCache,
  writeTodayStudyCache,
} from '../../lib/study-cache';
import { calculateCardProgress, createStudyReviewPayload, loadProgress } from '../../lib/progress';
import { useAppPreferences } from '../../lib/app-preferences';
import { getTranslation, type Locale } from '../../lib/i18n';
import { getCachedRemoteAudioUri, getCachedVocabularyExampleAudioUri, getLocalAudioUri, isMissingRecording, prefetchAudio } from '../../lib/audio-cache';
import { publicClientConfig } from '../../lib/public-client-config';
import { deviceSpeechEnabled, hasWordRecording, useExampleRecording } from '../../lib/recording-availability';
import { getCachedQuestAudioUri } from '../../lib/quest-audio-cache';
import { enqueueStudyReview, enqueueUndoableMastery, flushStudySyncQueue, readOfflineStudyCacheVersion, readOfflineStudySnapshot, writeOfflineStudySnapshot } from '../../lib/study-sync-queue';
import { flushFavoriteMutations } from '../../lib/api';
import { studyDateKey, studyDayEnd, STUDY_DAY_BOUNDARY } from '../../../shared/study-day';
import { PERF_DEBUG_ENABLED, recordAppLog } from '../../lib/app-logger';
import { startStudyPreparation, type StudyPreparationTiming } from '../../lib/study-preparation-timing';
import { STUDY_DEFINITIONS_REVISION, STUDY_MNEMONICS_REVISION, STUDY_VOCABULARY_REVISION } from '../../lib/study-vocabulary-revision.generated';
import { STUDY_CHARACTER_VOICE_REVISION } from '../../lib/study-character-voice-revision';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../../lib/audio-focus';
import { startAutoplaySleepTimer } from '../../lib/autoplay-sleep-timer';
import type { CardProgress, DeckSummary, Difficulty, SelectedExample, StudyExampleMetadata, TodayStudyResponse } from '../../types/anki';
import type { PhraseStudyProgress } from '../../../shared/phrase-study';
import { spacing, borderRadius, layoutSpacing, shadows, surfaceRadius, typography, type ThemePalette } from '../../theme';
import { AppBottomNav } from '../../components/AppBottomNav';
import { useTabletLayout } from '../../hooks/useTabletLayout';
import { SentenceWordPanel, type SentenceContext } from '../../components/SentenceWordPanel';
import { WebContentDataGate } from '../../components/WebContentDataGate';
import { FavoriteIcon } from '../../components/FavoriteIcon';
import { normalizeSentenceWord } from '../../lib/sentence-tools';
import { formatWordFrequencyLabel, lookupAdditionalQuestExamples, lookupBaseVocabularyExample, lookupGenshinExampleOverride, lookupWordFrequency } from '../../lib/word-knowledge';
import { isExcludedGenshinQuestId } from '../../../shared/excluded-genshin-quest-ids';
import { findBundledStudyCharacterVoiceExample, lookupLocalCharacterVoiceName } from '../../lib/character-voice-store';
import { useFavorites } from '../../hooks/useFavorites';
import { useTabBack } from '../../hooks/useTabBack';
import { favoriteState, hydrateFavorites, persistFavorites, readPendingStudyFavoriteOverrides } from '../../lib/favorite-sync';
import { studySnapshotFavoriteFlags, updateQueueFavorites, updateStudyFavorite } from '../../lib/favorite-state';
import { subscribeStudyPreferencesCache } from '../../lib/study-preferences-cache';
import {
  answerStudyQueueCard,
  createStudyQueue,
  filterNewStudyCards,
  findNextStudyQueueIndex,
  getStudyQueueCounts,
  mergeStudyQueue,
  recordStudyHistory,
  type StudyQueueCard as StudyQueueItem,
  type StudyQueueSnapshot,
  type StudySessionHistoryCard,
} from '../../../shared/study-session';
import {
  createStudyNavigation,
  currentStudyVisit,
  nextStudyVisit,
  pendingVisitedCardIds,
  previousStudyVisit,
  rateStudyVisit,
  type StudyNavigationState,
} from '../../../shared/study-navigation';
import { MEMORY_METHODS_ENABLED } from '../../../shared/features';
import { createStudyReviewEventId } from '../../../shared/study-review';
import { PHRASE_LEVELS, STUDY_LEVEL_LABELS, normalizeStudyLevels } from '../../../shared/preferences';
import { getAnswerMode, getDifficultyMode, getExampleAudioAutoplay, getFilterNonGenshinExamples, getNewWordOrder, type AnswerMode, type DifficultyMode } from '../../lib/study-preferences';
import { createQuestOpenRequestId } from '../../lib/navigation';
import { filterLocalStudyQueue, isLocalStudyCardEligible, prepareLocalStudyCard, prepareLocalStudyVocabulary, summarizeLocalStudyExclusions } from '../../lib/study-word-content';
import { normalizePhonetic } from '../../../shared/phonetics.js';
import { splitStudyExampleHighlight } from '../../lib/study-example-highlight';
import { StudyDefinition } from '../../components/StudyDefinition';
import { afterStudyWordAudio, createStudyWordAudio, type WordAudioResult } from '../../lib/study-word-audio';
import { buildOfflineTodayStudy, withLocalStudyIdentities, type OfflineStudyBuildOptions } from '../../lib/offline-study';

type StudyQueueCard = TodayStudyResponse['cards'][number];

function isUnstartedWord(item: StudyQueueItem<StudyQueueCard>) {
  return item.phase === 'new' && item.card.study.kind !== 'phrase' && (item.sessionAttempts ?? 0) === 0;
}
type QueueSummaryKey = 'new' | 'learning' | 'review';
const LOCAL_EXAMPLE_REVISION = 'bundled-quest-example-v5-voiced-quest-first';

function isOfflineTransportFailure(error: unknown) {
  return error instanceof Error && /暂时无法连接服务器|连接服务器超时|network request failed|failed to fetch/iu.test(error.message);
}

type PreviewQueueVersion = { previewScope?: string; resetPreviewQueue?: boolean };
type PreparedStudy = { response: TodayStudyResponse; decks: DeckSummary[] | null; replaceUnstartedWords?: boolean } & PreviewQueueVersion;

async function refreshOfflineSnapshot(deckId?: string) {
  const user = await getStoredUser();
  if (!user?.id) throw new Error('请登录后准备离线学习资料。');
  await hydrateFavorites();
  const cached = deckId ? await readOfflineStudyCacheVersion(user.id, deckId) : null;
  const favoriteRevision = favoriteState.getSnapshot().revision;
  const startedAt = Date.now();
  const bootstrap = await fetchOfflineStudyBootstrap(deckId, cached);
  const resetPreviewQueue = await writeOfflineStudySnapshot(bootstrap, cached, startedAt);
  return { bootstrap, favoriteRevision, resetPreviewQueue };
}

async function buildSavedOfflineStudy(
  deckId: string | undefined, options: OfflineStudyBuildOptions = {}, favoriteRevision?: number,
): Promise<PreparedStudy> {
  const user = await getStoredUser();
  if (!user?.id) throw new Error('离线学习需要已登录账号，请联网登录后准备学习资料。');
  const selectedDeckId = deckId || await AsyncStorage.getItem(SELECTED_DECK_KEY);
  if (!selectedDeckId) throw new Error('本机没有已准备的词库选择；请联网打开一次学习页后再离线使用。');
  const dateKey = options.dateKey ?? studyDateKey(new Date());
  const { bootstrap, favoriteOverrides } = await readPreparedOfflineStudy(user.id, selectedDeckId, dateKey, favoriteRevision);
  if (!bootstrap) throw new Error('本机还没有这套词库的离线学习资料；请联网打开一次学习页后再离线使用。');
  const { response } = buildOfflineTodayStudy(bootstrap, {
    ...options,
    dateKey,
    favoriteOverrides,
  });
  return { response, decks: bootstrap.decks, previewScope: bootstrap.progressScope };
}

async function readPreparedOfflineStudy(userId: string, deckId: string, dateKey: string, startedAtRevision?: number) {
  await hydrateFavorites();
  const favoriteRevision = startedAtRevision ?? favoriteState.getSnapshot().revision;
  const pending = await readPendingStudyFavoriteOverrides();
  const saved = await readOfflineStudySnapshot(userId, deckId, dateKey);
  const favoriteOverrides = { ...pending, ...favoriteState.wordOverridesSince(favoriteRevision) };
  const bootstrap = saved && withLocalStudyIdentities(saved, favoriteOverrides);
  if (bootstrap) {
    favoriteState.receive(studySnapshotFavoriteFlags(bootstrap.identities, bootstrap.favoriteCardIds, favoriteOverrides), favoriteRevision);
    void persistFavorites().catch(error => recordAppLog('warn', ['[offline-study] 保存收藏状态失败', error]));
  }
  return { bootstrap, favoriteOverrides };
}

async function prepareStudyResponse(deckId?: string, options: OfflineStudyBuildOptions = {}): Promise<PreparedStudy> {
  const newWordOrder = options.newWordOrder ?? await getNewWordOrder();
  options = { ...options, newWordOrder };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return buildSavedOfflineStudy(deckId, options);
  await flushStudySyncQueue(true);
  try {
    await flushFavoriteMutations(true);
  } catch (error) {
    if (isOfflineTransportFailure(error) || (Platform.OS !== 'web' && error instanceof ApiResponseError && error.status === 401)) {
      return buildSavedOfflineStudy(deckId, options);
    }
    throw error;
  }
  try {
    const { bootstrap, favoriteRevision, resetPreviewQueue } = await refreshOfflineSnapshot(deckId);
    const prepared = await buildSavedOfflineStudy(bootstrap.deck.id, resetPreviewQueue ? { newWordOrder } : options, favoriteRevision);
    return { ...prepared, resetPreviewQueue };
  } catch (error) {
    if (isOfflineTransportFailure(error) || (Platform.OS !== 'web' && error instanceof ApiResponseError && error.status === 401)) {
      return buildSavedOfflineStudy(deckId, options);
    }
    if (error instanceof ApiResponseError && [404, 405].includes(error.status)) {
      if (newWordOrder !== 'original' || options.minimumNewCards) return buildSavedOfflineStudy(deckId, options);
      recordAppLog('warn', ['[offline-study] server does not expose offline bootstrap; using the legacy online selector']);
      const legacy = options.extraNewCards
        ? await fetchTodayStudy(deckId, { extraNewCards: options.extraNewCards })
        : null;
      if (legacy) return { response: legacy, decks: null };
      const legacyBootstrap = await fetchStudyBootstrap(deckId);
      if (!legacyBootstrap.todayStudy) throw new Error('服务器没有返回今日学习内容，请检查词库后重试。');
      return { response: legacyBootstrap.todayStudy, decks: legacyBootstrap.decks };
    }
    throw error;
  }
}

function previewQueueSuffix(scope?: string) {
  return scope ? `:preview-scope:${scope}` : '';
}

function studyQueuePreparationRevision(filterExamples: boolean, previewScope?: string, newWordOrder: TodayStudyResponse['newWordOrder'] = 'original') {
  return [Constants.expoConfig?.version, Constants.nativeBuildVersion, LOCAL_EXAMPLE_REVISION,
    STUDY_VOCABULARY_REVISION, STUDY_DEFINITIONS_REVISION, STUDY_MNEMONICS_REVISION,
    STUDY_CHARACTER_VOICE_REVISION, filterExamples,
    ...(Platform.OS === 'web' && publicClientConfig.localMode ? ['local-study-quest-examples-v1'] : [])].join(':')
    + (newWordOrder === 'original' ? '' : `:new-word-order:${newWordOrder}`) + previewQueueSuffix(previewScope);
}

type CachedStudyQueue = {
  snapshot: StudyQueueSnapshot<StudyQueueCard> | null;
  filterExamples: boolean;
};

type PhraseCatalogModule = typeof import('../../lib/phrase-catalog');
let phraseCatalogModulePromise: Promise<PhraseCatalogModule> | null = null;
const attemptedWidgetRatingRecoveryIds = new Set<string>();

function loadPhraseCatalogModule() {
  phraseCatalogModulePromise ??= import('../../lib/phrase-catalog').then(async (catalogModule) => {
    await catalogModule.initializePhraseStudyCatalog();
    return catalogModule;
  }).catch((error: unknown) => {
    phraseCatalogModulePromise = null;
    throw error;
  });
  return phraseCatalogModulePromise;
}

async function recoverPendingWidgetRatingIfNeeded(): Promise<boolean> {
  const recovery = await getPendingStudyWidgetRatingRecoveryInfo();
  if (!recovery?.eventId) return false;
  if (recovery.inProgress && Date.now() < recovery.attemptedAt + 20_000) return false;
  if (attemptedWidgetRatingRecoveryIds.has(recovery.eventId)) return false;
  attemptedWidgetRatingRecoveryIds.add(recovery.eventId);
  const currentPendingId = await getPendingStudyWidgetRatingEventId();
  if (currentPendingId !== recovery.eventId) return false;
  const { handleStudyWidgetRating } = await import('../../lib/study-widget-task');
  await handleStudyWidgetRating({ eventId: recovery.eventId });
  const remainingPendingId = await getPendingStudyWidgetRatingEventId();
  if (remainingPendingId === recovery.eventId) return false;
  void flushStudySyncQueue(true).catch(error => recordAppLog('warn', ['[study-widget] queued review will retry on a later launch', error]));
  return true;
}

type QuestStudyExample = SelectedExample & {
  exampleEn: string;
  exampleZh: string;
  questTarget: NonNullable<SelectedExample['questTarget']>;
};

function toQuestStudyExample(
  example: NonNullable<ReturnType<typeof lookupGenshinExampleOverride>> | ReturnType<typeof lookupAdditionalQuestExamples>[number],
): QuestStudyExample {
  const dialogId = Number(example.dialogId);
  return {
    sourceCode: 'genshin',
    sourceName: 'Genshin',
    exampleEn: stripQuestRuby(example.exampleEn),
    exampleZh: stripQuestRuby(example.exampleZh),
    contextTitle: example.questTitle,
    isFallback: false,
    canOpenQuest: example.canOpenQuest ?? true,
    questTarget: {
      questId: example.questId,
      version: example.version,
      questTitle: example.questTitle,
      speakerNameZh: example.speakerNameZh,
      section: 'dialogue',
      itemId: example.itemId,
    },
    audioTarget: example.audioAvailableEnUS && Number.isSafeInteger(dialogId) && dialogId > 0
      ? { type: 'quest', dialogId }
      : null,
  };
}

function formatQuestExampleSourceLabel(target: { questTitle: string; speakerNameZh?: string | null; version: string }, en: boolean) {
  const speakerName = target.speakerNameZh?.trim();
  return [
    en ? `Quest: ${target.questTitle}` : `任务：${target.questTitle}`,
    speakerName ? (en ? `Speaker: ${speakerName}` : `角色：${speakerName}`) : null,
    `v${target.version}`,
  ].filter(Boolean).join(' · ');
}

function resolveLocalStudyExample(card: StudyQueueCard): SelectedExample | null {
  const cardFields = card.fields ?? [];
  const word = cleanField(cardFields[0] || card.front || '');
  if (!word) return null;

  const curated = lookupGenshinExampleOverride(word);
  const questMatch = curated && !isExcludedGenshinQuestId(curated.questId)
    ? toQuestStudyExample(curated)
    : null;
  if (questMatch?.audioTarget) return questMatch;
  const otherVoicedQuest = lookupAdditionalQuestExamples(word).find(example =>
    example.audioAvailableEnUS && Number.isSafeInteger(example.dialogId) && Number(example.dialogId) > 0
    && !isExcludedGenshinQuestId(example.questId),
  );
  if (otherVoicedQuest) return toQuestStudyExample(otherVoicedQuest);

  const characterMatch = findBundledStudyCharacterVoiceExample(word);
  if (characterMatch) {
    return {
      sourceCode: 'genshin',
      sourceName: '有声素材',
      exampleEn: stripQuestRuby(characterMatch.en),
      exampleZh: stripQuestRuby(characterMatch.zh),
      contextTitle: lookupLocalCharacterVoiceName(characterMatch.characterId) ?? '角色语音',
      isFallback: false,
      audioTarget: { type: 'character', characterId: characterMatch.characterId, lineId: characterMatch.lineId },
    };
  }
  if (questMatch) return questMatch;
  return null;
}

const SELECTED_DECK_KEY = 'selectedDeckId';
const AUDIO_PREFETCH_COUNT = 4;


function cleanField(value: string | undefined | null): string {
  if (!value) return '';
  return stripQuestRuby(value)
    .replace(/\\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[sound:[^\]]+\]/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\b\d+-[A-Za-z0-9_-]+\.(png|jpe?g|gif|webp)\b/gi, '')
    .replace(/Word\s*List\s*\d+/gi, '')
    .replace(/\.mp3/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeExampleText(value: string): string {
  return cleanField(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
}

function toStudyExampleMetadata(example: SelectedExample | StudyExampleMetadata | null | undefined): StudyExampleMetadata | null {
  if (!example) return null;
  return {
    sourceCode: example.sourceCode,
    sourceName: example.sourceName,
    contextTitle: example.contextTitle,
    isFallback: example.isFallback,
    canOpenQuest: example.canOpenQuest,
    questTarget: example.questTarget,
    audioTarget: example.audioTarget,
  };
}

function hasPreparedStudyExample(card: StudyQueueCard): boolean {
  if (card.study.localExampleRevision !== LOCAL_EXAMPLE_REVISION) return false;
  const example = card.study.selectedExample;
  const exampleEn = cleanField(card.fields[4]);
  if (!example || !exampleEn || (!example.questTarget && !example.audioTarget)) return false;
  const selectedText = 'exampleEn' in example ? cleanField(example.exampleEn) : '';
  return !selectedText || normalizeExampleText(selectedText) === normalizeExampleText(exampleEn);
}

function hasGenshinDialogueExample(card: StudyQueueCard): boolean {
  if (card.study.kind === 'phrase') return true;
  const example = card.study.selectedExample;
  return Boolean(
    cleanField(card.fields[4])
    && example?.sourceCode === 'genshin'
    && Boolean(example.questTarget || example.audioTarget)
    && !isExcludedGenshinQuestId(example.questTarget?.questId),
  );
}

function filterStudyQueueByExample(
  cards: Array<StudyQueueItem<StudyQueueCard>>,
  history: Array<StudySessionHistoryCard<StudyQueueCard>>,
  answeredCount: number,
  enabled: boolean,
) {
  return filterNewStudyCards(cards, history, answeredCount, card => !enabled || hasGenshinDialogueExample(card));
}

function copyStudyExampleFromCard(card: StudyQueueCard, preparedCard: StudyQueueCard): StudyQueueCard {
  const fields = [...card.fields];
  fields[4] = preparedCard.fields[4] ?? '';
  fields[5] = preparedCard.fields[5] ?? '';
  return {
    ...card,
    fields,
    study: {
      ...card.study,
      selectedExample: toStudyExampleMetadata(preparedCard.study.selectedExample),
      localExampleRevision: LOCAL_EXAMPLE_REVISION,
    },
  };
}

function applyStudyExampleToCard(card: StudyQueueCard, candidate: SelectedExample | null): StudyQueueCard {
  const selectedExample = candidate && !isExcludedGenshinQuestId(candidate.questTarget?.questId)
    ? candidate
    : null;
  const fields = [...card.fields];
  const word = cleanField(fields[0] || card.front || '');
  const curated = lookupGenshinExampleOverride(word);
  const vocabularyExample = lookupBaseVocabularyExample(word);
  const fallbackEn = cleanField(curated?.exampleEn) || cleanField(vocabularyExample?.en) || cleanField(fields[4]);
  const fallbackZh = cleanField(curated?.exampleZh) || cleanField(vocabularyExample?.zh);
  const oldEn = cleanField(fields[4]);
  const oldZh = cleanField(fields[5]);
  const exampleEn = cleanField(selectedExample?.exampleEn) || fallbackEn;
  const exampleZh = cleanField(selectedExample?.exampleEn)
    ? cleanField(selectedExample?.exampleZh) || (normalizeExampleText(oldEn) === normalizeExampleText(exampleEn) ? oldZh : '')
    : fallbackZh || (normalizeExampleText(oldEn) === normalizeExampleText(exampleEn) ? oldZh : '');

  if (exampleEn) fields[4] = exampleEn;
  if (exampleZh || fields[5] !== undefined || exampleEn) fields[5] = exampleZh;
  return {
    ...card,
    fields,
    study: {
      ...card.study,
      selectedExample: toStudyExampleMetadata(selectedExample),
      localExampleRevision: LOCAL_EXAMPLE_REVISION,
    },
  };
}

function PressableButton({ onPress, disabled, style, containerStyle, textStyle, numberOfLines, children, variant = 'primary' }: {
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  numberOfLines?: number;
  children: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const variantStyle = variant === 'secondary' ? { backgroundColor: colors.muted } : variant === 'ghost' ? { backgroundColor: 'transparent' } : { backgroundColor: colors.primary };
  const variantTextStyle = variant === 'secondary' ? { color: colors.foreground } : variant === 'ghost' ? { color: colors.mutedForeground } : { color: colors.primaryForeground };

  return (
    <View style={containerStyle}>
      <TouchableOpacity
        onPress={onPress}
        disabled={disabled}
        activeOpacity={0.9}
        style={[styles.button, variantStyle, disabled && styles.buttonDisabled, style]}
      >
        <Text numberOfLines={numberOfLines} style={[styles.buttonText, variantTextStyle, textStyle]}>{children}</Text>
      </TouchableOpacity>
    </View>
  );
}

function DifficultyButton({ difficulty, label, nextReview, onPress, disabled = false }: { difficulty: Difficulty; label: string; nextReview?: string; onPress: () => void; disabled?: boolean }) {
  const styles = useThemeStyles(createStyles);
  const { resolvedAppearance, colors } = useAppTheme();

  const color = difficulty === 'again' ? colors.again : difficulty === 'hard' ? colors.hard : difficulty === 'good' ? colors.good : colors.easy;
  const labelColor = resolvedAppearance === 'dark' ? colors.foreground : colors.primaryForeground;
  return (
    <PressableButton onPress={onPress} disabled={disabled} containerStyle={styles.diffButtonContainer} style={[styles.diffButton, { backgroundColor: color }]}>
      <View style={styles.diffButtonContent}>
        <Text style={[styles.diffButtonLabel, { color: labelColor }]}>{label}</Text>
        {nextReview ? <Text style={[styles.diffButtonTime, { color: labelColor }]}>{nextReview}</Text> : null}
      </View>
    </PressableButton>
  );
}

function difficultyLabel(difficulty: Difficulty, mode: DifficultyMode, locale: Locale) {
  if (mode === 'two') return locale === 'en' ? (difficulty === 'again' ? 'Unfamiliar' : 'Familiar') : (difficulty === 'again' ? '不熟悉' : '熟悉');
  return getTranslation(locale, `study.difficulty.${difficulty}`);
}

function studyWordFontSize(word: string) {
  const length = word.replace(/\s+/g, '').length;
  if (length <= 10) return 34;
  if (length <= 14) return 30;
  if (length <= 18) return 26;
  return 23;
}

function formatReviewPreview(nextReviewMs: number, en: boolean, nowMs = Date.now()) {
  const nextReview = new Date(nextReviewMs);
  if (Number.isNaN(nextReview.getTime())) return '';

  const minutes = Math.max(1, Math.round((nextReviewMs - nowMs) / 60_000));
  if (minutes < 60) return en ? `${minutes} min` : `${minutes}分钟后`;

  const todayKey = studyDateKey(nowMs);
  const tomorrowKey = studyDateKey(nowMs + 86_400_000);
  const nextKey = studyDateKey(nextReview);
  const beijing = new Date(nextReviewMs + 8 * 3_600_000);
  const clock = `${String(beijing.getUTCHours()).padStart(2, '0')}:${String(beijing.getUTCMinutes()).padStart(2, '0')}`;
  if (nextKey === todayKey) return en ? `Today ${clock}` : `今天 ${clock}`;
  if (nextKey === tomorrowKey) return en ? `Tomorrow ${clock}` : `明天 ${clock}`;

  const dayCount = Math.round((Date.parse(`${nextKey}T00:00:00Z`) - Date.parse(`${todayKey}T00:00:00Z`)) / 86_400_000);
  if (dayCount > 0 && dayCount <= 7) return en ? `${dayCount} d` : `${dayCount}天后`;
  return `${beijing.getUTCMonth() + 1}/${beijing.getUTCDate()}`;
}

function prefetchCardAudio(cards: StudyQueueCard[], startIndex: number, count = AUDIO_PREFETCH_COUNT) {
  for (let index = startIndex; index < Math.min(cards.length, startIndex + count); index += 1) {
    const card = cards[index];
    if (card?.study.kind === 'phrase') continue;
    const word = cleanField(card?.fields?.[0] || card?.front || '');
    const filename = card?.audio?.[0];
    if (hasWordRecording(word, filename)) prefetchAudio(filename, word);
  }
}

function nextNavigationState(
  current: StudyNavigationState<StudyQueueCard>,
  queue: Array<StudyQueueItem<StudyQueueCard>>,
  answeredCount: number,
) {
  if (current.cursor >= 0 && current.cursor < current.visits.length - 1) return nextStudyVisit(current);

  const pendingIds = pendingVisitedCardIds(current, (card) => card.id);
  const candidates = queue.filter((item) => !pendingIds.has(item.card.id));
  const candidateIndex = findNextStudyQueueIndex(candidates, answeredCount);
  if (candidateIndex >= 0) return nextStudyVisit(current, candidates[candidateIndex].card);

  const activeIds = new Set(queue.filter(item => !item.deferred).map(item => item.card.id));
  const unresolvedIndex = current.visits.findIndex((visit, index) => !visit.rating && index !== current.cursor && activeIds.has(visit.card.id));
  if (unresolvedIndex >= 0) return { ...current, cursor: unresolvedIndex };
  return nextStudyVisit(current);
}

function HighlightedExample({ text, word, style }: { text: string; word: string; style: StyleProp<TextStyle> }) {
  const styles = useThemeStyles(createStyles);

  const parts = useMemo(() => splitStudyExampleHighlight(text, word), [text, word]);
  return (
    <Text style={style}>
      {parts.map((part, index) => (
        <Text key={index} style={part.highlighted ? [styles.examplePlain, styles.exampleHighlight] : styles.examplePlain}>{part.text}</Text>
      ))}
    </Text>
  );
}

export default function Main() {
  return <WebContentDataGate><MainContent /></WebContentDataGate>;
}

function MainContent() {
  const { locale } = useAppPreferences();
  const en = locale === 'en';
  const t = (key: string, params?: Record<string, string | number>) => getTranslation(locale, key, params);
  useTabBack(undefined, locale);
  const styles = useThemeStyles(createStyles);
  const tabletLayout = useTabletLayout();
  const focused = useIsFocused();
  const webPreferences = useWebDesktopPreferences();
  const { colors } = useAppTheme();


  const favoriteSnapshot = useFavorites();
  const [difficultyMode, setDifficultyMode] = useState<DifficultyMode>('four');
  const [answerMode, setAnswerMode] = useState<AnswerMode>('after-answer');
  const [exampleAudioAutoplay, setExampleAudioAutoplay] = useState(false);
  const [autoplaySleepEnded, setAutoplaySleepEnded] = useState(false);
  useEffect(() => { void getDifficultyMode().then(setDifficultyMode); }, []);
  useEffect(() => { void getAnswerMode().then(setAnswerMode); }, []);
  useEffect(() => { void getExampleAudioAutoplay().then(setExampleAudioAutoplay); }, []);
  const [sentenceContext, setSentenceContext] = useState<SentenceContext | null>(null);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const audioFocusOwnerRef = useRef(Symbol('study-audio'));
  const stopStudyAudioRef = useRef<() => void>(() => {});
  useFocusEffect(useCallback(() => () => {
    studyFocusedRef.current = false;
    stopStudyAudioRef.current();
    releaseAudioFocus(audioFocusOwnerRef.current);
  }, []));
  const wordPlayerAvailableRef = useRef(true);
  useEffect(() => {
    wordPlayerAvailableRef.current = true;
    return () => { wordPlayerAvailableRef.current = false; };
  }, []);
  const audioPlayer = useAudioPlayer(null, { downloadFirst: false });
  const wordAudioPlayer = useAudioPlayer(null, { downloadFirst: false });
  const audioStatus = useAudioPlayerStatus(audioPlayer);
  const [wordAudioError, setWordAudioError] = useState<string | null>(null);
  const [missingWordRecording, setMissingWordRecording] = useState<string | null>(null);
  const wordAudioVisitRef = useRef<{ key: number; completion: Promise<WordAudioResult> } | null>(null);
  const wordAudio = useMemo(() => createStudyWordAudio({
    load: async ({ filename, word }) => {
      try {
        const modeChange = ensureShortPlaybackAudioMode();
        if (modeChange) await modeChange;
        return await getLocalAudioUri(filename, word);
      }
      catch (caught) { recordAppLog('error', ['[study-word-audio] recording load failed', { word }, caught]); throw caught; }
    },
    stop: async () => {
      if (wordPlayerAvailableRef.current) {
        try { wordAudioPlayer.pause(); } catch {}
      }
      await Speech.stop();
    },
    recording: (uri, callbacks) => {
      let started = false;
      const listener = wordAudioPlayer.addListener('playbackStatusUpdate', status => {
        if (status.playing && !started) { started = true; callbacks.onStart(); }
        if (status.didJustFinish && started) callbacks.onDone();
      });
      try {
        wordAudioPlayer.replace({ uri });
        wordAudioPlayer.play();
      } catch (caught) { listener.remove(); throw caught; }
      return () => listener.remove();
    },
    speech: deviceSpeechEnabled ? (spokenWord, callbacks) => Speech.speak(spokenWord, {
      language: 'en-US', rate: 0.9, onStart: callbacks.onStart, onDone: callbacks.onDone, onStopped: callbacks.onCancel, onError: callbacks.onError,
    }) : undefined,
    report: ({ word }, event) => {
      console[event.error ? 'error' : 'info']('[study-word-audio]', { word, ...event });
      if (event.phase === 'loading') { setWordAudioError(null); }
      if (event.phase === 'failed') {
        if (!deviceSpeechEnabled && event.reason === 'no-recording') setMissingWordRecording(word);
        else setWordAudioError(deviceSpeechEnabled ? '单词发音失败，请检查设备英语语音设置，或点击发音按钮重试。' : '单词录音播放失败，请点击发音按钮重试。');
      }
    },
  }), [wordAudioPlayer]);
  // Dispose listeners only: the early focus cleanup stops native players before
  // useAudioPlayer automatically releases their native objects on unmount.
  useEffect(() => () => wordAudio.cancel(), [wordAudio]);
  const audioRequestIdRef = useRef(0);
  const loadedExampleDialogIdRef = useRef<number | null>(null);
  const resumeExampleAutoplayRef = useRef(false);
  const exampleAutoplayVisitKeyRef = useRef<number | null>(null);
  const lastExampleAudioStatusRef = useRef('');
  const openDeckRequestIdRef = useRef(0);
  const availableDecksRef = useRef<DeckSummary[]>([]);
  const reviewActionRef = useRef(false);
  const mastery = useMasteryUndo(en);
  const { finish: finishMastery } = mastery;
  const restoredVisit = useRef<{ key: number; back: boolean; elapsed: number } | null>(null);
  const sessionDateRef = useRef<string | null>(null);
  const preparationTimingRef = useRef<StudyPreparationTiming | null>(null);
  const [cardLayoutRequest, setCardLayoutRequest] = useState(0);
  const queuePreparationRevisionRef = useRef<string | undefined>(undefined);
  const beginPreparation = useCallback((trigger: 'open' | 'day_change' | 'refresh') => {
    preparationTimingRef.current?.finish('cancelled');
    const timing = startStudyPreparation(trigger);
    preparationTimingRef.current = timing;
    return timing;
  }, []);
  const finishPreparation = useCallback((outcome: 'first_card_layout' | 'no_card' | 'failed') => {
    preparationTimingRef.current?.finish(outcome);
    preparationTimingRef.current = null;
  }, []);
  const refreshingDayRef = useRef(false);
  const appStateRef = useRef(AppState.currentState);
  const studyFocusedRef = useRef(false);
  const filterNonGenshinExamplesRef = useRef<boolean | null>(null);
  const lastWidgetRatingEventRef = useRef<string | null>(null);
  const widgetRatingInitializedRef = useRef(false);
  const widgetRatingReconcileLockRef = useRef(false);
  const unfilteredStudyQueueRef = useRef<{
    cards: Array<StudyQueueItem<StudyQueueCard>>;
    history: Array<StudySessionHistoryCard<StudyQueueCard>>;
    answeredCount: number;
  } | null>(null);
  const cardElapsedMsRef = useRef(0);
  const cardActiveSinceRef = useRef<number | null>(null);

  const [availableDecks, setAvailableDecks] = useState<DeckSummary[]>([]);
  const [deck, setDeck] = useState<DeckSummary | null>(null);
  const [studyQueue, setStudyQueue] = useState<Array<StudyQueueItem<StudyQueueCard>>>([]);
  const [studyHistory, setStudyHistory] = useState<Array<StudySessionHistoryCard<StudyQueueCard>>>([]);
  const [studyNavigation, setStudyNavigation] = useState(() => createStudyNavigation<StudyQueueCard>());
  const [answeredCount, setAnsweredCount] = useState(0);
  const [todayStudy, setTodayStudy] = useState<TodayStudyResponse | null>(null);
  const [progressMap, setProgressMap] = useState<Map<number, CardProgress>>(new Map());
  const [phraseProgressMap, setPhraseProgressMap] = useState<Map<string, PhraseStudyProgress>>(new Map());
  const [phraseCatalogModule, setPhraseCatalogModule] = useState<PhraseCatalogModule | null>(null);
  const [showBack, setShowBack] = useState(false);
  const [expandedExampleVisit, setExpandedExampleVisit] = useState<number | null>(null);
  const [expandedQueue, setExpandedQueue] = useState<QueueSummaryKey | null>(null);
  const [loadingDecks, setLoadingDecks] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryEditorOpen, setMemoryEditorOpen] = useState(false);
  const [memoryMessage, setMemoryMessage] = useState<string | null>(null);
  const [savingMemory, setSavingMemory] = useState(false);
  const [favoriteUpdating, setFavoriteUpdating] = useState(false);
  const [savingRating, setSavingRating] = useState(false);
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  const [favoriteReadError, setFavoriteReadError] = useState<string | null>(null);
  const [loadingExtraCards, setLoadingExtraCards] = useState(false);
  const [extraStudyMessage, setExtraStudyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (error) recordAppLog('error', ['[study]', error]); }, [error]);
  const [startupRetryAttempt, setStartupRetryAttempt] = useState(0);
  const [playingExampleDialogId, setPlayingExampleDialogId] = useState<number | null>(null);
  const [loadingExampleDialogId, setLoadingExampleDialogId] = useState<number | null>(null);
  const [isExampleAudioLoading, setIsExampleAudioLoading] = useState(false);
  const [examplePlaybackActive, setExamplePlaybackActive] = useState(false);
  const [audioExampleId, setAudioExampleId] = useState<string | null>(null);
  const [exampleUsesSpeech, setExampleUsesSpeech] = useState(false);
  const [exampleAudioKey, setExampleAudioKey] = useState<string | null>(null);
  const [exampleAudioUnavailable, setExampleAudioUnavailable] = useState(false);
  const [exampleAudioProblem, setExampleAudioProblem] = useState<string | null>(null);

  const reconcileWidgetRating = useCallback(async () => {
    if (Platform.OS !== 'android' || !deck?.id || widgetRatingReconcileLockRef.current) return;
    widgetRatingReconcileLockRef.current = true;
    try {
      const eventId = await getLastStudyWidgetRatingEventId();
      if (!widgetRatingInitializedRef.current) {
        widgetRatingInitializedRef.current = true;
        lastWidgetRatingEventRef.current = eventId;
        return;
      }
      if (!eventId || eventId === lastWidgetRatingEventRef.current) return;
      finishMastery();
      const [today, snapshot, filterEnabled] = await Promise.all([
        readTodayStudyCache(deck.id),
        readStudyQueueCache<StudyQueueCard>(deck.id),
        getFilterNonGenshinExamples(),
      ]);
      if (!today || !snapshot) throw new Error('桌面评分已完成，但本机学习缓存无法读取；请重新打开学习页。');
      queuePreparationRevisionRef.current = snapshot.preparationRevision;
      const fullQueue = { cards: snapshot.cards, history: snapshot.history ?? [], answeredCount: snapshot.answeredCount };
      const filtered = filterStudyQueueByExample(fullQueue.cards, fullQueue.history, fullQueue.answeredCount, filterEnabled);
      fullQueue.cards = filtered.cards;
      unfilteredStudyQueueRef.current = fullQueue;
      filterNonGenshinExamplesRef.current = filterEnabled;
      setTodayStudy(today);
      setStudyQueue(filtered.visibleCards);
      setStudyHistory(fullQueue.history);
      setAnsweredCount(fullQueue.answeredCount);
      setProgressMap(new Map(Object.entries(today.progress ?? {}).map(([id, value]) => [Number(id), value])));
      setPhraseProgressMap(new Map((today.phraseStudy?.progress ?? []).map(value => [value.phraseId, value])));
      const index = findNextStudyQueueIndex(filtered.visibleCards, fullQueue.answeredCount);
      setStudyNavigation(createStudyNavigation(index >= 0 ? filtered.visibleCards[index].card : null));
      setShowBack(false);
      setError(null);
      sessionDateRef.current = studyDateKey(new Date());
      lastWidgetRatingEventRef.current = eventId;
    } finally {
      widgetRatingReconcileLockRef.current = false;
    }
  }, [deck?.id, finishMastery]);
  const reconcileWidgetRatingRef = useRef(reconcileWidgetRating);
  reconcileWidgetRatingRef.current = reconcileWidgetRating;
  const nextQueueIndex = findNextStudyQueueIndex(studyQueue, answeredCount);
  const nextQueueItem = nextQueueIndex >= 0 ? studyQueue[nextQueueIndex] : null;
  const currentVisit = currentStudyVisit(studyNavigation);
  const currentVisitKeyRef = useRef(currentVisit?.key);
  currentVisitKeyRef.current = currentVisit?.key;
  const currentQueueIndex = currentVisit && !currentVisit.rating
    ? studyQueue.findIndex((item) => !item.deferred && item.card.id === currentVisit.card.id)
    : -1;
  const currentQueueItem = currentQueueIndex >= 0 ? studyQueue[currentQueueIndex] : null;
  const currentQueueCard = currentVisit?.card;
  const currentPhraseId = currentQueueCard?.study.kind === 'phrase' ? currentQueueCard.study.phraseId : undefined;
  const currentCard = currentQueueCard;
  const onFirstCardLayout = useCallback(() => {
    if (preparationTimingRef.current?.isReady()) finishPreparation('first_card_layout');
  }, [finishPreparation]);
  useEffect(() => {
    if (!loadingDecks && !currentCard && preparationTimingRef.current?.isReady()) {
      finishPreparation('no_card');
    }
  }, [currentCard, finishPreparation, loadingDecks]);
  const currentRating = currentVisit?.rating || null;
  const [masteryTarget, setMasteryTarget] = useState<{ key: number; cardId: number; userId: string; readFailed: boolean } | null>(null);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const canMarkMastered = focused && !currentRating && !savingRating && (answerMode !== 'after-answer' || showBack);
  const confirmingMastery = canMarkMastered && !!masteryTarget && masteryTarget.key === currentVisit?.key
    && masteryTarget.cardId === currentCard?.id;
  useEffect(() => {
    if (!confirmingMastery) setMasteryTarget(null);
  }, [confirmingMastery]);
  const currentMastered = Boolean(currentVisit?.mastered);
  const currentFavorite = currentCard ? updateStudyFavorite(currentCard, favoriteSnapshot).study.isFavorite : false;
  const currentFavoriteKnown = currentCard?.study.kind !== 'phrase'
    || Boolean(currentPhraseId && (favoriteSnapshot.phrasesComplete || typeof favoriteSnapshot.phrases?.[currentPhraseId] === 'boolean'));
  const hasPhraseStudy = Boolean(todayStudy?.phraseStudy);
  const favoriteReadRequest = useRef(0);
  const readStudyFavorites = useCallback(async () => {
    const requestId = ++favoriteReadRequest.current;
    setFavoriteReadError(null);
    try {
      // This is the shared, account-scoped word/phrase snapshot with its normal
      // cache lifetime and in-flight deduplication, never a per-card lookup.
      await fetchPhraseFavorites();
    } catch (caught) {
      if (requestId === favoriteReadRequest.current) setFavoriteReadError(caught instanceof Error ? caught.message : '收藏状态读取失败，请重试。');
    }
  }, []);
  useEffect(() => {
    if (hasPhraseStudy) void readStudyFavorites();
    return () => { favoriteReadRequest.current += 1; };
  }, [hasPhraseStudy, readStudyFavorites]);
  const reviewPreview = useMemo(() => {
    const result: Record<Difficulty, string> = { again: '', hard: '', good: '', easy: '' };
    if (!currentCard || !currentQueueItem || !todayStudy || currentRating) return result;
    const schedulerVersion = todayStudy.schedulerVersion === 'fsrs' ? 'fsrs' as const : 'legacy' as const;
    for (const difficulty of ['again', 'hard', 'good', 'easy'] as const) {
      const phraseId = currentCard.study.kind === 'phrase' ? currentCard.study.phraseId : undefined;
      if (phraseId && !phraseCatalogModule) return result;
      const preview = phraseId
        ? phraseCatalogModule!.calculatePhraseProgress(phraseId, phraseProgressMap.get(phraseId) ?? currentCard.study.phraseProgress, difficulty, currentQueueItem.phase,
            schedulerVersion, Date.now(), studyDateKey(new Date()))
        : calculateCardProgress(currentCard, difficulty, new Map(progressMap), currentQueueItem.phase, schedulerVersion);
      result[difficulty] = formatReviewPreview(preview.nextReview, en);
    }
    return result;
  }, [en, currentCard, currentQueueItem, currentRating, phraseCatalogModule, phraseProgressMap, progressMap, todayStudy]);
  const canShowPrevious = studyNavigation.cursor > 0 || (studyNavigation.cursor >= studyNavigation.visits.length && studyNavigation.visits.length > 0);
  const activeStudyQueue = studyQueue.filter(item => !item.deferred);
  const deferredCount = studyQueue.length - activeStudyQueue.length;
  const studyCards = activeStudyQueue.map((item) => item.card);
  const queueCounts = getStudyQueueCounts(studyQueue);
  const sessionTotal = answeredCount + activeStudyQueue.length;
  const sessionProgress = sessionTotal > 0 ? Math.min(1, answeredCount / sessionTotal) : 1;
  const queueSummaryRows = [
    { key: 'new' as const, label: (en ? 'New' : '新学'), count: queueCounts.newCount, items: activeStudyQueue.filter((item) => item.phase === 'new'), style: undefined },
    { key: 'learning' as const, label: (en ? 'Learning' : '待巩固'), count: queueCounts.learningCount, items: activeStudyQueue.filter((item) => item.phase === 'learning' || item.phase === 'relearning'), style: styles.queuePillLearning },
    { key: 'review' as const, label: (en ? 'Review' : '今日复习'), count: queueCounts.reviewCount, items: activeStudyQueue.filter((item) => item.phase === 'review'), style: styles.queuePillReview },
  ];
  const expandedQueueRow = queueSummaryRows.find((row) => row.key === expandedQueue && row.count > 0) ?? null;
  const noMatchesForExampleFilter = filterNonGenshinExamplesRef.current === true
    && activeStudyQueue.length === 0
    && (unfilteredStudyQueueRef.current?.cards.some(item => !item.deferred) ?? false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    void (async () => {
      const user = await getStoredUser();
      if (!active) return;
      if (!user?.id) {
        await clearStudyWidgetCard();
        return;
      }
      if (!deck || !todayStudy || !nextQueueItem) {
        await publishStudyWidgetCard({
          available: false,
          emptyTitle: loadingDecks ? '正在准备今日学习…' : '今日学习已完成',
        });
        return;
      }
      const card = nextQueueItem.card;
      const fields = card.fields ?? [];
      const front = cleanField(fields[0]) || cleanField(card.front) || `卡片 ${card.id}`;
      const definition = cleanField(fields[3]) || cleanField(card.back);
      const exampleEn = cleanField(fields[4]);
      const exampleZh = cleanField(fields[5]);
      await publishStudyWidgetCard({
        available: true,
        userId: user.id,
        deckId: deck.id,
        cardId: String(card.id),
        kind: card.study.kind === 'phrase' ? 'phrase' : 'word',
        phraseId: card.study.phraseId ?? '',
        dateKey: studyDateKey(new Date()),
        phase: nextQueueItem.phase,
        front,
        phonetic: cleanField(fields[1]),
        back: [definition, exampleEn, exampleZh].filter(Boolean).join('\n'),
        difficultyMode,
        answerMode,
        revealed: false,
      });
    })().catch(caught => {
      if (active) recordAppLog('warn', ['[study-widget] refresh failed', caught]);
    });
    return () => { active = false; };
  }, [answerMode, deck, difficultyMode, loadingDecks, nextQueueItem, todayStudy]);

  useEffect(() => {
    setStudyQueue((current) => updateQueueFavorites(current, favoriteSnapshot));
    setStudyHistory((current) => updateQueueFavorites(current, favoriteSnapshot));
    if (unfilteredStudyQueueRef.current) {
      unfilteredStudyQueueRef.current = {
        ...unfilteredStudyQueueRef.current,
        cards: updateQueueFavorites(unfilteredStudyQueueRef.current.cards, favoriteSnapshot),
        history: updateQueueFavorites(unfilteredStudyQueueRef.current.history, favoriteSnapshot),
      };
    }
    setStudyNavigation((current) => ({
      ...current,
      visits: current.visits.map((visit) => ({ ...visit, card: updateStudyFavorite(visit.card, favoriteSnapshot) })),
    }));
    setTodayStudy((current) => {
      if (!current) return current;
      const cards = current.cards.map((card) => updateStudyFavorite(card, favoriteSnapshot));
      return cards.some((card, index) => card !== current.cards[index]) ? { ...current, cards } : current;
    });
  }, [favoriteSnapshot]);

  useEffect(() => {
    availableDecksRef.current = availableDecks;
  }, [availableDecks]);

  const unloadAudio = useCallback(() => {
    const wordStopped = wordAudio.stop();
    void wordStopped.catch(caught => recordAppLog('error', ['[study-word-audio] stop failed', caught]));
    setExamplePlaybackActive(false);
    setIsExampleAudioLoading(false);
    setAudioExampleId(null);
    loadedExampleDialogIdRef.current = null;
    setPlayingExampleDialogId(null);
    setLoadingExampleDialogId(null);
    try {
      audioPlayer.pause();
    } catch {}
    return wordStopped;
  }, [audioPlayer, wordAudio]);

  const stopStudyAudio = useCallback(() => {
    audioRequestIdRef.current += 1;
    unloadAudio();
  }, [unloadAudio]);
  stopStudyAudioRef.current = stopStudyAudio;

  useFocusEffect(useCallback(() => {
    studyFocusedRef.current = true;
    void getDifficultyMode().then(setDifficultyMode);
    void getAnswerMode().then(setAnswerMode);
    void getExampleAudioAutoplay().then(setExampleAudioAutoplay);
    void getFilterNonGenshinExamples().then((enabled) => {
      const previous = filterNonGenshinExamplesRef.current;
      filterNonGenshinExamplesRef.current = enabled;
      if (previous === null || previous === enabled) return;
      const fullQueue = unfilteredStudyQueueRef.current;
      if (!fullQueue) return;
      const filtered = filterStudyQueueByExample(fullQueue.cards, fullQueue.history, fullQueue.answeredCount, enabled);
      fullQueue.cards = filtered.cards;
      const visibleCards = filtered.visibleCards;
      setStudyQueue(visibleCards);
      setStudyHistory(fullQueue.history);
      const initialIndex = findNextStudyQueueIndex(visibleCards, fullQueue.answeredCount);
      setStudyNavigation(createStudyNavigation(initialIndex >= 0 ? visibleCards[initialIndex].card : null));
    }).catch((caught) => {
      recordAppLog('warn', ['[study] filter preference', caught]);
      setError('无法读取例句筛选设置。');
    });
    if (appStateRef.current === 'active' && cardActiveSinceRef.current === null) {
      cardActiveSinceRef.current = Date.now();
    }
    return () => {
      const blurredAt = Date.now();
      if (cardActiveSinceRef.current !== null) {
        cardElapsedMsRef.current += Math.max(0, blurredAt - cardActiveSinceRef.current);
        cardActiveSinceRef.current = null;
      }
      studyFocusedRef.current = false;
    };
  }, []));

  useEffect(() => registerAudioFocus(audioFocusOwnerRef.current, (reason) => {
    stopStudyAudio();
    if (reason === 'sleep-timer-expired') setAutoplaySleepEnded(true);
  }), [stopStudyAudio]);

  useEffect(() => {
    if (audioStatus.didJustFinish) {
      setPlayingExampleDialogId(null);
      setExamplePlaybackActive(false);
    }
  }, [audioStatus.didJustFinish]);

  useEffect(() => {
    if (playingExampleDialogId === null) {
      lastExampleAudioStatusRef.current = '';
      return;
    }
    const statusKey = [audioStatus.playbackState, audioStatus.timeControlStatus, audioStatus.isLoaded, audioStatus.isBuffering, audioStatus.reasonForWaitingToPlay].join(':');
    if (lastExampleAudioStatusRef.current === statusKey) return;
    lastExampleAudioStatusRef.current = statusKey;
    recordAppLog('info', ['[study-example-audio] player status', {
      dialogId: playingExampleDialogId,
      playbackState: audioStatus.playbackState,
      timeControlStatus: audioStatus.timeControlStatus,
      isLoaded: audioStatus.isLoaded,
      isBuffering: audioStatus.isBuffering,
      waitingReason: audioStatus.reasonForWaitingToPlay || undefined,
    }]);
  }, [audioStatus.isBuffering, audioStatus.isLoaded, audioStatus.playbackState, audioStatus.reasonForWaitingToPlay, audioStatus.timeControlStatus, playingExampleDialogId]);

  const applyStudyResponse = useCallback(async (
    response: TodayStudyResponse,
    deckOptions: DeckSummary[],
    requestId: number,
    initialProgress?: Record<number, CardProgress>,
    allowAdditionalCards = false,
    extraNewCards = 0,
    timing?: StudyPreparationTiming,
    cachedQueue?: CachedStudyQueue,
    preview?: PreviewQueueVersion & { replaceUnstartedWords?: boolean },
  ) => {
    if (requestId !== openDeckRequestIdRef.current) return;
    const dateKey = studyDateKey();
    const vocabularyStarted = performance.now();
    const receivedCardCount = response.cards.length;
    const responseExclusions = summarizeLocalStudyExclusions(response.cards);
    response = prepareLocalStudyVocabulary(response);
    if (response.dayBoundary === STUDY_DAY_BOUNDARY && response.dateKey !== dateKey) throw new Error('已到北京时间凌晨 4 点，请重新准备今日学习内容。');
    if (extraNewCards > 0 && (!Array.isArray(response.studyLevels) || response.studyLevels.length === 0 || response.studyLevels.some(level => !STUDY_LEVEL_LABELS[level]))) {
      throw new Error('服务端未返回有效学习范围，请到“我的 → 学习范围”重新选择并保存后重试；当前学习记录已保留。');
    }
    const requestedPhraseLevels = (response.studyLevels || []).filter((level) => PHRASE_LEVELS.includes(level as (typeof PHRASE_LEVELS)[number]));
    if (requestedPhraseLevels.length && !response.phraseStudy) {
      throw new Error('今日学习接口没有返回词组进度。请先部署词组学习接口和数据库迁移，再启用词组等级。');
    }
    if (response.phraseStudy && requestedPhraseLevels.some((level) => !response.phraseStudy?.selectedLevels.includes(level as (typeof PHRASE_LEVELS)[number]))) {
      throw new Error('服务端返回的词组等级与当前设置不一致，请刷新设置或更新服务端后重试。');
    }
    timing?.add('queuePreparation', vocabularyStarted);
    const readQueue = () => Promise.all([
      preview?.resetPreviewQueue ? Promise.resolve(null) : readStudyQueueCache<StudyQueueCard>(response.deck.id), getFilterNonGenshinExamples(),
    ]);
    const [loadedQueue, filterNonGenshinExamples] = cachedQueue
      ? [cachedQueue.snapshot, cachedQueue.filterExamples] as const
      : await (timing ? timing.measure('cacheRead', readQueue) : readQueue());
    const storedQueue = preview?.previewScope && !loadedQueue?.preparationRevision?.endsWith(previewQueueSuffix(preview.previewScope))
      ? null : loadedQueue;
    filterNonGenshinExamplesRef.current = filterNonGenshinExamples;
    if (requestId !== openDeckRequestIdRef.current) return;
    const matchedDeck = deckOptions.find((item) => item.id === response.deck.id) || {
      id: response.deck.id,
      name: response.deck.name,
      tag: response.deck.tag || null,
      totalCards: response.deck.totalCards,
      sourceFileName: null,
    };

    const examplesStarted = performance.now();
    const savedQueue = filterLocalStudyQueue(storedQueue);
    recordAppLog('info', ['[study-content-policy]', {
      excludedResponseCards: receivedCardCount - response.cards.length,
      excludedCachedCards: (storedQueue?.cards.length ?? 0) - (savedQueue?.cards.length ?? 0),
      response: responseExclusions,
      cache: summarizeLocalStudyExclusions((storedQueue?.cards ?? []).map(item => item.card)),
    }]);
    const savedPhraseCards = [
      ...(savedQueue?.cards ?? []).map((item) => item.card),
      ...(savedQueue?.history ?? []).map((item) => item.card),
    ];
    const savedCardIds = new Set(savedPhraseCards.map(card => card.id));
    const savedPhraseIds = new Set(savedPhraseCards.flatMap(card => card.study.phraseId ? [card.study.phraseId] : []));
    const needsPhraseCatalog = Boolean(response.phraseStudy)
      || response.cards.some((card) => card.study.kind === 'phrase')
      || savedPhraseCards.some((card) => card.study.kind === 'phrase');
    const phraseCatalog = needsPhraseCatalog ? await loadPhraseCatalogModule() : null;
    if (requestId !== openDeckRequestIdRef.current) return;
    if (phraseCatalog) setPhraseCatalogModule(phraseCatalog);
    const preparedCardsById = new Map<number, StudyQueueCard>();
    response.cards.forEach((card) => {
      if (hasPreparedStudyExample(card)) preparedCardsById.set(card.id, card);
    });
    savedQueue?.cards.forEach((item) => {
      if (hasPreparedStudyExample(item.card)) preparedCardsById.set(item.card.id, item.card);
    });
    savedQueue?.history?.forEach((item) => {
      if (hasPreparedStudyExample(item.card)) preparedCardsById.set(item.card.id, item.card);
    });
    const prepareCard = (card: StudyQueueCard) => {
      card = prepareLocalStudyCard(card);
      if (card.study.kind === 'phrase') return phraseCatalog!.preparePhraseStudyCard(card);
      if (Platform.OS === 'web' && publicClientConfig.localMode) {
        const word = cleanField(card.fields[0] || card.front || '');
        const example = lookupGenshinExampleOverride(word);
        if (!example || !example.canOpenQuest || isExcludedGenshinQuestId(example.questId)) {
          throw new Error(`本地预览缺少「${word}」的原神例句，请重新导出匹配的内容包。`);
        }
        return applyStudyExampleToCard(card, toQuestStudyExample(example));
      }
      const preparedCard = preparedCardsById.get(card.id);
      if (preparedCard) {
        const copiedCard = copyStudyExampleFromCard(card, preparedCard);
        if (!filterNonGenshinExamples || hasGenshinDialogueExample(copiedCard)) return copiedCard;
      }
      const enrichedCard = applyStudyExampleToCard(card, resolveLocalStudyExample(card));
      preparedCardsById.set(card.id, enrichedCard);
      return enrichedCard;
    };
    const responseCards = response.cards.map(prepareCard);
    const normalizedCards = responseCards.map((card, index) => card.study.queuePhase ? card : {
      ...card,
      study: { ...card.study, queuePhase: index < response.reviewCount ? 'review' as const : 'new' as const },
    });
    const extraWordCards = extraNewCards > 0 ? normalizedCards.filter(card => card.study.queuePhase === 'new'
      && !savedCardIds.has(card.id) && (!filterNonGenshinExamples || hasGenshinDialogueExample(card))).slice(0, extraNewCards) : [];
    const phraseQueue = response.phraseStudy
      ? phraseCatalog!.buildTodayPhraseQueue(response.phraseStudy, dateKey, extraNewCards > 0
        ? { extraNewCards: Math.max(0, extraNewCards - extraWordCards.length), excludedPhraseIds: savedPhraseIds } : {})
      : { queue: [], progress: new Map<string, PhraseStudyProgress>(), reviewCount: 0, newCount: 0 };
    const phraseCards = phraseQueue.queue.map((item) => ({
      ...item.card,
      study: { ...item.card.study, queuePhase: item.phase },
    }));
    let normalizedResponse = {
      ...response,
      dayBoundary: STUDY_DAY_BOUNDARY,
      dateKey,
      reviewCount: response.reviewCount + phraseQueue.reviewCount,
      newCount: response.newCount + phraseQueue.newCount,
      cards: [...normalizedCards, ...phraseCards],
    };
    // Today's persisted queue is authoritative, even when it is empty. Only
    // an explicit extra batch or a scheduling preference change admits cards.
    const incomingQueue = extraNewCards > 0
      ? [...createStudyQueue(extraWordCards), ...phraseQueue.queue.filter(item => item.phase === 'new')]
      : savedQueue && !allowAdditionalCards ? [] : [...createStudyQueue(normalizedCards), ...phraseQueue.queue];
    if (requestId !== openDeckRequestIdRef.current) return;
    const eligibleNewIds = new Set(incomingQueue.filter((item) => item.phase === 'new').map((item) => item.card.id));
    const preparedSavedQueue = savedQueue
      ? {
          ...savedQueue,
          cards: savedQueue.cards
            .filter((item) => !preview?.replaceUnstartedWords || !isUnstartedWord(item))
            .filter((item) => preview?.replaceUnstartedWords || extraNewCards > 0 || !allowAdditionalCards
              || item.phase !== 'new' || (item.sessionAttempts ?? 0) > 0 || eligibleNewIds.has(item.card.id))
            .map((item) => ({ ...item, card: prepareCard(item.card) })),
          history: savedQueue.history
            ? savedQueue.history.map((item) => ({
                ...item,
                // History is evidence of completed work, never an active candidate.
                card: isLocalStudyCardEligible(item.card) ? prepareCard(item.card) : item.card,
              }))
            : undefined,
        }
      : savedQueue;
    timing?.add('examples', examplesStarted);
    const queueStarted = performance.now();
    const incomingForOrderChange = preview?.replaceUnstartedWords && preparedSavedQueue
      ? incomingQueue.filter(item => item.phase === 'new' && item.card.study.kind !== 'phrase')
      : incomingQueue;
    const merged = mergeStudyQueue(preparedSavedQueue, incomingForOrderChange, allowAdditionalCards);
    const snapshot = favoriteState.getSnapshot();
    const fullQueue = { ...merged, cards: updateQueueFavorites(merged.cards, snapshot), history: updateQueueFavorites(merged.history, snapshot) };
    const sessionIds = new Set([...fullQueue.cards, ...fullQueue.history].map(item => item.card.id));
    const sessionPhraseIds = new Set([...fullQueue.cards, ...fullQueue.history].map(item => item.card.study.phraseId));
    normalizedResponse = {
      ...normalizedResponse,
      progress: Object.fromEntries(Object.entries(response.progress).filter(([id]) => sessionIds.has(Number(id)))),
      ...(response.phraseStudy ? { phraseStudy: {
        ...response.phraseStudy, progress: response.phraseStudy.progress.filter(item => sessionPhraseIds.has(item.phraseId)),
      } } : {}),
    };
    const filtered = filterStudyQueueByExample(fullQueue.cards, fullQueue.history, fullQueue.answeredCount, filterNonGenshinExamples);
    fullQueue.cards = filtered.cards;
    const visibleCards = filtered.visibleCards;
    const addedNewCount = visibleCards.filter(item => item.phase === 'new' && !savedCardIds.has(item.card.id)).length;
    if (extraNewCards > 0) {
      recordAppLog('info', ['[study-extra] candidates', {
        requested: extraNewCards, selectedLevels: response.studyLevels, wordNewCount: response.newCount,
        eligibleWordCount: extraWordCards.length, phraseNewCount: phraseQueue.newCount, addedNewCount,
        filterNonGenshinExamples,
      }]);
      if (addedNewCount === 0) {
        const unqueuedWords = normalizedCards.filter(card => card.study.queuePhase === 'new' && !savedCardIds.has(card.id));
        return { addedNewCount, filteredOut: filterNonGenshinExamples && unqueuedWords.length > 0 };
      }
    }
    timing?.add('queuePreparation', queueStarted);
    const preparationRevision = studyQueuePreparationRevision(filterNonGenshinExamples, preview?.previewScope, response.newWordOrder);
    const writePreparedSession = async () => {
      if (normalizedResponse.dateKey !== studyDateKey()) throw new Error('已到北京时间凌晨 4 点，请重新准备今日学习内容。');
      await writeTodayStudyCache(normalizedResponse);
      if (requestId !== openDeckRequestIdRef.current) return;
      if (normalizedResponse.dateKey !== studyDateKey()) throw new Error('已到北京时间凌晨 4 点，请重新准备今日学习内容。');
      await writeStudyQueueCache({
        version: 2,
        deckId: response.deck.id,
        dateKey: normalizedResponse.dateKey,
        preparationRevision,
        answeredCount: fullQueue.answeredCount,
        cards: fullQueue.cards,
        history: fullQueue.history,
      });
    };
    await (timing ? timing.measure('diskWrite', writePreparedSession) : writePreparedSession());
    if (requestId !== openDeckRequestIdRef.current) return;
    if (normalizedResponse.dateKey !== studyDateKey()) throw new Error('已到北京时间凌晨 4 点，请重新准备今日学习内容。');
    const loadedProgress = initialProgress
      ? new Map(Object.entries(initialProgress).map(([key, value]) => [Number(key), value]))
      : await loadProgress(response.deck.id);
    if (requestId !== openDeckRequestIdRef.current) return;
    const initialIndex = findNextStudyQueueIndex(visibleCards, fullQueue.answeredCount);
    queuePreparationRevisionRef.current = preparationRevision;
    unfilteredStudyQueueRef.current = fullQueue;
    sessionDateRef.current = normalizedResponse.dateKey;
    timing?.markReady();
    if (timing) setCardLayoutRequest(requestId);
    setTodayStudy({ ...normalizedResponse, cards: normalizedCards.map((card) => updateStudyFavorite(card, snapshot)) });
    setStudyQueue(visibleCards);
    setStudyHistory(fullQueue.history);
    setAnsweredCount(fullQueue.answeredCount);
    setStudyNavigation(createStudyNavigation(initialIndex >= 0 ? visibleCards[initialIndex].card : null));
    setProgressMap(loadedProgress);
    setPhraseProgressMap(phraseQueue.progress);
    setDeck(matchedDeck);
    setShowBack(false);
    setError(null);
    void AsyncStorage.setItem(SELECTED_DECK_KEY, response.deck.id)
      .catch(error => recordAppLog('warn', ['[study] could not remember selected deck', error]));
    return { addedNewCount };
  }, []);

  const resumeSavedQueue = useCallback(async (
    today: TodayStudyResponse, deckSummary: DeckSummary, snapshot: StudyQueueSnapshot<StudyQueueCard>,
    filterExamples: boolean, requestId: number, timing: StudyPreparationTiming,
  ) => {
    const from = performance.now();
    const favorites = favoriteState.getSnapshot();
    const history = updateQueueFavorites(snapshot.history ?? [], favorites);
    const filtered = filterStudyQueueByExample(updateQueueFavorites(snapshot.cards, favorites), history, snapshot.answeredCount, filterExamples);
    const index = findNextStudyQueueIndex(filtered.visibleCards, snapshot.answeredCount);
    const first = index >= 0 ? filtered.visibleCards[index].card : null;
    const progress = new Map(Object.entries(today.progress).map(([id, value]) => [Number(id), value]));
    const phraseProgress = new Map((today.phraseStudy?.progress ?? []).map(item => [item.phraseId, item]));
    timing.add('queuePreparation', from);
    const phraseCatalog = first?.study.kind === 'phrase' ? await timing.measure('examples', loadPhraseCatalogModule) : null;
    if (requestId !== openDeckRequestIdRef.current) return;
    if (snapshot.dateKey !== studyDateKey()) throw new Error('已到北京时间凌晨 4 点，请重新准备今日学习内容。');
    if (phraseCatalog) setPhraseCatalogModule(phraseCatalog);
    filterNonGenshinExamplesRef.current = filterExamples;
    queuePreparationRevisionRef.current = snapshot.preparationRevision;
    unfilteredStudyQueueRef.current = { cards: filtered.cards, history, answeredCount: snapshot.answeredCount };
    sessionDateRef.current = snapshot.dateKey;
    timing.markReady();
    setCardLayoutRequest(requestId);
    setTodayStudy(today);
    setStudyQueue(filtered.visibleCards);
    setStudyHistory(history);
    setAnsweredCount(snapshot.answeredCount);
    setStudyNavigation(createStudyNavigation(first));
    setProgressMap(progress);
    setPhraseProgressMap(phraseProgress);
    setDeck(deckSummary);
    setShowBack(false);
    setError(null);
  }, []);

  useEffect(() => {
    if (currentCard?.study.kind !== 'phrase' || phraseCatalogModule) return;
    let active = true;
    void loadPhraseCatalogModule().then(catalog => {
      if (active) setPhraseCatalogModule(catalog);
    }).catch((error: unknown) => {
      if (active) setError(error instanceof Error ? error.message : '本机词组内容加载失败，请重试。');
    });
    return () => { active = false; };
  }, [currentCard?.study.kind, phraseCatalogModule]);

  const openDeck = useCallback(async (deckId: string, timing?: StudyPreparationTiming, allowAdditionalCards = false, replaceUnstartedWords = false) => {
    finishMastery();
    const requestId = ++openDeckRequestIdRef.current;
    const prepare = async () => {
      const snapshot = replaceUnstartedWords ? await readStudyQueueCache<StudyQueueCard>(deckId) : null;
      return prepareStudyResponse(deckId, { minimumNewCards: snapshot?.cards.filter(isUnstartedWord).length });
    };
    const prepared = await (timing ? timing.measure('api', prepare) : prepare());
    if (requestId !== openDeckRequestIdRef.current) return;
    if (prepared.decks) {
      setAvailableDecks(prepared.decks);
      availableDecksRef.current = prepared.decks;
      await writeDecksCache(prepared.decks);
    }
    await applyStudyResponse(prepared.response, prepared.decks ?? availableDecksRef.current, requestId, prepared.response.progress,
      allowAdditionalCards, 0, timing, undefined, { ...prepared, replaceUnstartedWords });
  }, [applyStudyResponse, finishMastery]);

  const activeWordOrder = todayStudy?.newWordOrder ?? 'original';
  const activeDeckId = deck?.id;
  useFocusEffect(useCallback(() => {
    if (!activeDeckId) return;
    let active = true;
    void getNewWordOrder().then(async (order) => {
      if (active && order !== activeWordOrder) await openDeck(activeDeckId, undefined, true, true);
    }).catch(error => {
      if (active) setError(error instanceof Error ? error.message : '应用新词顺序失败，请重试。');
    });
    return () => { active = false; };
  }, [activeDeckId, activeWordOrder, openDeck]));

  const reloadDeck = useCallback(async () => {
    if (!deck) return;
    const timing = beginPreparation('refresh');
    timing.path = 'server';
    setLoadingDecks(true);
    setError(null);
    try {
      const replaceUnstartedWords = await getNewWordOrder() !== activeWordOrder;
      await openDeck(deck.id, timing, replaceUnstartedWords, replaceUnstartedWords);
    } catch (caught) {
      timing.finish('failed');
      setError(caught instanceof Error ? caught.message : '刷新今日学习内容失败，请重试。');
    } finally {
      setLoadingDecks(false);
    }
  }, [activeWordOrder, beginPreparation, deck, openDeck]);

  const refreshStudyDay = useCallback(async () => {
    if (!deck || sessionDateRef.current === studyDateKey(new Date()) || refreshingDayRef.current) return;
    finishMastery();
    refreshingDayRef.current = true;
    const timing = beginPreparation('day_change');
    timing.path = 'server';
    stopStudyAudio();
    setStudyNavigation(createStudyNavigation<StudyQueueCard>());
    setStudyQueue([]); setStudyHistory([]); setError(null); setLoadingDecks(true);
    try {
      await openDeck(deck.id, timing);
    } catch (caught) {
      timing.finish('failed');
      setError(`新一天的学习内容尚未准备好：${caught instanceof Error ? caught.message : '请检查网络后重试。'}`);
    } finally {
      refreshingDayRef.current = false;
      setLoadingDecks(false);
    }
  }, [beginPreparation, deck, finishMastery, openDeck, stopStudyAudio]);

  useFocusEffect(useCallback(() => {
    const checkDay = () => {
      void refreshStudyDay();
      void reconcileWidgetRating().catch(caught => {
        setError(caught instanceof Error ? caught.message : '无法读取桌面评分后的学习记录。');
      });
      if (Platform.OS === 'android') {
        void recoverPendingWidgetRatingIfNeeded().then(recovered => {
          if (recovered) return reconcileWidgetRating();
        }).catch(caught => {
          recordAppLog('warn', ['[study-widget] pending review recovery failed', caught]);
        });
      }
    };
    checkDay();
    const timer = setTimeout(checkDay, Math.max(1, studyDayEnd(studyDateKey()) + 50 - Date.now()));
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') checkDay(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [reconcileWidgetRating, refreshStudyDay]));

  const loadExtraCards = useCallback(async () => {
    if (!deck || loadingExtraCards) return;
    finishMastery();
    setLoadingExtraCards(true);
    setExtraStudyMessage(null);
    try {
      const requestId = ++openDeckRequestIdRef.current;
      const fullQueue = unfilteredStudyQueueRef.current;
      const excludedCardIds = new Set([
        ...(fullQueue?.cards.map(item => item.card.id) ?? []),
        ...(fullQueue?.history?.map(item => item.card.id) ?? []),
      ]);
      const prepared = await prepareStudyResponse(deck.id, { extraNewCards: 10, excludedCardIds });
      const result = await applyStudyResponse(prepared.response, prepared.decks ?? availableDecksRef.current, requestId, prepared.response.progress,
        true, prepared.resetPreviewQueue ? 0 : 10, undefined, undefined, prepared);
      if (result && !prepared.resetPreviewQueue && result.addedNewCount === 0) {
        setExtraStudyMessage('filteredOut' in result && result.filteredOut
          ? (en ? 'No more items match your example filter.' : '暂无符合例句筛选条件的新内容。')
          : (en ? 'No more new items in your selection.' : '当前学习范围内暂无可追加的新内容。'));
      }
    } catch (caught) {
      recordAppLog('warn', ['[study-extra] failed', caught instanceof Error ? caught.message : String(caught)]);
      setExtraStudyMessage(en ? 'Could not add more. Try again.' : '暂时无法追加，请重试。');
    } finally {
      setLoadingExtraCards(false);
    }
  }, [applyStudyResponse, deck, en, finishMastery, loadingExtraCards]);

  useEffect(() => {
    const timing = beginPreparation('open');
    const requestId = ++openDeckRequestIdRef.current;
    let active = true;
    void (async () => {
      setLoadingDecks(true);
      setError(null);
      let cachedDecks: DeckSummary[] = [];
      let storedDeckId: string | null = null;
      try {
        [cachedDecks, storedDeckId] = await timing.measure('cacheRead', async () => {
          // Restoring the local login configures the account-scoped cache keys.
          // A cold process must finish this before looking for today's queue.
          if (!await restoreAuthentication() || !hasStudyCacheAccount()) throw new Error('请重新登录后准备今日学习内容。');
          return Promise.all([
            readDecksCache().then((value) => value ?? []),
            AsyncStorage.getItem(SELECTED_DECK_KEY),
          ]);
        });
        if (Platform.OS === 'android') {
          const recovery = await timing.measure('widgetRecovery', getPendingStudyWidgetRatingRecoveryInfo);
          if (recovery?.eventId) {
            const recoveryDelay = recovery.inProgress
              ? Math.max(0, recovery.attemptedAt + 20_000 - Date.now())
              : 0;
            if (recoveryDelay > 0) {
              setTimeout(() => {
                if (AppState.currentState !== 'active') return;
                void recoverPendingWidgetRatingIfNeeded()
                  .then(recovered => recovered ? reconcileWidgetRatingRef.current() : undefined)
                  .catch(error => recordAppLog('warn', ['[study-widget] pending review recovery failed', error]));
              }, recoveryDelay);
            } else {
              await timing.measure('widgetRecovery', recoverPendingWidgetRatingIfNeeded);
            }
          }
        }
        if (!active || requestId !== openDeckRequestIdRef.current) return;
        // An online preview checks the server instance before resuming yesterday's
        // server state. The offline path can still open an already prepared queue.
        const checkPreviewInstance = Platform.OS === 'web' && publicClientConfig.localMode
          && typeof navigator !== 'undefined' && navigator.onLine !== false;
        if (cachedDecks.length > 0 && !checkPreviewInstance) {
          setAvailableDecks(cachedDecks);
          const cachedDeck = cachedDecks.find((item) => item.id === storedDeckId) || cachedDecks[0];
          const [cachedStudy, snapshot, filterExamples, newWordOrder] = await timing.measure('cacheRead', () => Promise.all([
            readTodayStudyCache(cachedDeck.id),
            readStudyQueueCache<StudyQueueCard>(cachedDeck.id),
            getFilterNonGenshinExamples(),
            getNewWordOrder(),
          ]));
          if (!active || requestId !== openDeckRequestIdRef.current) return;
          const localUser = await getStoredUser();
          const previewScope = localUser
            ? (await readOfflineStudyCacheVersion(localUser.id, cachedDeck.id))?.progressScope ?? undefined : undefined;
          if (!active || requestId !== openDeckRequestIdRef.current) return;
          const savedWordOrder = snapshot?.preparationRevision?.match(/:new-word-order:(frequency|alphabetical|random)(?=:|$)/)?.[1] ?? 'original';
          if (cachedStudy && ((cachedStudy.newWordOrder ?? 'original') !== newWordOrder
            || (snapshot && savedWordOrder !== newWordOrder))) {
            timing.path = 'server';
            const prepared = await timing.measure('api', () => prepareStudyResponse(cachedDeck.id, {
              newWordOrder, minimumNewCards: snapshot?.cards.filter(isUnstartedWord).length,
            }));
            if (active && requestId === openDeckRequestIdRef.current) {
              await applyStudyResponse(prepared.response, prepared.decks ?? cachedDecks, requestId, prepared.response.progress,
                true, 0, timing, { snapshot, filterExamples }, { ...prepared, replaceUnstartedWords: true });
            }
            return;
          }
          if (cachedStudy && (!previewScope || snapshot?.preparationRevision?.endsWith(previewQueueSuffix(previewScope)))) {
            if (cachedStudy.deck.id !== cachedDeck.id) throw new Error('本机今日学习缓存与词库不匹配，请刷新后重试。');
            timing.afterLayout(() => {
              if (!active || requestId !== openDeckRequestIdRef.current) return;
              if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
              const syncStarted = PERF_DEBUG_ENABLED ? performance.now() : 0;
              const elapsed: { studySync?: number; favoriteSync?: number } = {};
              const studySyncPromise = flushStudySyncQueue(true).catch(error => {
                  if (active) recordAppLog('warn', ['[study] sync deferred', error]);
                  throw error;
                }).finally(() => {
                  if (PERF_DEBUG_ENABLED) elapsed.studySync = Math.round(performance.now() - syncStarted);
                });
              const favoriteSyncPromise = flushFavoriteMutations(true).catch(error => {
                  console.warn('[favorites] deferred sync', error);
                  throw error;
                }).finally(() => {
                  if (PERF_DEBUG_ENABLED) elapsed.favoriteSync = Math.round(performance.now() - syncStarted);
                });
              const offlinePreparationPromise = Promise.all([studySyncPromise, favoriteSyncPromise]).then(async () => {
                const { bootstrap, favoriteRevision } = await refreshOfflineSnapshot(cachedDeck.id);
                if (active && requestId === openDeckRequestIdRef.current) {
                  await readPreparedOfflineStudy(bootstrap.userId, bootstrap.deck.id, bootstrap.dateKey, favoriteRevision);
                }
              }).catch(error => {
                if (error instanceof ApiResponseError && [404, 405].includes(error.status)) {
                  recordAppLog('warn', ['[offline-study] server does not expose offline bootstrap; keeping the current queue']);
                  return;
                }
                recordAppLog('warn', ['[offline-study] background snapshot refresh failed', error]);
              });
              void Promise.allSettled([studySyncPromise, favoriteSyncPromise, offlinePreparationPromise]).then(results => {
                if (PERF_DEBUG_ENABLED) console.info('[study-preparation-background-sync]', {
                  totalMs: Math.round(performance.now() - syncStarted),
                  phasesMs: elapsed,
                  study: results[0].status, favorites: results[1].status,
                });
              });
            });
            if (snapshot && cachedStudy.dateKey === snapshot.dateKey && cachedStudy.dayBoundary === STUDY_DAY_BOUNDARY
              && snapshot.preparationRevision === studyQueuePreparationRevision(filterExamples, previewScope, newWordOrder)) {
              timing.path = 'saved_queue';
              await resumeSavedQueue(cachedStudy, cachedDeck, snapshot, filterExamples, requestId, timing);
            } else {
              timing.path = 'rebuild_cache';
              await applyStudyResponse(cachedStudy, cachedDecks, requestId, cachedStudy.progress,
                false, 0, timing, { snapshot, filterExamples }, { previewScope });
            }
            if (!active || requestId !== openDeckRequestIdRef.current) return;
            return;
          }
        }

        timing.path = 'server';
        const prepared = await timing.measure('api', () => prepareStudyResponse(storedDeckId || undefined));
        if (!active || requestId !== openDeckRequestIdRef.current) return;
        const decks = prepared.decks ?? cachedDecks;
        setAvailableDecks(decks);
        availableDecksRef.current = decks;
        await timing.measure('diskWrite', () => writeDecksCache(decks));
        if (!active || requestId !== openDeckRequestIdRef.current) return;
        await applyStudyResponse(prepared.response, decks, requestId, prepared.response.progress,
          false, 0, timing, undefined, prepared);
      } catch (err) {
        timing.finish('failed');
        if (active && requestId === openDeckRequestIdRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load decks');
        }
      } finally {
        if (active && requestId === openDeckRequestIdRef.current) setLoadingDecks(false);
      }
    })();
    return () => {
      active = false;
      if (requestId === openDeckRequestIdRef.current) openDeckRequestIdRef.current += 1;
      timing.finish('cancelled');
    };
  }, [applyStudyResponse, beginPreparation, resumeSavedQueue, startupRetryAttempt]);

  useEffect(() => subscribeStudyPreferencesCache((preferences) => {
    const nextEnabled = preferences.memoryNotesEnabled === true;
    if (preferences.wordStudyEnabled === false || !deck || !todayStudy) return;
    const nextLevels = normalizeStudyLevels(preferences.studyLevels ?? preferences.wordLevels ?? preferences.wordLevel);
    const currentLevels = normalizeStudyLevels(todayStudy.studyLevels);
    const levelChanged = JSON.stringify(nextLevels) !== JSON.stringify(currentLevels);
    const dailyNewChanged = preferences.dailyNewCards !== todayStudy.dailyNewCards;
    if (levelChanged || dailyNewChanged || todayStudy.memoryNotesEnabled !== nextEnabled) {
      void openDeck(deck.id, undefined, true).catch((error) => {
        setError(error instanceof Error ? error.message : '今日学习内容加载失败，请重试。');
      });
    }
  }), [deck, openDeck, todayStudy]);

  useEffect(() => {
    const restored = restoredVisit.current;
    restoredVisit.current = null;
    setShowBack(restored && restored.key === currentVisit?.key ? restored.back : false);
    cardElapsedMsRef.current = restored && restored.key === currentVisit?.key ? restored.elapsed : 0;
    cardActiveSinceRef.current = appStateRef.current === 'active' && studyFocusedRef.current ? Date.now() : null;
    setMemoryMessage(null);
    setMemoryEditorOpen(false);
    setFavoriteError(null);
    setRatingError(null);
    setWordAudioError(null);
    unloadAudio();
  }, [currentVisit?.key, unloadAudio]);

  useEffect(() => {
    if (currentVisit || nextQueueIndex < 0) return;
    const nextCard = studyQueue[nextQueueIndex]?.card;
    if (nextCard) setStudyNavigation((current) => currentStudyVisit(current) ? current : nextStudyVisit(current, nextCard));
  }, [currentVisit, nextQueueIndex, studyQueue]);

  useEffect(() => {
    const retrySync = (force = false) => {
      void flushStudySyncQueue(force).catch(error => recordAppLog('warn', ['[study] sync deferred', error]));
      void flushStudyActivityQueue().catch(error => console.warn('[study-activity] deferred sync', error));
      void flushFavoriteMutations().catch(() => undefined);
    };
    const retryOnReconnect = () => retrySync(true);
    retrySync();
    const interval = setInterval(retrySync, 60_000);
    if (Platform.OS === 'web') window.addEventListener('online', retryOnReconnect);
    const subscription = AppState.addEventListener('change', (state) => {
      const now = Date.now();
      if (appStateRef.current === 'active' && cardActiveSinceRef.current !== null) {
        cardElapsedMsRef.current += Math.max(0, now - cardActiveSinceRef.current);
        cardActiveSinceRef.current = null;
      }
      if (state === 'active' && studyFocusedRef.current) {
        cardActiveSinceRef.current = now;
      }
      appStateRef.current = state;
      if (state === 'active') retrySync();
      else if (state === 'background') {
        void flushStudySyncQueue().catch(error => recordAppLog('warn', ['[study] sync deferred', error]));
        void flushStudyActivityQueue().catch(error => console.warn('[study-activity] background sync deferred', error));
        void flushFavoriteMutations().catch(error => console.warn('[favorites] background sync deferred', error));
      }
    });
    return () => {
      clearInterval(interval);
      if (Platform.OS === 'web') window.removeEventListener('online', retryOnReconnect);
      subscription.remove();
    };
  }, []);

  const pronunciationWord = cleanField(currentCard?.fields?.[0] || currentCard?.front || '');
  const pronunciationFilename = currentCard?.audio?.[0] || '';
  const pronunciationVisitKey = currentVisit?.key;
  const canPlayWord = hasWordRecording(pronunciationWord, pronunciationFilename) && missingWordRecording !== pronunciationWord;
  const playAudio = useCallback((): Promise<WordAudioResult> => {
    if (!canPlayWord || !studyFocusedRef.current || !pronunciationWord || pronunciationVisitKey === undefined) return Promise.resolve('cancelled');
    claimAudioFocus(audioFocusOwnerRef.current);
    audioRequestIdRef.current += 1;
    unloadAudio();
    const completion = wordAudio.play({ word: pronunciationWord, filename: pronunciationFilename });
    wordAudioVisitRef.current = { key: pronunciationVisitKey, completion };
    return completion;
  }, [canPlayWord, pronunciationWord, pronunciationFilename, pronunciationVisitKey, unloadAudio, wordAudio]);

  const toggleCurrentFavorite = useCallback(async () => {
    if (!currentCard || !currentFavoriteKnown || favoriteUpdating) return;
    setFavoriteUpdating(true);
    setFavoriteError(null);
    try {
      const isFavorite = !currentFavorite;
      if (currentCard.study.kind === 'phrase') {
        if (!currentCard.study.phraseId) throw new Error('当前词组缺少稳定 ID，无法保存收藏；请重新打开学习页。');
        await updatePhraseFavorite(currentCard.study.phraseId, isFavorite ? 'add' : 'remove');
      } else {
        const favoriteWord = cleanField(currentCard.fields?.[0] || currentCard.front);
        await updateQuestWordStudy(isFavorite
          ? { action: 'add', word: favoriteWord, studyCardId: currentCard.study.cardId }
          : { action: 'remove', word: favoriteWord, ...(currentCard.study.cardId.startsWith('bw1~') ? { studyCardId: currentCard.study.cardId } : {}) });
      }
    } catch (caught) {
      recordAppLog('warn', ['[study] favorite failed', caught]);
      setFavoriteError(en ? 'Could not update favorite. Try again.' : '收藏未更新，请重试。');
    } finally {
      setFavoriteUpdating(false);
    }
  }, [currentCard, currentFavorite, currentFavoriteKnown, en, favoriteUpdating]);

  useFocusEffect(useCallback(() => {
    if (pronunciationVisitKey === undefined || currentCard?.study.kind === 'phrase') return;
    void playAudio();
    // Cancel late loads on a new visit/blur. Native pause is owned by the early
    // focus cleanup and the visit reset, before automatic native disposal.
    return () => wordAudio.cancel();
  }, [pronunciationVisitKey, currentCard?.study.kind, playAudio, wordAudio]));

  useEffect(() => {
    prefetchCardAudio(studyCards, Math.max(0, nextQueueIndex), AUDIO_PREFETCH_COUNT - 1);
  }, [nextQueueIndex, studyCards]);

  const handleDifficultySelect = async (difficulty: Difficulty, mastered = false, confirmedUserId?: string) => {
    if (!deck || !currentCard || !currentVisit || !currentQueueItem || currentRating || !todayStudy || currentQueueIndex < 0 || reviewActionRef.current) return;
    if (answerMode === 'after-answer' && !showBack) return;
    reviewActionRef.current = true;
    setRatingError(null);
    setSavingRating(true);
    const ratedVisitKey = currentVisit.key;
    try {
      const user = await getStoredUser();
      if (!user?.id || !isStudyCacheAccount(user.id) || (confirmedUserId && confirmedUserId !== user.id)) {
        throw new Error('请使用原学习账号保存评分。');
      }
      if (mastered && !confirmedUserId) {
        let readFailed = false;
        const seen = await hasSeenMasteryPrompt(user.id).catch(caught => {
          recordAppLog('warn', ['[mastery] prompt', caught]);
          readFailed = true;
          return false;
        });
        if (!seen) {
          if (studyFocusedRef.current && currentVisitKeyRef.current === ratedVisitKey) {
            setMasteryTarget({ key: ratedVisitKey, cardId: currentCard.id, userId: user.id, readFailed });
          }
          return;
        }
      }
      if (Platform.OS === 'android') {
        const pendingWidgetEvent = await getPendingStudyWidgetRatingEventId();
        if (pendingWidgetEvent) {
          setRatingError(en ? 'Your widget rating is being saved. Please wait.' : '正在保存桌面卡片的评分，请稍候。');
          return;
        }
        const latestWidgetEvent = await getLastStudyWidgetRatingEventId();
        if (latestWidgetEvent && latestWidgetEvent !== lastWidgetRatingEventRef.current) {
          try { await reconcileWidgetRating(); }
          catch (caught) { setError(caught instanceof Error ? caught.message : '无法刷新桌面评分后的学习记录。'); }
          return;
        }
      }
      if (sessionDateRef.current !== studyDateKey(new Date())) { void refreshStudyDay(); return; }
      if (!studyFocusedRef.current || currentVisitKeyRef.current !== ratedVisitKey) return;
      if (confirmedUserId) {
        try { await rememberMasteryPrompt(confirmedUserId); }
        catch (caught) {
          recordAppLog('warn', ['[mastery] prompt not saved', caught]);
          setRatingError(en ? 'Not marked. Check device storage and try again.' : '未能保存提示设置，请检查设备存储后重新标记。');
          return;
        }
      }
      if (!studyFocusedRef.current || currentVisitKeyRef.current !== ratedVisitKey || !isStudyCacheAccount(user.id)) return;
      finishMastery();
      mastery.dismissError();
      const now = Date.now();
      const queueUpdate = answerStudyQueueCard(studyQueue, currentQueueIndex, answeredCount, difficulty);
      if (!queueUpdate.answered) return;
      const fullQueueBefore = unfilteredStudyQueueRef.current ?? {
        cards: studyQueue,
        history: studyHistory,
        answeredCount,
      };
      const fullQueueIndex = fullQueueBefore.cards.findIndex((item) => item.card.id === currentCard.id);
      const fullQueueUpdate = fullQueueIndex >= 0
        ? answerStudyQueueCard(fullQueueBefore.cards, fullQueueIndex, answeredCount, difficulty)
        : queueUpdate;
      if (!fullQueueUpdate.answered) return;
      const activeElapsedMs = cardActiveSinceRef.current === null
        ? 0
        : Math.max(0, now - cardActiveSinceRef.current);
      const elapsed = cardElapsedMsRef.current + activeElapsedMs;
      const durationSecs = Math.max(1, Math.min(600, Math.round(elapsed / 1000)));
      cardElapsedMsRef.current = 0;
      cardActiveSinceRef.current = appStateRef.current === 'active' ? now : null;
      const dateKey = studyDateKey(new Date());
      let reviewEventId: string;
      let receipt: Awaited<ReturnType<typeof enqueueUndoableMastery>> | undefined;
      let completedWord: string | null = null;
      let updatedPhraseProgress: PhraseStudyProgress | null = null;
      let updatedWordProgress: CardProgress | null = null;
      if (currentCard.study.kind === 'phrase') {
        const phraseId = currentCard.study.phraseId;
        if (!phraseId) throw new Error('当前词组缺少稳定 ID，评分未保存；请重新打开学习页。');
        const phraseCatalog = phraseCatalogModule ?? await loadPhraseCatalogModule();
        setPhraseCatalogModule(phraseCatalog);
        updatedPhraseProgress = phraseCatalog.calculatePhraseProgress(
          phraseId,
          phraseProgressMap.get(phraseId) ?? currentCard.study.phraseProgress,
          difficulty,
          currentQueueItem.phase,
          todayStudy.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy',
          now,
          dateKey,
          mastered,
        );
        reviewEventId = createStudyReviewEventId();
        const payload: import('../../../shared/phrase-study').PhraseStudyReviewPayload = {
          kind: 'phrase',
          eventId: reviewEventId,
          userId: user.id,
          deckId: deck.id,
          phraseId,
          difficulty,
          phase: currentQueueItem.phase,
          isNew: currentQueueItem.phase === 'new',
          ...(mastered ? { mastered: true } : {}),
          occurredAt: now,
          durationSecs,
          dateKey, dayBoundary: STUDY_DAY_BOUNDARY,
          schedulerVersion: todayStudy.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy',
          ...(Platform.OS === 'web' && publicClientConfig.localMode ? { localPhraseProgress: updatedPhraseProgress } : {}),
        };
        if (mastered) receipt = await enqueueUndoableMastery(payload, updatedPhraseProgress);
        else await enqueueStudyReview(payload, updatedPhraseProgress);
        setPhraseProgressMap((previous) => new Map(previous).set(phraseId, updatedPhraseProgress!));
      } else {
        const nextProgress = new Map(progressMap);
        const updatedProgress = calculateCardProgress(
          currentCard,
          difficulty,
          nextProgress,
          currentQueueItem.phase,
          todayStudy.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy',
          mastered,
        );
        updatedWordProgress = updatedProgress;
        const reviewPayload = createStudyReviewPayload(currentCard, currentCard.study.cardId, deck.id, difficulty, updatedProgress, {
          eventId: createStudyReviewEventId(),
          isNew: currentQueueItem.phase === 'new',
          durationSecs,
          dateKey,
          phase: currentQueueItem.phase,
          mastered,
        });
        completedWord = reviewPayload.word;
        const payload = { ...reviewPayload, userId: user.id, dayBoundary: STUDY_DAY_BOUNDARY };
        if (mastered) receipt = await enqueueUndoableMastery(payload);
        else await enqueueStudyReview(payload);
        reviewEventId = reviewPayload.eventId;
        setProgressMap(new Map(nextProgress));
      }

      const answeredForHistory = currentCard.study.kind === 'phrase'
        ? { ...fullQueueUpdate.answered, card: { ...currentCard, study: { ...currentCard.study, queuePhase: fullQueueUpdate.answered.phase, phraseProgress: updatedPhraseProgress ?? currentCard.study.phraseProgress } } }
        : fullQueueUpdate.answered;
      const nextFullHistory = recordStudyHistory(fullQueueBefore.history, answeredForHistory, difficulty, now, reviewEventId);
      const nextFullCards = updatedPhraseProgress
        ? fullQueueUpdate.cards.map((item) => item.card.id === currentCard.id
            ? { ...item, card: { ...currentCard, study: { ...currentCard.study, queuePhase: item.phase, phraseProgress: updatedPhraseProgress! } } }
            : item)
        : fullQueueUpdate.cards;
      const filtered = filterStudyQueueByExample(nextFullCards, nextFullHistory, fullQueueUpdate.answeredCount, filterNonGenshinExamplesRef.current === true);
      const nextFullQueue = {
        cards: filtered.cards,
        history: nextFullHistory,
        answeredCount: fullQueueUpdate.answeredCount,
      };
      unfilteredStudyQueueRef.current = nextFullQueue;
      const visibleCards = filtered.visibleCards;
      const fullCounts = getStudyQueueCounts(nextFullQueue.cards);
      const cachedCards = nextFullQueue.cards.map((item) => ({
        ...item.card,
        study: { ...item.card.study, queuePhase: item.phase },
      }));
      setStudyQueue(visibleCards);
      setStudyHistory(nextFullHistory);
      if (ratedVisitKey !== undefined) {
        setStudyNavigation((current) => nextNavigationState(rateStudyVisit(current, ratedVisitKey, difficulty, mastered), visibleCards, fullQueueUpdate.answeredCount));
      }
      setAnsweredCount(fullQueueUpdate.answeredCount);
      const updatedTodayStudy = withLocalStudyProgress({
        ...todayStudy, cards: cachedCards, reviewCount: fullCounts.reviewCount, newCount: fullCounts.newCount,
      }, updatedWordProgress, updatedPhraseProgress, currentQueueItem.phase === 'new');
      setTodayStudy(updatedTodayStudy);
      const savedQueueSnapshot = {
        version: 2 as const,
        deckId: deck.id,
        dateKey: studyDateKey(new Date()),
        answeredCount: fullQueueUpdate.answeredCount,
        preparationRevision: queuePreparationRevisionRef.current,
        cards: nextFullQueue.cards,
        history: nextFullQueue.history,
      };
      const saved = Promise.allSettled([writeTodayStudyCache(updatedTodayStudy), writeStudyQueueCache(savedQueueSnapshot)])
        .then(results => {
          for (const result of results) {
            if (result.status === 'rejected') recordAppLog('error', ['[study] post-rating cache update failed', result.reason]);
          }
        });
      const scheduleSync = () => void flushStudySyncQueue().catch(error => recordAppLog('warn', ['[study] sync deferred', error]));
      if (receipt) {
        const confirmed = async () => {
          scheduleSync();
          const common = {
            reviewCount: updatedPhraseProgress?.reviewCount ?? updatedWordProgress?.reviewCount ?? 0,
            mastered,
            lastReview: updatedPhraseProgress?.lastReview ?? updatedWordProgress?.lastReview ?? now,
          };
          const ratedByUserId = user.id;
          if (currentCard.study.kind === 'phrase') {
            const phraseId = currentCard.study.phraseId;
            if (!phraseId) throw new Error('已掌握词组缺少稳定编号，本机完成清单未更新。');
            await updateCompletedVocabularyCacheAfterReview({ kind: 'phrase', phraseId, userId: ratedByUserId, ...common });
          } else {
            if (!completedWord) throw new Error('本次评分缺少单词内容，本机完成清单未更新。');
            await updateCompletedVocabularyCacheAfterReview({ kind: 'word', word: completedWord, userId: ratedByUserId, ...common });
          }
        };
        mastery.offer({ word, receipt, confirmed, restore: async () => {
          if (!isStudyCacheAccount(user.id) || sessionDateRef.current !== dateKey) throw new Error('学习会话已改变。');
          // Keep the original phase, spacing, history, FSRS state and answer face.
          // Favorite changes made on the next card remain independent of a rating.
          const favorites = favoriteState.getSnapshot();
          const before = {
            cards: updateQueueFavorites(fullQueueBefore.cards, favorites),
            history: updateQueueFavorites(fullQueueBefore.history, favorites),
            answeredCount,
          };
          unfilteredStudyQueueRef.current = before;
          setStudyQueue(updateQueueFavorites(studyQueue, favorites));
          setStudyHistory(before.history);
          setAnsweredCount(answeredCount);
          setProgressMap(progressMap);
          setPhraseProgressMap(phraseProgressMap);
          setTodayStudy(todayStudy);
          restoredVisit.current = { key: ratedVisitKey, back: showBack, elapsed };
          setShowBack(showBack);
          setStudyNavigation({
            ...studyNavigation,
            visits: studyNavigation.visits.map(visit => ({ ...visit, card: updateStudyFavorite(visit.card, favorites) })),
          });
          await saved;
          if (!isStudyCacheAccount(user.id) || sessionDateRef.current !== dateKey || studyDateKey() !== dateKey) throw new Error('学习会话已改变。');
          await Promise.all([writeTodayStudyCache(todayStudy), writeStudyQueueCache({ ...savedQueueSnapshot, ...before })]);
        } });
        if (!studyFocusedRef.current || appStateRef.current === 'background') finishMastery();
      } else scheduleSync();
      void flushFavoriteMutations().catch(() => undefined);
    } catch (err) {
      recordAppLog('error', ['[study] rating failed', err]);
      setRatingError(String(err).includes('其他窗口')
        ? (en ? 'Another tab changed this card. Refresh before trying again.' : '其他页面更新了学习记录，请刷新后重试。')
        : (en ? 'Rating not saved. Please try again.' : '评分未保存，请重试。'));
    } finally {
      reviewActionRef.current = false;
      setSavingRating(false);
    }
  };

  const showPreviousCard = useCallback(() => {
    setStudyNavigation((current) => previousStudyVisit(current));
  }, []);

  const showNextCard = useCallback(() => {
    setStudyNavigation((current) => nextNavigationState(current, studyQueue, answeredCount));
  }, [answeredCount, studyQueue]);

  const difficultyActionRef = useRef(handleDifficultySelect);
  difficultyActionRef.current = handleDifficultySelect;
  const previousActionRef = useRef(showPreviousCard);
  previousActionRef.current = showPreviousCard;
  const nextActionRef = useRef(showNextCard);
  nextActionRef.current = showNextCard;

  useEffect(() => {
    if (Platform.OS !== 'web' || !focused || !currentCard || memoryEditorOpen || confirmingMastery) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = desktopShortcut(event, ['flip', 'previous', 'next', 'again', 'hard', 'good', 'easy']);
      if (!action || savingRating) return;
      if (action !== 'flip' && action !== 'previous' && action !== 'next'
        && (!showBack || currentRating || (difficultyMode === 'two' && (action === 'hard' || action === 'easy')))) return;
      event.preventDefault();
      if (action === 'flip') setShowBack(value => !value);
      else if (action === 'previous') previousActionRef.current();
      else if (action === 'next') nextActionRef.current();
      else void difficultyActionRef.current(action);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmingMastery, currentCard, currentRating, difficultyMode, focused, memoryEditorOpen, savingRating, showBack]);

  const handleSaveMemory = async () => {
    if (currentCard?.study.kind === 'phrase') return;
    const studyCardId = currentCard?.study?.cardId;
    if (!studyCardId || !memoryDraft.trim()) return;
    setSavingMemory(true);
    setMemoryMessage(null);
    try {
      const saved = await saveMemoryNote(studyCardId, memoryDraft, currentCard.study.myComment?.id);
      setMemoryEditorOpen(false);
      setStudyQueue((previous) => previous.map((item) => item.card.id === currentCard.id
        ? { ...item, card: { ...item.card, study: { ...item.card.study, myComment: saved } } }
        : item));
      if (unfilteredStudyQueueRef.current) {
        unfilteredStudyQueueRef.current = {
          ...unfilteredStudyQueueRef.current,
          cards: unfilteredStudyQueueRef.current.cards.map((item) => item.card.id === currentCard.id
            ? { ...item, card: { ...item.card, study: { ...item.card.study, myComment: saved } } }
            : item),
        };
      }
    } catch (err) {
      recordAppLog('warn', ['[study] note save failed', err]);
      setMemoryMessage(en ? 'Note not saved. Try again.' : '笔记未保存，请重试。');
    } finally {
      setSavingMemory(false);
    }
  };

  const cardFields = currentCard?.fields ?? [];
  const word = cleanField(cardFields[0] || currentCard?.front || '');
  const isPhraseCard = currentCard?.study.kind === 'phrase';
  const phraseLevelLabel = currentCard?.study.phraseLevel === 'genshin_phrase_one'
    ? (en ? 'Genshin phrases I' : '原神词组一')
    : currentCard?.study.phraseLevel === 'genshin_phrase_two' ? (en ? 'Genshin phrases II' : '原神词组二') : '';
  const wordFrequencyLabel = formatWordFrequencyLabel(lookupWordFrequency(word));
  const phonetic = normalizePhonetic(cleanField(cardFields[1]));
  const defLine = cleanField(cardFields[3]);
  const selectedExample = currentCard?.study.selectedExample;
  const visibleSelectedExample = selectedExample && !isExcludedGenshinQuestId(selectedExample.questTarget?.questId)
    ? selectedExample
    : null;
  const exampleEn = cleanField(cardFields[4]);
  const exampleZh = cleanField(cardFields[5]);
  const visitKey = currentVisit?.key ?? null;
  const moreExamplesExpanded = showBack && visitKey !== null && expandedExampleVisit === visitKey;
  const additionalExamples = useMemo(() => {
    if (!showBack || isPhraseCard || !word) return [];
    const primaryText = normalizeExampleText(exampleEn);
    return lookupAdditionalQuestExamples(word)
      .filter((candidate) => candidate.questId !== visibleSelectedExample?.questTarget?.questId
        && !isExcludedGenshinQuestId(candidate.questId)
        && normalizeExampleText(candidate.exampleEn) !== primaryText)
      .slice(0, 2)
      .map(toQuestStudyExample);
  }, [exampleEn, isPhraseCard, showBack, visibleSelectedExample?.questTarget?.questId, word]);
  useEffect(() => {
    if (showBack) return;
    setExpandedExampleVisit(null);
    if (audioExampleId && audioExampleId !== 'primary') stopStudyAudio();
  }, [audioExampleId, showBack, stopStudyAudio]);
  const openExampleWords = (example = visibleSelectedExample, en = exampleEn, zh = exampleZh) => {
    const target = example?.audioTarget;
    const browserSpeech = Platform.OS === 'web' && publicClientConfig.localMode;
    let playback: SentenceContext['playback'];
    if (target?.type === 'quest') {
      playback = { dialogue: { id: target.dialogId, language: 'en-US', speechText: browserSpeech ? en : undefined } };
    } else if (target?.type === 'character' && !browserSpeech) {
      playback = { uri: getCharacterVoiceAudioUrl(target.characterId, target.lineId, 'en-US') };
    }
    // Don't let pending study autoplay interrupt a lookup or its own player.
    exampleAutoplayVisitKeyRef.current = visitKey;
    setSentenceContext({
      en, zh, playback,
      quest: example?.questTarget,
      savedSource: example?.questTarget ? {
        kind: 'quest', ...example.questTarget,
      } : target?.type === 'character' ? {
        kind: 'characterVoice',
        characterId: target.characterId,
        lineId: target.lineId,
      } : null,
      studyCard: currentCard && !isPhraseCard ? { id: currentCard.study.cardId, word } : undefined,
      follow: { audioTarget: target, onStart: stopStudyAudio },
    });
  };
  const exampleQuestTarget = visibleSelectedExample?.questTarget;
  const hasExampleAudio = Boolean(visibleSelectedExample?.audioTarget);
  const isPrimaryAudio = audioExampleId === 'primary';
  const primaryExamplePlaying = isPrimaryAudio && examplePlaybackActive;
  const primaryExampleUsesSpeech = isPrimaryAudio && exampleUsesSpeech;
  const canPlayExample = useExampleRecording(word, exampleEn, visibleSelectedExample);
  const exampleCharacterTarget = visibleSelectedExample?.audioTarget?.type === 'character'
    ? visibleSelectedExample.audioTarget : null;
  const exampleCharacterName = exampleCharacterTarget
    ? lookupLocalCharacterVoiceName(exampleCharacterTarget.characterId)
    : null;
  const exampleQuestSourceLabel = exampleQuestTarget
    ? formatQuestExampleSourceLabel(exampleQuestTarget, en)
    : null;
  const candidateOriginQuestTarget = currentCard?.study?.originQuestTarget;
  const originQuestTarget = isExcludedGenshinQuestId(candidateOriginQuestTarget?.questId)
    ? undefined
    : candidateOriginQuestTarget;
  const phraseOriginTarget = isPhraseCard ? visibleSelectedExample?.questTarget : undefined;
  const originDisplayTarget = isPhraseCard ? phraseOriginTarget : originQuestTarget;
  const originTaskTypeLabel = phraseOriginTarget?.taskType
    ? (en ? { AQ: 'Archon Quest', LQ: 'Story Quest', WQ: 'World Quest', EQ: 'Event Quest', IQ: 'Commission', Unknown: 'Genshin Quest' } : { AQ: '魔神任务', LQ: '传说任务', WQ: '世界任务', EQ: '活动任务', IQ: '委托任务', Unknown: '原神任务' } as const)[phraseOriginTarget.taskType]
    : en ? 'Genshin Quest' : '原神任务';
  const originSeriesTitle = phraseOriginTarget?.seriesTitle?.trim();
  const originQuestTitle = originDisplayTarget?.questTitle?.trim();
  const originQuestDisplayTitle = originDisplayTarget
    ? (isPhraseCard ? originQuestTitle : `${originQuestTitle} · v${originDisplayTarget.version}`)
    : undefined;
  const showOriginSeriesTitle = Boolean(originSeriesTitle && originQuestTitle
    && originSeriesTitle.toLocaleLowerCase() !== originQuestTitle.toLocaleLowerCase());
  useEffect(() => {
    setExampleAudioKey(null);
    setExampleUsesSpeech(false);
    setExampleAudioUnavailable(false);
    setExampleAudioProblem(null);
    const target = visibleSelectedExample?.audioTarget;
    if (target) setExampleAudioKey(target.type === 'quest' ? `quest:${target.dialogId}` : `character:${target.characterId}:${target.lineId}`);
    return undefined;
  }, [currentVisit?.key, visibleSelectedExample?.audioTarget, exampleQuestTarget?.itemId, exampleQuestTarget?.questId, exampleEn, word]);
  const playExampleAudio = useCallback(async (automatic = false, additional?: QuestStudyExample) => {
    const example = additional ?? visibleSelectedExample;
    const text = additional?.exampleEn ?? exampleEn;
    const id = additional?.questTarget.itemId ?? 'primary';
    const requestedVisitKey = currentVisit?.key;
    if ((!additional && !canPlayExample) || !studyFocusedRef.current || currentVisitKeyRef.current !== requestedVisitKey) return;
    setAutoplaySleepEnded(false);
    if (automatic) {
      try {
        if (!await startAutoplaySleepTimer()) return;
      } catch (caught) {
        recordAppLog('warn', ['[study] autoplay timer unavailable', caught]);
        return;
      }
    }
    // Reading sleep preferences is asynchronous. A previous card must not
    // resume here and interrupt the new card's pronunciation.
    if (!studyFocusedRef.current || currentVisitKeyRef.current !== requestedVisitKey) return;
    const target = example?.audioTarget;
    const questTarget = example?.questTarget;
    if (!target && !text) return;
    if (!automatic) exampleAutoplayVisitKeyRef.current = requestedVisitKey ?? null;
    if (!automatic && audioExampleId === id && (examplePlaybackActive || isExampleAudioLoading)) {
      audioRequestIdRef.current += 1;
      unloadAudio();
      setIsExampleAudioLoading(false);
      return;
    }
    claimAudioFocus(audioFocusOwnerRef.current);
    const requestId = ++audioRequestIdRef.current;
    const ownsRequest = () => requestId === audioRequestIdRef.current && studyFocusedRef.current
      && currentVisitKeyRef.current === requestedVisitKey;
    const dialogId = target?.type === 'quest' ? target.dialogId : null;
    let rate: number;
    try {
      const stopped = unloadAudio();
      setAudioExampleId(id);
      setLoadingExampleDialogId(dialogId);
      setIsExampleAudioLoading(true);
      setExampleUsesSpeech(false);
      setExampleAudioUnavailable(false);
      setExampleAudioProblem(null);
      await stopped;
      rate = await readVoicePlaybackRate();
      if (!ownsRequest()) return;
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
    } catch (caught) {
      if (ownsRequest()) {
        setLoadingExampleDialogId(null);
        setIsExampleAudioLoading(false);
        recordAppLog('warn', ['[study] playback unavailable', caught]);
        setExampleAudioProblem(caught instanceof VoicePlaybackRateError
          ? caught.messageFor(en) : en ? 'Could not play the example.' : '暂时无法播放');
      }
      return;
    }
    if (!ownsRequest()) return;
    setPlayingExampleDialogId(dialogId);
    const speakWithDevice = () => {
      if (!deviceSpeechEnabled || !ownsRequest() || !text) return;
      setPlayingExampleDialogId(null);
      setExamplePlaybackActive(true);
      const finished = () => {
        if (ownsRequest()) setExamplePlaybackActive(false);
      };
      Speech.speak(text, {
        language: 'en-US', rate,
        onStart: () => { if (ownsRequest()) setExampleUsesSpeech(true); },
        onDone: finished, onStopped: finished,
        onError: caught => {
          if (!ownsRequest()) return;
          finished();
          setExampleUsesSpeech(false);
          setExampleAudioUnavailable(true);
          setExampleAudioProblem('系统朗读失败，请检查设备英语语音设置。');
          recordAppLog('warn', ['[study-example-audio] device speech failed', { word, target }, caught]);
        },
      });
    };
    try {
      let uri: string | null;
      if (Platform.OS === 'web' && publicClientConfig.localMode) {
        speakWithDevice();
        return;
      } else if (target?.type === 'quest') {
        uri = await getCachedQuestAudioUri(target.dialogId, 'en-US', 10_000);
      } else if (target?.type === 'character') {
        uri = await getCachedRemoteAudioUri(
          `character:${target.characterId}:${target.lineId}`,
          getCharacterVoiceAudioUrl(target.characterId, target.lineId),
          10_000,
        );
      } else {
        uri = await getCachedVocabularyExampleAudioUri(word, text, questTarget);
      }
      if (!ownsRequest()) return;
      if (!uri) {
        recordAppLog('warn', ['[study-example-audio] remote example recording is not indexed', { word, target }]);
        if (deviceSpeechEnabled) speakWithDevice();
        else setExampleAudioUnavailable(true);
        return;
      }
      audioPlayer.replace({ uri });
      audioPlayer.setPlaybackRate(rate, 'high');
      loadedExampleDialogIdRef.current = dialogId;
      audioPlayer.play();
      setExamplePlaybackActive(true);
    } catch (caught) {
      recordAppLog('warn', ['[study-example-audio] remote recording failed', { word, target }, caught]);
      if (deviceSpeechEnabled) speakWithDevice();
      else if (ownsRequest()) {
        if (isMissingRecording(caught)) setExampleAudioUnavailable(true);
        else setExampleAudioProblem('例句录音播放失败');
      }
    } finally {
      if (requestId === audioRequestIdRef.current) {
        setLoadingExampleDialogId(null);
        setIsExampleAudioLoading(false);
      }
    }
  }, [audioPlayer, canPlayExample, currentVisit?.key, en, visibleSelectedExample, exampleEn, audioExampleId, examplePlaybackActive, isExampleAudioLoading, word, unloadAudio]);
  useEffect(() => {
    const visitKey = currentVisit?.key;
    const target = visibleSelectedExample?.audioTarget;
    if (!canPlayExample || !exampleAudioAutoplay || !visitKey || !exampleEn || (target && !exampleAudioKey)) return undefined;
    const expectedAudioKey = target
      ? target.type === 'quest' ? `quest:${target.dialogId}` : `character:${target.characterId}:${target.lineId}`
      : null;
    if (expectedAudioKey && exampleAudioKey !== expectedAudioKey) return undefined;
    if (exampleAutoplayVisitKeyRef.current === visitKey) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      const pronunciation = wordAudioVisitRef.current;
      const waitForWord = !isPhraseCard && canPlayWord;
      if (waitForWord && pronunciation?.key !== visitKey) return;
      void afterStudyWordAudio(waitForWord ? pronunciation?.completion : undefined,
        () => !cancelled && studyFocusedRef.current && exampleAutoplayVisitKeyRef.current !== visitKey, async () => {
        exampleAutoplayVisitKeyRef.current = visitKey;
        await playExampleAudio(true);
      }).catch(caught => { if (!cancelled) recordAppLog('warn', ['[study] autoplay failed', caught]); });
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [canPlayExample, canPlayWord, visibleSelectedExample?.audioTarget, currentVisit?.key, exampleAudioAutoplay, exampleAudioKey, exampleEn, isPhraseCard, playExampleAudio]);
  useFocusEffect(useCallback(() => {
    if (!resumeExampleAutoplayRef.current) return undefined;
    resumeExampleAutoplayRef.current = false;
    let cancelled = false;
    const timer = setTimeout(() => {
      const pronunciation = wordAudioVisitRef.current;
      void afterStudyWordAudio(!isPhraseCard && canPlayWord ? pronunciation?.completion : undefined,
        () => !cancelled && studyFocusedRef.current, () => playExampleAudio(true))
        .catch(caught => { if (!cancelled) recordAppLog('warn', ['[study] autoplay failed', caught]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [canPlayWord, isPhraseCard, playExampleAudio]));
  const openExampleQuest = (additional?: SelectedExample) => {
    const example = additional ?? visibleSelectedExample;
    const quest = example?.questTarget;
    if (!quest || !example.canOpenQuest) return;
    const exampleTarget = example.audioTarget;
    const carriesExampleProgress = exampleTarget?.type === 'quest' && loadedExampleDialogIdRef.current === exampleTarget.dialogId;
    const currentTime = carriesExampleProgress ? Math.max(0, audioStatus.currentTime || 0) : 0;
    const finished = carriesExampleProgress && (audioStatus.didJustFinish
      || (audioStatus.duration > 0 && currentTime >= audioStatus.duration - 0.15));
    resumeExampleAutoplayRef.current = !additional && exampleAudioAutoplay;
    stopStudyAudio();
    console.info(`[perf][main] example-open:start questId=${quest.questId} itemId=${quest.itemId}`);
    router.navigate({
      pathname: '/quests',
      params: {
        questId: String(quest.questId),
        questVersion: quest.version,
        section: quest.section,
        itemId: quest.itemId,
        word,
        targetText: additional?.exampleEn ?? exampleEn,
        returnToStudy: '1',
        returnToHistory: undefined,
        openRequestId: createQuestOpenRequestId(),
        ...(!additional && exampleAudioAutoplay ? { autoPlayExample: '1' } : {}),
        ...(currentTime > 0 && !finished ? { audioPositionSeconds: String(currentTime) } : {}),
        ...(finished ? { audioFinished: '1' } : {}),
      },
    });
  };
  const openExampleCharacter = () => {
    if (!exampleCharacterTarget) return;
    resumeExampleAutoplayRef.current = exampleAudioAutoplay;
    stopStudyAudio();
    router.navigate({ pathname: '/quests', params: {
      characterId: exampleCharacterTarget.characterId,
      voiceLineId: exampleCharacterTarget.lineId,
      voiceIndex: undefined,
      word,
      returnToStudy: '1',
      returnToHistory: undefined,
      voiceKind: undefined,
      continueToStudy: undefined,
      questId: undefined,
      questVersion: undefined,
      section: undefined,
      itemId: undefined,
      targetText: undefined,
      openRequestId: undefined,
      audioPositionSeconds: undefined,
      audioFinished: undefined,
      autoPlayExample: undefined,
    } });
  };
  const openOriginQuest = () => {
    if (!originDisplayTarget) return;
    console.info(`[perf][main] origin-open:start questId=${originDisplayTarget.questId} itemId=${originDisplayTarget.itemId}`);
    router.navigate({
      pathname: '/quests',
      params: {
        questId: String(originDisplayTarget.questId),
        questVersion: originDisplayTarget.version,
        section: originDisplayTarget.section,
        itemId: originDisplayTarget.itemId,
        word,
        returnToStudy: '1',
        returnToHistory: undefined,
        openRequestId: createQuestOpenRequestId(),
      },
    });
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView style={styles.content} contentContainerStyle={[styles.contentInner, tabletLayout && styles.contentInnerTablet]} showsVerticalScrollIndicator={false}>
        {loadingDecks && (!deck || !currentCard) && (
          <View style={styles.centerCard}><ActivityIndicator color={colors.primary} /><Text style={styles.centerText}>{en ? 'Preparing your study session…' : '正在准备今天的学习内容…'}</Text></View>
        )}

        {!loadingDecks && !deck && !error && (
          <View style={styles.centerCard}><Text style={styles.centerText}>{en ? 'No deck available. Check your study settings in Me.' : '还没有可用词库，请在“我的”中检查学习偏好。'}</Text></View>
        )}

        {!!error && <View style={styles.errorCard}><Text style={styles.errorText}>{en ? 'Could not load your study session. Try again.' : '学习内容暂时无法加载，请重试。'}</Text><PressableButton onPress={() => {
          if (deck) void (sessionDateRef.current !== studyDateKey(new Date()) ? refreshStudyDay() : reloadDeck());
          else setStartupRetryAttempt(attempt => attempt + 1);
        }} disabled={loadingDecks}>{en ? 'Retry' : '重试'}</PressableButton></View>}

        {deck && currentCard && (
          <View style={styles.sectionStack} key={cardLayoutRequest} onLayout={onFirstCardLayout}>
            <View style={styles.progressCard}>
              <View style={styles.progressRow}>
                <Text style={styles.progressText}>{en ? `${answeredCount} completed` : `已完成 ${answeredCount} 次`}</Text>
                <Text style={styles.progressText}>{Math.round(sessionProgress * 100)}%</Text>
              </View>
              <View style={styles.progressBarTrack}><View style={[styles.progressBarFill, { width: `${sessionProgress * 100}%` }]} /></View>
              <View style={styles.queueSummary}>
                {queueSummaryRows.map((row) => {
                  const expanded = expandedQueue === row.key;
                  return <TouchableOpacity
                    key={row.key}
                    accessibilityRole="button"
                    accessibilityLabel={`${row.label} ${row.count} 个`}
                    accessibilityState={{ disabled: row.count === 0, expanded }}
                    disabled={row.count === 0}
                    onPress={() => setExpandedQueue((current) => current === row.key ? null : row.key)}
                    style={[styles.queuePill, row.style, row.count === 0 && styles.queuePillDisabled, expanded && styles.queuePillActive]}
                  >
                    <Text style={styles.queuePillLabel}>{row.label}</Text>
                    <Text style={styles.queuePillValue}>{row.count}</Text>
                    <Text style={styles.queuePillChevron}>{expanded ? '⌃' : '⌄'}</Text>
                  </TouchableOpacity>;
                })}
              </View>
              {expandedQueueRow ? <View style={styles.queueDetail}>
                <Text style={styles.queueDetailTitle}>{expandedQueueRow.label} · {expandedQueueRow.count}{en ? '' : ' 个'}</Text>
                <ScrollView nestedScrollEnabled style={styles.queueDetailScroll} showsVerticalScrollIndicator={false}>
                  <Text style={styles.queueDetailWords}>{expandedQueueRow.items.map((item) => cleanField(item.card.fields?.[0] || item.card.front)).filter(Boolean).join(' · ')}</Text>
                </ScrollView>
              </View> : null}
            </View>

            <View style={styles.studyCard}>
              {!!originDisplayTarget && <TouchableOpacity onPress={openOriginQuest} style={styles.originQuestBanner} activeOpacity={0.8}>
                {isPhraseCard ? <Text style={styles.originQuestPhraseText}>
                  <Text style={styles.originQuestPhraseLabel}>{originTaskTypeLabel}{showOriginSeriesTitle ? `  ${originSeriesTitle}` : ''}</Text>
                  <Text style={styles.originQuestTitle}>{`\n${originQuestDisplayTitle}`}</Text>
                </Text> : <View style={styles.originQuestText}>
                  <View style={styles.originQuestMetadataRow}>
                    <Text style={isPhraseCard ? styles.originQuestPhraseLabel : styles.originQuestLabel}>
                      {isPhraseCard ? originTaskTypeLabel : (en ? 'From a quest' : '来自原神任务')}
                    </Text>
                    {showOriginSeriesTitle && <Text numberOfLines={1} style={styles.originQuestSeries}>{originSeriesTitle}</Text>}
                  </View>
                  <Text style={styles.originQuestTitle} numberOfLines={1}>{originQuestDisplayTitle}</Text>
                </View>}
                <Text style={isPhraseCard ? styles.originQuestPhraseAction : styles.originQuestAction}>{en ? 'View passage ›' : '返回原文 ›'}</Text>
              </TouchableOpacity>}
              <View style={styles.wordRow}>
                <View style={styles.wordTextWrap}>
                  <Text style={[styles.wordText, { fontSize: studyWordFontSize(word), lineHeight: studyWordFontSize(word) + 7 }]}>{word}</Text>
                  {!!phraseLevelLabel && <Text style={styles.frequencyText}>{phraseLevelLabel}</Text>}
                  {!isPhraseCard && <View style={styles.pronunciationPill}><Text style={styles.phoneticText}>{phonetic ?? (en ? 'No IPA' : '暂无音标')}</Text></View>}
                  {!isPhraseCard && !!word && <Text style={styles.frequencyText}>{wordFrequencyLabel}</Text>}
                </View>
                <View style={styles.wordTools}>
                  <View style={styles.wordActions}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`${currentFavorite ? (en ? 'Remove favorite' : '取消收藏') : (en ? 'Favorite' : '收藏')} ${word}${!currentFavoriteKnown ? (en ? ', checking favorites' : '，正在读取收藏状态') : ''}`}
                      accessibilityState={{ selected: currentFavorite, disabled: favoriteUpdating || !currentFavoriteKnown }}
                      disabled={favoriteUpdating || !currentFavoriteKnown}
                      onPress={() => void toggleCurrentFavorite()}
                      style={styles.favoriteButton}
                    >
                      <FavoriteIcon selected={currentFavorite} loading={favoriteUpdating || (!currentFavoriteKnown && !favoriteReadError)} />
                    </TouchableOpacity>
                    {!isPhraseCard && canPlayWord && <DialoguePlaybackButton source="speech" isPlaying={false} accessibilityLabel={`播放 ${word} 发音`} onPress={() => void playAudio()} />}
                  </View>
                  {canMarkMastered && <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={en ? 'Mark as mastered' : '标为已掌握'}
                    onPress={() => void handleDifficultySelect('easy', true)}
                    style={styles.masteryButton}>
                    <Text style={styles.masteryLabel}>{en ? 'Mark as mastered' : '标为已掌握'}</Text>
                  </TouchableOpacity>}
                </View>
              </View>
              {savingRating && <Text accessibilityLiveRegion="polite" style={styles.actionHint}>{en ? 'Saving…' : '正在保存评分…'}</Text>}
              {ratingError && <Text accessibilityRole="alert" style={styles.favoriteError}>{ratingError}</Text>}
              {!!favoriteError && <Text style={styles.favoriteError}>{favoriteError}</Text>}
              {!currentFavoriteKnown && !!favoriteReadError && <TouchableOpacity accessibilityRole="button" onPress={() => void readStudyFavorites()}><Text style={styles.favoriteError}>{en ? 'Favorites unavailable' : '收藏暂时不可用'}{en ? ' · Tap to retry' : ' · 点击重试'}</Text></TouchableOpacity>}
              {!isPhraseCard && wordAudioError && <Text accessibilityLiveRegion="polite" style={styles.favoriteError}>{wordAudioError}</Text>}
              {autoplaySleepEnded && <Text accessibilityLiveRegion="polite" style={styles.actionHint}>{en ? 'Sleep timer ended. Playback paused.' : '自动播放定时结束，已暂停播放。'}</Text>}

              {!showBack ? (
                <>
                  {!!exampleEn && (
                    <Pressable onLongPress={() => openExampleWords()} style={[styles.blockCard, styles.exampleCard]}>
                      <View style={styles.exampleEnglishRow}>
                        <HighlightedExample text={exampleEn} word={word} style={styles.exampleEn} />
                        {canPlayExample && (!isPrimaryAudio || !exampleAudioUnavailable) && <DialoguePlaybackButton
                          isPlaying={primaryExamplePlaying}
                          loading={isPrimaryAudio && (isExampleAudioLoading || loadingExampleDialogId !== null)}
                          source={primaryExampleUsesSpeech ? 'speech' : 'recording'}
                          accessibilityLabel={primaryExamplePlaying ? (en ? 'Stop example audio' : '停止例句音频') : primaryExampleUsesSpeech ? (en ? 'Read example aloud' : '系统朗读例句') : hasExampleAudio ? (en ? 'Play original audio' : '播放例句原声') : (en ? 'Play example voice' : '播放例句配音')}
                          onPress={() => { void playExampleAudio(); }}
                        />}
                      </View>
                      {primaryExampleUsesSpeech && <Text style={styles.actionHint}>{en ? 'Original audio unavailable. Using device speech.' : '原声暂不可用，已改为系统朗读'}</Text>}
                      {isPrimaryAudio && exampleAudioProblem && <TouchableOpacity accessibilityRole="button" onPress={() => { void playExampleAudio(); }}><Text style={styles.actionHint}>{exampleAudioProblem}{en ? ' · Tap to retry' : ' · 点击重试'}</Text></TouchableOpacity>}
                      {(exampleQuestTarget || exampleCharacterTarget) && (
                        <View style={styles.exampleMetaRow}>
                          {exampleCharacterTarget
                            ? <TouchableOpacity onPress={openExampleCharacter} accessibilityRole="link" activeOpacity={0.72} style={styles.exampleSourceButton}><Text style={styles.exampleQuestLink}>{en ? 'Voice line: ' : '角色语音：'}{exampleCharacterName || (en ? 'Unknown character' : '角色名缺失')} ›</Text></TouchableOpacity>
                            : exampleQuestTarget
                              ? visibleSelectedExample?.canOpenQuest
                                ? <TouchableOpacity onPress={() => openExampleQuest()} accessibilityRole="link" activeOpacity={0.72} style={styles.exampleSourceButton}><Text style={styles.exampleQuestLink}>{exampleQuestSourceLabel} ›</Text></TouchableOpacity>
                                : <Text style={styles.exampleVersionLocked}>{exampleQuestSourceLabel}{en ? ' · Unavailable' : ' · 暂不可打开'}</Text>
                              : null}
                        </View>
                      )}
                    </Pressable>
                  )}
                </>
              ) : (
                <View style={styles.answerStack}>
                  {!!defLine && <View style={[styles.blockCard, styles.definitionCard]}>{isPhraseCard
                    ? <Text style={styles.definitionText}>{defLine}</Text>
                    : <StudyDefinition key={currentVisit?.key ?? currentCard.id} word={word} textStyle={styles.definitionText} />}</View>}
                  {(!!exampleEn || !!exampleZh) && (
                    <Pressable onLongPress={() => openExampleWords()} style={[styles.blockCard, styles.exampleCard]}>
                      {!!exampleEn && <View style={styles.exampleEnglishRow}>
                        <HighlightedExample text={exampleEn} word={word} style={styles.exampleEn} />
                        {canPlayExample && (!isPrimaryAudio || !exampleAudioUnavailable) && <DialoguePlaybackButton
                          isPlaying={primaryExamplePlaying}
                          loading={isPrimaryAudio && (isExampleAudioLoading || loadingExampleDialogId !== null)}
                          source={primaryExampleUsesSpeech ? 'speech' : 'recording'}
                          accessibilityLabel={primaryExamplePlaying ? (en ? 'Stop example audio' : '停止例句音频') : primaryExampleUsesSpeech ? (en ? 'Read example aloud' : '系统朗读例句') : hasExampleAudio ? (en ? 'Play original audio' : '播放例句原声') : (en ? 'Play example voice' : '播放例句配音')}
                          onPress={() => { void playExampleAudio(); }}
                        />}
                      </View>}
                      {primaryExampleUsesSpeech && <Text style={styles.actionHint}>{en ? 'Original audio unavailable. Using device speech.' : '原声暂不可用，已改为系统朗读'}</Text>}
                      {isPrimaryAudio && exampleAudioProblem && <TouchableOpacity accessibilityRole="button" onPress={() => { void playExampleAudio(); }}><Text style={styles.actionHint}>{exampleAudioProblem}{en ? ' · Tap to retry' : ' · 点击重试'}</Text></TouchableOpacity>}
                      {!!exampleZh && <Text style={[styles.exampleZh, styles.primaryExampleTranslation]}>{exampleZh}</Text>}
                      {(exampleQuestTarget || exampleCharacterTarget) && <View style={styles.exampleMetaRow}>
                        {exampleCharacterTarget
                          ? <TouchableOpacity onPress={openExampleCharacter} accessibilityRole="link" activeOpacity={0.72} style={styles.exampleSourceButton}><Text style={styles.exampleQuestLink}>{en ? 'Voice line: ' : '角色语音：'}{exampleCharacterName || (en ? 'Unknown character' : '角色名缺失')} ›</Text></TouchableOpacity>
                          : visibleSelectedExample?.canOpenQuest
                            ? <TouchableOpacity onPress={() => openExampleQuest()} accessibilityRole="link" activeOpacity={0.72} style={styles.exampleSourceButton}><Text style={styles.exampleQuestLink}>{exampleQuestSourceLabel} ›</Text></TouchableOpacity>
                            : <Text style={styles.exampleVersionLocked}>{exampleQuestSourceLabel}{en ? ' · Unavailable' : ' · 暂不可打开'}</Text>}
                      </View>}
                    </Pressable>
                  )}
                  {additionalExamples.length > 0 && (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: moreExamplesExpanded }}
                        onPress={() => {
                          if (moreExamplesExpanded && audioExampleId && audioExampleId !== 'primary') stopStudyAudio();
                          setExpandedExampleVisit(moreExamplesExpanded ? null : visitKey);
                        }}
                        style={styles.moreExamplesButton}
                      >
                        <Text style={styles.moreExamplesLabel}>{moreExamplesExpanded ? (en ? 'Fewer examples' : '收起更多例句') : en ? `More examples (${additionalExamples.length})` : `更多例句（${additionalExamples.length}）`}</Text>
                        <Ionicons name={moreExamplesExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primaryDark} />
                      </Pressable>
                      {moreExamplesExpanded && additionalExamples.map((example) => {
                        const quest = example.questTarget;
                        const isCurrentAudio = audioExampleId === quest.itemId;
                        const play = () => { void playExampleAudio(false, example); };
                        return (
                          <Pressable
                            key={quest.itemId}
                            onLongPress={() => openExampleWords(example, example.exampleEn, example.exampleZh)}
                            style={[styles.blockCard, styles.exampleCard]}
                          >
                            <View style={styles.exampleEnglishRow}>
                              <HighlightedExample text={example.exampleEn} word={word} style={styles.exampleEn} />
                              {(example.audioTarget || deviceSpeechEnabled) && !(isCurrentAudio && exampleAudioUnavailable) && (
                                <DialoguePlaybackButton
                                  isPlaying={isCurrentAudio && examplePlaybackActive}
                                  loading={isCurrentAudio && isExampleAudioLoading}
                                  source={isCurrentAudio && exampleUsesSpeech ? 'speech' : 'recording'}
                                  accessibilityLabel={isCurrentAudio && examplePlaybackActive ? (en ? 'Stop example audio' : '停止例句音频') : (en ? 'Play example audio' : '播放例句音频')}
                                  onPress={play}
                                />
                              )}
                            </View>
                            <Text style={[styles.exampleZh, styles.additionalExampleTranslation]}>{example.exampleZh}</Text>
                            {isCurrentAudio && exampleUsesSpeech && <Text style={styles.actionHint}>{en ? 'Using device speech' : '已改为系统朗读'}</Text>}
                            {isCurrentAudio && exampleAudioProblem && <TouchableOpacity accessibilityRole="button" onPress={play}><Text style={styles.actionHint}>{exampleAudioProblem}{en ? ' · Tap to retry' : ' · 点击重试'}</Text></TouchableOpacity>}
                            {example.canOpenQuest
                              ? <TouchableOpacity onPress={() => openExampleQuest(example)} accessibilityRole="link" style={styles.additionalExampleSource}>
                                  <Text style={styles.exampleQuestLink}>{formatQuestExampleSourceLabel(quest, en)} ›</Text>
                                </TouchableOpacity>
                              : <Text style={[styles.exampleVersionLocked, styles.additionalExampleSource]}>{formatQuestExampleSourceLabel(quest, en)}{en ? ' · Unavailable' : ' · 暂不可打开'}</Text>}
                          </Pressable>
                        );
                      })}
                    </>
                  )}
                  {!!currentCard.study.builtInMnemonics.length && (
                    <View style={[styles.blockCard, styles.mnemonicCard]}>
                      <Text style={styles.blockLabel}>{en ? 'Memory aid' : '助记'}</Text>
                      {currentCard.study.builtInMnemonics.map((item, index) => <StudyMnemonic key={`${currentCard.id}-mnemonic-${index}`} note={item} />)}
                    </View>
                  )}
                  {!isPhraseCard && MEMORY_METHODS_ENABLED && (Platform.OS === 'web' ? webPreferences.notes : todayStudy?.memoryNotesEnabled === true) && <View style={[styles.blockCard, styles.memoryCard]}>
                    <View style={styles.memoryHeader}>
                      <Text style={styles.blockLabel}>{t('study.memoryNoteTitle')}</Text>
                    </View>
                    {currentCard.study.myComment?.content ? <Text selectable style={styles.mnemonicText}>{currentCard.study.myComment.content}</Text> : null}
                    <View style={styles.memoryFooter}>
                      <Text style={styles.memoryInfoText}>{t('study.memoryNotePrivate')}</Text>
                      <View style={styles.memoryFooterRow}>
                        <PressableButton onPress={() => {
                          setMemoryDraft(currentCard.study.myComment?.content ?? '');
                          setMemoryMessage(null);
                          setMemoryEditorOpen(true);
                        }}>{t('study.editMemoryNote')}</PressableButton>
                      </View>
                    </View>
                  </View>}
                </View>
              )}
            </View>
          </View>
        )}

        {deck && !loadingDecks && !error && !currentCard && activeStudyQueue.length > 0 && (
          <View style={styles.centerCard}>
            <Text style={styles.completedTitle}>{en ? 'Practice continues' : '正在继续本轮巩固'}</Text>
            <Text style={styles.centerText}>{en ? 'Remaining cards will return at their scheduled intervals.' : '剩余学习条目将按设定的间隔继续出现。'}</Text>
            {studyNavigation.visits.length > 0 ? <PressableButton onPress={showPreviousCard} variant="secondary" containerStyle={styles.reviewAction}>{en ? 'Previous' : '返回上一项'}</PressableButton> : null}
          </View>
        )}

        {deck && !loadingDecks && !error && !currentCard && activeStudyQueue.length === 0 && (
          <View style={styles.centerCard}>
            <Text style={styles.completedTitle}>{noMatchesForExampleFilter ? (en ? 'No words match your filters' : '没有符合筛选条件的单词') : deferredCount > 0 ? (en ? 'Session complete' : '本轮学习已结束') : (en ? 'All done for today' : '今日任务已完成')}</Text>
            <Text style={styles.centerText}>
              {noMatchesForExampleFilter
                ? (en ? 'None of these words have quest or character examples. Change the filter or load another set.' : '本轮单词都没有原神任务或角色对话例句。可以调整筛选，或再加载一组新词。')
                : deferredCount > 0
                  ? en ? `${deferredCount} remaining. Your ratings are saved for tomorrow.` : `${deferredCount} 个词仍需巩固，已保留原评分，明天继续。`
                : (en ? 'Take a break or add more words for today.' : '休息一下，或者临时增加一组新学内容。')}
            </Text>
            {!!extraStudyMessage && <Text style={styles.extraStudyMessage}>{extraStudyMessage}</Text>}
            {studyNavigation.visits.length > 0 ? <PressableButton onPress={showPreviousCard} variant="secondary" containerStyle={styles.reviewAction}>{en ? 'Previous' : '返回上一项'}</PressableButton> : null}
            {studyHistory.length > 0 ? <View style={styles.reviewActions}>
              <PressableButton
                onPress={() => router.push({ pathname: '/study-review', params: { deckId: deck.id } })}
                containerStyle={styles.reviewAction}
                numberOfLines={1}
                textStyle={{ fontSize: typography.sizes.sm }}
              >{en ? `Review (${studyHistory.length})` : `学习后复习（${studyHistory.length}）`}</PressableButton>
            </View> : null}
            {noMatchesForExampleFilter ? <PressableButton onPress={() => router.navigate('/settings')} variant="secondary" containerStyle={styles.reviewAction}>{en ? 'Change example filter' : '调整例句筛选'}</PressableButton> : null}
            <View style={styles.completedActions}>
              <PressableButton onPress={() => void loadExtraCards()} disabled={loadingExtraCards || savingRating} variant="secondary" containerStyle={styles.completedAction}>
                {loadingExtraCards ? (en ? 'Preparing…' : '正在准备…') : (en ? 'Learn 10 more' : '再学 10 个')}
              </PressableButton>
              <PressableButton onPress={() => router.navigate('/stats')} variant="secondary" containerStyle={styles.completedAction}>{t('app.statistics')}</PressableButton>
            </View>
          </View>
        )}
      </ScrollView>

      {mastery.word && <View style={styles.undoBar}>
        <Text accessibilityLiveRegion="polite" numberOfLines={2} style={styles.undoMessage}>{en ? `Marked “${mastery.word}” as mastered` : `已将「${mastery.word}」标为已掌握`}</Text>
        <TouchableOpacity accessibilityRole="button" disabled={savingRating} style={styles.undoAction} onPress={async () => {
          if (reviewActionRef.current) return;
          reviewActionRef.current = true;
          setSavingRating(true);
          try { await mastery.undo(); }
          finally { reviewActionRef.current = false; setSavingRating(false); }
        }}><Text style={styles.undoLabel}>{en ? 'Undo' : '撤销'}</Text></TouchableOpacity>
      </View>}
      {!!mastery.error && <Text accessibilityRole="alert" style={styles.favoriteError}>{mastery.error}</Text>}
      {deck && currentCard && (
        <View style={styles.difficultyDock}>
          {currentRating ? <View style={styles.navigationRow}>
            <PressableButton onPress={showNextCard} variant="secondary" containerStyle={styles.navigationButton}>{en ? 'Next ›' : '下一项 ›'}</PressableButton>
          </View> : answerMode === 'after-answer' && showBack ? null : <View style={styles.navigationRow}>
            <PressableButton onPress={showPreviousCard} disabled={!canShowPrevious || savingRating} variant="secondary" containerStyle={styles.navigationButton}>{en ? '‹ Previous' : '‹ 上一项'}</PressableButton>
            <PressableButton onPress={() => setShowBack((value) => !value)} disabled={savingRating} variant="secondary" containerStyle={styles.answerToggleButton}>{showBack ? t('study.hideAnswer') : t('study.showAnswer')}</PressableButton>
            <PressableButton onPress={showNextCard} disabled={savingRating} variant="secondary" containerStyle={styles.navigationButton}>{en ? 'Skip ›' : '跳过 ›'}</PressableButton>
          </View>}
          {currentRating ? <Text style={styles.ratingRecorded}>{currentMastered ? (en ? 'Mastered. No further reviews scheduled.' : '已掌握，不再安排复习。') : en ? `Rated: ${difficultyLabel(currentRating, difficultyMode, locale)}.` : `已记录：${difficultyLabel(currentRating, difficultyMode, locale)}。`}{en ? ' You can keep reading or move to the next word.' : '你可以继续查看，或手动前往下一词。'}</Text> : answerMode === 'after-answer' && !showBack ? null : <View style={styles.difficultyGrid}>
            {difficultyMode === 'two' ? <>
              <DifficultyButton difficulty="again" label={en ? 'Unfamiliar' : '不熟悉'} nextReview={reviewPreview.again} disabled={savingRating} onPress={() => void handleDifficultySelect('again')} />
              <DifficultyButton difficulty="good" label={en ? 'Familiar' : '熟悉'} nextReview={reviewPreview.good} disabled={savingRating} onPress={() => void handleDifficultySelect('good')} />
            </> : <>
              <DifficultyButton difficulty="again" label={t('study.difficulty.again')} nextReview={reviewPreview.again} disabled={savingRating} onPress={() => void handleDifficultySelect('again')} />
              <DifficultyButton difficulty="hard" label={t('study.difficulty.hard')} nextReview={reviewPreview.hard} disabled={savingRating} onPress={() => void handleDifficultySelect('hard')} />
              <DifficultyButton difficulty="good" label={t('study.difficulty.good')} nextReview={reviewPreview.good} disabled={savingRating} onPress={() => void handleDifficultySelect('good')} />
              <DifficultyButton difficulty="easy" label={t('study.difficulty.easy')} nextReview={reviewPreview.easy} disabled={savingRating} onPress={() => void handleDifficultySelect('easy')} />
            </>}
          </View>}
        </View>
      )}

      {confirmingMastery && <MasteryDialog word={word} en={en} readFailed={masteryTarget.readFailed}
        onCancel={() => setMasteryTarget(null)}
        onConfirm={() => {
          setMasteryTarget(null);
          if (studyFocusedRef.current && currentVisitKeyRef.current === masteryTarget.key) void handleDifficultySelect('easy', true, masteryTarget.userId);
        }} />}
      <AppBottomNav active="study" />
      {memoryEditorOpen ? <Modal visible transparent animationType="fade" onRequestClose={() => { if (!savingMemory) setMemoryEditorOpen(false); }}>
        <KeyboardViewport style={styles.memoryEditorBackdrop}>
          <FormScrollView style={styles.memoryEditor} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.memoryEditorContent}>
            <Text style={styles.blockLabel}>{t('study.memoryNoteTitle')}</Text>
            <FormInput autoFocus value={memoryDraft} onChangeText={setMemoryDraft} multiline editable={!savingMemory}
              style={styles.memoryInput} placeholder={t('study.memoryNotePlaceholder')} accessibilityLabel={t('study.memoryNoteTitle')} textAlignVertical="top" />
            {memoryMessage ? <Text accessibilityLiveRegion="polite" style={styles.memoryMessage}>{memoryMessage}</Text> : null}
            <View style={styles.memoryFooterRow}>
              <PressableButton variant="secondary" disabled={savingMemory} onPress={() => setMemoryEditorOpen(false)}>{t('feedback.close')}</PressableButton>
              <PressableButton onPress={() => void handleSaveMemory()} disabled={savingMemory || !memoryDraft.trim()}>{t(savingMemory ? 'study.savingMemoryNote' : 'study.saveMemoryNote')}</PressableButton>
            </View>
          </FormScrollView>
        </KeyboardViewport>
      </Modal> : null}
      {sentenceContext ? <SentenceWordPanel
        sentence={sentenceContext}
        favorites={Object.fromEntries(studyQueue.map(({ card }) => [normalizeSentenceWord(cleanField(card.fields?.[0] || card.front)), card.study.isFavorite]))}
        onClose={() => setSentenceContext(null)}
      /> : null}
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  deckButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  deckButtonText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  content: { flex: 1 },
  contentInner: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.lg, gap: layoutSpacing.section },
  contentInnerTablet: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: spacing['3xl'], paddingTop: spacing.xl, paddingBottom: spacing['2xl'] },
  sectionStack: { gap: layoutSpacing.card },
  heroCard: { backgroundColor: colors.surface, borderRadius: surfaceRadius.emphasis, padding: spacing.xl, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  heroTitle: { fontSize: typography.sizes['2xl'], fontWeight: typography.weights.bold, color: colors.foreground },
  heroText: { marginTop: spacing.sm, fontSize: typography.sizes.base, lineHeight: 22, color: colors.mutedForeground },
  controlCard: { backgroundColor: colors.surface, borderRadius: surfaceRadius.emphasis, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: layoutSpacing.group, ...shadows.sm },
  controlLabel: { fontSize: typography.sizes.base, fontWeight: typography.weights.semibold, color: colors.foreground },
  controlHelp: { fontSize: typography.sizes.sm, lineHeight: 20, color: colors.mutedForeground },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  numberInput: { width: 88, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, backgroundColor: colors.background, paddingHorizontal: spacing.md, paddingVertical: spacing.md, fontSize: typography.sizes.base, color: colors.foreground },
  reloadButton: { flex: 1 },
  todayHint: { fontSize: typography.sizes.sm, color: colors.mutedForeground },
  centerCard: { backgroundColor: colors.surface, borderRadius: surfaceRadius.emphasis, padding: spacing.xl, alignItems: 'center', gap: layoutSpacing.card, borderWidth: 1, borderColor: colors.border },
  centerText: { fontSize: typography.sizes.base, color: colors.mutedForeground, textAlign: 'center' },
  completedTitle: { fontSize: typography.sizes.xl, color: colors.foreground, fontWeight: typography.weights.bold },
  completedActions: { width: '100%', flexDirection: 'row', gap: spacing.sm },
  reviewActions: { width: '100%', flexDirection: 'row', gap: spacing.sm },
  reviewAction: { flex: 1 },
  completedAction: { flex: 1 },
  extraStudyMessage: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center' },
  errorCard: { backgroundColor: colors.errorLight, borderRadius: borderRadius.lg, padding: spacing.lg },
  errorText: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 20 },
  deckCard: { backgroundColor: colors.surface, borderRadius: surfaceRadius.emphasis, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  deckCardActive: { borderColor: colors.primary, borderWidth: 2 },
  deckCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md },
  deckCardTextWrap: { flex: 1 },
  deckCardTitle: { fontSize: typography.sizes.xl, fontWeight: typography.weights.semibold, color: colors.foreground },
  deckCardSubtitle: { marginTop: spacing.xs, fontSize: typography.sizes.sm, color: colors.mutedForeground },
  deckCardMeta: { marginTop: spacing.sm, fontSize: typography.sizes.sm, color: colors.mutedForeground },
  deckTag: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.full, backgroundColor: colors.infoLight, color: colors.info, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, textTransform: 'uppercase' },
  progressCard: { paddingHorizontal: spacing.xs, paddingVertical: 2 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.xs },
  progressText: { fontSize: typography.sizes.xs, color: colors.mutedForeground, fontWeight: typography.weights.semibold },
  progressBarTrack: { height: 4, borderRadius: borderRadius.full, backgroundColor: colors.muted, overflow: 'hidden' },
  progressBarFill: { height: '100%', backgroundColor: colors.primary },
  queueSummary: { marginTop: spacing.sm, flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border },
  queuePill: { flex: 1, minHeight: 38, paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: 0, backgroundColor: 'transparent', borderRightWidth: 1, borderRightColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2 },
  queuePillLearning: { backgroundColor: 'transparent' },
  queuePillReview: { backgroundColor: 'transparent', borderRightWidth: 0 },
  queuePillDisabled: { opacity: 0.55 },
  queuePillActive: { backgroundColor: colors.muted },
  queuePillLabel: { flexShrink: 1, fontSize: 11, color: colors.mutedForeground },
  queuePillValue: { fontSize: typography.sizes.sm, fontWeight: typography.weights.bold, color: colors.foreground },
  queuePillChevron: { color: colors.mutedForeground, fontSize: 12 },
  queueDetail: { marginTop: spacing.xs, paddingVertical: spacing.sm, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border },
  queueDetailTitle: { marginBottom: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  queueDetailScroll: { maxHeight: 110 },
  queueDetailWords: { color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 22 },
  sourcesRow: { gap: spacing.sm, paddingRight: spacing.lg },
  sourceChip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  sourceChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  sourceChipText: { fontSize: typography.sizes.sm, color: colors.mutedForeground },
  sourceChipTextActive: { color: colors.primaryForeground },
  studyCard: { paddingVertical: spacing.xs },
  originQuestBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  originQuestText: { flex: 1 },
  originQuestPhraseText: { flex: 1, color: colors.foreground, fontSize: typography.sizes.xs, lineHeight: 18 },
  originQuestMetadataRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  originQuestLabel: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  originQuestPhraseLabel: { color: colors.mutedForeground, fontSize: 10 },
  originQuestSeries: { flexShrink: 1, color: colors.mutedForeground, fontSize: 10 },
  originQuestTitle: { marginTop: 2, color: colors.foreground, fontSize: typography.sizes.xs },
  originQuestAction: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  originQuestPhraseAction: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  wordRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.xs },
  wordTextWrap: { flexGrow: 1, flexShrink: 1, flexBasis: 155, minWidth: 0 },
  wordText: { letterSpacing: -0.5, fontWeight: '700', color: colors.foreground },
  pronunciationPill: { marginTop: spacing.xs, alignSelf: 'flex-start' },
  phoneticText: { fontSize: typography.sizes.sm, lineHeight: 19, color: colors.mutedForeground },
  frequencyText: { marginTop: 2, fontSize: typography.sizes.xs, lineHeight: 16, color: colors.mutedForeground },
  wordActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  favoriteButton: { width: 30, height: 30, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  wordTools: { marginLeft: 'auto', alignItems: 'flex-end', gap: spacing.xs },
  masteryButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  masteryLabel: { fontSize: typography.sizes.xs, fontWeight: '600', color: colors.primary },
  undoBar: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', width: '100%', maxWidth: 620, paddingHorizontal: spacing.lg, gap: spacing.md, backgroundColor: colors.primarySoft },
  undoMessage: { flex: 1, color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 20 },
  undoAction: { minHeight: 48, minWidth: 52, alignItems: 'center', justifyContent: 'center' },
  undoLabel: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: '700' },
  actionHint: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  favoriteError: { marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  answerStack: { marginTop: spacing.md, gap: 0 },
  blockCard: { borderBottomWidth: 1, borderColor: colors.border, backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: spacing.md },
  blockLabel: { marginBottom: spacing.xs, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, color: colors.mutedForeground, textTransform: 'uppercase' },
  definitionCard: { backgroundColor: 'transparent' },
  definitionText: { fontSize: typography.sizes.base, lineHeight: 25, fontWeight: typography.weights.medium, color: colors.foreground },
  exampleCard: { backgroundColor: 'transparent' },
  moreExamplesButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  moreExamplesLabel: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  additionalExampleTranslation: { flex: 0, marginTop: spacing.xs },
  additionalExampleSource: { alignSelf: 'stretch', paddingVertical: spacing.xs },
  exampleEnglishRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  exampleEn: { flex: 1, fontSize: typography.sizes.base, lineHeight: 24, color: colors.foreground },
  examplePlain: { color: colors.foreground, fontWeight: typography.weights.normal },
  exampleHighlight: { color: colors.primaryDark, fontWeight: typography.weights.bold },
  primaryExampleTranslation: { flex: 0, marginTop: spacing.xs },
  exampleZh: { flex: 1, fontSize: typography.sizes.sm, lineHeight: 21, color: colors.mutedForeground },
  exampleMetaRow: { marginTop: spacing.xs, flexDirection: 'row', alignItems: 'flex-start' },
  exampleSourceButton: { flex: 1, paddingVertical: 2 },
  exampleQuestLink: { flexShrink: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 17, textDecorationLine: 'underline', textDecorationColor: colors.border },
  exampleVersionLocked: { flexShrink: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 17 },
  mnemonicCard: { backgroundColor: 'transparent' },
  mnemonicText: { fontSize: typography.sizes.sm, lineHeight: 21, color: colors.foreground, marginBottom: spacing.xs },
  memoryCard: { backgroundColor: 'transparent' },
  memoryHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  memoryInput: { minHeight: 64, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, backgroundColor: colors.surface, padding: spacing.md, fontSize: typography.sizes.sm, color: colors.foreground },
  memoryEditorBackdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(15, 23, 42, 0.5)' },
  memoryEditor: { flexGrow: 0, width: '100%', maxWidth: 520, alignSelf: 'center', backgroundColor: colors.surface, borderRadius: borderRadius.xl },
  memoryEditorContent: { padding: spacing.lg, gap: spacing.md },
  memoryFooter: { gap: spacing.md },
  memoryInfoText: { fontSize: typography.sizes.sm, color: colors.foreground },
  memoryFooterRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.sm },
  memoryMessage: { fontSize: typography.sizes.xs, color: colors.primary },
  difficultyDock: { backgroundColor: colors.surface, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border, gap: spacing.xs, ...shadows.lg },
  navigationRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  navigationButton: { flex: 1 },
  answerToggleButton: { flex: 1.25 },
  ratingHint: { color: colors.mutedForeground, fontSize: 11, textAlign: 'center' },
  ratingRecorded: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, textAlign: 'center', paddingVertical: spacing.xs },
  difficultyGrid: { flexDirection: 'row', gap: spacing.xs },
  diffButtonContainer: { flex: 1 },
  diffButton: { minHeight: 52, paddingVertical: spacing.xs, paddingHorizontal: 2, borderRadius: borderRadius.sm },
  diffButtonContent: { alignItems: 'center', justifyContent: 'center', gap: 1 },
  diffButtonLabel: { color: colors.primaryForeground, fontSize: 13, fontWeight: typography.weights.semibold },
  diffButtonTime: { color: colors.primaryForeground, fontSize: 10, lineHeight: 13, opacity: 0.9 },
  button: { paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, alignItems: 'center', justifyContent: 'center', ...shadows.sm },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
});
