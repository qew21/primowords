import { actionFailure } from '../../lib/action-message';
import { ArchiveLinks } from '../../components/ArchiveDirectory';
import { ReaderControlIcon } from '../../components/ReaderControlIcon';
import { StackActions, useIsFocused } from '@react-navigation/native';
import { DesktopWordPreview } from '../../components/DesktopWordPreview';
import { desktopShortcut, useDesktopWeb } from '../../lib/web-desktop';
import { useThemeStyles, useAppTheme } from '../../components/AppThemeProvider';
import { type Ref, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  type AppStateStatus,
  FlatList,
  type FlatListProps,
  Modal,
  type NativeScrollEvent,
  type CellRendererProps,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import publicSiteConfig from '../../../shared/public-site-config.json';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { addKoreanQuestText, prefetchKoreanQuest, useKoreanReaderLocales } from '../../lib/reader-locales';
import { startLocalQuestSpeech } from '../../lib/local-quest-speech';
import { publicClientConfig } from '../../lib/public-client-config';
import { fetchQuestCatalog, fetchQuestDetail, updateQuestWordStudy } from '../../lib/api';
import { studyDateKey } from '../../../shared/study-day';
import { CatalogSession } from '../../lib/catalog-session';
import { useFavorites } from '../../hooks/useFavorites';
import { favoriteValue } from '../../lib/favorite-state';
import { formatQuestDisplayText, type QuestTextDisplayLanguage } from '../../lib/quest-text-format';
import { canonicalKnowledgeWord } from '../../../shared/ghosun-knowledge';
import { normalizeVocabularyWord, vocabularyPossessiveBase } from '../../../shared/study-word-forms.js';
import { enqueueStudyActivity } from '../../lib/study-activity-queue';
import { createStudyActivityEventId } from '../../../shared/study-activity';
import {
  estimateQuestDialogueLayouts,
  findStepDialogueIndex,
  questSelectableWordSet,
  findPlayableDialoguePosition,
  findQuestItemTarget,
  findQuestWordTarget,
  getQuestDialogId,
  getQuestReaderTextMetrics,
  hasLegacyQuestDialogueOrder,
  resolveQuestDialoguePosition,
  resolveQuestReaderTarget,
  shouldApplyReaderNavigation,
  textContainsWord,
  type QuestWordTarget,
} from '../../lib/quest-reader';
import type { GameSettingCategoryCode, QuestCatalogResponse, QuestDetail, QuestLocalizedText, QuestSummary, QuestTaskType, QuestWordStudyResponse, QuestWordStudyStatus } from '../../types/genshin';
import { AppBottomNav } from '../../components/AppBottomNav';
import { useTabletLayout } from '../../hooks/useTabletLayout';
import { PlaybackIcon } from '../../components/PlaybackIcon';
import { DialoguePlaybackButton } from '../../components/DialoguePlaybackButton';
import { PlaybackFollowButton } from '../../components/PlaybackFollowButton';
import { playbackFollowOffset, PLAYBACK_FOLLOW_POSITION, PLAYBACK_FOLLOW_TOLERANCE } from '../../lib/playback-follow';
import { adjacentQuestSentence, questSentenceAt, type QuestSentencePosition } from '../../lib/quest-sentence';
import { SentenceWordPanel } from '../../components/SentenceWordPanel';
import { WebContentDataGate } from '../../components/WebContentDataGate';
import { lookupQuestVocabularyDefinition } from '../../lib/sentence-tools';
import { FavoriteIcon } from '../../components/FavoriteIcon';
import { GameSettingsPanel } from '../../components/GameSettingsPanel';
import { DisclosureChevron } from '../../components/DisclosureChevron';
import { SelectionSheet, SelectionOption } from '../../components/SelectionSheet';
import { GameContentSearchField } from '../../components/GameContentSearchField';
import { useSearchKeyboard } from '../../components/KeyboardViewport';
import { GameContentSearchResults, type GameContentSearchSession } from '../../components/GameContentSearchResults';
import type { GameContentFilterKey } from '../../lib/game-content-search-results.types';
import { borderRadius, layoutSpacing, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../../theme';
import { WORD_LEVEL_LABELS, wordLevelsFromStudyLevels, type AppLocale } from '../../../shared/preferences';
import { isStandardVocabularyWord } from '../../../shared/standard-vocabulary';
import { filterQuestVocabulary } from '../../../shared/quest-vocabulary';
import { isExcludedGenshinQuestId } from '../../../shared/excluded-genshin-quest-ids';
import { useTabBack } from '../../hooks/useTabBack';
import { getAvailableQuestAudioIds, initializeQuestAudioAvailability } from '../../lib/quest-audio-availability';
import { useAppPreferences } from '../../lib/app-preferences';
import { shouldCloseQuestDetailBeforeNavigation } from '../../lib/navigation';
import { clearWebQuestLinkParams } from '../../lib/web-quest-link';
import { presentSentence, readerSentencePresentation, sentenceVoiceLanguage } from '../../lib/sentence-presentation';
import { getCachedQuestAudioUri } from '../../lib/quest-audio-cache';
import { getIOSQuestQueuePlayer, prepareIOSQuestQueue, type QuestAudioQueueStatus, type QuestQueueLine } from '../../lib/quest-audio-queue';
import { DEFAULT_VOICE_LANGUAGE, getVoiceLanguagePreference, subscribeVoiceLanguage, voiceLanguageOption, type GameVoiceLanguage, type VoiceLanguagePreference } from '../../lib/voice-preferences';
import { DEFAULT_QUEST_READER_FONT_SIZE, getQuestReaderFontSize, subscribeQuestReaderFontSize, type QuestReaderFontSize } from '../../lib/quest-font-size';
import { readQuestStudyWordHighlights, subscribeQuestStudyWordHighlights } from '../../lib/quest-study-word-highlights';
import { recordAppLog } from '../../lib/app-logger';
import { recordPlaybackHistory } from '../../lib/playback-history';
import { Practice, useReaderTool } from '../../extensions/navigation';
import { QuestStep } from '../../components/QuestStep';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../../lib/audio-focus';
import { releaseQuestPlaybackAudioSession, setContinuousPlaybackAudioMode } from '../../lib/playback-audio-mode';
import { startAutoplaySleepTimer, subscribeAutoplaySleepTimer } from '../../lib/autoplay-sleep-timer';
import {
  buildVersionVoicedQuestQueue,
  getVersionPlaybackProgress,
  resolveVersionPlaybackCheckpoint,
  type VersionPlaybackCheckpoint,
} from '../../lib/version-quest-playback';
import {
  cacheQuestDetail,
  getQuestOfflineStatus,
  readLocalQuestDetail,
  searchLocalQuestCatalog,
  type QuestOfflineStatus,
} from '../../lib/quest-content-store';
import { questSearchTermVariants } from '../../lib/quest-search';
import { readReaderLanguagePreference, saveReaderLanguagePreference, subscribeReaderLanguage, readerAudioLanguage, voiceReaderLanguageOptions, voiceReaderDisplayLanguage, type ReaderLanguageMode } from '../../lib/reader-language';
import { useContinuousProgress } from '../../hooks/useReadingProgress';
import { saveReadingProgress } from '../../lib/reading-progress';
import { ReadingProgressIndicator } from '../../components/ReadingProgressIndicator';
import { useQuestVersions } from '../../hooks/useQuestVersions';
import { useReadingFilter } from '../../hooks/useReadingFilter';
import { questTypeLabels } from '../../components/game-labels';
import { ReadingFilterControl } from '../../components/ReadingFilterControl';

type LanguageMode = ReaderLanguageMode;
type ContentMode = 'settings' | 'quests';
type ReaderSection = 'dialogue' | 'steps';
const EMPTY_QUEST_AUDIO_IDS = new Set<number>();
type ReaderItem = QuestDetail['dialogue'][number] | QuestDetail['steps'][number];
type PendingReaderTarget = QuestWordTarget & { restore?: true };
type QuestBrowseSnapshot = {
  version: string | null;
  contentMode: ContentMode;
  query: string;
  taskTypeFilter: QuestTaskType | 'all';
  seriesFilters: string[];
  detail: QuestDetail | null;
  section: ReaderSection;
  selectedWord: string | null;
  selectedSearchQuery: string | null;
  selectedSearchMatch: NonNullable<QuestSummary['searchMatch']> | null;
  selectedItemId: string | null;
  activeStepIndex: number;
  playbackStartDialogueIndex: number;
  readerItemId: string | null;
};
type VersionPlaybackState = {
  version: string;
  quests: QuestSummary[];
  questIndex: number;
  status: 'loading' | 'playing' | 'paused';
};
let webCatalogSelection: { summary: QuestSummary; itemId?: string } | undefined;

const PERF_DEBUG = process.env.EXPO_PUBLIC_DEBUG_PERF === '1';
function perfLog(label: string, startedAt?: number) {
  if (!PERF_DEBUG) return;
  // console.info is patched by installAppLogger to also land in the in-app log
  // buffer, and surfaces in logcat (ReactNativeJS) for emulator/adb debugging.
  console.info(`[perf][quests] ${label}${startedAt ? ` +${Date.now() - startedAt}ms` : ''}`);
}
const QUEST_AUDIO_RATE_KEY = 'questAudioPlaybackRate';
const QUEST_SELECTED_VERSION_KEY = 'questSelectedVersion:v1';
const QUEST_LATEST_SNAPSHOT_KEY = 'questLatestSnapshotSeen:v1';
const VERSION_AUDIO_POSITION_PREFIX = 'questVersionAudioPosition:v1:';
const QUEST_AUDIO_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const AUDIO_START_TIMEOUT_MS = 12_000;

function yieldToNextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function parseVersionPlaybackCheckpoint(raw: string | null): VersionPlaybackCheckpoint | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<VersionPlaybackCheckpoint>;
    if (!Number.isSafeInteger(value.questId) || Number(value.questId) <= 0) return null;
    return {
      questId: Number(value.questId),
      dialogueIndex: Number.isSafeInteger(value.dialogueIndex) && Number(value.dialogueIndex) >= 0
        ? Number(value.dialogueIndex)
        : 0,
      itemId: typeof value.itemId === 'string' ? value.itemId : undefined,
      dialogueOrderRevision: typeof value.dialogueOrderRevision === 'string'
        ? value.dialogueOrderRevision
        : undefined,
    };
  } catch {
    return null;
  }
}

function isDialogue(item: ReaderItem): item is QuestDetail['dialogue'][number] {
  return 'fallbackRole' in item;
}

function localizedValue(value: QuestLocalizedText | undefined, language: LanguageMode, voiceLanguage: VoiceLanguagePreference = 'en-US') {
  if (!value) return '';
  if (language === 'ko' || (language === 'both' && voiceLanguage === 'ko-KR')) return value.ko ? formatQuestDisplayText(value.ko, 'ko') : '';
  if (language === 'ja' || (language === 'both' && voiceLanguage === 'ja-JP')) {
    const displayLanguage = value.ja ? 'ja' : value.en ? 'en' : 'zh';
    return formatQuestDisplayText(value.ja || value.en || value.zh, displayLanguage);
  }
  if (language === 'en') return formatQuestDisplayText(value.en || value.zh, value.en ? 'en' : 'zh');
  return formatQuestDisplayText(value.zh || value.en, value.zh ? 'zh' : 'en');
}

function questSeriesLabel(item: Pick<QuestSummary, 'seriesTitle' | 'chapterNumber'>, language: LanguageMode, voiceLanguage: VoiceLanguagePreference = 'en-US', excludeJapanese = false) {
  const displayLanguage = excludeJapanese && language === 'ja' ? 'en' : language;
  const displayVoiceLanguage = excludeJapanese ? 'en-US' : voiceLanguage;
  const chapter = localizedValue(item.chapterNumber, displayLanguage, displayVoiceLanguage);
  const series = localizedValue(item.seriesTitle, displayLanguage, displayVoiceLanguage);
  return [chapter, series].filter(Boolean).join(' · ');
}

function readerPrimaryValue(value: QuestLocalizedText | undefined, language: LanguageMode, voiceLanguage: VoiceLanguagePreference) {
  if (!value) return '';
  if (language === 'ko' || (language === 'both' && voiceLanguage === 'ko-KR')) return value.ko || (language === 'both' ? value.zh : '韩文文本缺失');
  if (language === 'zh') return formatQuestDisplayText(value.zh || value.en, value.zh ? 'zh' : 'en');
  if (language === 'ja' || (language === 'both' && voiceLanguage === 'ja-JP')) {
    const displayLanguage = value.ja ? 'ja' : value.en ? 'en' : 'zh';
    return formatQuestDisplayText(value.ja || value.en || value.zh, displayLanguage);
  }
  return formatQuestDisplayText(value.en || value.zh, value.en ? 'en' : 'zh');
}

function HighlightedText({ text, word, studyWords, onStudyWordPress, style, language = 'en' }: { text: string; word?: string | null; studyWords?: ReadonlySet<string>; onStudyWordPress?: (offset: number) => void; style?: object; language?: QuestTextDisplayLanguage }) {
  const styles = useThemeStyles(createStyles);
  const displayText = formatQuestDisplayText(text, language);
  const ranges: Array<{ start: number; end: number; kind: 'selected' | 'study' }> = [];

  if (word) {
    const candidates = [...new Set([word, ...word.split(/[^\p{L}\p{N}'‐‑‒–—−-]+/u)]
      .map((item) => item.trim())
      .filter(Boolean)
      .flatMap(questSearchTermVariants))]
      .sort((left, right) => right.length - left.length);
    const escape = (candidate: string) => candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/-/g, '[-‐‑‒–—−]');
    const english = candidates.filter((candidate) => /^[a-z]+(?:['-][a-z]+)*$/i.test(candidate));
    const other = candidates.filter((candidate) => !/^[a-z]+(?:'[a-z]+)?$/i.test(candidate));
    const englishAlternatives = english.map(escape).join('|') || '(?!)';
    const otherAlternatives = other.map(escape).join('|') || '(?!)';
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}'‐‑‒–—−-])(${englishAlternatives})(?=$|[^\\p{L}\\p{N}'‐‑‒–—−-])|(${otherAlternatives})`, 'giu');
    for (const match of displayText.matchAll(pattern)) {
      const prefix = match[1] ?? '';
      const candidate = match[2] ?? match[3] ?? '';
      const start = (match.index ?? 0) + prefix.length;
      if (candidate) ranges.push({ start, end: start + candidate.length, kind: 'selected' });
    }
  }

  if (language === 'en' && studyWords?.size) {
    const tokenPattern = /[A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*/g;
    for (const match of displayText.matchAll(tokenPattern)) {
      const token = normalizeVocabularyWord(match[0]);
      const variants = questSearchTermVariants(token);
      const possessiveBase = vocabularyPossessiveBase(token);
      const isPossessive = possessiveBase !== null && studyWords.has(possessiveBase);
      if (isPossessive || variants.some((variant) => studyWords.has(variant))) {
        const start = match.index ?? 0;
        ranges.push({ start, end: start + match[0].length, kind: 'study' });
      }
    }
  }

  const previewText = Platform.OS === 'web' && language === 'en' ? { dataSet: { wordPreviewText: '' } } : {};
  if (!ranges.length) return <Text {...previewText} style={style}>{displayText}</Text>;
  ranges.sort((left, right) => left.start - right.start
    || Number(right.kind === 'selected') - Number(left.kind === 'selected')
    || left.end - right.end);
  const parts: Array<{ text: string; start: number; kind: 'selected' | 'study' | null }> = [];
  let cursor = 0;
  for (const range of ranges) {
    // Selected/search matches take precedence over the broader study marker.
    if (range.start < cursor) continue;
    if (range.start > cursor) parts.push({ text: displayText.slice(cursor, range.start), start: cursor, kind: null });
    parts.push({ text: displayText.slice(range.start, range.end), start: range.start, kind: range.kind });
    cursor = range.end;
  }
  if (cursor < displayText.length) parts.push({ text: displayText.slice(cursor), start: cursor, kind: null });
  return <Text {...previewText} style={style}>{parts.map((part, index) => <Text
    key={`${part.kind ?? 'plain'}:${index}:${part.text}`}
    onPress={part.kind === 'study' && onStudyWordPress ? () => onStudyWordPress(part.start) : undefined}
    style={part.kind === 'selected' ? [style, styles.highlight] : part.kind === 'study' ? [style, styles.selectableWord] : style}
  >{part.text}</Text>)}</Text>;
}

function LocalizedBlock({ value, mode: selectedMode, voiceLanguage = 'en-US', selectedWord, searchQuery, studyWords, onStudyWordPress, primaryStyle, readerFontSize }: {
  value: QuestLocalizedText;
  mode: LanguageMode;
  voiceLanguage?: VoiceLanguagePreference;
  selectedWord?: string | null;
  searchQuery?: string | null;
  studyWords?: ReadonlySet<string>;
  onStudyWordPress?: (offset: number) => void;
  primaryStyle?: object;
  readerFontSize?: QuestReaderFontSize;
}) {
  const styles = useThemeStyles(createStyles);

  const mode = voiceReaderDisplayLanguage(selectedMode, voiceLanguage, false);
  const highlight = searchQuery ?? selectedWord;
  const metrics = readerFontSize ? getQuestReaderTextMetrics(readerFontSize) : null;
  const scaledPrimaryStyle = metrics
    ? [primaryStyle, { fontSize: readerFontSize, lineHeight: metrics.primaryLineHeight }]
    : primaryStyle;
  const translationStyle = metrics
    ? [styles.translationText, { fontSize: metrics.translationFontSize, lineHeight: metrics.translationLineHeight }]
    : styles.translationText;
  const koreanLine = <HighlightedText text={value.ko || '韩文文本缺失'} word={highlight} style={scaledPrimaryStyle} language="ko" />;
  if (mode === 'ko') return koreanLine;
  if (mode === 'both' && voiceLanguage === 'ko-KR') return <View style={styles.bilingualBlock}>
    {koreanLine}
    <HighlightedText text={value.zh} word={searchQuery} style={translationStyle} language="zh" />
  </View>;
  if (mode === 'zh') return <HighlightedText text={value.zh || value.en} word={highlight} studyWords={studyWords} onStudyWordPress={onStudyWordPress} style={scaledPrimaryStyle} language={value.zh ? 'zh' : 'en'} />;
  if (mode === 'en') return <HighlightedText text={value.en || value.zh} word={highlight} studyWords={studyWords} onStudyWordPress={onStudyWordPress} style={scaledPrimaryStyle} language={value.en ? 'en' : 'zh'} />;
  if (mode === 'ja') return <HighlightedText text={value.ja || value.en || value.zh} word={highlight} studyWords={studyWords} onStudyWordPress={onStudyWordPress} style={scaledPrimaryStyle} language={value.ja ? 'ja' : value.en ? 'en' : 'zh'} />;
  if (voiceLanguage === 'ja-JP') {
    return <View style={styles.bilingualBlock}>
      <HighlightedText text={value.ja || value.en || value.zh} word={highlight} studyWords={studyWords} onStudyWordPress={onStudyWordPress} style={scaledPrimaryStyle} language={value.ja ? 'ja' : value.en ? 'en' : 'zh'} />
      <HighlightedText text={value.zh} word={searchQuery} style={translationStyle} language="zh" />
    </View>;
  }
  return <View style={styles.bilingualBlock}><HighlightedText text={value.en || value.zh} word={highlight} studyWords={studyWords} onStudyWordPress={onStudyWordPress} style={scaledPrimaryStyle} language={value.en ? 'en' : 'zh'} /><HighlightedText text={value.zh} word={searchQuery} style={translationStyle} language="zh" /></View>;
}

function SearchMatchSnippet({ match }: { match: NonNullable<QuestSummary['searchMatch']> }) {
  const styles = useThemeStyles(createStyles);

  const role = match.role ? `${match.role.en || match.role.zh}${match.role.zh ? ` (${match.role.zh})` : ''} · ` : '';
  const { locale } = useAppPreferences();
  const label = locale === 'en' ? {
    title: 'Title', description: 'Description', parent: 'Series',
    chapter: 'Chapter', series: 'Series', scene: 'Summary',
    step: 'Step', role: 'Dialogue', dialogue: 'Dialogue',
  }[match.field] : {
    title: '命中标题', description: '命中简介', parent: '命中任务线',
    chapter: '命中章节', series: '命中任务线', scene: '命中剧情摘要',
    step: '命中步骤', role: '命中台词', dialogue: '命中台词',
  }[match.field];
  return <View style={styles.searchMatchBox}>
    <Text style={styles.searchMatchLabel}>{label}</Text>
    {!!match.en && <HighlightedText text={`${role}${match.en}`} word={match.query} style={styles.searchMatchEnglish} language="en" />}
    {!!match.zh && <HighlightedText text={match.zh} word={match.query} style={styles.searchMatchChinese} language="zh" />}
  </View>;
}

function QuestRoleSummary({ roles }: { roles: NonNullable<QuestSummary['roleSummary']> }) {
  const styles = useThemeStyles(createStyles);

  const english = useAppPreferences().locale === 'en';
  const names = roles.map((role) => {
    if (typeof role === 'string') return role.trim();
    return (english ? role.en || role.zh : role.zh || role.en).trim();
  }).filter(Boolean);
  if (!names.length) return null;
  return <View style={styles.questRolesRow}>
    <Text style={[styles.questRolesLabel, english && styles.castLabel]}>{english ? 'Cast' : '角色：'}</Text>
    <View style={styles.questRolesFlow}>
      {names.map((name, index) => <Text key={`${name}:${index}`} style={styles.questRoleName}>{name}</Text>)}
    </View>
  </View>;
}

function SegmentedButton({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const styles = useThemeStyles(createStyles);

  return <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} activeOpacity={0.85} style={[styles.segmentButton, active && styles.segmentButtonActive]}><Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text></TouchableOpacity>;
}


function FilterGlyph({ active }: { active: boolean }) {
  const styles = useThemeStyles(createStyles);

  return <View style={styles.filterGlyph}>
    <View style={[styles.filterGlyphBar, styles.filterGlyphBarWide, active && styles.filterGlyphBarActive]} />
    <View style={[styles.filterGlyphBar, styles.filterGlyphBarMiddle, active && styles.filterGlyphBarActive]} />
    <View style={[styles.filterGlyphBar, styles.filterGlyphBarNarrow, active && styles.filterGlyphBarActive]} />
  </View>;
}

function roleLabel(role: QuestLocalizedText, fallback: string, language: LanguageMode, voiceLanguage: VoiceLanguagePreference = 'en-US') {
  if (!role.en && !role.zh && !role.ja && /^TALK_ROLE_/i.test(fallback)) return '';
  const en = role.en || fallback;
  const zh = role.zh || en;
  if (language === 'ja') return role.ja || en || zh;
  if (language === 'ko' || (language === 'both' && voiceLanguage === 'ko-KR')) {
    return [role.ko, language === 'both' ? zh : ''].filter(Boolean).join(' · ') || zh || en;
  }
  if (language === 'both' && voiceLanguage === 'ja-JP') return `${role.ja || en || zh}${role.ja && zh ? ` (${zh})` : ''}`;
  return language === 'zh' ? `${zh} (${en})` : `${en} (${zh})`;
}


type QuestReaderRowProps = {
  item: ReaderItem;
  index: number;
  language: LanguageMode;
  voiceLanguage: VoiceLanguagePreference;
  blindTextRevealed: boolean;
  selectedWord: string | null;
  studyWords?: ReadonlySet<string>;
  selectedSearchQuery: string | null;
  selectedItemId: string | null;
  playingAudioId: number | null;
  locale: AppLocale;
  availableAudioIds: Set<number>;
  playableDialogue: Array<{ dialogId: number; index: number }>;
  readerFontSize: QuestReaderFontSize;
  handleDialogueLongPress: (itemId: string) => void;
  handleStudyWordPress: (section: 'dialogue' | 'steps', itemId: string, offset: number) => void;
  onToggleBlindText: (itemId: string) => void;
  playFromDialogue: (index: number) => void;
  playDialogueAudio: (dialogId: number, index: number) => void;
};
const QuestReaderRow = memo(function QuestReaderRow({ item, index, language, voiceLanguage, blindTextRevealed, selectedWord, studyWords, selectedSearchQuery, selectedItemId, playingAudioId, locale, availableAudioIds, playableDialogue, readerFontSize, handleDialogueLongPress, handleStudyWordPress, onToggleBlindText, playFromDialogue, playDialogueAudio }: QuestReaderRowProps) {
  const styles = useThemeStyles(createStyles);
  const usesBrowserSpeech = Platform.OS === 'web' && publicClientConfig.localMode && !publicClientConfig.gameVoiceOrigin;


  if (isDialogue(item)) {
    const itemId = String(item.id);
    const dialogId = getQuestDialogId(item);
    const isPlaying = Boolean(dialogId && playingAudioId === dialogId);
    const english = locale === 'en';
    const visibleRole = language === 'none' ? english ? `Line ${index + 1}` : `第 ${index + 1} 句` : roleLabel(item.role, item.fallbackRole, language, voiceLanguage);
    if (!visibleRole && !item.text.en && !item.text.zh && !item.text.ja) return null;
    return <Pressable
      accessibilityHint={language === 'none' ? undefined : english ? 'Long press for definitions, pronunciation and saved sentences' : '长按台词打开选词、发音和收藏面板'}
      onLongPress={language === 'none' ? undefined : () => handleDialogueLongPress(itemId)}
      style={[
        styles.dialogueRow,
        selectedItemId === itemId && styles.dialogueHighlighted,
        isPlaying && styles.dialoguePlaying,
      ]}
    >
      <View style={styles.dialogueBody}>
        {visibleRole ? <View style={styles.roleRow}>
          <HighlightedText text={visibleRole} word={selectedItemId === itemId ? selectedSearchQuery : null} style={styles.roleText} language={language === 'ja' || (language === 'both' && voiceLanguage === 'ja-JP') ? 'ja' : language === 'en' || language === 'none' || language === 'both' ? 'en' : 'zh'} />
          <View style={styles.roleActions}>
            {language === 'none' && dialogId != null && availableAudioIds.has(dialogId) ? <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={english ? (blindTextRevealed ? 'Hide text' : 'Show text') : blindTextRevealed ? '隐藏本句语音文本' : `显示${voiceLanguageOption(voiceLanguage).chineseLabel}语音文本`}
              accessibilityState={{ expanded: blindTextRevealed }}
              onPress={() => onToggleBlindText(itemId)}
              style={styles.blindRevealButton}
            ><Text style={styles.blindRevealText}>{english ? (blindTextRevealed ? 'Hide' : 'Show text') : blindTextRevealed ? '收起文本' : `显示${voiceLanguageOption(voiceLanguage).chineseLabel}`}</Text></TouchableOpacity> : null}
            {(() => {
              const playbackIndex = findPlayableDialoguePosition(playableDialogue, index);
              if (selectedItemId === itemId && playbackIndex >= 0) {
                const startsOnThisLine = playableDialogue[playbackIndex]?.index === index;
                return <TouchableOpacity
                  accessibilityLabel={startsOnThisLine ? 'Play from this dialogue line' : 'Play from the next voiced dialogue line'}
                  onPress={() => playFromDialogue(index)}
                  style={styles.playFromHereButton}
                ><Text style={styles.playFromHereText}>{locale === 'zh' ? '从此播放' : 'Play from here'}</Text></TouchableOpacity>;
              }
              if (!dialogId || !availableAudioIds.has(dialogId)) return null;
              return <DialoguePlaybackButton
                isPlaying={isPlaying}
                source={usesBrowserSpeech ? 'speech' : 'recording'}
                accessibilityLabel={isPlaying ? 'Stop voice playback' : 'Play voice'}
                onPress={() => void playDialogueAudio(dialogId, index)}
              />;
            })()}
          </View>
        </View> : null}
        {language !== 'none'
          ? <LocalizedBlock value={item.text} mode={language} voiceLanguage={voiceLanguage} selectedWord={selectedItemId === itemId ? selectedWord : null} searchQuery={selectedItemId === itemId ? selectedSearchQuery : null} studyWords={studyWords} onStudyWordPress={(offset) => handleStudyWordPress('dialogue', itemId, offset)} primaryStyle={styles.dialogueText} readerFontSize={readerFontSize} />
          : blindTextRevealed ? <LocalizedBlock value={item.text} mode={voiceLanguageOption(voiceLanguage).text} voiceLanguage={voiceLanguage} studyWords={studyWords} onStudyWordPress={(offset) => handleStudyWordPress('dialogue', itemId, offset)} primaryStyle={styles.dialogueText} readerFontSize={readerFontSize} /> : null}
      </View>
    </Pressable>;
  }
  const itemId = String(item.id);
  return <QuestStep index={index} highlighted={selectedItemId === itemId}>
    <LocalizedBlock value={item.text} mode={language} voiceLanguage={voiceLanguage} selectedWord={selectedItemId === itemId ? selectedWord : null} searchQuery={selectedItemId === itemId ? selectedSearchQuery : null} studyWords={studyWords} onStudyWordPress={(offset) => handleStudyWordPress('steps', itemId, offset)} primaryStyle={styles.dialogueText} readerFontSize={readerFontSize} />
  </QuestStep>;

});

export default function QuestsScreen() {
  return <WebContentDataGate scope="lexical"><QuestsContent /></WebContentDataGate>;
}

function QuestReaderList({ ref, startIndex, estimateLayout, estimatedOffsetsRef, ...props }: FlatListProps<ReaderItem> & {
  ref: Ref<FlatList<ReaderItem>>;
  startIndex: number;
  estimateLayout: () => ReturnType<typeof estimateQuestDialogueLayouts>;
  estimatedOffsetsRef: { current: boolean };
}) {
  // Freeze the initial window for this list instance. Recompute the estimates
  // when its layout key changes, e.g. after switching language or font size.
  const [{ index, getItemLayout }] = useState(() => {
    const metrics = startIndex > 0 ? estimateLayout() : null;
    const getItemLayout: FlatListProps<ReaderItem>['getItemLayout'] = metrics
      ? (_data, index) => metrics[index]
      : undefined;
    return { index: startIndex, getItemLayout };
  });
  useLayoutEffect(() => {
    estimatedOffsetsRef.current = getItemLayout !== undefined;
  }, [estimatedOffsetsRef, getItemLayout]);
  return <FlatList {...props} ref={ref} initialScrollIndex={index} getItemLayout={getItemLayout} />;
}

function QuestsContent() {
  const readerTool = useReaderTool();
  const styles = useThemeStyles(createStyles);
  const tabletLayout = useTabletLayout();
  const desktop = useDesktopWeb();
  const readerFocused = useIsFocused();
  const { colors } = useAppTheme();


  const { preferences, wordStudyEnabled, locale } = useAppPreferences();
  const english = locale === 'en';
  const favoriteSnapshot = useFavorites(wordStudyEnabled);
  const params = useLocalSearchParams<{ q?: string; questId?: string; questVersion?: string; citationLanguage?: string; section?: string; showStep?: string; itemId?: string; word?: string; targetText?: string; openRequestId?: string; audioPositionSeconds?: string; audioFinished?: string; autoPlayExample?: string; continueToStudy?: string; returnToStudy?: string; returnToHistory?: string; characterId?: string; voiceKind?: string; voiceIndex?: string; voiceLineId?: string }>();
  // Old study links may still open the reader after the account opted out.
  // Preserve playback history navigation even when Study is hidden.
  const routeParams = wordStudyEnabled ? params : { ...params, returnToStudy: undefined };
  const webQuestRoute = Platform.OS === 'web' && routeParams.questId !== undefined && !routeParams.characterId;
  const catalogSelection = webQuestRoute && !routeParams.openRequestId && !routeParams.returnToStudy && !routeParams.returnToHistory
    && webCatalogSelection && String(webCatalogSelection.summary.id) === routeParams.questId
    && webCatalogSelection.summary.version === routeParams.questVersion && webCatalogSelection.itemId === routeParams.itemId
    ? webCatalogSelection : undefined;
  const gameSettingsBackRef = useRef<(() => boolean) | null>(null);
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const requestId = useRef(0);
  const catalogSession = useRef(new CatalogSession());
  const catalogListRef = useRef<FlatList<QuestSummary>>(null);
  const catalogOffsetRef = useRef(0);
  const handledRouteTarget = useRef<string | null>(null);
  const versionUrlQuestRef = useRef<number | null>(null);
  const webRoutedDetailRef = useRef(false);
  const [webRouteAttempt, setWebRouteAttempt] = useState(0);
  const [webRouteError, setWebRouteError] = useState<string | null>(null);
  const handledCharacterRoute = useRef<string | null>(null);
  const returningFromCharacterStudyRef = useRef(false);
  const detailRouteRequestIdRef = useRef(0);
  const readerLanguageRevisionRef = useRef(0);
  const detailCache = useRef(new Map<number, QuestDetail>());
  const versionQueueRequestRef = useRef(0);
  const [openDetailError, setOpenDetailError] = useState<string | null>(null);
  const readerListRef = useRef<FlatList<ReaderItem>>(null);
  const readerIndexFailureRef = useRef<((highestMeasuredFrameIndex: number) => void) | null>(null);
  const [readerFailedTarget, setReaderFailedTarget] = useState<number | null>(null);
  const versionPlaybackRef = useRef(false);
  const readerViewportRef = useRef<View>(null);
  const readerCellsRef = useRef(new Map<number, View>());
  const readerScrollOffsetRef = useRef(0);
  const readerAnchorRef = useRef<{ questId: number; itemId: string } | null>(null);
  const readerGeometryRef = useRef('');
  // Manual browsing owns the viewport until an explicit navigation/play action.
  const readerUserScrollRef = useRef(false);
  const readerPlaybackFollowPausedRef = useRef(false);
  const [readerFollowPaused, setReaderFollowPaused] = useState(false);
  // A requested word/line target owns positioning until its one-shot measured
  // correction has completed. This prevents playback-follow from racing a
  // language-change or vocabulary navigation request.
  const readerTargetLockRef = useRef(false);
  const readerUsesEstimatedOffsetsRef = useRef(false);
  const scrollRequestRef = useRef(0);
  const scrollCorrectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readerTraversalFrameRef = useRef<number | null>(null);
  const readerTraversalLayoutRef = useRef<(() => void) | null>(null);
  const readerWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const temporaryBrowseSnapshotRef = useRef<QuestBrowseSnapshot | null>(null);
  const readerTargetOpacity = useRef(new Animated.Value(1)).current;
  const [readerTargetSettling, setReaderTargetSettling] = useState(false);
  const cancelScrollCorrection = useCallback(() => {
    scrollRequestRef.current += 1;
    readerIndexFailureRef.current = null;
    readerTargetLockRef.current = false;
    if (scrollCorrectionTimer.current) clearTimeout(scrollCorrectionTimer.current);
    scrollCorrectionTimer.current = null;
    readerTraversalLayoutRef.current = null;
    if (readerTraversalFrameRef.current !== null) cancelAnimationFrame(readerTraversalFrameRef.current);
    readerTraversalFrameRef.current = null;
    if (readerWatchdogRef.current) clearTimeout(readerWatchdogRef.current);
    readerWatchdogRef.current = null;
  }, []);
  const revealReaderTarget = useCallback(() => {
    cancelScrollCorrection();
    readerTargetLockRef.current = false;
    setReaderTargetSettling(false);
    Animated.timing(readerTargetOpacity, {
      toValue: 1,
      duration: 120,
      useNativeDriver: true,
    }).start();
  }, [cancelScrollCorrection, readerTargetOpacity]);
  const enableReaderPlaybackFollow = useCallback(() => {
    readerUserScrollRef.current = false;
    readerPlaybackFollowPausedRef.current = false;
    setReaderFollowPaused(false);
    if (readerTargetLockRef.current) {
      setPendingWordTarget(null);
      revealReaderTarget();
    }
    else cancelScrollCorrection();
  }, [cancelScrollCorrection, revealReaderTarget]);
  const resetReaderForQuestChange = useCallback(() => {
    cancelScrollCorrection();
    readerUserScrollRef.current = false;
    readerPlaybackFollowPausedRef.current = false;
    setReaderFollowPaused(false);
    readerScrollOffsetRef.current = 0;
    setReaderFailedTarget(null);
    readerCellsRef.current.clear();
    readerAnchorRef.current = null;
    visibleDialogueIndexRef.current = 0;
    loggedVisibleTargetRef.current = null;
    readerTargetOpacity.stopAnimation();
    readerTargetOpacity.setValue(1);
    setReaderTargetSettling(false);
  }, [cancelScrollCorrection, readerTargetOpacity]);
  useEffect(() => () => {
    cancelScrollCorrection();
  }, [cancelScrollCorrection]);
  const readerTransition = useRef(new Animated.Value(0)).current;
  const readerClosingRef = useRef(false);
  const audioFocusOwnerRef = useRef(Symbol('quest-audio'));
  const stopQuestAudioRef = useRef<() => void>(() => {});
  const questScreenFocusedRef = useRef(false);
  useFocusEffect(useCallback(() => {
    questScreenFocusedRef.current = true;
    return () => {
      questScreenFocusedRef.current = false;
      stopQuestAudioRef.current();
      releaseAudioFocus(audioFocusOwnerRef.current);
    };
  }, []));
  const voicePlayer = useAudioPlayer(null, {
    downloadFirst: false,
    keepAudioSessionActive: Platform.OS === 'ios',
  });
  const pendingRouteAudioResumeRef = useRef<{ dialogId: number; seconds: number } | null>(null);
  const questAudioSessionRef = useRef<'short' | 'continuous' | null>(null);
  const iosQueueRef = useRef<{ token: number; lines: QuestQueueLine[]; position: number; readerQuestId: number; presentedQuestId: number; language: GameVoiceLanguage } | null>(null);
  const iosQueueDeadlineRef = useRef<number | null>(null);
  const pendingRouteAutoplayRef = useRef<{ dialogueIndex: number } | null>(null);
  const completedRouteDialogIdRef = useRef<number | null>(null);
  const voiceStatus: QuestAudioQueueStatus = useAudioPlayerStatus(voicePlayer);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const unsubscribe = subscribeAutoplaySleepTimer(({ endsAt }) => {
      if (iosQueueDeadlineRef.current === endsAt) return;
      iosQueueDeadlineRef.current = endsAt;
      if (iosQueueRef.current) getIOSQuestQueuePlayer(voicePlayer).setQuestQueueDeadline(endsAt);
    });
    return () => { unsubscribe(); };
  }, [voicePlayer]);
  const catalogQueryFromUrl = Platform.OS === 'web' && typeof routeParams.q === 'string' ? routeParams.q : '';
  const [query, setQuery] = useState(catalogQueryFromUrl);
  const setCatalogQuery = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
    if (Platform.OS === 'web') router.setParams({ q: nextQuery || undefined });
  }, [router]);
  useEffect(() => {
    if (Platform.OS === 'web' && !webQuestRoute && !routeParams.characterId) setQuery(catalogQueryFromUrl);
  }, [catalogQueryFromUrl, routeParams.characterId, webQuestRoute]);
  const gameSearchSessionRef = useRef<GameContentSearchSession | null>(null);
  const [gameSearchFilters, setGameSearchFilters] = useState<GameContentFilterKey[]>([]);
  const [gameSearchAudioOnly, setGameSearchAudioOnly] = useState(false);
  useEffect(() => {
    if (!query.trim()) gameSearchSessionRef.current = null;
  }, [query]);
  const [contentMode, setContentMode] = useState<ContentMode>('quests');
  const [settingsCategory, setSettingsCategory] = useState<GameSettingCategoryCode | null>(null);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const searchKeyboard = useSearchKeyboard();
  const [settingsCatalogVisible, setSettingsCatalogVisible] = useState(true);
  const [version, setVersion] = useState<string | null>(null);
  const [versionHydrated, setVersionHydrated] = useState(false);
  const [archiveAccess, setArchiveAccess] = useState(Platform.OS === 'web' || preferences.capabilities.questArchive);
  const favoritesAccess = Platform.OS === 'web' || preferences.capabilities.favorites;
  const questAccessVersion = Platform.OS === 'web' ? 'public' : preferences.capabilities.questAccessVersion;
  const [quests, setQuests] = useState<QuestSummary[]>([]);
  const [catalogFilters, setCatalogFilters] = useState<NonNullable<QuestCatalogResponse['filters']>>({ types: [], series: [] });
  const [filterOpen, setFilterOpen] = useState(false);
  const [taskTypeFilter, setTaskTypeFilter] = useState<QuestTaskType | 'all'>('all');
  const [seriesFilters, setSeriesFilters] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawDetail, setDetail] = useState<QuestDetail | null>(null);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguagePreference>(DEFAULT_VOICE_LANGUAGE);
  const korean = useKoreanReaderLocales('quest', rawDetail ? String(rawDetail.id) : undefined, voiceLanguage === 'ko-KR');
  const detail = useMemo(() => rawDetail && korean.data ? addKoreanQuestText(rawDetail, korean.data) : rawDetail, [rawDetail, korean.data]);
  const { ready: progressReady, account: progressAccount, record: questProgress, beginReading, read: recordReading, finishedAudio } = useContinuousProgress('quest', detail?.id ?? '');
  const questProgressRef = useRef(questProgress);
  questProgressRef.current = questProgress;
  const savedPosition = questProgress?.mode === 'listen' ? questProgress.audio ?? questProgress.reader : questProgress?.reader ?? questProgress?.audio;
  const savedDialogueIndex = useMemo(() => detail && savedPosition
    ? resolveQuestDialoguePosition(detail, savedPosition.itemId, savedPosition.index, savedPosition.orderRevision) : -1,
  [detail, savedPosition]);
  const restoredProgressRef = useRef('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [readerPreference, setLanguage] = useState<LanguageMode>('both');
  const [dismissedCitationLanguage, setDismissedCitationLanguage] = useState<string>();
  const citationLanguageRequest = routeParams.citationLanguage === 'en' ? routeParams.openRequestId : undefined;
  const language = citationLanguageRequest && citationLanguageRequest !== dismissedCitationLanguage ? 'en' : readerPreference;
  const [revealedBlindLineId, setRevealedBlindLineId] = useState<string | null>(null);
  const [readerLanguageHydrated, setReaderLanguageHydrated] = useState(false);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [readerFontSize, setReaderFontSize] = useState<QuestReaderFontSize>(DEFAULT_QUEST_READER_FONT_SIZE);
  const [section, setSection] = useState<ReaderSection>('dialogue');
  const [wordsOpen, setWordsOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [sharedStepIndex, setSharedStepIndex] = useState<number | null>(null);
  const stepSheetScrollRef = useRef<ScrollView>(null);
  const [versionOpen, setVersionOpen] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState<QuestOfflineStatus | null>(null);
  const continuedToStudy = useRef(false);
  const wordLevels = useMemo(() => wordLevelsFromStudyLevels(preferences.studyLevels ?? preferences.wordLevels ?? preferences.wordLevel),
    [preferences.studyLevels, preferences.wordLevels, preferences.wordLevel]);
  const [questStudyWordHighlights, setQuestStudyWordHighlights] = useState(false);
  const [questStudyWordHighlightsReady, setQuestStudyWordHighlightsReady] = useState(false);
  const questStudyWordHighlightsRevisionRef = useRef(0);
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [selectedSearchQuery, setSelectedSearchQuery] = useState<string | null>(null);
  const [selectedSearchMatch, setSelectedSearchMatch] = useState<NonNullable<QuestSummary['searchMatch']> | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [pendingWordTarget, setPendingWordTarget] = useState<PendingReaderTarget | null>(null);
  const [wordStudyBase, setWordStudy] = useState<Record<string, QuestWordStudyStatus>>({});
  const wordStudy = useMemo<Record<string, QuestWordStudyStatus>>(() => {
    if (!wordStudyEnabled) return {};
    const next = { ...wordStudyBase };
    for (const word of new Set([...Object.keys(next), ...Object.keys(favoriteSnapshot.words)])) {
      next[word] = favoriteValue(favoriteSnapshot, word, next[word] === 'queued') ? 'queued' : next[word] === 'learned' ? 'learned' : null;
    }
    return next;
  }, [favoriteSnapshot, wordStudyBase, wordStudyEnabled]);
  const [wordStudyLoading, setWordStudyLoading] = useState<string | null>(null);
  const [wordStudyDetail, setWordStudyDetail] = useState<QuestWordStudyResponse | null>(null);
  const [wordStudyError, setWordStudyError] = useState<string | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [hoveredAddWord, setHoveredAddWord] = useState<string | null>(null);
  const [sentencePosition, setSentencePosition] = useState<QuestSentencePosition | null>(null);
  const sentenceContext = useMemo(() => detail && sentencePosition
    ? questSentenceAt(detail, sentencePosition) : null, [detail, sentencePosition]);
  const sentenceNavigation = useMemo(() => {
    if (!detail || !sentencePosition || sentencePosition.section !== 'dialogue') return undefined;
    const previous = adjacentQuestSentence(detail, sentencePosition, -1);
    const next = adjacentQuestSentence(detail, sentencePosition, 1);
    // Moving within the panel must not change the reader's pause/resume session.
    return {
      previous: previous ? () => setSentencePosition(previous) : undefined,
      next: next ? () => setSentencePosition(next) : undefined,
    };
  }, [detail, sentencePosition]);
  const sentenceWordPanelOpenRef = useRef(false);
  const resumeQuestAudioAfterWordLookupRef = useRef(false);
  const [questAudioAvailability, setQuestAudioAvailability] = useState<{
    questId: number; language: GameVoiceLanguage; ids: Set<number>;
  } | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [playingAudioId, setPlayingAudioId] = useState<number | null>(null);
  const [autoPlayIndex, setAutoPlayIndex] = useState<number | null>(null);
  const [autoPlayPaused, setAutoPlayPaused] = useState(false);
  const [versionPlayback, setVersionPlayback] = useState<VersionPlaybackState | null>(null);
  versionPlaybackRef.current = Boolean(versionPlayback);
  const [versionHasSavedProgress, setVersionHasSavedProgress] = useState(false);
  const [playbackStartDialogueIndex, setPlaybackStartDialogueIndex] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [appState, setAppState] = useState<AppStateStatus>(AppState.currentState);
  const finishHandledRef = useRef(false);
  const versionAutoplayPendingRef = useRef(false);
  const versionResumeCheckpointRef = useRef<VersionPlaybackCheckpoint | null>(null);
  const audioRequestIdRef = useRef(0);
  const audioStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const usesLocalSpeech = Platform.OS === 'web' && publicClientConfig.localMode && !publicClientConfig.gameVoiceOrigin;
  const cancelLocalSpeechRef = useRef<(() => void) | null>(null);
  const playDialogueAudioRef = useRef<((dialogId: number, dialogueIndex: number, restart?: boolean) => Promise<void>) | null>(null);
  const playAutoDialogueAtRef = useRef<((index: number, newAutoplaySession?: boolean) => Promise<void>) | null>(null);
  const latestSnapshotMigrationRef = useRef<string | null>(null);
  const voiceStatusRef = useRef(voiceStatus);
  const lastVoiceStatusRef = useRef('');
  const trackedQuestIdRef = useRef<number | null>(null);
  const trackedSegmentStartedAtRef = useRef<number | null>(null);
  const trackedSegmentDeadlineRef = useRef<number | null>(null);
  const trackedElapsedMsRef = useRef(0);
  voiceStatusRef.current = voiceStatus;

  // The bundled catalog can be newer than the last server preferences response.
  // Authenticated accounts can use every installed snapshot, so the local
  // catalog remains authoritative while cached preferences refresh.
  const effectiveQuestAccessVersion = favoritesAccess && offlineStatus?.latestSnapshot
    && (questAccessVersion === 'public'
      || questAccessVersion === 'unknown'
      || offlineStatus.latestSnapshot.localeCompare(questAccessVersion, undefined, { numeric: true }) > 0)
    ? offlineStatus.latestSnapshot
    : questAccessVersion;

  const clearAudioStartTimer = useCallback(() => {
    if (audioStartTimerRef.current) clearTimeout(audioStartTimerRef.current);
    audioStartTimerRef.current = null;
  }, []);

  const releaseQuestAudioSession = useCallback(() => {
    if (!questAudioSessionRef.current) return;
    questAudioSessionRef.current = null;
    void releaseQuestPlaybackAudioSession()?.catch((caught: unknown) => {
      recordAppLog('error', ['[quest-audio] releasing audio session failed', caught]);
    });
  }, []);

  const stopLocalSpeech = useCallback(() => {
    const cancel = cancelLocalSpeechRef.current;
    cancelLocalSpeechRef.current = null;
    cancel?.();
  }, []);

  const playQuestVoice = useCallback(async (continuous: boolean, requestId: number) => {
    if (requestId !== audioRequestIdRef.current || !questScreenFocusedRef.current || sentenceWordPanelOpenRef.current) return false;
    const mode = continuous ? 'continuous' : 'short';
    if (Platform.OS === 'ios') questAudioSessionRef.current = mode;
    try {
      const modeChange = setContinuousPlaybackAudioMode(continuous);
      if (modeChange) await modeChange;
      if (requestId !== audioRequestIdRef.current || !questScreenFocusedRef.current || sentenceWordPanelOpenRef.current) return false;
      voicePlayer.play();
      return true;
    } catch (caught) {
      if (Platform.OS !== 'ios') throw caught;
      recordAppLog('error', ['[quest-audio] could not start iOS playback', { requestId, mode, appState: AppState.currentState }, caught]);
      if (requestId === audioRequestIdRef.current) releaseQuestAudioSession();
      throw new Error(locale === 'zh'
        ? '暂时无法开始播放，请回到应用后点播放重试。'
        : 'Playback could not start. Return to the app and tap Play to retry.', { cause: caught });
    }
  }, [locale, releaseQuestAudioSession, voicePlayer]);

  const resetVoicePlayer = useCallback((reason: string, preserveContinuousSession = false, preserveQueue = false) => {
    clearAudioStartTimer();
    stopLocalSpeech();
    try {
      voicePlayer.pause();
      if (iosQueueRef.current && !preserveQueue) {
        iosQueueRef.current = null;
        getIOSQuestQueuePlayer(voicePlayer).clearQuestQueue();
      }
    } catch (caught) {
      recordAppLog('warn', ['[quest-audio] pause failed during reset', { reason }, caught]);
    }
    if (!preserveContinuousSession || questAudioSessionRef.current !== 'continuous') {
      releaseQuestAudioSession();
    }
  }, [clearAudioStartTimer, releaseQuestAudioSession, stopLocalSpeech, voicePlayer]);

  const armAudioStartTimer = useCallback((requestId: number, dialogId: number) => {
    clearAudioStartTimer();
    audioStartTimerRef.current = setTimeout(() => {
      if (requestId !== audioRequestIdRef.current) return;
      const status = voiceStatusRef.current;
      if (status.playing) return;
      audioRequestIdRef.current += 1;
      resetVoicePlayer('playback-start-timeout');
      setPlayingAudioId(null);
      setAutoPlayIndex(null);
      setAutoPlayPaused(false);
      setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
      setAudioError(locale === 'zh' ? '语音加载超时，请点击重试' : 'Audio loading timed out. Tap to retry.');
      recordAppLog('warn', ['[quest-audio] playback start timed out', {
        dialogId,
        playbackState: status.playbackState,
        timeControlStatus: status.timeControlStatus,
        waitingReason: status.reasonForWaitingToPlay || undefined,
      }]);
    }, AUDIO_START_TIMEOUT_MS);
  }, [clearAudioStartTimer, locale, resetVoicePlayer]);

  const stopQuestAudio = useCallback(() => {
    if (sentenceWordPanelOpenRef.current) {
      resetVoicePlayer('word-lookup-audio-focus-change', false, true);
      return;
    }
    audioRequestIdRef.current += 1;
    versionAutoplayPendingRef.current = false;
    if (Platform.OS === 'web' || Platform.OS === 'ios') versionQueueRequestRef.current += 1;
    resetVoicePlayer('stop-all');
    setPlayingAudioId(null);
    setAutoPlayIndex(null);
    setAutoPlayPaused(false);
    setVersionPlayback(null);
  }, [resetVoicePlayer]);
  // Route exit must cancel pending audio even if word lookup temporarily owns
  // focus; the audio-focus stop handler intentionally preserves lookup resume.
  const stopQuestAudioOnBlur = useCallback(() => {
    detailRouteRequestIdRef.current += 1;
    setDetailLoading(false);
    sentenceWordPanelOpenRef.current = false;
    resumeQuestAudioAfterWordLookupRef.current = false;
    setSentencePosition(null);
    stopQuestAudio();
    try {
      voicePlayer.clearLockScreenControls();
    } catch (caught) {
      recordAppLog('warn', ['[quest-audio] clearing lock screen controls failed on blur', caught]);
    }
  }, [stopQuestAudio, voicePlayer]);
  stopQuestAudioRef.current = stopQuestAudioOnBlur;

  const closeSentenceWordLookup = useCallback(async () => {
    setSentencePosition(null);
    const shouldResume = resumeQuestAudioAfterWordLookupRef.current;
    resumeQuestAudioAfterWordLookupRef.current = false;
    sentenceWordPanelOpenRef.current = false;
    if (!shouldResume || !questScreenFocusedRef.current) return;
    try {
      claimAudioFocus(audioFocusOwnerRef.current);
      if (usesLocalSpeech) {
        if (autoPlayIndex !== null) void playAutoDialogueAtRef.current?.(autoPlayIndex, false);
        else if (detail && playingAudioId !== null) {
          const index = detail.dialogue.findIndex((line) => getQuestDialogId(line) === playingAudioId);
          if (index >= 0) void playDialogueAudioRef.current?.(playingAudioId, index, true);
        }
        return;
      }
      const requestId = audioRequestIdRef.current;
      if (!await playQuestVoice(autoPlayIndex !== null, requestId)) return;
      setAutoPlayPaused(false);
      setVersionPlayback((current) => current ? { ...current, status: 'playing' } : null);
      if (playingAudioId !== null) armAudioStartTimer(audioRequestIdRef.current, playingAudioId);
    } catch (caught) {
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
    }
  }, [armAudioStartTimer, autoPlayIndex, detail, playingAudioId, playQuestVoice, usesLocalSpeech]);

  const stopCurrentQuestAudio = useCallback((preserveContinuousSession = false) => {
    audioRequestIdRef.current += 1;
    resetVoicePlayer('stop-current-quest', preserveContinuousSession);
    setPlayingAudioId(null);
    setAutoPlayIndex(null);
    setAutoPlayPaused(false);
  }, [resetVoicePlayer]);

  useEffect(() => registerAudioFocus(audioFocusOwnerRef.current, (reason) => {
    stopQuestAudio();
    if (reason === 'sleep-timer-expired') setAudioError(locale === 'zh' ? '自动播放定时结束，已暂停播放。' : 'Autoplay timer ended. Playback paused.');
  }), [locale, stopQuestAudio]);
  const taskLanguage = voiceReaderDisplayLanguage(language, voiceLanguage, Boolean(detail?.hasAudio));
  const audioLanguage = readerAudioLanguage(taskLanguage, voiceLanguage);
  const currentAudioAvailability = questAudioAvailability?.questId === detail?.id
    && questAudioAvailability?.language === audioLanguage ? questAudioAvailability : null;
  const availableAudioIds = currentAudioAvailability?.ids ?? EMPTY_QUEST_AUDIO_IDS;
  const audioAvailabilityQuestId = currentAudioAvailability?.questId ?? null;
  const sentenceDialogId = sentenceContext?.quest?.dialogId;
  const sentencePlayback = sentenceDialogId && sentenceContext?.presentation
    && sentenceVoiceLanguage(sentenceContext.presentation) === audioLanguage && availableAudioIds.has(sentenceDialogId)
    ? { dialogue: { id: sentenceDialogId, language: audioLanguage,
      speechText: usesLocalSpeech ? presentSentence(sentenceContext, sentenceContext.presentation).primary : undefined } } : undefined;
  const playableDialogue = useMemo(() => (detail?.dialogue ?? []).flatMap((item, index) => {
    const dialogId = getQuestDialogId(item);
    return dialogId && availableAudioIds.has(dialogId) ? [{ dialogId, index }] : [];
  }), [availableAudioIds, detail]);
  const voicedDialogueIndexes = useMemo(
    () => new Set(playableDialogue.map((item) => item.index)),
    [playableDialogue],
  );
  const audioTextLanguage = audioLanguage === 'zh-CN' ? 'zh' : voiceLanguageOption(voiceLanguage).text;
  const readerData = useMemo<ReaderItem[]>(() => detail?.dialogue ?? [], [detail]);
  const { width: readerWidth, fontScale: readerFontScale } = useWindowDimensions();
  const desktopReaderWidth = desktop ? Math.min(1680, Math.max(1080, Math.round(readerWidth * 0.76))) : null;
  const readerGeometry = `${detail?.id ?? ''}:${taskLanguage}:${voiceLanguage}:${readerFontSize}:${readerWidth}:${readerFontScale}${desktopReaderWidth === null ? '' : `:wide-${desktopReaderWidth}`}`;
  useEffect(() => { setRevealedBlindLineId(null); }, [detail?.id, detail?.version, taskLanguage, voiceLanguage]);
  const toggleBlindLineText = useCallback((itemId: string) => {
    setRevealedBlindLineId((current) => current === itemId ? null : itemId);
  }, []);
  const readerLayout = useMemo(() => ({
    key: readerGeometry,
    cells: new Map<number, View>(),
    measured: new Set<number>(),
    revision: 0,
    changedAt: Date.now(),
    contentHeight: 0,
  }), [readerGeometry]);
  const readerLayoutRef = useRef(readerLayout);
  const previousReaderQuestRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (readerGeometryRef.current === readerGeometry) return;
    const sameQuest = previousReaderQuestRef.current === detail?.id;
    previousReaderQuestRef.current = detail?.id;
    readerGeometryRef.current = readerGeometry;
    readerLayoutRef.current = readerLayout;
    readerCellsRef.current = readerLayout.cells;
    readerScrollOffsetRef.current = 0;
    cancelScrollCorrection();
    setPendingReaderRestore(null);
    setReaderFailedTarget(null);
    if (!detail) return;
    const anchor = readerAnchorRef.current;
    if (sameQuest && anchor?.questId === detail.id) {
      const index = detail.dialogue.findIndex((item) => String(item.id) === anchor.itemId);
      if (index >= 0) {
        readerTargetLockRef.current = true;
        readerTargetOpacity.stopAnimation();
        readerTargetOpacity.setValue(0);
        setReaderTargetSettling(true);
        setPendingWordTarget((pending) => pending ?? { section: 'dialogue', index });
      }
    }
  }, [cancelScrollCorrection, detail, readerGeometry, readerLayout, readerTargetOpacity]);
  const ReaderCell = useMemo(() => function ReaderCell(props: CellRendererProps<ReaderItem>) {
    const setCell = useCallback((node: View | null) => {
      if (node) readerLayout.cells.set(props.index, node);
      else { readerLayout.cells.delete(props.index); readerLayout.measured.delete(props.index); }
    }, [props.index]);
    return <View
      ref={setCell}
      collapsable={false}
      style={[props.style, { paddingBottom: layoutSpacing.group }]}
      {...{ onFocusCapture: props.onFocusCapture }}
      onLayout={(event) => {
        const firstMeasurement = !readerLayout.measured.has(props.index);
        readerLayout.measured.add(props.index);
        readerLayout.revision += 1;
        readerLayout.changedAt = Date.now();
        props.onLayout?.(event);
        if (firstMeasurement && readerLayoutRef.current === readerLayout) readerTraversalLayoutRef.current?.();
      }}
    >{props.children}</View>;
  }, [readerLayout]);
  const scrollReaderTarget = useCallback((index: number, animated: boolean, calibrate = false) => {
    cancelScrollCorrection();
    setReaderFailedTarget(null);
    const target = readerData[index];
    if (!target || !detail) { revealReaderTarget(); return; }
    readerAnchorRef.current = { questId: detail.id, itemId: String(target.id) };
    readerUserScrollRef.current = false;
    readerTargetLockRef.current = true;
    if (calibrate) {
      readerTargetOpacity.stopAnimation();
      readerTargetOpacity.setValue(0);
      setReaderTargetSettling(true);
    }
    const request = scrollRequestRef.current;
    const startedAt = Date.now();
    const deadline = startedAt + 30000;
    let traversalAttempts = 0;
    let sample: { top: number; offset: number; revision: number; height: number } | null = null;
    let corrections = 0;
    let expectedOffset: number | null = null;
    const current = () => request === scrollRequestRef.current
      && readerLayoutRef.current === readerLayout && !readerUserScrollRef.current;
    const fail = () => {
      if (!current()) return;
      setReaderFailedTarget(index);
      recordAppLog('warn', ['[quest-reader] navigation incomplete', { itemId: String(target.id), layout: readerLayout.key, corrections }]);
      revealReaderTarget();
    };
    readerWatchdogRef.current = setTimeout(fail, 30000);
    readerIndexFailureRef.current = (highestMeasuredFrameIndex) => {
      if (!current()) return;
      if (highestMeasuredFrameIndex >= 0 && highestMeasuredFrameIndex !== index) {
        readerListRef.current?.scrollToIndex({
          index: highestMeasuredFrameIndex, animated: false, viewPosition: 0,
        });
      }
    };
    const later = (delay = 120) => { scrollCorrectionTimer.current = setTimeout(correct, delay); };
    const resumeAfterLayout = () => {
      if (!current() || readerTraversalFrameRef.current !== null) return;
      if (scrollCorrectionTimer.current) clearTimeout(scrollCorrectionTimer.current);
      scrollCorrectionTimer.current = null;
      readerTraversalFrameRef.current = requestAnimationFrame(() => {
        readerTraversalFrameRef.current = null;
        correct();
      });
    };
    // Traversal and corrections are one bounded transaction. Two stable samples
    // and native scroll acknowledgement are required before revealing the list.
    const correct = () => {
      if (!current()) return;
      readerTraversalLayoutRef.current = null;
      if (Date.now() >= deadline) { fail(); return; }
      const cell = readerLayout.cells.get(index);
      if (!cell || !readerLayout.measured.has(index) || !readerViewportRef.current) {
        sample = null;
        traversalAttempts += 1;
        // A new batch can advance traversal as soon as FlatList measures it.
        // Keep the timer for cases where scrolling produces no layout event.
        readerTraversalLayoutRef.current = resumeAfterLayout;
        later();
        readerListRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.35 });
        return;
      }
      // Loading intermediate rows does not require a settled viewport. Keep
      // the full quiet period for the final target measurement and alignment.
      const quietTimeRemaining = 120 - (Date.now() - readerLayout.changedAt);
      if (quietTimeRemaining > 0) { later(quietTimeRemaining); return; }
      const revision = readerLayout.revision;
      const offset = readerScrollOffsetRef.current;
      readerViewportRef.current.measureInWindow((_x, top, _w, height) => {
        if (!current()) return;
        cell.measureInWindow((_cx, cellTop, _cw, cellHeight) => {
          if (!current()) return;
          if (height <= 0 || cellHeight <= 0 || readerLayout.contentHeight <= 0 || revision !== readerLayout.revision
            || Math.abs(offset - readerScrollOffsetRef.current) > 1) {
            sample = null;
            later();
            return;
          }
          const relativeTop = cellTop - top;
          const maximum = Math.max(0, readerLayout.contentHeight - height);
          // A short final row cannot be aligned above the actual content end.
          const desired = Math.min(maximum, Math.max(0, offset + relativeTop - height * 0.35));
          // The estimated spacer can change when real rows enter the window.
          // Accept its corrected position only when the actual target fits.
          const targetFits = relativeTop >= 0 && relativeTop + Math.min(cellHeight, height) <= height + 1;
          const acceptsVisibleTarget = readerUsesEstimatedOffsetsRef.current && corrections > 0 && targetFits;
          if (expectedOffset !== null && Math.abs(offset - Math.min(maximum, expectedOffset)) > 2
            && !acceptsVisibleTarget) {
            later();
            return;
          }
          expectedOffset = null;
          const stable = sample && sample.revision === revision
            && Math.abs(sample.top - relativeTop) <= 1 && Math.abs(sample.offset - offset) <= 1
            && Math.abs(sample.height - height) <= 1;
          sample = { top: relativeTop, offset, revision, height };
          if (!stable) { later(); return; }
          if (Math.abs(desired - offset) <= 3 || acceptsVisibleTarget) {
            if (relativeTop < height && relativeTop + cellHeight > 0) {
              perfLog(`reader:target-settled:index=${index} traversal=${traversalAttempts} corrections=${corrections}`, startedAt);
              revealReaderTarget();
            }
            else fail();
            return;
          }
          if (corrections >= 3) { fail(); return; }
          corrections += 1;
          expectedOffset = desired;
          sample = null;
          readerListRef.current?.scrollToOffset({ offset: desired, animated: false });
          later();
        });
      });
    };
    // The watchdog also covers a native measurement callback that never arrives.
    scrollCorrectionTimer.current = setTimeout(correct, animated ? 120 : 0);
  }, [cancelScrollCorrection, detail, readerData, readerLayout, readerTargetOpacity, revealReaderTarget]);
  const followPlaybackTarget = useCallback((index: number) => {
    if (!questScreenFocusedRef.current) return;
    if (readerTargetLockRef.current || readerUserScrollRef.current || readerPlaybackFollowPausedRef.current) return;
    if (!detail?.dialogue[index]) return;
    cancelScrollCorrection();
    setReaderFailedTarget(null);
    const request = ++scrollRequestRef.current;
    const layout = readerLayoutRef.current;
    const audioRequest = audioRequestIdRef.current;
    const deadline = Date.now() + 30000;
    let expectedOffset: number | null = null;
    let corrections = 0;
    const current = () => request === scrollRequestRef.current && readerLayoutRef.current === layout
      && audioRequest === audioRequestIdRef.current
      && questScreenFocusedRef.current && !readerUserScrollRef.current
      && !readerPlaybackFollowPausedRef.current && !readerTargetLockRef.current;
    const fail = () => {
      if (!current()) return;
      setReaderFailedTarget(index);
      cancelScrollCorrection();
    };
    readerWatchdogRef.current = setTimeout(fail, 30000);
    readerIndexFailureRef.current = (highestMeasuredFrameIndex) => {
      if (current() && highestMeasuredFrameIndex >= 0 && highestMeasuredFrameIndex !== index) {
        readerListRef.current?.scrollToIndex({ index: highestMeasuredFrameIndex, animated: false, viewPosition: 0 });
      }
    };
    const advance = () => {
      if (!current()) return;
      if (Date.now() >= deadline) { fail(); return; }
      if (scrollCorrectionTimer.current) clearTimeout(scrollCorrectionTimer.current);
      scrollCorrectionTimer.current = setTimeout(advance, 120);
      const cell = layout.cells.get(index);
      const viewport = readerViewportRef.current;
      if (!cell || !layout.measured.has(index) || !viewport) {
        // Materialize a virtualized row, then align from its real coordinates.
        // Passive following never hides the reader or takes its navigation lock.
        readerListRef.current?.scrollToIndex({ index, animated: false, viewPosition: PLAYBACK_FOLLOW_POSITION });
        return;
      }
      const revision = layout.revision;
      const offset = readerScrollOffsetRef.current;
      viewport.measureInWindow((_x, top, _width, height) => {
        if (!current()) return;
        cell.measureInWindow((_cellX, cellTop, _cellWidth, cellHeight) => {
          if (!current() || layout.cells.get(index) !== cell || revision !== layout.revision || Math.abs(offset - readerScrollOffsetRef.current) > 1) return;
          const desired = playbackFollowOffset({ offset, rowTop: cellTop - top, rowHeight: cellHeight, viewportHeight: height, contentHeight: layout.contentHeight });
          if (desired === null) return;
          if (expectedOffset !== null && Math.abs(offset - Math.min(Math.max(0, layout.contentHeight - height), expectedOffset)) > 2) return;
          expectedOffset = null;
          readerAnchorRef.current = { questId: detail.id, itemId: String(detail.dialogue[index].id) };
          if (Math.abs(desired - offset) <= PLAYBACK_FOLLOW_TOLERANCE) {
            cancelScrollCorrection();
            return;
          }
          if (corrections >= 3) { fail(); return; }
          corrections += 1;
          expectedOffset = desired;
          readerListRef.current?.scrollToOffset({ offset: desired, animated: true });
        });
      });
    };
    advance();
  }, [cancelScrollCorrection, detail]);
  const [pendingReaderRestore, setPendingReaderRestore] = useState<{ questId: number; offset: number } | null>(null);
  const visibleDialogueIndexRef = useRef(0);
  const targetVisibilityRef = useRef<string | null>(null);
  const loggedVisibleTargetRef = useRef<string | null>(null);
  targetVisibilityRef.current = selectedItemId;
  const viewStateRef = useRef<{ detail: QuestDetail | null; stepTargets: number[]; filtered: boolean }>({ detail: null, stepTargets: [], filtered: false });
  const handleViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item: ReaderItem; index: number | null }> }) => {
    const target = targetVisibilityRef.current;
    if (target && loggedVisibleTargetRef.current !== target && viewableItems.some(({ item }) => String(item.id) === target)) {
      loggedVisibleTargetRef.current = target;
      perfLog(`reader:target-visible:itemId=${target}`);
    }
    const current = viewStateRef.current;
    if (!current.detail || current.filtered) return;
    const first = viewableItems.find((entry) => isDialogue(entry.item));
    if (!first || !isDialogue(first.item)) return;
    const dialogueIndex = current.detail.dialogue.findIndex((item) => item.id === first.item.id);
    if (dialogueIndex < 0) return;
    visibleDialogueIndexRef.current = dialogueIndex;
    if (!readerTargetLockRef.current && (readerUserScrollRef.current || !readerAnchorRef.current)) {
      readerAnchorRef.current = { questId: current.detail.id, itemId: String(first.item.id) };
    }
    let nextStep = 0;
    for (let index = 0; index < current.stepTargets.length; index += 1) {
      if (current.stepTargets[index] <= dialogueIndex) nextStep = index;
      else break;
    }
    setActiveStepIndex(nextStep);
  }).current;

  const handleReaderViewability = useMemo(() => (info: Parameters<typeof handleViewableItemsChanged>[0]) => {
    if (readerLayoutRef.current === readerLayout) handleViewableItemsChanged(info);
  }, [handleViewableItemsChanged, readerLayout]);

  const restoreTemporaryBrowseSnapshot = useCallback(() => {
    const snapshot = temporaryBrowseSnapshotRef.current;
    temporaryBrowseSnapshotRef.current = null;
    readerClosingRef.current = false;
    if (!snapshot) {
      setDetail(null);
      return;
    }
    resetReaderForQuestChange();
    setVersion(snapshot.version);
    setContentMode(snapshot.contentMode);
    setQuery(snapshot.query);
    setTaskTypeFilter(snapshot.taskTypeFilter);
    setSeriesFilters(snapshot.seriesFilters);
    setDetail(snapshot.detail);
    setSection(snapshot.section);
    setSelectedWord(snapshot.selectedWord);
    setSelectedSearchQuery(snapshot.selectedSearchQuery);
    setSelectedSearchMatch(snapshot.selectedSearchMatch);
    setSelectedItemId(snapshot.selectedItemId);
    setActiveStepIndex(snapshot.activeStepIndex);
    setPlaybackStartDialogueIndex(snapshot.playbackStartDialogueIndex);
    if (snapshot.detail) {
      const index = snapshot.detail.dialogue.findIndex((item) => String(item.id) === snapshot.readerItemId);
      if (index >= 0) setPendingWordTarget({ section: 'dialogue', index });
    }
    readerTransition.setValue(snapshot.detail ? 1 : 0);
  }, [readerTransition, resetReaderForQuestChange]);

  const handleCharacterBack = useCallback(() => {
    if (routeParams.returnToHistory === '1') {
      router.back();
      return;
    }
    const returnToStudy = routeParams.returnToStudy === '1' && Boolean(routeParams.characterId);
    if (returnToStudy && returningFromCharacterStudyRef.current) return;
    if (returnToStudy) returningFromCharacterStudyRef.current = true;
    if (returnToStudy) restoreTemporaryBrowseSnapshot();
    router.setParams({
      questId: undefined, questVersion: undefined, section: undefined, itemId: undefined,
      word: undefined, targetText: undefined, openRequestId: undefined,
      audioPositionSeconds: undefined, audioFinished: undefined, autoPlayExample: undefined,
      continueToStudy: undefined, returnToStudy: undefined, returnToHistory: undefined,
      characterId: undefined, voiceKind: undefined, voiceIndex: undefined, voiceLineId: undefined,
    });
    if (returnToStudy) router.navigate('/main');
  }, [restoreTemporaryBrowseSnapshot, routeParams.characterId, routeParams.returnToHistory, routeParams.returnToStudy, router]);

  const handleDetailBack = useCallback(() => {
    if (!detail && !detailLoading && !webQuestRoute) return false;
    if (readerClosingRef.current) return true;
    readerClosingRef.current = true;
    detailRouteRequestIdRef.current += 1;
    pendingRouteAutoplayRef.current = null;
    pendingRouteAudioResumeRef.current = null;
    stopQuestAudio();
    Animated.timing(readerTransition, {
      toValue: 0,
      duration: 160,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDetailLoading(false);
      if (routeParams.returnToHistory === '1' && (Platform.OS !== 'web' || router.canGoBack())) {
        readerClosingRef.current = false;
        router.back();
        return;
      }
      if (routeParams.returnToStudy === '1') {
        webRoutedDetailRef.current = false;
        router.setParams({
          questId: undefined, questVersion: undefined, section: undefined, itemId: undefined,
          word: undefined, targetText: undefined, openRequestId: undefined,
          audioPositionSeconds: undefined, audioFinished: undefined, autoPlayExample: undefined, returnToStudy: undefined,
          characterId: undefined, voiceKind: undefined, voiceIndex: undefined, voiceLineId: undefined,
        });
        restoreTemporaryBrowseSnapshot();
        readerClosingRef.current = false;
        router.navigate('/main');
        return;
      }
      if (webQuestRoute) {
        if (catalogSelection && versionUrlQuestRef.current === null && window.history.length > 1) {
          // Browser Forward can restore a deep link without its parent stack.
          // This reader entry still has the original catalog entry behind it.
          readerClosingRef.current = false;
          window.history.back();
          return;
        }
        const rootStack = navigation.getParent()?.getState();
        if (versionUrlQuestRef.current === null && rootStack && rootStack.index > 0) {
          readerClosingRef.current = false;
          router.back();
          return;
        }
        handledRouteTarget.current = null;
        versionUrlQuestRef.current = null;
        webRoutedDetailRef.current = false;
        setWebRouteError(null);
        router.setParams(clearWebQuestLinkParams);
      }
      setDetail(null);
      readerClosingRef.current = false;
    });
    return true;
  }, [catalogSelection, detail, detailLoading, navigation, readerTransition, restoreTemporaryBrowseSnapshot, routeParams.returnToHistory, routeParams.returnToStudy, router, stopQuestAudio, webQuestRoute]);
  const handleBack = useCallback(() => {
    if (speedOpen) {
      setSpeedOpen(false);
      return true;
    }
    if (stepsOpen) {
      setStepsOpen(false);
      return true;
    }
    if (wordsOpen) {
      setWordsOpen(false);
      return true;
    }
    if (filterOpen) {
      setFilterOpen(false);
      return true;
    }
    if (versionOpen) {
      setVersionOpen(false);
      return true;
    }
    if (handleDetailBack()) return true;
    if ((contentMode === 'settings' || query.trim()) && gameSettingsBackRef.current?.()) return true;
    if (contentMode === 'settings' && routeParams.characterId && routeParams.returnToStudy === '1') {
      handleCharacterBack();
      return true;
    }
    if (contentMode === 'settings' && settingsCategory) {
      setSettingsCategory(null);
      return true;
    }
    if (query.trim()) {
      setCatalogQuery('');
      return true;
    }
    return false;
  }, [contentMode, filterOpen, handleCharacterBack, handleDetailBack, routeParams.characterId, routeParams.returnToStudy, settingsCategory, query, setCatalogQuery, speedOpen, stepsOpen, versionOpen, wordsOpen]);
  const goBack = useTabBack(handleBack, locale);

  const readerPresented = detailLoading || detail !== null || webQuestRoute;
  useEffect(() => {
    if (!readerPresented) return;
    readerClosingRef.current = false;
    readerTransition.stopAnimation();
    readerTransition.setValue(0);
    Animated.timing(readerTransition, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [readerPresented, readerTransition]);

  useFocusEffect(useCallback(() => navigation.addListener('beforeRemove', (event) => {
    // A history detail is a pushed route; its edge swipe should pop directly
    // to history. Internal catalog views delegate to the same handler as Back.
    if (routeParams.returnToHistory === '1' || webQuestRoute) return;
    if (!shouldCloseQuestDetailBeforeNavigation(true, event.data.action.type)) return;
    if (handleBack()) event.preventDefault();
  }), [handleBack, navigation, routeParams.returnToHistory, webQuestRoute]));

  const closeTrackedSegment = useCallback((now: number) => {
    const startedAt = trackedSegmentStartedAtRef.current;
    if (startedAt === null) return false;
    const deadline = trackedSegmentDeadlineRef.current;
    trackedElapsedMsRef.current += Math.max(0, (deadline === null ? now : Math.min(now, deadline)) - startedAt);
    trackedSegmentStartedAtRef.current = null;
    trackedSegmentDeadlineRef.current = null;
    return true;
  }, []);

  const flushTrackedTime = useCallback((final: boolean) => {
    const now = Date.now();
    const previousDeadline = trackedSegmentDeadlineRef.current;
    const wasRunning = closeTrackedSegment(now);
    const questId = trackedQuestIdRef.current;
    const durationSecs = Math.floor(trackedElapsedMsRef.current / 1000);
    if (questId && durationSecs > 0) {
      trackedElapsedMsRef.current -= durationSecs * 1000;
      void enqueueStudyActivity({
        eventId: createStudyActivityEventId(now),
        activityType: 'quest_detail',
        contextId: questId,
        durationSecs,
        occurredAt: now,
        dateKey: studyDateKey(new Date(now)),
      }).catch((error) => {
        console.warn('[study-activity] failed to persist local activity', error);
      });
    }
    if (final) {
      trackedQuestIdRef.current = null;
      trackedElapsedMsRef.current = 0;
    } else if (wasRunning && (previousDeadline === null || previousDeadline > now)) {
      trackedSegmentStartedAtRef.current = now;
      trackedSegmentDeadlineRef.current = previousDeadline;
    }
  }, [closeTrackedSegment]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => {
      subscription.remove();
      clearAudioStartTimer();
      flushTrackedTime(true);
    };
  }, [clearAudioStartTimer, flushTrackedTime]);

  useEffect(() => {
    if (voiceStatus.playing) clearAudioStartTimer();
    if (voiceStatus.playbackState === 'failed') releaseQuestAudioSession();
  }, [clearAudioStartTimer, releaseQuestAudioSession, voiceStatus.playbackState, voiceStatus.playing]);

  useEffect(() => {
    const now = Date.now();
    const questId = detail?.id ?? null;
    if (trackedQuestIdRef.current !== questId) {
      flushTrackedTime(true);
      trackedQuestIdRef.current = questId;
    }
    closeTrackedSegment(now);
    if (!questId) return;
    if (appState === 'active') {
      trackedSegmentStartedAtRef.current = now;
      return;
    }
    const remainingSecs = Math.max(0, voiceStatus.duration - voiceStatus.currentTime);
    if (voiceStatus.playing && remainingSecs > 0) {
      trackedSegmentStartedAtRef.current = now;
      trackedSegmentDeadlineRef.current = now + (remainingSecs * 1000 / Math.max(0.1, playbackRate));
    }
  }, [appState, closeTrackedSegment, detail?.id, flushTrackedTime, playbackRate, voiceStatus.currentTime, voiceStatus.duration, voiceStatus.playing]);

  useEffect(() => {
    if (!detail) return;
    const timer = setInterval(() => flushTrackedTime(false), 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [detail, flushTrackedTime]);

  useEffect(() => {
    try {
      if (!detail || playingAudioId === null || autoPlayIndex === null || (Platform.OS === 'ios' && autoPlayPaused)) {
        voicePlayer.clearLockScreenControls();
        return;
      }
      voicePlayer.setActiveForLockScreen(true, {
        title: detail.title.zh || detail.title.en,
        artist: locale === 'zh' ? `${publicSiteConfig.productNameZh} · 任务配音` : `${publicSiteConfig.productTitleEn} · Quest audio`,
      });
    } catch (caught) {
      recordAppLog('warn', ['[quest-audio] updating lock screen controls failed', caught]);
    }
  }, [autoPlayIndex, autoPlayPaused, detail, locale, playingAudioId, voicePlayer]);

  const versionDirectory = useQuestVersions(archiveAccess === true, effectiveQuestAccessVersion);
  const readingFilter = useReadingFilter();
  const catalogKey = JSON.stringify([query.trim(), version, taskTypeFilter, seriesFilters, effectiveQuestAccessVersion, favoritesAccess, archiveAccess, offlineStatus?.complete, readingFilter.filter, readingFilter.ready]);
  const applyCatalog = useCallback((response: Awaited<ReturnType<typeof fetchQuestCatalog>>, append: boolean) => {
    catalogSession.current.didLoad(catalogKey);
    setArchiveAccess(response.archiveAccess);
    if (!favoritesAccess) {
      setWordsOpen(false);
      sentenceWordPanelOpenRef.current = false;
      resumeQuestAudioAfterWordLookupRef.current = false;
      setSentencePosition(null);
    }
    setCatalogFilters(response.filters ?? { types: [], series: [] });
    setQuests((current) => append ? [...current, ...response.quests] : response.quests);
    setPage(response.pagination.page);
    setTotalPages(response.pagination.totalPages);
    setTotal(response.pagination.total);
    setError(null);
  }, [catalogKey, favoritesAccess]);

  const loadCatalog = useCallback(async (nextPage: number, append: boolean) => {
    // The account preference snapshot is shared across tabs. Both native and
    // Web search the local catalog without requesting preferences per page.
    const catalogStartedAt = Date.now();
    perfLog(`catalog:load:start page=${nextPage} append=${append ? 1 : 0} q=${query.trim() ? 1 : 0}`);
    const currentRequest = ++requestId.current;
    const searchQuery = query.trim();
    const requestedVersion = searchQuery ? 'all' : version ?? 'all';
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const pageSize = 30;
      if (Platform.OS === 'web') {
        if (!readingFilter.ready) throw new Error(readingFilter.error || (localeRef.current === 'en' ? 'Reading progress is loading. Try again shortly.' : '正在读取阅读进度，请稍后重试。'));
        const edgeCatalog = await searchLocalQuestCatalog({
          query: searchQuery,
          version: requestedVersion,
          page: nextPage,
          pageSize,
          favoritesAccess: true,
          archiveAccess: true,
          taskType: taskTypeFilter,
          seriesKeys: seriesFilters,
          readingFilter: readingFilter.filter,
        });
        if (currentRequest !== requestId.current) return;
        if (!edgeCatalog) throw new Error('任务目录读取失败，请重试。');
        perfLog(`catalog:content:done rows=${edgeCatalog.quests.length}`, catalogStartedAt);
        const latestAvailableVersion = edgeCatalog.versions.some((item) => item.version === edgeCatalog.latestSnapshot)
          ? edgeCatalog.latestSnapshot
          : edgeCatalog.versions[0]?.version;
        if (!searchQuery) {
          if (version && !edgeCatalog.versions.some((item) => item.version === version)) {
            if (!latestAvailableVersion) throw new Error(localeRef.current === 'en' ? 'No quest versions found. Check the local content package.' : '任务目录没有可用版本，请检查内容包。');
            setVersion(latestAvailableVersion);
            return;
          }
        }
        applyCatalog(edgeCatalog, append);
        if (!searchQuery && version === null && latestAvailableVersion) setVersion(latestAvailableVersion);
        return;
      }
      if (offlineStatus === null) {
        perfLog('catalog:load:waiting-offline-status platform=native');
        return;
      }
      if (!offlineStatus.complete) {
        perfLog(`catalog:load:offline-incomplete packs=${offlineStatus.installedPacks}/${offlineStatus.totalPacks} quests=${offlineStatus.questCount}`);
        if (currentRequest === requestId.current) {
          setQuests([]);
          setPage(1);
          setTotalPages(1);
          setTotal(0);
          setError(localeRef.current === 'en' ? 'Could not load the quest catalog. Restart the app.' : '任务目录加载失败，请重新启动应用');
        }
        return;
      }
      // Native task search stays on bundled SQLite; Web full-text search runs
      // in the static content loader above.
      if (!readingFilter.ready) throw new Error(readingFilter.error || (localeRef.current === 'en' ? 'Local reading progress is loading. Try again shortly.' : '正在读取本机阅读进度，请稍后重试。'));
      const local = await searchLocalQuestCatalog({
        query: searchQuery,
        version: requestedVersion,
        page: nextPage,
        pageSize,
        favoritesAccess,
        archiveAccess: Boolean(archiveAccess),
        accessThroughVersion: effectiveQuestAccessVersion,
        taskType: taskTypeFilter,
        seriesKeys: seriesFilters,
        readingFilter: readingFilter.filter,
      });
      perfLog(`catalog:local:done rows=${local?.quests.length ?? 0}`, catalogStartedAt);
      if (local && currentRequest === requestId.current) {
        const selectedVersionAvailable = version === null || local.versions.some((item) => item.version === version);
        if (!selectedVersionAvailable && local.versions[0]) {
          // A saved selection can outlive the content snapshot in the APK.
          // Move it to an installed, accessible version instead of leaving the
          // catalog empty while all rows are filtered against a missing pack.
          applyCatalog(local, false);
          setVersion(local.versions[0].version);
          return;
        }
        if (version === null && local.versions[0]) {
          applyCatalog(local, false);
          setVersion(local.versions[0].version);
          return;
        }
        applyCatalog(local, append);
        return;
      }
      if (currentRequest === requestId.current) setError(localeRef.current === 'en' ? 'Local quest catalog unavailable. Restart the app.' : '本地任务目录不可用，请重新启动应用');
    } catch (caught) {
      if (currentRequest === requestId.current) setError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not load the quest catalog.' : '任务目录加载失败')));
    } finally {
      if (currentRequest === requestId.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [applyCatalog, archiveAccess, effectiveQuestAccessVersion, favoritesAccess, offlineStatus, query, readingFilter.error, readingFilter.filter, readingFilter.ready, seriesFilters, taskTypeFilter, version]);

  useEffect(() => {
    void getQuestOfflineStatus().then((status) => {
      perfLog(`offline-status:ready complete=${status.complete ? 1 : 0} packs=${status.installedPacks}/${status.totalPacks} quests=${status.questCount} latest=${status.latestSnapshot ?? 'unknown'}`);
      setOfflineStatus(status);
    }).catch((caught) => {
      perfLog(`offline-status:failed ${caught instanceof Error ? caught.message : String(caught)}`);
      setOfflineStatus({ supported: Platform.OS !== 'web', complete: false, installedPacks: 0, totalPacks: 0, questCount: 0, compressedBytes: 0 });
      setError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not load quests. Restart the app.' : '任务内容加载失败，请重新启动应用')));
    });
  }, []);

  useEffect(() => {
    if (!wordStudyEnabled || routeParams.continueToStudy !== '1' || continuedToStudy.current || !offlineStatus?.complete) return;
    continuedToStudy.current = true;
    const timer = setTimeout(() => router.replace('/main'), 500);
    return () => clearTimeout(timer);
  }, [offlineStatus?.complete, routeParams.continueToStudy, router, wordStudyEnabled]);

  useEffect(() => {
    if (query.trim() || contentMode !== 'quests' || readerPresented || (routeParams.itemId && !handledRouteTarget.current) || !catalogSession.current.needsLoad(catalogKey)) return;
    const timer = setTimeout(() => {
      catalogOffsetRef.current = 0;
      catalogListRef.current?.scrollToOffset({ offset: 0, animated: false });
      void loadCatalog(1, false);
    }, 260);
    return () => clearTimeout(timer);
  }, [catalogKey, contentMode, query, readerPresented, routeParams.itemId, loadCatalog]);

  const openQuest = useCallback(async (summary: QuestSummary, fromVersionPlayback = false, stillPlaying?: () => boolean) => {
    const currentRequest = ++detailRouteRequestIdRef.current;
    if (isExcludedGenshinQuestId(summary.id)) return false;
    if (voiceLanguage === 'ko-KR') prefetchKoreanQuest(summary.id);
    setOpenDetailError(null);
    const startedAt = Date.now();
    perfLog(`open:${summary.id}:start`);
    // Reset before the next FlatList mounts. Refs otherwise retain the prior
    // quest's scroll position and manual-scroll guard for the entire screen.
    resetReaderForQuestChange();
    setSelectedWord(null);
    setSelectedSearchQuery(summary.searchMatch?.query ?? null);
    setSelectedSearchMatch(summary.searchMatch ?? null);
    setSelectedItemId(null);
    setPendingWordTarget(null);
    sentenceWordPanelOpenRef.current = false;
    resumeQuestAudioAfterWordLookupRef.current = false;
    setSentencePosition(null);
    setActiveStepIndex(0);
    setPlaybackStartDialogueIndex(0);
    setSection('dialogue');
    const showDetail = (loaded: QuestDetail) => {
      // The native catalog/database is the offline source of truth for audio
      // presence. Web details may omit it, so retain the catalog metadata when
      // it is already available without making another request.
      const detailWithAudio = loaded.hasAudio === undefined && summary.hasAudio !== undefined
        ? { ...loaded, hasAudio: summary.hasAudio }
        : loaded;
      const match = summary.searchMatch;
      const targetSection = match?.field === 'step' ? 'steps' : match?.section === 'dialogue' ? 'dialogue' : null;
      const target = targetSection && match?.itemId ? findQuestItemTarget(detailWithAudio, targetSection, match.itemId) : null;
      if (target) {
        setSelectedItemId(match?.itemId ?? null);
        setSection(target.section);
        setPendingWordTarget(target);
        if (target.section === 'dialogue') setPlaybackStartDialogueIndex(target.index);
        else setActiveStepIndex(target.index);
      }
      setDetail(detailWithAudio);
      if (Platform.OS === 'web' && fromVersionPlayback && versionUrlQuestRef.current !== summary.id) {
        // Continuous playback replaces its current address as it advances.
        versionUrlQuestRef.current = summary.id;
        router.setParams({ ...clearWebQuestLinkParams, questId: String(summary.id), questVersion: summary.version });
      }
    };
    const memoryCached = detailCache.current.get(summary.id);
    if (Platform.OS === 'web' && memoryCached) { perfLog(`open:${summary.id}:memory-cache`, startedAt); showDetail(memoryCached); return true; }
    setDetailLoading(true);
    try {
      // iOS may stop delivering animation frames while the screen is locked.
      if (Platform.OS !== 'ios' || !fromVersionPlayback) await yieldToNextFrame();
      const local = Platform.OS !== 'web' ? await readLocalQuestDetail(summary.id) : null;
      if (currentRequest !== detailRouteRequestIdRef.current || (stillPlaying && !stillPlaying())) return false;
      perfLog(`open:${summary.id}:local-read`, startedAt);
      if (local) {
        detailCache.current.set(summary.id, local);
        showDetail(local);
        return true;
      }
      if (memoryCached) { perfLog(`open:${summary.id}:memory-cache`, startedAt); showDetail(memoryCached); return true; }
      if (Platform.OS !== 'web') throw new Error(localeRef.current === 'en' ? 'Quest text is missing from local content.' : '本地任务正文不存在');
      const loaded = await readLocalQuestDetail(summary.id);
      if (!loaded) throw new Error(localeRef.current === 'en' ? 'Quest text is missing. Check the content package and try again.' : '任务正文不存在，请检查静态内容包并重试。');
      if (currentRequest !== detailRouteRequestIdRef.current) return false;
      detailCache.current.set(summary.id, loaded);
      showDetail(loaded);
      perfLog(`open:${summary.id}:shown`, startedAt);
      setError(null);
      return true;
    } catch (caught) {
      if (currentRequest === detailRouteRequestIdRef.current) {
        const message = actionFailure(caught, localeRef.current === 'en' ? 'Could not load quest text. Try again.' : '任务正文暂时无法加载，请重试。');
        if (Platform.OS === 'web') setOpenDetailError(message);
        else setError(message);
      }
      return false;
    } finally {
      perfLog(`open:${summary.id}:finished`, startedAt);
      if (currentRequest === detailRouteRequestIdRef.current) setDetailLoading(false);
    }
  }, [resetReaderForQuestChange, router, voiceLanguage]);

  const openCatalogQuest = useCallback((summary: QuestSummary) => {
    if (Platform.OS !== 'web') {
      void openQuest(summary);
      return;
    }
    if (isExcludedGenshinQuestId(summary.id)) return;
    const match = summary.searchMatch;
    const targetSection = match?.field === 'step' ? 'steps' : match?.section === 'dialogue' ? 'dialogue' : undefined;
    const itemId = targetSection ? match?.itemId : undefined;
    const params = {
      questId: String(summary.id),
      questVersion: summary.version,
      ...(itemId && { itemId, section: targetSection, ...(targetSection === 'steps' && { showStep: '1' }) }),
    };
    const rootStack = navigation.getParent();
    if (!rootStack) {
      setOpenDetailError(localeRef.current === 'en' ? 'Could not open the quest. Refresh and try again.' : '无法打开任务阅读页，请刷新后重试。');
      return;
    }
    webCatalogSelection = { summary, itemId };
    // Keep the catalog and its current search mounted under the reader.
    rootStack.dispatch({ ...StackActions.push('(tabs)', { screen: 'quests', params }), target: rootStack.getState().key });
  }, [navigation, openQuest]);

  const openVersionQuest = useCallback((queue: QuestSummary[], questIndex: number, targetVersion: string) => {
    const target = queue[questIndex];
    if (!target) {
      versionAutoplayPendingRef.current = false;
      stopCurrentQuestAudio();
      setVersionPlayback(null);
      return;
    }
    versionAutoplayPendingRef.current = true;
    stopCurrentQuestAudio(true);
    setVersionPlayback({ version: targetVersion, quests: queue, questIndex, status: 'loading' });
    const requestId = audioRequestIdRef.current;
    void openQuest(target, true).then((opened) => {
      if (opened || requestId !== audioRequestIdRef.current) return;
      versionAutoplayPendingRef.current = false;
      releaseQuestAudioSession();
      setVersionPlayback((current) => current?.quests[current.questIndex]?.id === target.id ? null : current);
    });
  }, [openQuest, releaseQuestAudioSession, stopCurrentQuestAudio]);

  const startVersionPlayback = useCallback(async () => {
    if (!version) return;
    const queueRequest = Platform.OS === 'web' || Platform.OS === 'ios' ? ++versionQueueRequestRef.current : null;
    setAudioError(null);
    setVersionPlayback({ version, quests: [], questIndex: 0, status: 'loading' });
    try {
      const startedAt = Date.now();
      perfLog(`version-playback:${version}:start`);
      const loadPage = (page: number) => Platform.OS === 'ios' || Platform.OS === 'web' || offlineStatus?.complete
        ? searchLocalQuestCatalog({
          version, page, pageSize: 100, taskType: Platform.OS === 'web' ? 'AQ' : 'all', favoritesAccess,
          archiveAccess: Boolean(archiveAccess), accessThroughVersion: effectiveQuestAccessVersion,
        })
        : fetchQuestCatalog({ query: '', version, page, pageSize: 100, taskType: 'all', seriesKeys: [] });
      const firstPage = await loadPage(1);
      perfLog(`version-playback:${version}:first-page`, startedAt);
      if (!firstPage) throw new Error(locale === 'zh' ? '当前版本任务目录不可用' : 'The version catalog is unavailable.');
      // Web pages all read the same static catalog already cached by the client.
      // Build the full queue before resolving a saved position or moving to the next task.
      const completeQueue = Platform.OS === 'web' || Platform.OS === 'ios';
      const remainingPages = completeQueue
        ? await Promise.all(Array.from({ length: Math.max(0, firstPage.pagination.totalPages - 1) }, (_, index) => loadPage(index + 2)))
        : [];
      const allQuests = [...firstPage.quests];
      for (const result of remainingPages) {
        if (!result) throw new Error(localeRef.current === 'en' ? 'This story catalog is incomplete. Try again.' : '版本主线目录不完整，请重试。');
        allQuests.push(...result.quests);
      }
      if (queueRequest !== null && queueRequest !== versionQueueRequestRef.current) return;
      const queue = buildVersionVoicedQuestQueue(allQuests);
      if (!queue.length) throw new Error(locale === 'zh' ? '当前版本没有可播放的任务配音' : 'No voiced quests are available in this version.');
      const checkpoint = parseVersionPlaybackCheckpoint(
        await AsyncStorage.getItem(`${VERSION_AUDIO_POSITION_PREFIX}${progressAccount ?? "signed-out"}:${version}`),
      );
      if (queueRequest !== null && queueRequest !== versionQueueRequestRef.current) return;
      const resume = resolveVersionPlaybackCheckpoint(queue, checkpoint);
      versionResumeCheckpointRef.current = checkpoint && queue[resume.questIndex]?.id === checkpoint.questId
        ? checkpoint
        : null;
      openVersionQuest(queue, resume.questIndex, version);
      perfLog(`version-playback:${version}:open-dispatched`, startedAt);
      // Open the first available task immediately. Fetch the rest in the
      // background so a large version archive never blocks the reader.
      if (!completeQueue && firstPage.pagination.totalPages > 1) {
        void Promise.all(Array.from({ length: firstPage.pagination.totalPages - 1 }, (_, index) => loadPage(index + 2)))
          .then((pages) => {
            const fullQueue = buildVersionVoicedQuestQueue([
              ...firstPage.quests,
              ...pages.flatMap((page) => page?.quests ?? []),
            ]);
            setVersionPlayback((current) => current?.version === version
              ? { ...current, quests: fullQueue }
              : current);
          })
          .catch(() => undefined);
      }
    } catch (caught) {
      if (queueRequest !== null && queueRequest !== versionQueueRequestRef.current) return;
      versionAutoplayPendingRef.current = false;
      setVersionPlayback(null);
      setAudioError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not load story playback.' : '版本主线播放加载失败')));
    }
  }, [archiveAccess, effectiveQuestAccessVersion, favoritesAccess, locale, offlineStatus?.complete, openVersionQuest, progressAccount, version]);

  const moveVersionPlayback = useCallback((direction: -1 | 1) => {
    if (!versionPlayback) return;
    const nextIndex = versionPlayback.questIndex + direction;
    if (nextIndex < 0 || nextIndex >= versionPlayback.quests.length) {
      versionAutoplayPendingRef.current = false;
      stopCurrentQuestAudio();
      if (direction > 0) {
        void AsyncStorage.removeItem(`${VERSION_AUDIO_POSITION_PREFIX}${progressAccount ?? "signed-out"}:${versionPlayback.version}`);
        if (versionPlayback.version === version) setVersionHasSavedProgress(false);
      }
      setVersionPlayback(null);
      return;
    }
    versionResumeCheckpointRef.current = null;
    openVersionQuest(versionPlayback.quests, nextIndex, versionPlayback.version);
  }, [openVersionQuest, progressAccount, stopCurrentQuestAudio, version, versionPlayback]);

  const toggleVersionPlayback = useCallback(async () => {
    if (!versionPlayback || versionPlayback.version !== version) {
      enableReaderPlaybackFollow();
      void startVersionPlayback();
      return;
    }
    if (versionPlayback.status === 'loading') return;
    if (versionPlayback.status === 'playing') {
      clearAudioStartTimer();
      try {
        if (usesLocalSpeech) {
          audioRequestIdRef.current += 1;
          stopLocalSpeech();
        } else voicePlayer.pause();
        releaseQuestAudioSession();
        setAutoPlayPaused(true);
        setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
      } catch (caught) {
        audioRequestIdRef.current += 1;
        resetVoicePlayer('pause-version-failed');
        setPlayingAudioId(null);
        setAutoPlayIndex(null);
        setAutoPlayPaused(false);
        setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
        setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
      }
      return;
    }
    if (autoPlayIndex === null) {
      enableReaderPlaybackFollow();
      versionAutoplayPendingRef.current = true;
      setVersionPlayback((current) => current ? { ...current, status: 'loading' } : null);
      return;
    }
    try {
      enableReaderPlaybackFollow();
      claimAudioFocus(audioFocusOwnerRef.current);
      if (usesLocalSpeech) {
        void playAutoDialogueAtRef.current?.(autoPlayIndex, false);
        return;
      }
      if (!await playQuestVoice(true, audioRequestIdRef.current)) return;
      const target = playableDialogue[autoPlayIndex];
      if (target) followPlaybackTarget(target.index);
      setAutoPlayPaused(false);
      setVersionPlayback((current) => current ? { ...current, status: 'playing' } : null);
    } catch (caught) {
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
    }
  }, [autoPlayIndex, clearAudioStartTimer, enableReaderPlaybackFollow, followPlaybackTarget, playableDialogue, playQuestVoice, resetVoicePlayer, releaseQuestAudioSession, startVersionPlayback, stopLocalSpeech, usesLocalSpeech, version, versionPlayback, voicePlayer]);

  useEffect(() => {
    if (!routeParams.characterId) {
      handledCharacterRoute.current = null;
      returningFromCharacterStudyRef.current = false;
      return;
    }
    const characterRouteKey = `${routeParams.characterId}:${routeParams.voiceKind ?? 'character'}:${routeParams.voiceLineId ?? ''}:${routeParams.voiceIndex ?? ''}:${routeParams.returnToStudy ?? ''}`;
    if (handledCharacterRoute.current === characterRouteKey) return;
    handledCharacterRoute.current = characterRouteKey;
    returningFromCharacterStudyRef.current = false;
    detailRouteRequestIdRef.current += 1;
    if (routeParams.returnToStudy === '1' && !temporaryBrowseSnapshotRef.current) {
      temporaryBrowseSnapshotRef.current = {
        version,
        contentMode,
        query,
        taskTypeFilter,
        seriesFilters: [...seriesFilters],
        detail,
        section,
        selectedWord,
        selectedSearchQuery,
        selectedSearchMatch,
        selectedItemId,
        activeStepIndex,
        playbackStartDialogueIndex,
        readerItemId: readerAnchorRef.current?.questId === detail?.id
          ? readerAnchorRef.current?.itemId ?? null
          : detail?.dialogue[visibleDialogueIndexRef.current] ? String(detail.dialogue[visibleDialogueIndexRef.current].id) : null,
      };
    }
    stopQuestAudio();
    readerClosingRef.current = false;
    resetReaderForQuestChange();
    setDetail(null);
    setDetailLoading(false);
    setPendingWordTarget(null);
    setSelectedItemId(null);
    setContentMode('settings');
    setSettingsCategory('characters');
    setQuery('');
    router.setParams({
      questId: undefined, questVersion: undefined, section: undefined, itemId: undefined,
      targetText: undefined, openRequestId: undefined, audioPositionSeconds: undefined,
      audioFinished: undefined, autoPlayExample: undefined, continueToStudy: undefined,
    });
  }, [activeStepIndex, contentMode, detail, playbackStartDialogueIndex, query, resetReaderForQuestChange, routeParams.characterId, routeParams.returnToStudy, routeParams.voiceKind, routeParams.voiceIndex, routeParams.voiceLineId, routeParams.word, router, section, selectedItemId, selectedSearchMatch, selectedSearchQuery, selectedWord, seriesFilters, stopQuestAudio, taskTypeFilter, version]);

  useEffect(() => {
    if (!webQuestRoute && webRoutedDetailRef.current) {
      webRoutedDetailRef.current = false;
      versionUrlQuestRef.current = null;
      handledRouteTarget.current = null;
      detailRouteRequestIdRef.current += 1;
      setWebRouteError(null);
      setDetailLoading(false);
      setDetail(null);
      setPendingWordTarget(null);
      setStepsOpen(false);
      stopQuestAudio();
    }
    if (routeParams.characterId) return;
    if (!routeParams.questId && !webQuestRoute) return;
    if (webQuestRoute) webRoutedDetailRef.current = true;
    const questId = webQuestRoute ? Number(routeParams.questId) : Number.parseInt(routeParams.questId ?? '', 10);
    const itemId = routeParams.itemId;
    if (!Number.isSafeInteger(questId) || questId <= 0 || (webQuestRoute && !/^[0-9]+$/.test(routeParams.questId ?? ''))) {
      if (webQuestRoute) setWebRouteError(localeRef.current === 'en' ? 'Invalid quest link.' : '任务链接中的编号无效。');
      return;
    }
    if (!webQuestRoute && !itemId) return;
    if (webQuestRoute && versionUrlQuestRef.current === questId && !itemId) return;
    if (isExcludedGenshinQuestId(questId)) {
      if (webQuestRoute) {
        setWebRouteError(localeRef.current === 'en' ? 'Quest not found in the current catalog.' : '此任务不在当前目录。');
        return;
      }
      detailRouteRequestIdRef.current += 1;
      handledRouteTarget.current = `${questId}:excluded`;
      resetReaderForQuestChange();
      setDetail(null);
      setDetailLoading(false);
      setError(null);
      router.setParams({
        questId: undefined, questVersion: undefined, section: undefined, itemId: undefined,
        targetText: undefined, openRequestId: undefined, audioPositionSeconds: undefined,
        audioFinished: undefined, autoPlayExample: undefined,
      });
      return;
    }
    const targetKey = `${questId}:${routeParams.questVersion ?? ''}:${routeParams.section ?? 'dialogue'}:${itemId}:${routeParams.word ?? ''}:${routeParams.targetText ?? ''}:${routeParams.audioPositionSeconds ?? ''}:${routeParams.audioFinished ?? ''}:${routeParams.autoPlayExample ?? ''}:${routeParams.openRequestId ?? ''}${webQuestRoute ? `:${routeParams.showStep ?? ''}:${webRouteAttempt}` : ''}`;
    if (handledRouteTarget.current === targetKey) return;
    handledRouteTarget.current = targetKey;
    const currentRouteRequest = ++detailRouteRequestIdRef.current;
    if (webQuestRoute) {
      setWebRouteError(null);
      stopQuestAudio();
    }
    const catalogSummary = catalogSelection?.summary;

    if (routeParams.returnToStudy === '1' && !temporaryBrowseSnapshotRef.current) {
      temporaryBrowseSnapshotRef.current = {
        version,
        contentMode,
        query,
        taskTypeFilter,
        seriesFilters: [...seriesFilters],
        detail,
        section,
        selectedWord,
        selectedSearchQuery,
        selectedSearchMatch,
        selectedItemId,
        activeStepIndex,
        playbackStartDialogueIndex,
        readerItemId: readerAnchorRef.current?.questId === detail?.id
          ? readerAnchorRef.current?.itemId ?? null
          : detail?.dialogue[visibleDialogueIndexRef.current] ? String(detail.dialogue[visibleDialogueIndexRef.current].id) : null,
      };
    }

    void (async () => {
      const startedAt = Date.now();
      perfLog(`route-open:${questId}:start`);
      if (voiceLanguage === 'ko-KR') prefetchKoreanQuest(questId);
      resetReaderForQuestChange();
      setDetail(null);
      setPendingWordTarget(null);
      setSelectedItemId(null);
      setError(null);
      setDetailLoading(true);
      loggedVisibleTargetRef.current = null;
      try {
        await yieldToNextFrame();
        const local = Platform.OS !== 'web' ? await readLocalQuestDetail(questId) : null;
        const cached = local
          ?? detailCache.current.get(questId);
        perfLog(`route-open:${questId}:detail-loaded`, startedAt);
        if (!cached && Platform.OS !== 'web') throw new Error(localeRef.current === 'en' ? 'Quest text is missing from local content.' : '本地任务正文不存在');
        const loaded = cached ?? (Platform.OS === 'web'
          ? await readLocalQuestDetail(questId)
          : await fetchQuestDetail(questId));
        if (!loaded) throw new Error(localeRef.current === 'en' ? 'Quest text is missing. Check the content package and try again.' : '任务正文不存在，请检查静态内容包并重试。');
        if (currentRouteRequest !== detailRouteRequestIdRef.current) return;
        // Keep local reading independent from preference refresh. The server
        // preserves legacy capability fields, but all authenticated accounts
        // can access the complete installed quest catalog.
        const expectedLatestVersion = routeParams.questVersion ?? loaded.version;
        if ((!archiveAccess && loaded.version !== expectedLatestVersion)
          || (archiveAccess && loaded.version.localeCompare(effectiveQuestAccessVersion ?? loaded.version, undefined, { numeric: true }) > 0)) {
          const message = localeRef.current === 'en' ? `Quest not found. Check version ${expectedLatestVersion}.` : `该内容不在当前目录，请查看最新版本 ${expectedLatestVersion}`;
          if (webQuestRoute) setWebRouteError(message);
          else setError(message);
          return;
        }
        detailCache.current.set(questId, loaded);
        perfLog(`route-open:${questId}:cache-write:start`, startedAt);
        if (!cached && Platform.OS !== 'web') {
          await cacheQuestDetail(loaded);
        }
        if (currentRouteRequest !== detailRouteRequestIdRef.current) return;
        perfLog(`route-open:${questId}:cache-write:done`, startedAt);
        const targetSection: ReaderSection = routeParams.section === 'steps' ? 'steps' : 'dialogue';
        const target = itemId ? resolveQuestReaderTarget(loaded, targetSection, itemId, routeParams.targetText, routeParams.word) : null;
        perfLog(`route-open:${questId}:target-resolved`, startedAt);
        const playbackTargetIndex = target
          ? target.section === 'dialogue' ? target.index : findStepDialogueIndex(loaded, target.index)
          : 0;
        const targetDialogue = target?.section === 'dialogue' ? loaded.dialogue[target.index] : null;
        const resolvedItemId = target
          ? String((target.section === 'dialogue' ? loaded.dialogue[target.index] : loaded.steps[target.index])?.id ?? itemId)
          : itemId;
        const targetDialogId = targetDialogue ? getQuestDialogId(targetDialogue) : null;
        const resumeSeconds = Math.max(0, Number(routeParams.audioPositionSeconds) || 0);
        const resumeFromNextDialogue = routeParams.audioFinished === '1';
        pendingRouteAudioResumeRef.current = targetDialogId && resumeSeconds > 0 && !resumeFromNextDialogue
          ? { dialogId: targetDialogId, seconds: resumeSeconds }
          : null;
        pendingRouteAutoplayRef.current = routeParams.autoPlayExample === '1' && targetDialogId && playbackTargetIndex >= 0
          ? { dialogueIndex: playbackTargetIndex }
          : null;
        completedRouteDialogIdRef.current = targetDialogId && resumeFromNextDialogue ? targetDialogId : null;
        if (!webQuestRoute) {
          setContentMode('quests');
          setQuery('');
          setTaskTypeFilter('all');
          setSeriesFilters([]);
          setVersion(loaded.version);
        }
        setSelectedWord(routeParams.word ? canonicalKnowledgeWord(routeParams.word) : null);
        setSelectedSearchQuery(catalogSummary?.searchMatch?.query ?? null);
        setSelectedSearchMatch(catalogSummary?.searchMatch ?? null);
        setSelectedItemId(resolvedItemId ?? null);
        setPlaybackStartDialogueIndex(Math.max(0, playbackTargetIndex + (resumeFromNextDialogue ? 1 : 0)));
        setDetail(loaded.hasAudio === undefined && catalogSummary?.hasAudio !== undefined
          ? { ...loaded, hasAudio: catalogSummary.hasAudio }
          : loaded);
        perfLog(`route-open:${questId}:state-ready`, startedAt);
        setSection('dialogue');
        if (target && playbackTargetIndex >= 0) setPendingWordTarget({ section: 'dialogue', index: playbackTargetIndex });
        if (target?.section === 'steps' && (webQuestRoute || routeParams.showStep === '1')) {
          setSharedStepIndex(target.index);
          setStepsOpen(true);
        }
        const missingTarget = itemId && !target ? (localeRef.current === 'en' ? 'Quest opened, but the requested line was not found.' : '已打开任务，但没有找到对应原句') : null;
        if (webQuestRoute) setWebRouteError(missingTarget);
        else setError(missingTarget);
      } catch (caught) {
        if (currentRouteRequest === detailRouteRequestIdRef.current) {
          const message = actionFailure(caught, localeRef.current === 'en' ? 'Could not load quest text. Try again.' : '任务正文暂时无法加载，请重试。');
          if (webQuestRoute) setWebRouteError(message);
          else setError(message);
        }
      } finally {
        if (currentRouteRequest === detailRouteRequestIdRef.current) setDetailLoading(false);
      }
    })();
  }, [activeStepIndex, archiveAccess, catalogSelection, contentMode, detail, effectiveQuestAccessVersion, playbackStartDialogueIndex, query, resetReaderForQuestChange, routeParams.audioFinished, routeParams.audioPositionSeconds, routeParams.autoPlayExample, routeParams.characterId, routeParams.itemId, routeParams.openRequestId, routeParams.questId, routeParams.questVersion, routeParams.returnToStudy, routeParams.section, routeParams.showStep, routeParams.targetText, routeParams.word, router, section, selectedItemId, selectedSearchMatch, selectedSearchQuery, selectedWord, seriesFilters, stopQuestAudio, taskTypeFilter, version, voiceLanguage, webQuestRoute, webRouteAttempt]);

  useEffect(() => {
    perfLog('quests:mounted');
  }, []);

  useFocusEffect(useCallback(() => () => cancelScrollCorrection(), [cancelScrollCorrection]));

  const applyVoiceLanguage = useCallback((nextVoiceLanguage: VoiceLanguagePreference) => {
    setVoiceLanguage(nextVoiceLanguage);

  }, []);

  useEffect(() => subscribeQuestReaderFontSize(setReaderFontSize), []);

  useEffect(() => {
    let active = true;
    if (!wordStudyEnabled) {
      setQuestStudyWordHighlightsReady(false);
      setWordsOpen(false);
      return;
    }
    const revisionAtRead = questStudyWordHighlightsRevisionRef.current;
    const unsubscribe = subscribeQuestStudyWordHighlights((enabled) => {
      questStudyWordHighlightsRevisionRef.current += 1;
      setQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlightsReady(true);
    });
    void readQuestStudyWordHighlights().then((enabled) => {
      if (!active || questStudyWordHighlightsRevisionRef.current !== revisionAtRead) return;
      setQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlightsReady(true);
    }).catch((caught: unknown) => {
      if (!active || questStudyWordHighlightsRevisionRef.current !== revisionAtRead) return;
      setQuestStudyWordHighlightsReady(false);
      recordAppLog('error', ['[quest-reader] learnable word highlight preference could not be read', caught]);
      Alert.alert(
        localeRef.current === 'zh' ? '剧情词汇标记设置读取失败' : 'Could not read story vocabulary setting',
        localeRef.current === 'zh'
          ? '本次不显示词汇标记。请在「我的」中找到「剧情中标记可学词」，恢复默认设置后重试。'
          : 'Vocabulary markers are off for this session. Go to Me and restore the default for “Mark learnable words in quests”.',
      );
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [wordStudyEnabled]);

  useEffect(() => {
    let active = true;
    void initializeQuestAudioAvailability().catch(() => undefined);
    // A manual language choice takes precedence over the pending storage read.
    const readerLanguageRevisionAtRead = readerLanguageRevisionRef.current;
    void Promise.all([
      getVoiceLanguagePreference(),
      readReaderLanguagePreference(),
    ]).then(([storedVoiceLanguage, storedLanguage]) => {
      if (!active) return;
      applyVoiceLanguage(storedVoiceLanguage);
      if (readerLanguageRevisionRef.current === readerLanguageRevisionAtRead && storedLanguage) {
        setLanguage(storedLanguage);
      }
      setReaderLanguageHydrated(true);
    }).catch((caught) => {
      if (!active) return;
      setReaderLanguageHydrated(true);
      recordAppLog('error', ['[reader-language] 无法读取阅读语言', caught]);
      Alert.alert((localeRef.current === 'en' ? 'Could not load reading language' : '阅读语言读取失败'), (localeRef.current === 'en' ? 'Select a reading language again to update your local preferences.' : '请重新选择阅读语言以修复本机的阅读偏好。'));
    });
    return () => { active = false; };
  }, [applyVoiceLanguage]);

  useEffect(() => {
    let active = true;
    // Font size, playback rate and selected version remain independent from
    // reader-language hydration so route changes cannot reload the language.
    void Promise.all([
      getQuestReaderFontSize(),
      AsyncStorage.getItem(QUEST_AUDIO_RATE_KEY).catch(() => null),
      AsyncStorage.getItem(QUEST_SELECTED_VERSION_KEY).catch(() => null),
    ]).then(([storedReaderFontSize, storedAudioRate, storedVersion]) => {
      if (!active) return;
      setReaderFontSize(storedReaderFontSize);
      const parsedAudioRate = Number(storedAudioRate);
      if (QUEST_AUDIO_RATES.some((rate) => rate === parsedAudioRate)) {
        setPlaybackRate(parsedAudioRate);
      }
      if (storedVersion?.trim() && !routeParams.itemId) setVersion(storedVersion.trim());
      setVersionHydrated(true);
    }).catch(() => {
      if (!active) return;
      setVersionHydrated(true);
    });
    return () => { active = false; };
  }, [routeParams.itemId]);

  useEffect(() => {
    if (!versionHydrated || !version || routeParams.returnToStudy === '1') return;
    void AsyncStorage.setItem(QUEST_SELECTED_VERSION_KEY, version).catch(() => undefined);
  }, [routeParams.returnToStudy, version, versionHydrated]);

  useEffect(() => {
    const latestSnapshot = offlineStatus?.latestSnapshot;
    if (!versionHydrated || !version || !latestSnapshot || routeParams.itemId
      || latestSnapshotMigrationRef.current === latestSnapshot) return;
    latestSnapshotMigrationRef.current = latestSnapshot;
    void (async () => {
      const previousLatest = await AsyncStorage.getItem(QUEST_LATEST_SNAPSHOT_KEY).catch(() => null);
      const selectionFollowedPreviousLatest = previousLatest
        ? version === previousLatest
        : archiveAccess !== true || (favoritesAccess && (questAccessVersion === 'public' || version === questAccessVersion));
      if (selectionFollowedPreviousLatest
        && latestSnapshot.localeCompare(version, undefined, { numeric: true }) > 0) {
        setVersion(latestSnapshot);
      }
      await AsyncStorage.setItem(QUEST_LATEST_SNAPSHOT_KEY, latestSnapshot);
    })().catch((caught) => {
      latestSnapshotMigrationRef.current = null;
      recordAppLog('warn', ['[quest-content] failed to migrate selected version to bundled latest', caught]);
    });
  }, [archiveAccess, favoritesAccess, offlineStatus?.latestSnapshot, questAccessVersion, routeParams.itemId, version, versionHydrated]);

  useEffect(() => subscribeVoiceLanguage(applyVoiceLanguage), [applyVoiceLanguage]);

  useEffect(() => subscribeReaderLanguage((nextLanguage) => {
    readerLanguageRevisionRef.current++;
    setLanguage(nextLanguage);
  }), []);

  useEffect(() => {
    setAudioError(null);
  }, [version]);

  useEffect(() => {
    if (!version) {
      setVersionHasSavedProgress(false);
      return;
    }
    let active = true;
    void AsyncStorage.getItem(`${VERSION_AUDIO_POSITION_PREFIX}${progressAccount ?? "signed-out"}:${version}`).then((raw) => {
      if (active) setVersionHasSavedProgress(Boolean(parseVersionPlaybackCheckpoint(raw)));
    }).catch(() => {
      if (active) setVersionHasSavedProgress(false);
    });
    return () => { active = false; };
  }, [progressAccount, version]);

  const chooseLanguage = useCallback((nextLanguage: LanguageMode) => {
    if (nextLanguage === language && readerLanguageHydrated) return;
    cancelScrollCorrection();
    // The semantic reading anchor survives geometry changes. Paused audio and
    // an old highlighted word must not override a later manual browse.
    const anchor = readerAnchorRef.current;
    const savedIndex = anchor?.questId === detail?.id
      ? detail?.dialogue.findIndex((item) => String(item.id) === anchor?.itemId) ?? -1 : -1;
    const anchorIndex = pendingWordTarget?.index ?? (savedIndex >= 0 ? savedIndex : visibleDialogueIndexRef.current);
    readerTargetOpacity.stopAnimation();
    readerTargetOpacity.setValue(detail?.dialogue[anchorIndex] ? 0 : 1);
    setReaderTargetSettling(Boolean(detail?.dialogue[anchorIndex]));
    if (nextLanguage === 'zh' || nextLanguage === 'none') closeSentenceWordLookup();
    perfLog(`reader:language-switch:apply from=${language} to=${nextLanguage} index=${anchorIndex}`);
    readerLanguageRevisionRef.current += 1;
    setDismissedCitationLanguage(citationLanguageRequest);
    setLanguage(nextLanguage);
    if (detail?.dialogue[anchorIndex]) setPendingWordTarget({ section: 'dialogue', index: anchorIndex });
    void saveReaderLanguagePreference(nextLanguage).catch((caught) => {
      recordAppLog('error', ['[reader-language] 无法保存阅读语言', caught]);
      Alert.alert((localeRef.current === 'en' ? 'Could not save reading language' : '阅读语言未能保存'), (localeRef.current === 'en' ? 'The reading language changed for this session. Select it again to save it on this device.' : '本次阅读已切换，但偏好未能写入本机。请重新选择语言后重试。'));
    });
  }, [cancelScrollCorrection, citationLanguageRequest, closeSentenceWordLookup, detail, language, pendingWordTarget, readerLanguageHydrated, readerTargetOpacity]);


  useEffect(() => {
    // useFavorites hydrates persisted state locally; opening a reader needs no API read.
    setWordStudy({});
  }, [detail?.id]);

  useEffect(() => {
    const queue = iosQueueRef.current;
    if (!queue || queue.readerQuestId !== rawDetail?.id || queue.language !== audioLanguage) {
      resetVoicePlayer('quest-detail-changed', versionAutoplayPendingRef.current);
      setPlayingAudioId(null);
      setAutoPlayIndex(null);
      setAutoPlayPaused(false);
    }
    setQuestAudioAvailability(null);
    setSpeedOpen(false);
    setAudioError(null);
    if (!rawDetail) return;
    let active = true;
    const dialogIds = rawDetail.dialogue.flatMap((item) => {
      const dialogId = getQuestDialogId(item);
      return dialogId ? [dialogId] : [];
    });
    const audioStartedAt = Date.now();
    void getAvailableQuestAudioIds(rawDetail.id, dialogIds, audioLanguage).then((availableIds) => {
      perfLog(`audio-availability:${rawDetail.id}:done ids=${availableIds.size}`, audioStartedAt);
      if (active) {
        setQuestAudioAvailability({ questId: rawDetail.id, language: audioLanguage, ids: availableIds });
      }
    }).catch((caught) => {
      console.warn('[quest-audio] availability lookup failed', { questId: rawDetail.id, caught });
      if (active) {
        versionAutoplayPendingRef.current = false;
        pendingRouteAutoplayRef.current = null;
        setVersionPlayback(null);
        setAudioError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not load audio. Open the quest again.' : '暂时无法加载配音，请重新打开任务。')));
      }
    });
    return () => { active = false; };
  }, [rawDetail, resetVoicePlayer, audioLanguage]);

  useEffect(() => {
    if (!detail) return;
    const routeQuestId = Number.parseInt(routeParams.questId ?? '', 10);
    if (routeParams.itemId && routeQuestId === detail.id) return;
    if (progressReady && !selectedSearchMatch) {
        const saved = questProgressRef.current?.audio;
        if (!saved) return;
        const savedIndex = resolveQuestDialoguePosition(
          detail,
          saved.itemId,
          saved.index,
          saved.orderRevision,
        );
        if (Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < detail.dialogue.length) {
          setPlaybackStartDialogueIndex(savedIndex);
        }
    }
  }, [detail, progressAccount, progressReady, routeParams.itemId, routeParams.questId, selectedSearchMatch]);

  const rememberPlaybackDialogue = useCallback((dialogueIndex: number) => {
    if (!detail) return;
    const normalizedIndex = Math.max(0, Math.min(dialogueIndex, Math.max(0, detail.dialogue.length - 1)));
    setPlaybackStartDialogueIndex(normalizedIndex);
  }, [detail]);

  const playAutoDialogueAt = useCallback(async (index: number, newAutoplaySession = false) => {
    if (!questScreenFocusedRef.current) return;
    const requestId = ++audioRequestIdRef.current;
    try {
      if (!await startAutoplaySleepTimer(newAutoplaySession)) {
        if (requestId === audioRequestIdRef.current) releaseQuestAudioSession();
        return;
      }
    } catch (caught) {
      if (requestId === audioRequestIdRef.current) {
        releaseQuestAudioSession();
        setAudioError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not load the sleep timer. Try again from Me.' : '读取自动播放定时设置失败，请到“我的 → 设置”重试。')));
      }
      return;
    }
    if (requestId !== audioRequestIdRef.current || !questScreenFocusedRef.current) return;
    const target = playableDialogue[index];
    if (!target) {
      audioRequestIdRef.current += 1;
      releaseQuestAudioSession();
      setPlayingAudioId(null);
      setAutoPlayIndex(null);
      setAutoPlayPaused(false);
      setPlaybackStartDialogueIndex(0);
      return;
    }
    claimAudioFocus(audioFocusOwnerRef.current);
    if (completedRouteDialogIdRef.current !== target.dialogId) completedRouteDialogIdRef.current = null;
    if (pendingRouteAudioResumeRef.current?.dialogId !== target.dialogId) pendingRouteAudioResumeRef.current = null;
    setAudioError(null);
    resetVoicePlayer('prepare-auto-playback', true);
    setPlayingAudioId(target.dialogId);
    try {
      let localSpeechText: string | null = null;
      if (usesLocalSpeech) {
        const dialogue = detail?.dialogue[target.index];
        localSpeechText = dialogue?.text[audioTextLanguage]?.trim() ?? null;
        if (!localSpeechText) throw new Error(localeRef.current === 'en' ? 'The selected language is missing for this line.' : '当前台词缺少所选语言的文本。');
      } else if (Platform.OS === 'ios') {
        if (!detail) throw new Error(localeRef.current === 'en' ? 'Quest text unavailable. Open the quest again.' : '当前任务正文不可用，请重新打开任务后重试。');
        const player = getIOSQuestQueuePlayer(voicePlayer);
        const lines = await prepareIOSQuestQueue({
          detail, lines: playableDialogue, start: index, language: audioLanguage,
          followingQuests: versionPlayback?.quests[versionPlayback.questIndex]?.id === detail.id
            ? versionPlayback.quests.slice(versionPlayback.questIndex + 1) : [],
          isCurrent: () => requestId === audioRequestIdRef.current && questScreenFocusedRef.current,
        });
        if (requestId !== audioRequestIdRef.current || !questScreenFocusedRef.current) return;
        player.loadQuestQueue(lines.map((line) => line.uri), requestId);
        iosQueueRef.current = { token: requestId, lines, position: 0, readerQuestId: detail.id, presentedQuestId: detail.id, language: audioLanguage };
        player.setQuestQueueDeadline(iosQueueDeadlineRef.current);
        voicePlayer.setPlaybackRate(playbackRate, 'high');
        const pendingResume = pendingRouteAudioResumeRef.current;
        if (pendingResume?.dialogId === target.dialogId) {
          pendingRouteAudioResumeRef.current = null;
          await voicePlayer.seekTo(pendingResume.seconds);
          if (requestId !== audioRequestIdRef.current) return;
        }
      } else {
        const uri = await getCachedQuestAudioUri(target.dialogId, audioLanguage);
        if (requestId !== audioRequestIdRef.current) return;
        voicePlayer.replace({ uri });
        voicePlayer.setPlaybackRate(playbackRate, 'high');
        const pendingResume = pendingRouteAudioResumeRef.current;
        if (pendingResume?.dialogId === target.dialogId) {
          pendingRouteAudioResumeRef.current = null;
          await voicePlayer.seekTo(pendingResume.seconds);
          if (requestId !== audioRequestIdRef.current) return;
        }
      }
      const pauseForWordLookup = sentenceWordPanelOpenRef.current;
      if (!pauseForWordLookup && !localSpeechText) {
        if (!await playQuestVoice(true, requestId)) return;
        armAudioStartTimer(requestId, target.dialogId);
      }
      setPlayingAudioId(target.dialogId);
      setAutoPlayIndex(index);
      setAutoPlayPaused(pauseForWordLookup);
      setVersionPlayback((current) => current && current.quests[current.questIndex]?.id === detail?.id
        ? { ...current, status: pauseForWordLookup ? 'paused' : 'playing' }
        : current);
      const currentVersionPlayback = versionPlayback;
      const activeVersion = currentVersionPlayback
        && currentVersionPlayback.quests[currentVersionPlayback.questIndex]?.id === detail?.id
        ? currentVersionPlayback.version
        : null;
      if (activeVersion && detail) {
        const checkpoint: VersionPlaybackCheckpoint = {
          questId: detail.id,
          dialogueIndex: target.index,
          itemId: String(detail.dialogue[target.index]?.id ?? ''),
          dialogueOrderRevision: detail.dialogueOrderRevision,
        };
        versionResumeCheckpointRef.current = checkpoint;
        void AsyncStorage.setItem(`${VERSION_AUDIO_POSITION_PREFIX}${progressAccount ?? "signed-out"}:${activeVersion}`, JSON.stringify(checkpoint));
        if (activeVersion === version) setVersionHasSavedProgress(true);
      } else {
        rememberPlaybackDialogue(target.index);
      }
      if (detail) {
        void recordPlaybackHistory({
          id: `quest:${detail.id}`,
          kind: 'quest',
          title: detail.title.zh || detail.title.en,
          subtitle: `${detail.version} · ${questTypeLabels[detail.type]?.[localeRef.current] ?? detail.type} · ${target.index + 1}`,
          playedAt: Date.now(),
          accountId: progressAccount ?? undefined,
          questId: detail.id,
          version: detail.version,
          itemId: String(detail.dialogue[target.index]?.id ?? ''),
          dialogueIndex: target.index,
        });
      }
      followPlaybackTarget(target.index);
      if (localSpeechText && !pauseForWordLookup) {
        cancelLocalSpeechRef.current = startLocalQuestSpeech(localSpeechText, audioLanguage, playbackRate, {
          onDone: () => {
            if (requestId !== audioRequestIdRef.current) return;
            cancelLocalSpeechRef.current = null;
            clearAudioStartTimer();
            const next = playableDialogue[Math.min(index + 1, playableDialogue.length - 1)];
            finishedAudio(index, playableDialogue.length, {
              progress: (index + 1) / playableDialogue.length,
              completed: index === playableDialogue.length - 1,
              audio: { index: next.index, itemId: String(detail?.dialogue[next.index]?.id ?? ''), orderRevision: detail?.dialogueOrderRevision },
            });
            if (index + 1 < playableDialogue.length) {
              void playAutoDialogueAtRef.current?.(index + 1, false);
            } else if (versionPlayback && versionPlayback.quests[versionPlayback.questIndex]?.id === detail?.id) {
              moveVersionPlayback(1);
            } else {
              setPlayingAudioId(null);
              setAutoPlayIndex(null);
              setAutoPlayPaused(false);
              setPlaybackStartDialogueIndex(0);
            }
          },
          onError: (caught) => {
            if (requestId !== audioRequestIdRef.current) return;
            cancelLocalSpeechRef.current = null;
            setPlayingAudioId(null);
            setAutoPlayPaused(true);
            setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
            setAudioError(localeRef.current === 'en' ? 'Could not read aloud. Try again.' : '朗读失败，请重试。');
            recordAppLog('warn', ['[quest-audio] browser speech failed in local mode', { dialogId: target.dialogId }, caught]);
          },
        });
      }
    } catch (caught) {
      if (requestId !== audioRequestIdRef.current) return;
      audioRequestIdRef.current += 1;
      resetVoicePlayer('auto-playback-failed');
      setPlayingAudioId(null);
      setAutoPlayIndex(null);
      setAutoPlayPaused(false);
      setVersionPlayback((current) => current && current.quests[current.questIndex]?.id === detail?.id
        ? { ...current, status: 'paused' }
        : current);
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
    }
  }, [armAudioStartTimer, clearAudioStartTimer, detail, finishedAudio, followPlaybackTarget, moveVersionPlayback, playableDialogue, playbackRate, playQuestVoice, progressAccount, rememberPlaybackDialogue, resetVoicePlayer, releaseQuestAudioSession, usesLocalSpeech, version, versionPlayback, voicePlayer, audioLanguage, audioTextLanguage]);
  playAutoDialogueAtRef.current = playAutoDialogueAt;

  useEffect(() => {
    if (!versionAutoplayPendingRef.current || !versionPlayback || !detail) return;
    const currentQuest = versionPlayback.quests[versionPlayback.questIndex];
    if (currentQuest?.id !== detail.id || audioAvailabilityQuestId !== detail.id) return;
    versionAutoplayPendingRef.current = false;
    if (playableDialogue.length) {
      const checkpoint = versionResumeCheckpointRef.current?.questId === detail.id
        ? versionResumeCheckpointRef.current
        : null;
      versionResumeCheckpointRef.current = null;
      const checkpointIndex = checkpoint
        ? resolveQuestDialoguePosition(
          detail,
          checkpoint.itemId,
          checkpoint.dialogueIndex,
          checkpoint.dialogueOrderRevision,
        )
        : -1;
      const dialogueIndex = checkpointIndex >= 0 ? checkpointIndex : 0;
      const resumeIndex = findPlayableDialoguePosition(playableDialogue, dialogueIndex);
      void playAutoDialogueAt(resumeIndex >= 0 ? resumeIndex : 0, true);
      return;
    }
    moveVersionPlayback(1);
  }, [audioAvailabilityQuestId, detail, moveVersionPlayback, playAutoDialogueAt, playableDialogue, versionPlayback]);

  useEffect(() => {
    const pending = pendingRouteAutoplayRef.current;
    if (!pending || !detail || audioAvailabilityQuestId !== detail.id) return;
    pendingRouteAutoplayRef.current = null;
    const playbackIndex = findPlayableDialoguePosition(playableDialogue, pending.dialogueIndex);
    if (playbackIndex >= 0) void playAutoDialogueAt(playbackIndex);
  }, [audioAvailabilityQuestId, detail, playAutoDialogueAt, playableDialogue]);

  useEffect(() => {
    const queue = iosQueueRef.current;
    if (!queue || voiceStatus.questQueueToken !== queue.token) return;
    const versionQueue = versionPlayback;
    const versionCheckpointKey = versionQueue
      ? `${VERSION_AUDIO_POSITION_PREFIX}${progressAccount ?? 'signed-out'}:${versionQueue.version}` : null;
    if (voiceStatus.questQueueError) {
      const failedLine = queue.lines[queue.position];
      audioRequestIdRef.current += 1;
      resetVoicePlayer('ios-queue-failed');
      setPlayingAudioId(null);
      setAutoPlayIndex(null);
      setAutoPlayPaused(false);
      setPlaybackStartDialogueIndex(failedLine.index);
      setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
      setAudioError(locale === 'zh' ? '配音加载失败，请检查网络后点击播放重试。' : 'Audio could not load. Check your connection and tap Play to retry.');
      recordAppLog('error', ['[quest-audio] iOS queue failed', { dialogId: failedLine.dialogId }, voiceStatus.questQueueError]);
      return;
    }
    const position = voiceStatus.questQueueEnded ? queue.lines.length : voiceStatus.questQueueIndex ?? -1;
    if (position <= queue.position || position > queue.lines.length) return;
    const previous = queue.position;
    queue.position = position;
    const completedOffscreen = new Map<number, QuestQueueLine>();
    for (let offset = previous; offset < position; offset += 1) {
      const line = queue.lines[offset];
      if (line.questId !== detail?.id) {
        // Native playback may cross a task before its reader has loaded, or
        // while JS status updates are coalesced in the background.
        if (line.questId !== queue.lines[0].questId || offset >= 2 || queue.lines[0].playableIndex === 0) {
          completedOffscreen.set(line.questId, line);
        }
        continue;
      }
      const following = queue.lines[offset + 1];
      const next = following?.questId === line.questId ? following : line;
      finishedAudio(line.playableIndex, line.lineCount, {
        progress: (line.playableIndex + 1) / line.lineCount,
        completed: line.playableIndex + 1 === line.lineCount,
        audio: { index: next.index, itemId: next.itemId, orderRevision: line.orderRevision },
      });
    }
    if (progressAccount && progressReady) {
      for (const [questId, line] of completedOffscreen) {
        const following = queue.lines[position];
        const next = following?.questId === questId ? following : line;
        void saveReadingProgress(progressAccount, 'quest', String(questId), {
          mode: 'listen', progress: (line.playableIndex + 1) / line.lineCount,
          completed: line.playableIndex + 1 === line.lineCount,
          audio: { index: next.index, itemId: next.itemId, orderRevision: line.orderRevision },
        }).catch((error: unknown) => recordAppLog('error', ['[quest-audio] saving background quest progress failed', { questId }, error]));
      }
    }
    const line = queue.lines[position];
    if (!line) {
      stopCurrentQuestAudio();
      setPlaybackStartDialogueIndex(0);
      if (versionCheckpointKey) {
        versionResumeCheckpointRef.current = null;
        void AsyncStorage.removeItem(versionCheckpointKey).catch((error: unknown) => {
          recordAppLog('error', ['[quest-audio] clearing finished version checkpoint failed', error]);
        });
        setVersionHasSavedProgress(false);
        setVersionPlayback(null);
      }
      return;
    }
    setAutoPlayIndex(line.playableIndex);
    setPlayingAudioId(line.dialogId);
    if (versionCheckpointKey) {
      const checkpoint: VersionPlaybackCheckpoint = {
        questId: line.questId, dialogueIndex: line.index, itemId: line.itemId, dialogueOrderRevision: line.orderRevision,
      };
      versionResumeCheckpointRef.current = checkpoint;
      void AsyncStorage.setItem(versionCheckpointKey, JSON.stringify(checkpoint)).catch((error: unknown) => {
        recordAppLog('error', ['[quest-audio] saving version checkpoint failed', error]);
      });
    }
    if (queue.readerQuestId !== line.questId && versionQueue) {
      const questIndex = versionQueue.quests.findIndex(quest => quest.id === line.questId);
      const quest = versionQueue.quests[questIndex];
      if (!quest) return;
      queue.readerQuestId = line.questId;
      setVersionPlayback((current) => current ? { ...current, questIndex } : null);
      void openQuest(quest, true, () => iosQueueRef.current === queue && queue.readerQuestId === line.questId).then((opened) => {
        if (iosQueueRef.current !== queue || queue.readerQuestId !== line.questId) return;
        if (!opened) {
          stopQuestAudio();
          setAudioError(locale === 'zh' ? '无法打开正在播放的任务，请重新开始播放。' : 'Could not open the playing quest. Start playback again.');
        }
      });
      void recordPlaybackHistory({
        id: `quest:${quest.id}`, kind: 'quest', title: quest.title.zh || quest.title.en,
        subtitle: `${quest.version} · ${questTypeLabels[quest.type]?.[localeRef.current] ?? quest.type} · ${line.index + 1}`,
        playedAt: Date.now(), accountId: progressAccount ?? undefined,
        questId: quest.id, version: quest.version, itemId: line.itemId, dialogueIndex: line.index,
      });
    } else if (line.questId === detail?.id) {
      rememberPlaybackDialogue(line.index);
      followPlaybackTarget(line.index);
    }
  }, [detail?.id, finishedAudio, followPlaybackTarget, locale, openQuest, progressAccount, progressReady, rememberPlaybackDialogue, resetVoicePlayer, stopCurrentQuestAudio, stopQuestAudio, versionPlayback, voiceStatus.questQueueEnded, voiceStatus.questQueueError, voiceStatus.questQueueIndex, voiceStatus.questQueueToken]);

  useEffect(() => {
    const queue = iosQueueRef.current;
    if (!queue || queue.presentedQuestId === detail?.id) return;
    const line = queue.lines[queue.position];
    if (!line || line.questId !== detail?.id) return;
    queue.presentedQuestId = line.questId;
    rememberPlaybackDialogue(line.index);
    followPlaybackTarget(line.index);
  }, [detail?.id, followPlaybackTarget, rememberPlaybackDialogue]);

  useEffect(() => {
    if (iosQueueRef.current) return;
    if (!voiceStatus.didJustFinish) {
      finishHandledRef.current = false;
      return;
    }
    if (playingAudioId === null || finishHandledRef.current) return;
    finishHandledRef.current = true;
    clearAudioStartTimer();
    const finishedIndex = autoPlayIndex ?? playableDialogue.findIndex(item => item.dialogId === playingAudioId);
    if (detail && finishedIndex >= 0) {
      const next = playableDialogue[Math.min(finishedIndex + 1, playableDialogue.length - 1)];
      finishedAudio(finishedIndex, playableDialogue.length, {
        progress: (finishedIndex + 1) / playableDialogue.length,
        completed: finishedIndex === playableDialogue.length - 1,
        audio: { index: next.index, itemId: String(detail.dialogue[next.index].id), orderRevision: detail.dialogueOrderRevision },
      });
    }
    if (autoPlayIndex === null) {
      releaseQuestAudioSession();
      const completedIndex = playingAudioId === null
        ? -1
        : playableDialogue.findIndex((item) => item.dialogId === playingAudioId);
      const nextIndex = completedIndex + 1;
      if (completedIndex >= 0 && nextIndex < playableDialogue.length) {
        rememberPlaybackDialogue(playableDialogue[nextIndex].index);
      } else if (completedIndex >= 0 && detail) {
        setPlaybackStartDialogueIndex(0);
      }
      setPlayingAudioId(null);
      return;
    }
    if (autoPlayIndex + 1 < playableDialogue.length) {
      void playAutoDialogueAt(autoPlayIndex + 1);
      return;
    }
    if (versionPlayback && versionPlayback.quests[versionPlayback.questIndex]?.id === detail?.id) {
      moveVersionPlayback(1);
      return;
    }
    void playAutoDialogueAt(autoPlayIndex + 1);
  }, [autoPlayIndex, clearAudioStartTimer, detail, finishedAudio, moveVersionPlayback, playAutoDialogueAt, playableDialogue, playingAudioId, releaseQuestAudioSession, rememberPlaybackDialogue, versionPlayback, voiceStatus.didJustFinish]);

  useEffect(() => {
    if (playingAudioId === null) {
      lastVoiceStatusRef.current = '';
      return;
    }
    const statusKey = [voiceStatus.playbackState, voiceStatus.timeControlStatus, voiceStatus.isLoaded, voiceStatus.isBuffering, voiceStatus.reasonForWaitingToPlay].join(':');
    if (lastVoiceStatusRef.current === statusKey) return;
    lastVoiceStatusRef.current = statusKey;
    recordAppLog('info', ['[quest-audio] player status', {
      dialogId: playingAudioId,
      playbackState: voiceStatus.playbackState,
      timeControlStatus: voiceStatus.timeControlStatus,
      isLoaded: voiceStatus.isLoaded,
      isBuffering: voiceStatus.isBuffering,
      waitingReason: voiceStatus.reasonForWaitingToPlay || undefined,
    }]);
  }, [playingAudioId, voiceStatus.isBuffering, voiceStatus.isLoaded, voiceStatus.playbackState, voiceStatus.reasonForWaitingToPlay, voiceStatus.timeControlStatus]);

  const toggleAutoPlay = useCallback(async () => {
    if (!questScreenFocusedRef.current) return;
    if (!playableDialogue.length) return;
    if (autoPlayIndex === null) {
      enableReaderPlaybackFollow();
      const resumeIndex = findPlayableDialoguePosition(playableDialogue, playbackStartDialogueIndex);
      void playAutoDialogueAt(resumeIndex >= 0 ? resumeIndex : 0, true);
      return;
    }
    if (!autoPlayPaused) {
      clearAudioStartTimer();
      try {
        if (usesLocalSpeech) {
          audioRequestIdRef.current += 1;
          stopLocalSpeech();
        } else {
          voicePlayer.pause();
        }
        releaseQuestAudioSession();
        setAutoPlayPaused(true);
        setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
      } catch (caught) {
        audioRequestIdRef.current += 1;
        resetVoicePlayer('pause-task-failed');
        setPlayingAudioId(null);
        setAutoPlayIndex(null);
        setAutoPlayPaused(false);
        setVersionPlayback((current) => current ? { ...current, status: 'paused' } : null);
        setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
      }
      return;
    }
    try {
      enableReaderPlaybackFollow();
      claimAudioFocus(audioFocusOwnerRef.current);
      if (usesLocalSpeech) {
        void playAutoDialogueAt(autoPlayIndex, false);
        return;
      }
      if (!await playQuestVoice(true, audioRequestIdRef.current)) return;
      const target = playableDialogue[autoPlayIndex];
      if (target) followPlaybackTarget(target.index);
      setAutoPlayPaused(false);
      setVersionPlayback((current) => current ? { ...current, status: 'playing' } : null);
      setAudioError(null);
    } catch (caught) {
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
    }
  }, [autoPlayIndex, autoPlayPaused, clearAudioStartTimer, enableReaderPlaybackFollow, followPlaybackTarget, playAutoDialogueAt, playableDialogue, playbackStartDialogueIndex, playQuestVoice, resetVoicePlayer, releaseQuestAudioSession, stopLocalSpeech, usesLocalSpeech, voicePlayer]);

  const moveTaskPlayback = useCallback((direction: -1 | 1) => {
    if (!playableDialogue.length) return;
    const currentIndex = autoPlayIndex ?? findPlayableDialoguePosition(playableDialogue, playbackStartDialogueIndex);
    const nextIndex = Math.max(0, Math.min(playableDialogue.length - 1, Math.max(0, currentIndex) + direction));
    if (nextIndex === autoPlayIndex) return;
    enableReaderPlaybackFollow();
    void playAutoDialogueAt(nextIndex);
  }, [autoPlayIndex, enableReaderPlaybackFollow, playAutoDialogueAt, playableDialogue, playbackStartDialogueIndex]);

  const closeUnifiedPlayer = useCallback(() => {
    if (versionPlayback) {
      stopQuestAudio();
      return;
    }
    stopCurrentQuestAudio();
  }, [stopCurrentQuestAudio, stopQuestAudio, versionPlayback]);

  const choosePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    setSpeedOpen(false);
    setAudioError(null);
    try {
      voicePlayer.setPlaybackRate(rate, 'high');
    } catch (caught) {
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Could not change playback speed.' : '未能调整播放速度，请重试。'));
    }
    void AsyncStorage.setItem(QUEST_AUDIO_RATE_KEY, String(rate));
  }, [voicePlayer]);

  const playDialogueAudio = useCallback(async (dialogId: number, dialogueIndex: number, restart = false) => {
    if (!questScreenFocusedRef.current) return;
    setAudioError(null);
    versionAutoplayPendingRef.current = false;
    setVersionPlayback(null);
    claimAudioFocus(audioFocusOwnerRef.current);
    pendingRouteAudioResumeRef.current = null;
    completedRouteDialogIdRef.current = null;
    const wasPlaying = !restart && playingAudioId === dialogId;
    const requestId = ++audioRequestIdRef.current;
    resetVoicePlayer('prepare-single-line');
    setAutoPlayIndex(null);
    setAutoPlayPaused(false);
    if (wasPlaying) {
      setPlayingAudioId(null);
      return;
    }
    enableReaderPlaybackFollow();
    setPlayingAudioId(dialogId);
    try {
      if (usesLocalSpeech) {
        const dialogue = detail?.dialogue[dialogueIndex];
        const speechText = dialogue?.text[audioTextLanguage];
        if (!speechText?.trim()) throw new Error(localeRef.current === 'en' ? 'The selected language is missing for this line.' : '当前台词缺少所选语言的文本。');
        cancelLocalSpeechRef.current = startLocalQuestSpeech(speechText, audioLanguage, playbackRate, {
          onDone: () => {
            if (requestId !== audioRequestIdRef.current) return;
            cancelLocalSpeechRef.current = null;
            setPlayingAudioId(null);
            const completedIndex = playableDialogue.findIndex((item) => item.index === dialogueIndex);
            if (detail && completedIndex >= 0) {
              const next = playableDialogue[Math.min(completedIndex + 1, playableDialogue.length - 1)];
              finishedAudio(completedIndex, playableDialogue.length, {
                progress: (completedIndex + 1) / playableDialogue.length,
                completed: completedIndex === playableDialogue.length - 1,
                audio: { index: next.index, itemId: String(detail.dialogue[next.index].id), orderRevision: detail.dialogueOrderRevision },
              });
              rememberPlaybackDialogue(completedIndex + 1 < playableDialogue.length ? next.index : 0);
            }
          },
          onError: (caught) => {
            if (requestId !== audioRequestIdRef.current) return;
            cancelLocalSpeechRef.current = null;
            setPlayingAudioId(null);
            setAudioError(localeRef.current === 'en' ? 'Could not read aloud. Try again.' : '朗读失败，请重试。');
            recordAppLog('warn', ['[quest-audio] browser speech failed in local mode', { dialogId }, caught]);
          },
        });
        rememberPlaybackDialogue(dialogueIndex);
        followPlaybackTarget(dialogueIndex);
        if (detail) {
          void recordPlaybackHistory({
            id: `quest:${detail.id}`,
            kind: 'quest',
            title: detail.title.zh || detail.title.en,
            subtitle: `${detail.version} · ${questTypeLabels[detail.type]?.[localeRef.current] ?? detail.type} · ${dialogueIndex + 1}`,
            playedAt: Date.now(),
            accountId: progressAccount ?? undefined,
            questId: detail.id,
            version: detail.version,
            itemId: String(detail.dialogue[dialogueIndex]?.id ?? ''),
            dialogueIndex,
          });
        }
        return;
      }
      const uri = await getCachedQuestAudioUri(dialogId, audioLanguage);
      if (requestId !== audioRequestIdRef.current) return;
      voicePlayer.replace({ uri });
      voicePlayer.setPlaybackRate(playbackRate, 'high');
      const pauseForWordLookup = sentenceWordPanelOpenRef.current;
      if (!pauseForWordLookup) {
        if (!await playQuestVoice(false, requestId)) return;
        armAudioStartTimer(requestId, dialogId);
      }
      setPlayingAudioId(dialogId);
      rememberPlaybackDialogue(dialogueIndex);
      followPlaybackTarget(dialogueIndex);
      if (detail) {
        void recordPlaybackHistory({
          id: `quest:${detail.id}`,
          kind: 'quest',
          title: detail.title.zh || detail.title.en,
          subtitle: `${detail.version} · ${questTypeLabels[detail.type]?.[localeRef.current] ?? detail.type} · ${dialogueIndex + 1}`,
          playedAt: Date.now(),
          accountId: progressAccount ?? undefined,
          questId: detail.id,
          version: detail.version,
          itemId: String(detail.dialogue[dialogueIndex]?.id ?? ''),
          dialogueIndex,
        });
      }
    } catch (caught) {
      if (requestId !== audioRequestIdRef.current) return;
      audioRequestIdRef.current += 1;
      resetVoicePlayer('single-line-failed');
      setPlayingAudioId(null);
      setAudioError(actionFailure(caught, localeRef.current === 'en' ? 'Tap play to try again.' : '暂时无法播放，请再点一次播放。'));
    }
  }, [armAudioStartTimer, detail, enableReaderPlaybackFollow, finishedAudio, followPlaybackTarget, playbackRate, playableDialogue, playingAudioId, playQuestVoice, progressAccount, rememberPlaybackDialogue, resetVoicePlayer, usesLocalSpeech, voicePlayer, audioLanguage, audioTextLanguage]);
  playDialogueAudioRef.current = playDialogueAudio;
  const playFromDialogue = useCallback((dialogueIndex: number) => {
    const sourceDialogId = detail?.dialogue[dialogueIndex] ? getQuestDialogId(detail.dialogue[dialogueIndex]) : null;
    const resumeAfterCompletedLine = sourceDialogId !== null && completedRouteDialogIdRef.current === sourceDialogId;
    if (resumeAfterCompletedLine) completedRouteDialogIdRef.current = null;
    const playbackIndex = findPlayableDialoguePosition(playableDialogue, dialogueIndex + (resumeAfterCompletedLine ? 1 : 0));
    if (playbackIndex >= 0) {
      enableReaderPlaybackFollow();
      void playAutoDialogueAt(playbackIndex, true);
    }
  }, [detail, enableReaderPlaybackFollow, playAutoDialogueAt, playableDialogue]);

  const returnToPlayingDialogue = useCallback(() => {
    const index = detail?.dialogue.findIndex((item) => getQuestDialogId(item) === playingAudioId) ?? -1;
    if (index < 0) return;
    enableReaderPlaybackFollow();
    const request = scrollRequestRef.current;
    const audioRequest = audioRequestIdRef.current;
    // The return button disappears before measuring the enlarged viewport.
    requestAnimationFrame(() => {
      if (request === scrollRequestRef.current && audioRequest === audioRequestIdRef.current) followPlaybackTarget(index);
    });
  }, [detail, enableReaderPlaybackFollow, followPlaybackTarget, playingAudioId]);

  const selectableWords = useMemo(() => wordStudyEnabled && detail ? questSelectableWordSet(detail) : new Set<string>(), [detail, wordStudyEnabled]);
  const levelWords = useMemo(() => wordStudyEnabled && detail
    ? filterQuestVocabulary(detail.vocabulary, wordLevels).filter((item) => selectableWords.has(item.word.toLowerCase()))
    : [], [detail, wordLevels, selectableWords, wordStudyEnabled]);
  const studyWordSet = useMemo(() => new Set(levelWords
    .filter((item) => isStandardVocabularyWord(item.word))
    .map((item) => item.word.trim().toLowerCase())), [levelWords]);
  const activeStudyWordSet = wordStudyEnabled && questStudyWordHighlightsReady && questStudyWordHighlights ? studyWordSet : undefined;
  const visibleWords = useMemo(() => {
    if (!wordsOpen) return levelWords;
    const levelRank: Record<string, number> = { C2: 6, C1: 5, B2: 4, B1: 3, A2: 2, A1: 1 };
    return [...levelWords]
      .sort((left, right) => {
        const leftQueued = wordStudy[left.word.toLowerCase()] === 'queued' ? 1 : 0;
        const rightQueued = wordStudy[right.word.toLowerCase()] === 'queued' ? 1 : 0;
        return rightQueued - leftQueued
          || (levelRank[right.level] || 0) - (levelRank[left.level] || 0)
          || right.count - left.count
          || left.word.localeCompare(right.word);
      });
  }, [levelWords, wordsOpen, wordStudy]);
  const selectVocabularyWord = useCallback((word: string) => {
    if (!detail) return;
    const target = findQuestWordTarget(detail, word, 'dialogue', voicedDialogueIndexes);
    if (!target) return;
    const dialogueTarget = target.section === 'dialogue'
      ? target
      : { section: 'dialogue' as const, index: findStepDialogueIndex(detail, target.index) };
    if (dialogueTarget.index < 0) return;
    const targetItems: ReaderItem[] = detail.dialogue;
    const canonicalWord = canonicalKnowledgeWord(word);
    setSelectedWord(canonicalWord);
    setWordsOpen(false);
    setSelectedItemId(String(targetItems[dialogueTarget.index]?.id ?? ''));
    readerLanguageRevisionRef.current += 1;
    setLanguage((current) => current === 'zh' ? 'both' : current);
    setSection('dialogue');
    setPendingWordTarget(dialogueTarget);
    setPlaybackStartDialogueIndex(dialogueTarget.index);
    setWordStudyError(null);
    const localStatus = wordStudy[canonicalWord] ?? null;
    setWordStudy((current) => ({ ...current, [canonicalWord]: localStatus }));
    setWordStudyDetail({
      word: canonicalWord,
      status: localStatus,
      cardFound: localStatus !== null,
      occurrences: detail.dialogue
        .filter((line) => textContainsWord(formatQuestDisplayText(line.text.en, 'en'), canonicalWord))
        .map((line) => ({
          en: formatQuestDisplayText(line.text.en, 'en'),
          zh: formatQuestDisplayText(line.text.zh, 'zh'),
          target: {
            questId: detail.id,
            version: detail.version,
            questTitle: detail.title.zh || detail.title.en,
            section: 'dialogue' as const,
            itemId: String(line.id),
          },
        })),
    });
  }, [detail, voicedDialogueIndexes, wordStudy]);

  const updateWord = useCallback(async (word: string) => {
    if (!wordStudyEnabled || !favoritesAccess || !detail || wordStudyLoading) return;
    const canonicalWord = canonicalKnowledgeWord(word);
    if (wordStudy[canonicalWord] !== 'queued' && !isStandardVocabularyWord(canonicalWord)) return;
    const target = findQuestWordTarget(detail, word, 'dialogue', voicedDialogueIndexes);
    if (!target) return;
    const targetItems: ReaderItem[] = target.section === 'dialogue' ? detail.dialogue : detail.steps;
    const item = targetItems[target.index];
    if (!item) return;

    setWordStudyLoading(canonicalWord);
    setWordStudyError(null);
    try {
      const response = wordStudy[canonicalWord] === 'queued'
        ? await updateQuestWordStudy({ action: 'remove', word: canonicalWord })
        : await updateQuestWordStudy({
            action: 'add',
            word: canonicalWord,
            questId: detail.id,
            questVersion: detail.version,
            questTitle: detail.title.zh || detail.title.en,
            section: target.section,
            itemId: String(item.id),
            contextEn: formatQuestDisplayText(item.text.en, 'en'),
            contextZh: formatQuestDisplayText(item.text.zh, 'zh'),
          });
      setWordStudy((current) => ({ ...current, [canonicalWord]: response.status }));
      setWordStudyDetail((current) => current?.word === canonicalWord ? { ...current, ...response } : response);
    } catch (caught) {
      setWordStudyError(actionFailure(caught, (localeRef.current === 'en' ? 'Could not save word status.' : '词汇状态保存失败')));
    } finally {
      setWordStudyLoading(null);
    }
  }, [detail, favoritesAccess, voicedDialogueIndexes, wordStudy, wordStudyEnabled, wordStudyLoading]);

  const openQuestTextWordPanel = useCallback((section: 'dialogue' | 'steps', itemId: string, initialWordOffset?: number) => {
    if (!detail) return;
    const index = detail[section].findIndex((line) => String(line.id) === itemId);
    if (index < 0) return;
    sentenceWordPanelOpenRef.current = true;
    const shouldResume = voiceStatus.playing
      || (playingAudioId !== null && (autoPlayIndex === null || !autoPlayPaused))
      || versionPlayback?.status === 'playing'
      || versionAutoplayPendingRef.current
      || pendingRouteAutoplayRef.current !== null;
    resumeQuestAudioAfterWordLookupRef.current = shouldResume;
    if (shouldResume) resetVoicePlayer('pause-for-word-lookup', false, true);
    setSentencePosition({ questId: detail.id, section, index, initialWordOffset,
      presentation: readerSentencePresentation(taskLanguage, voiceLanguage) });
  }, [autoPlayIndex, autoPlayPaused, detail, playingAudioId, resetVoicePlayer, taskLanguage, versionPlayback?.status, voiceLanguage, voiceStatus.playing]);
  const handleDialogueLongPress = useCallback((itemId: string) => {
    openQuestTextWordPanel('dialogue', itemId);
  }, [openQuestTextWordPanel]);
  const handleStudyWordPress = useCallback((section: 'dialogue' | 'steps', itemId: string, offset: number) => {
    openQuestTextWordPanel(section, itemId, offset);
  }, [openQuestTextWordPanel]);

  useEffect(() => {
    if (!detail || korean.pending || !progressReady) return;
    const routeQuestId = Number.parseInt(routeParams.questId ?? '', 10);
    if (routeParams.itemId && routeQuestId === detail.id) return;
    if (selectedSearchMatch) return;
    const identity = `${progressAccount}:${detail.id}`;
    if (restoredProgressRef.current === identity) return;
    restoredProgressRef.current = identity;
    setPendingReaderRestore(null);
    const saved = savedPosition;
    if (saved && !readerUserScrollRef.current && !readerTargetLockRef.current) {
        if (savedDialogueIndex >= 0) setPendingWordTarget((pending) => pending ?? { section: 'dialogue', index: savedDialogueIndex, restore: true });
        else if ((!saved.orderRevision
          ? !detail.dialogueOrderChangedFromPrevious && !hasLegacyQuestDialogueOrder(detail)
          : saved.orderRevision === detail.dialogueOrderRevision)
          && saved.geometry === readerGeometryRef.current) {
          setPendingReaderRestore({ questId: detail.id, offset: Math.max(0, Number(saved.offset) || 0) });
        }
    }
  }, [detail, korean.pending, progressAccount, progressReady, routeParams.itemId, routeParams.questId, savedDialogueIndex, savedPosition, selectedSearchMatch]);

  useEffect(() => { if (!detail) restoredProgressRef.current = ''; }, [detail]);

  useEffect(() => {
    if (!detail || !pendingReaderRestore || pendingReaderRestore.questId !== detail.id) return;
    const request = scrollRequestRef.current;
    const frame = requestAnimationFrame(() => {
      if (request === scrollRequestRef.current && !readerUserScrollRef.current && !readerTargetLockRef.current) readerListRef.current?.scrollToOffset({ offset: pendingReaderRestore.offset, animated: false });
      setPendingReaderRestore(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [detail, pendingReaderRestore]);

  const handleReaderScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!detail) return;
    const offset = Math.max(0, event.nativeEvent.contentOffset.y);
    readerScrollOffsetRef.current = offset;
    if (readerTargetLockRef.current || !readerUserScrollRef.current) return;
    const index = visibleDialogueIndexRef.current;
    const atEnd = event.nativeEvent.contentSize.height > 0 && offset + event.nativeEvent.layoutMeasurement.height >= event.nativeEvent.contentSize.height - 20;
    recordReading({ progress: atEnd ? 1 : index / Math.max(1, detail.dialogue.length), completed: atEnd,
      reader: { offset, geometry: readerGeometryRef.current, itemId: String(detail.dialogue[index]?.id ?? ''), index, orderRevision: detail.dialogueOrderRevision } });
  }, [detail, recordReading]);

  const beginReaderUserScroll = useCallback(() => {
    setReaderFailedTarget(null);
    readerUserScrollRef.current = true;
    readerPlaybackFollowPausedRef.current = true;
    setReaderFollowPaused(true);
    const item = detail?.dialogue[visibleDialogueIndexRef.current];
    beginReading(visibleDialogueIndexRef.current / Math.max(1, detail?.dialogue.length ?? 1));
    if (detail && item) readerAnchorRef.current = { questId: detail.id, itemId: String(item.id) };
    readerTargetLockRef.current = false;
    cancelScrollCorrection();
    setPendingWordTarget(null);
    setPendingReaderRestore(null);
    revealReaderTarget();
  }, [beginReading, cancelScrollCorrection, detail, revealReaderTarget]);

  const finishReaderUserScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // A manual browse remains authoritative after the finger or momentum
    // stops. Re-enabling playback-follow here caused a visible snap back to
    // the audio row, especially after a fast fling or abrupt stop.
    readerScrollOffsetRef.current = Math.max(0, event.nativeEvent.contentOffset.y);
    handleReaderScroll(event);
  }, [handleReaderScroll]);

  const finishReaderMomentum = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Explicit navigation/playback controls reset this guard. Momentum ending
    // by itself must never move the reader again.
    handleReaderScroll(event);
  }, [handleReaderScroll]);

  useEffect(() => {
    if (korean.pending || !pendingWordTarget || pendingWordTarget.section !== section) return;
    cancelScrollCorrection();
    const request = scrollRequestRef.current;
    readerTargetLockRef.current = true;
    const restore = pendingWordTarget.restore === true;
    if (!restore) {
      readerTargetOpacity.stopAnimation();
      readerTargetOpacity.setValue(0);
      setReaderTargetSettling(true);
    }
    const targetIndex = pendingWordTarget.index;
    const frame = requestAnimationFrame(() => {
      if (request !== scrollRequestRef.current) return;
      // This is an explicit navigation request. scrollReaderTarget deliberately
      // clears the manual-scroll guard; skipping it here left the fade overlay
      // spinning forever after a previous gesture or quest switch.
      if (shouldApplyReaderNavigation(true, readerUserScrollRef.current, readerTargetLockRef.current)) {
        scrollReaderTarget(targetIndex, false, !restore);
      }
      setPendingWordTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [cancelScrollCorrection, detail, korean.pending, pendingWordTarget, readerData.length, readerTargetOpacity, scrollReaderTarget, section]);

  const stepTargets = useMemo(() => {
    if (!detail) return [];
    let previous = 0;
    return detail.steps.map((_, index) => {
      previous = Math.max(previous, findStepDialogueIndex(detail, index));
      return previous;
    });
  }, [detail]);
  useEffect(() => {
    viewStateRef.current = { detail, stepTargets, filtered: false };
  }, [detail, stepTargets]);
  const jumpToStep = useCallback((index: number) => {
    if (!detail) return;
    const targetIndex = stepTargets[index];
    if (targetIndex < 0) return;
    setSelectedWord(null);
    setSelectedItemId(null);
    setActiveStepIndex(index);
    setPlaybackStartDialogueIndex(targetIndex);
    setPendingWordTarget({ section: 'dialogue', index: targetIndex });
    if (autoPlayIndex !== null) {
      const targetPlaybackIndex = findPlayableDialoguePosition(playableDialogue, targetIndex);
      if (targetPlaybackIndex >= 0) {
        playAutoDialogueAt(targetPlaybackIndex);
      } else {
        audioRequestIdRef.current += 1;
        resetVoicePlayer('step-without-audio');
        setPlayingAudioId(null);
        setAutoPlayIndex(null);
        setAutoPlayPaused(false);
      }
    }
  }, [autoPlayIndex, detail, playAutoDialogueAt, playableDialogue, resetVoicePlayer, stepTargets]);

  const contentSelector = (
    <View style={styles.filterRow}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Choose a category or quest version' : '选择内容目录与任务版本'} accessibilityState={{ expanded: versionOpen }} onPress={() => setVersionOpen(true)} style={styles.versionSelect} activeOpacity={0.85}>
        <View>
          <Text style={styles.filterLabel}>{english ? 'Browse' : '内容目录'}</Text>
          <Text style={styles.versionSelectText}>
            {english
              ? query.trim() && !detail ? 'All content · Local search' : contentMode === 'settings'
                ? 'Game archive · Latest'
                : query.trim() ? 'Quests · All versions' : version === null ? 'Quests · Loading…' : `Quests · Version ${version}`
              : query.trim() && !detail ? '全部内容 · 本地搜索' : contentMode === 'settings'
              ? '游戏设定 · 最新'
              : query.trim() ? '任务 · 全版本搜索' : version === null ? '任务 · 正在读取最新版本…' : `任务 · 版本 ${version}`}
          </Text>
        </View>
        <DisclosureChevron color={colors.primaryDark} />
      </TouchableOpacity>
      {readerTool ? <TouchableOpacity accessibilityRole="button"
        accessibilityLabel={readerTool.title} onPress={readerTool.open} style={styles.readerToolLink}>
        <Ionicons name="sparkles-outline" size={21} color={colors.primaryDark} accessible={false} />
        <Text style={styles.readerToolLinkText}>{readerTool.title}</Text>
      </TouchableOpacity> : null}
    </View>
  );

  const catalogHeader = <View style={styles.catalogHeader}>
    <View style={styles.resultHeader}>
      <View style={styles.resultHeaderTitle}>
        <Text style={styles.resultTitle}>{english ? 'Quests' : '任务目录'}</Text>
        <ReadingFilterControl label={english ? `${total} results` : `${total} 个结果`} mode={readingFilter.mode} onChange={readingFilter.setMode} style={styles.resultCount} />
      </View>
      {!query.trim() && version ? <TouchableOpacity
          accessibilityLabel={versionPlayback?.version === version && versionPlayback.status === 'playing'
            ? (english ? 'Pause story audio' : '暂停版本主线配音')
            : versionHasSavedProgress ? (english ? 'Resume story audio' : '继续版本主线配音') : (english ? 'Play story audio' : '播放版本主线配音')}
          onPress={toggleVersionPlayback}
          disabled={versionPlayback?.version === version && versionPlayback.status === 'loading'}
          style={[styles.versionPlayButton, versionPlayback?.version === version && styles.versionPlayButtonActive]}
        >{versionPlayback?.version === version && versionPlayback.status === 'loading'
            ? <ActivityIndicator size="small" color={colors.primaryDark} />
            : <PlaybackIcon
                state={versionPlayback?.version === version && versionPlayback.status === 'playing' ? 'pause' : 'play'}
                size={11}
                color={versionPlayback?.version === version ? colors.primaryDark : colors.mutedForeground}
              />}
          <Text style={[styles.versionPlayLabel, versionPlayback?.version === version && styles.versionPlayButtonTextActive]}>{versionPlayback?.version === version && versionPlayback.status === 'playing'
            ? (english ? 'Pause' : '暂停主线')
            : versionHasSavedProgress ? (english ? 'Resume' : '继续主线') : (english ? 'Play story' : '播放主线')}</Text>
      </TouchableOpacity> : null}
    </View>
    {audioError ? <Text style={styles.catalogAudioError}>{audioError}</Text> : null}
  </View>;

  const readerSearchMetadataMatch = selectedSearchMatch?.section === 'metadata'
    && ['chapter', 'series', 'parent', 'scene'].includes(selectedSearchMatch.field)
    ? selectedSearchMatch
    : null;
  useEffect(() => {
    if (!desktop || !readerFocused || !detail || wordsOpen || stepsOpen || speedOpen || sentenceContext) return;
    if (!versionPlayback && !playableDialogue.length) return;
    function onKeyDown(event: KeyboardEvent) {
      if (desktopShortcut(event, ['play']) !== 'play') return;
      event.preventDefault();
      if (versionPlayback) toggleVersionPlayback();
      else toggleAutoPlay();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktop, detail, playableDialogue.length, readerFocused, sentenceContext, speedOpen, stepsOpen, toggleAutoPlay, toggleVersionPlayback, versionPlayback, wordsOpen]);

  let readerView = readerPresented ? <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.detailTopBar}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={goBack} style={styles.backButton}><ReaderControlIcon kind="back" size={24} color={colors.foreground} /></TouchableOpacity>
    </View>
    <View style={[styles.center, { flex: 1 }]}>
      {webQuestRoute && webRouteError ? <>
        <Text accessibilityRole="alert" style={styles.emptyText}>{webRouteError}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => setWebRouteAttempt((attempt) => attempt + 1)} style={styles.readerDockButton}>
          <Text style={styles.readerDockButtonText}>{english ? 'Retry' : '重试'}</Text>
        </TouchableOpacity>
      </> : <><ActivityIndicator color={colors.primary} /><Text style={styles.loadingText}>{english ? 'Opening quest…' : '正在展开任务档案…'}</Text></>}
    </View>
  </View> : null;
  if (detail) {
    readerView = <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.detailTopBar}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={goBack} style={styles.backButton}><ReaderControlIcon kind="back" size={24} color={colors.foreground} /></TouchableOpacity>
        <View style={styles.detailTopText}><Text maxFontSizeMultiplier={1.15} style={styles.detailTopTitle} numberOfLines={1}>{localizedValue(detail.title, locale)}</Text><Text maxFontSizeMultiplier={1.15} style={styles.detailTopMeta} numberOfLines={1}>{detail.version} · {questTypeLabels[detail.type]?.[locale] ?? detail.type}{detail.hasAudio ? ' · ♪' : ''}</Text></View>
        {playableDialogue.length && autoPlayIndex === null && !versionPlayback ? <View style={styles.autoPlayControls}>
          <TouchableOpacity
            accessibilityLabel={english ? 'Play quest audio' : '连续播放任务配音'}
            onPress={toggleAutoPlay}
            style={styles.detailPlayButton}
          ><PlaybackIcon
              state="play"
              size={11}
              color="#fff"
            /><Text style={styles.detailPlayButtonText}>{locale === 'zh' ? '播放' : 'Play'}</Text></TouchableOpacity>
        </View> : null}
      </View>
      <View ref={readerViewportRef} collapsable={false} style={{ flex: 1 }}
        {...(desktop ? { dataSet: { wordPreviewReader: '' } } : {})}>
      <Animated.View style={[styles.readerListSurface, { opacity: readerTargetOpacity }]}>
      {korean.pending ? <View style={[styles.center, { flex: 1 }]}><ActivityIndicator color={colors.primary} /><Text style={styles.loadingText}>{english ? 'Loading Korean text…' : '正在读取本地韩文…'}</Text></View> : <QuestReaderList
        ref={readerListRef}
        key={readerGeometry}
        estimatedOffsetsRef={readerUsesEstimatedOffsetsRef}
        startIndex={Platform.OS === 'web' ? 0 : Math.max(0, (
          pendingWordTarget?.section === 'dialogue' ? pendingWordTarget.index
            : !routeParams.itemId && !selectedSearchMatch && progressReady ? savedDialogueIndex : -1
        ) - 3)}
        estimateLayout={() => {
          const width = tabletLayout || desktop
            ? (desktopReaderWidth ?? Math.min(readerWidth, 1080)) - 2 * (spacing['3xl'] - spacing.md)
            : readerWidth;
          return estimateQuestDialogueLayouts(detail.dialogue, taskLanguage, width, voiceLanguage, readerFontSize * readerFontScale)
            .map((row) => ({ ...row, length: row.length + layoutSpacing.group, offset: row.offset + row.index * layoutSpacing.group }));
        }}
        data={readerData}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={[
          styles.readerContent,
          (tabletLayout || desktop) && styles.tabletReaderContent,
          desktopReaderWidth !== null && { maxWidth: desktopReaderWidth },
        ]}
        showsVerticalScrollIndicator={Platform.OS === 'web'}
        ListHeaderComponent={<View style={styles.detailHero}>
          <View style={styles.metaRow}><Text style={styles.versionBadge}>{detail.version}</Text><Text style={styles.typeBadge}>{questTypeLabels[detail.type]?.[locale] ?? detail.type}</Text><Text style={styles.questId}>#{detail.id}</Text>{detail.hasAudio ? <Text accessibilityLabel={english ? 'Voiced' : '有配音'} style={styles.questAudioGlyph}>♪</Text> : null}</View>
          <HighlightedText text={readerPrimaryValue(detail.title, taskLanguage, voiceLanguage)} word={selectedSearchQuery} style={styles.detailTitle} language={taskLanguage === 'both' || taskLanguage === 'none' ? voiceLanguageOption(voiceLanguage).text : taskLanguage} />
          {korean.error ? <TouchableOpacity accessibilityRole="button" onPress={korean.retry}><Text>{korean.error}</Text></TouchableOpacity> : null}
          <LocalizedBlock value={detail.description} mode={taskLanguage} voiceLanguage={voiceLanguage} searchQuery={selectedSearchQuery} primaryStyle={styles.descriptionText} />
          <ArchiveLinks key={detail.id} owner="quests" id={detail.id} />
          {taskLanguage !== 'none' && readerSearchMetadataMatch ? <SearchMatchSnippet match={readerSearchMetadataMatch} /> : null}
        </View>}
        renderItem={({ item, index }) => <QuestReaderRow
          item={item} index={index} language={taskLanguage} voiceLanguage={voiceLanguage} blindTextRevealed={revealedBlindLineId === String(item.id)} selectedWord={selectedWord} studyWords={activeStudyWordSet}
          selectedSearchQuery={selectedSearchQuery} selectedItemId={selectedItemId}
          playingAudioId={playingAudioId} locale={locale} availableAudioIds={availableAudioIds}
          playableDialogue={playableDialogue} readerFontSize={readerFontSize} handleDialogueLongPress={handleDialogueLongPress} handleStudyWordPress={handleStudyWordPress}
          onToggleBlindText={toggleBlindLineText} playFromDialogue={playFromDialogue} playDialogueAudio={playDialogueAudio}
        />}
        onScroll={(event) => { if (readerLayoutRef.current === readerLayout) handleReaderScroll(event); }}
        onContentSizeChange={(_width, height) => {
          if (readerLayout.contentHeight !== height) {
            readerLayout.contentHeight = height;
            readerLayout.revision += 1;
            readerLayout.changedAt = Date.now();
          }
          if (progressReady && !routeParams.itemId && !selectedSearchMatch && !questProgress && detail.dialogue.length) {
            readerViewportRef.current?.measureInWindow((_x, _y, _w, viewportHeight) => {
              if (readerLayoutRef.current !== readerLayout || height > viewportHeight + 2 || viewportHeight <= 0) return;
              beginReading(0);
              recordReading({ progress: 1, completed: true, reader: { index: 0, itemId: String(detail.dialogue[0].id), orderRevision: detail.dialogueOrderRevision } });
            });
          }
        }}
        onScrollBeginDrag={beginReaderUserScroll}
        onScrollEndDrag={finishReaderUserScroll}
        onMomentumScrollEnd={finishReaderMomentum}
        onViewableItemsChanged={handleReaderViewability}
        onScrollToIndexFailed={({ highestMeasuredFrameIndex }) => {
          if (readerLayoutRef.current === readerLayout) readerIndexFailureRef.current?.(highestMeasuredFrameIndex);
        }}
        scrollEventThrottle={16}
        CellRendererComponent={ReaderCell}
        // Keep the entire Web dialogue in the DOM for native browser Find.
        initialNumToRender={Platform.OS === 'web' ? readerData.length : 8}
        maxToRenderPerBatch={readerTargetSettling ? 24 : 8}
        updateCellsBatchingPeriod={40}
        windowSize={11}
        removeClippedSubviews={false}
        ListFooterComponent={Platform.OS === 'web' && taskLanguage !== 'none' ? <View>
          {detail.steps.length > 0 ? <Text accessibilityRole="header" style={styles.detailTitle}>{locale === 'zh' ? '任务步骤' : 'Quest steps'}</Text> : null}
          {detail.steps.map((step, index) => <View key={step.id} style={styles.webReaderStep}>
            <QuestReaderRow
              item={step} index={index} language={taskLanguage} voiceLanguage={voiceLanguage}
              blindTextRevealed={false} selectedWord={selectedWord} studyWords={activeStudyWordSet}
              selectedSearchQuery={selectedSearchQuery} selectedItemId={selectedItemId}
              playingAudioId={playingAudioId} locale={locale} availableAudioIds={availableAudioIds}
              playableDialogue={playableDialogue} readerFontSize={readerFontSize}
              handleDialogueLongPress={handleDialogueLongPress} handleStudyWordPress={handleStudyWordPress}
              onToggleBlindText={toggleBlindLineText} playFromDialogue={playFromDialogue} playDialogueAudio={playDialogueAudio}
            />
          </View>)}
          <Practice.Entry />
        </View> : taskLanguage !== 'none' ? <Practice.Entry /> : undefined}
        ListEmptyComponent={<Text style={styles.emptyText}>{english ? 'No dialogue matches the filters.' : '没有符合筛选条件的台词'}</Text>}
      />}
      </Animated.View>
      {readerFailedTarget !== null ? <TouchableOpacity onPress={() => scrollReaderTarget(readerFailedTarget, false, true)}><Text style={styles.emptyText}>{english ? 'Could not locate the line. Tap to retry.' : '台词定位未完成，点击重试'}</Text></TouchableOpacity> : null}
      {readerTargetSettling ? <View pointerEvents="none" style={styles.readerSettlingOverlay}>
        <ActivityIndicator color={colors.primary} />
      </View> : null}
      </View>
      {desktop && readerFocused && !sentenceContext && !wordsOpen && !stepsOpen && !speedOpen
        ? <DesktopWordPreview key={detail.id} english={locale !== 'zh'} /> : null}
      {webQuestRoute && webRouteError ? <Text accessibilityRole="alert" style={styles.audioError}>{webRouteError}</Text> : null}
      {audioError ? <Text style={styles.audioError}>{audioError}</Text> : null}
      <View style={[styles.readerBottomSurface, { paddingBottom: insets.bottom }]}>
      {readerFollowPaused && playingAudioId !== null ? <View style={styles.readerFollowBar}>
        <PlaybackFollowButton label={locale === 'zh' ? '回到当前播放' : 'Back to playing line'} onPress={returnToPlayingDialogue} />
      </View> : null}
      <View style={styles.readerDock}>
        <View style={styles.readerLanguage}>{voiceReaderLanguageOptions(voiceLanguage, Boolean(detail.hasAudio), locale).map(({ mode, label }) => <SegmentedButton key={mode} active={taskLanguage === mode} label={label} onPress={() => chooseLanguage(mode)} />)}</View>
        <View style={styles.readerDockActions}>
          {detail.steps.length > 0 ? <TouchableOpacity onPress={() => { setSharedStepIndex(null); setStepsOpen(true); }} style={styles.readerDockButton}><Text style={styles.readerDockButtonText}>{english ? 'Step' : '步骤'} {activeStepIndex + 1}/{detail.steps.length}</Text></TouchableOpacity> : null}
          {wordStudyEnabled && favoritesAccess ? <TouchableOpacity onPress={() => setWordsOpen(true)} style={styles.readerDockButton}><Text style={styles.readerDockButtonText}>{locale === 'zh' ? '词汇' : 'Words'} {visibleWords.length}</Text></TouchableOpacity> : null}
        </View>
      </View>
      {sentenceContext ? <SentenceWordPanel
        sentence={{ ...sentenceContext, playback: sentencePlayback }}
        navigation={sentenceNavigation}
        favorites={Object.fromEntries(Object.entries(wordStudy).map(([word, status]) => [word, status === 'queued']))}
        onFavoriteChange={(word, favorite) => setWordStudy((current) => ({ ...current, [word]: favorite ? 'queued' : null }))}
        onClose={closeSentenceWordLookup}
      /> : null}
      <Modal visible={speedOpen} transparent animationType="fade" onRequestClose={() => setSpeedOpen(false)}>
        <View style={styles.modalBackdrop}>
          <TouchableOpacity style={styles.modalDismiss} onPress={() => setSpeedOpen(false)} />
          <View style={[styles.speedSheet, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View><Text style={styles.sheetTitle}>{locale === 'zh' ? '播放速度' : 'Playback speed'}</Text><Text style={styles.sheetSubtitle}>{locale === 'zh' ? '应用于连续播放和逐句播放' : 'Applies to continuous and single-line playback'}</Text></View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close playback speed' : '关闭播放速度'} onPress={() => setSpeedOpen(false)} style={styles.closeButton}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity>
            </View>
            <View style={styles.speedOptions}>
              {QUEST_AUDIO_RATES.map((rate) => <TouchableOpacity
                key={rate}
                accessibilityLabel={english ? `Set task voice playback speed to ${rate}x` : `任务配音速度 ${rate} 倍`}
                onPress={() => choosePlaybackRate(rate)}
                style={[styles.speedOption, playbackRate === rate && styles.speedOptionActive]}
              ><Text style={[styles.speedOptionText, playbackRate === rate && styles.speedOptionTextActive]}>{rate}×</Text></TouchableOpacity>)}
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={stepsOpen} transparent animationType="slide" onRequestClose={() => setStepsOpen(false)}>
        <View style={styles.modalBackdrop}>
          <TouchableOpacity style={styles.modalDismiss} onPress={() => setStepsOpen(false)} />
          <View style={[styles.stepSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}><View><Text style={styles.sheetTitle}>{english ? 'Quest steps' : '任务步骤'}</Text><Text style={styles.sheetSubtitle}>{english ? `Step ${(sharedStepIndex ?? activeStepIndex) + 1}` : `当前第 ${(sharedStepIndex ?? activeStepIndex) + 1} 步`}</Text></View><TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close quest steps' : '关闭任务步骤'} onPress={() => setStepsOpen(false)} style={styles.closeButton}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity></View>
            <ScrollView ref={stepSheetScrollRef} style={{ flex: 1 }} contentContainerStyle={styles.stepSheetList}>
              {detail.steps.map((item, index) => {
                const selected = (sharedStepIndex ?? activeStepIndex) === index;
                const label = taskLanguage === 'both' && voiceLanguage === 'ja-JP'
                  ? [formatQuestDisplayText(item.text.ja || item.text.en || item.text.zh, item.text.ja ? 'ja' : item.text.en ? 'en' : 'zh'), formatQuestDisplayText(item.text.zh, 'zh')].filter((value, position, values) => value && values.indexOf(value) === position).join('\n')
                  : localizedValue(item.text, taskLanguage, voiceLanguage);
                return <TouchableOpacity
                  key={item.id}
                  onLayout={sharedStepIndex === index ? ({ nativeEvent }) => {
                    stepSheetScrollRef.current?.scrollTo({ y: nativeEvent.layout.y, animated: false });
                  } : undefined}
                  onPress={() => { setStepsOpen(false); jumpToStep(index); }}
                  style={[styles.stepSheetRow, selected && styles.stepSheetRowActive]}
                ><View style={[styles.stepSheetNumber, selected && styles.stepSheetNumberActive]}><Text style={[styles.stepSheetNumberText, selected && styles.stepChipTextActive]}>{index + 1}</Text></View><Text style={[styles.stepSheetText, selected && styles.stepSheetTextActive]}>{label}</Text></TouchableOpacity>;
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={wordStudyEnabled && wordsOpen} transparent animationType="slide" onRequestClose={() => setWordsOpen(false)}>
        <View style={styles.modalBackdrop}>
          <TouchableOpacity style={styles.modalDismiss} onPress={() => setWordsOpen(false)} />
          <View style={[styles.wordSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View><Text style={styles.sheetTitle}>{locale === 'zh' ? '词汇清单' : 'Vocabulary'}</Text><Text style={styles.sheetSubtitle}>{wordLevels.map((level) => WORD_LEVEL_LABELS[level][locale]).join(english ? ', ' : '、')} · {visibleWords.length} {locale === 'zh' ? '词' : 'words'}</Text></View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close quest vocabulary' : '关闭任务词汇'} onPress={() => setWordsOpen(false)} style={styles.closeButton}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity>
            </View>
            {wordStudyError ? <Text style={styles.wordStudyError}>{wordStudyError}</Text> : null}
            <FlatList
              style={styles.wordFlatList}
              data={visibleWords}
              keyExtractor={(item) => item.word}
              contentContainerStyle={styles.wordList}
              renderItem={({ item }) => {
                const definitionInfo = item.definition !== undefined
                  ? { found: true, definition: item.definition }
                  : lookupQuestVocabularyDefinition(item.word);
                const status = wordStudy[item.word];
                const isFavorite = status === 'queued';
                const selected = selectedWord === item.word;
                return <View style={[styles.wordCard, selected && styles.wordRowActive]}>
                  <View style={styles.wordRow}>
                    <TouchableOpacity onPress={() => selectVocabularyWord(item.word)} style={styles.wordSelectArea}>
                      <View style={styles.wordLabelRow}>
                        <View style={styles.wordDot} />
                        <Text style={styles.wordValue}>{item.word}</Text>
                        <Text style={styles.wordCount}>×{item.count}</Text>
                      </View>
                      <View style={styles.wordDefinitionRow}>
                        {item.partOfSpeech ? <Text style={styles.wordPartOfSpeech}>{item.partOfSpeech}</Text> : null}
                        <Text style={[styles.wordDefinition, !definitionInfo.definition && styles.wordDefinitionMuted]} numberOfLines={2}>
                          {!definitionInfo.found
                            ? (locale === 'zh' ? '本地词典缺少词头，请更新内容' : 'Missing from local dictionary. Update content.')
                            : definitionInfo.definition || (locale === 'zh' ? '暂无释义' : 'Definition unavailable')}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    {isStandardVocabularyWord(item.word) ? <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={english ? (isFavorite ? 'Remove word' : 'Save word') : isFavorite ? '取消收藏' : '收藏到词库'}
                      accessibilityState={{ selected: isFavorite, disabled: wordStudyLoading === item.word }}
                      disabled={wordStudyLoading === item.word}
                      onHoverIn={() => setHoveredAddWord(item.word)}
                      onHoverOut={() => setHoveredAddWord(null)}
                      onPress={() => void updateWord(item.word)}
                      style={styles.addWordButton}
                    >
                      <FavoriteIcon selected={isFavorite} loading={wordStudyLoading === item.word} />
                      {hoveredAddWord === item.word ? <View style={styles.addWordTooltip}><Text style={styles.addWordTooltipText}>{english ? (isFavorite ? 'Remove word' : 'Save word') : isFavorite ? '取消收藏' : '收藏到词库'}</Text></View> : null}
                    </Pressable> : null}
                  </View>
                  {selected && wordStudyDetail?.word === item.word && wordStudyDetail.occurrences?.length ? <View style={styles.occurrenceList}>
                    <Text style={styles.occurrenceTitle}>{english ? `${wordStudyDetail.occurrences.length} lines in this quest` : `当前任务中出现 ${wordStudyDetail.occurrences.length} 处台词`}</Text>
                    {wordStudyDetail.occurrences.slice(0, 3).map((occurrence) => <Text key={`${occurrence.target.questId}:${occurrence.target.itemId}`} style={styles.occurrenceText} numberOfLines={2}>v{occurrence.target.version} · {occurrence.target.questTitle} — {occurrence.en}</Text>)}
                  </View> : null}
                </View>;
              }}
              ListEmptyComponent={<Text style={styles.emptyText}>{locale === 'zh' ? '当前级别没有可显示的词汇' : 'No vocabulary matches the current level.'}</Text>}
            />
            {Object.values(wordStudy).includes('queued') ? <TouchableOpacity onPress={() => { setWordsOpen(false); router.navigate('/main'); }} style={styles.studyNowButton}><Text style={styles.studyNowText}>{english ? 'Start studying' : '开始今日学习'}</Text></TouchableOpacity> : null}
          </View>
        </View>
      </Modal>
      {versionPlayback || autoPlayIndex !== null ? <QuestAudioPlayer
        versionPlayback={versionPlayback}
        questTitle={detail.title}
        language={language}
        dialogueIndex={autoPlayIndex ?? 0}
        dialogueCount={playableDialogue.length}
        playbackRate={playbackRate}
        isPlaying={versionPlayback ? versionPlayback.status === 'playing' : !autoPlayPaused}
        loading={versionPlayback?.status === 'loading'}
        previousDisabled={versionPlayback ? versionPlayback.questIndex === 0 : (autoPlayIndex ?? 0) === 0}
        nextDisabled={!versionPlayback && (autoPlayIndex ?? 0) >= playableDialogue.length - 1}
        onPrevious={() => versionPlayback ? moveVersionPlayback(-1) : moveTaskPlayback(-1)}
        onToggle={versionPlayback ? toggleVersionPlayback : toggleAutoPlay}
        onNext={() => versionPlayback ? moveVersionPlayback(1) : moveTaskPlayback(1)}
        onSpeed={() => setSpeedOpen(true)}
        onClose={closeUnifiedPlayer}
      /> : null}
      </View>
    </View>;
    readerView = <Practice.Session key={detail.id} quest={detail} english={locale !== 'zh'}
        account={progressAccount} language={taskLanguage} fontSize={readerFontSize} discussionEnabled={Boolean(readerTool)} onStart={stopQuestAudio}
        heading={<Text accessibilityRole="header" style={styles.detailTitle}>{locale === 'zh' ? '读后练习' : 'Reading practice'}</Text>}>{readerView}</Practice.Session>;
  }

  const settingsView = <GameSettingsPanel
        key={directoryRevision}
        header={<></>}
        hideSearchField
        onCatalogVisibilityChange={setSettingsCatalogVisible}
        category={settingsCategory}
        setCategory={setSettingsCategory}
        query={query}
        setQuery={setQuery}
        language={language}
        onLanguageChange={chooseLanguage}
        renderSearchResults={(header, onOpenSetting, onOpenVoice) => <GameContentSearchResults header={header} query={query.trim()} sessionRef={gameSearchSessionRef} onOpenSetting={onOpenSetting} onOpenVoice={onOpenVoice} onOpenQuest={openCatalogQuest} archiveAccess={Boolean(archiveAccess)} favoritesAccess={favoritesAccess} accessThroughVersion={effectiveQuestAccessVersion} filters={gameSearchFilters} audioOnly={gameSearchAudioOnly} onApplyFilters={(nextFilters, nextAudioOnly) => { setGameSearchFilters(nextFilters); setGameSearchAudioOnly(nextAudioOnly); }} />}
        foreignVoiceLanguage={voiceLanguage}
        languageReady={readerLanguageHydrated}
        backHandlerRef={gameSettingsBackRef}
        onBack={goBack}
        onCharacterBack={handleCharacterBack}
        returnToSource={(routeParams.returnToStudy === '1' || routeParams.returnToHistory === '1') && Boolean(routeParams.characterId)}
        initialCharacterId={routeParams.characterId}
        initialVoiceKind={routeParams.voiceKind === 'battle' ? 'battle' : 'character'}
        initialVoiceIndex={Number.parseInt(routeParams.voiceIndex ?? '', 10)}
        initialVoiceLineId={routeParams.voiceLineId}
        initialWord={routeParams.word}
      />;
  const showSettings = contentMode === 'settings' || Boolean(query.trim());

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    {!readerView ? <View style={{ flex: 1 }} pointerEvents={readerView ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(readerView)} importantForAccessibility={readerView ? 'no-hide-descendants' : 'auto'}>
    <View style={{ flex: 1 }}>
    <View style={styles.commonCatalogControls}>
      {!searchKeyboard.open && contentSelector}
      {!showSettings || settingsCatalogVisible ? <View style={styles.searchFilterRow}>
        <GameContentSearchField key={directoryRevision} query={query} onSubmit={setCatalogQuery}
          onFocus={searchKeyboard.onFocus} onBlur={searchKeyboard.onBlur} />
        {!showSettings ? <TouchableOpacity accessibilityLabel={english ? 'Filter quests' : '筛选任务'} onPress={() => setFilterOpen(true)} activeOpacity={0.85} style={[styles.catalogFilterButton, (taskTypeFilter !== 'all' || seriesFilters.length > 0) && styles.catalogFilterButtonActive]}>
          <FilterGlyph active={taskTypeFilter !== 'all' || seriesFilters.length > 0} />
          {taskTypeFilter !== 'all' || seriesFilters.length > 0 ? <View style={styles.filterBadge}><Text style={styles.filterBadgeText}>{(taskTypeFilter !== 'all' ? 1 : 0) + seriesFilters.length}</Text></View> : null}
        </TouchableOpacity> : null}
      </View> : null}
    </View>
    {openDetailError ? <Text accessibilityRole="alert" style={styles.catalogAudioError}>{openDetailError}</Text> : null}
    {showSettings ? settingsView : <FlatList
      ref={catalogListRef}
      contentOffset={{ x: 0, y: catalogOffsetRef.current }}
      onScroll={(event) => { catalogOffsetRef.current = event.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={100}
      data={quests}
      keyExtractor={(item) => String(item.id)}
      contentContainerStyle={[styles.catalogContent, tabletLayout && styles.tabletCatalogContent]}
      ListHeaderComponent={catalogHeader}
      renderItem={({ item }) => <TouchableOpacity onPress={() => openCatalogQuest(item)} activeOpacity={0.86} style={styles.questCard}>
        <View style={styles.questCardTop}><View style={styles.questBadgeRow}><Text style={styles.questType}>{questTypeLabels[item.type]?.[locale] ?? item.type}</Text><Text style={styles.questDialogueMeta}>· {item.dialogueCount} {english ? 'lines' : '条台词'}</Text>{(item.partCount || 0) > 1 ? <Text style={styles.questPart}>{english ? `Part ${item.partIndex}/${item.partCount}` : `第 ${item.partIndex}/${item.partCount} 部分`}</Text> : null}</View><View style={styles.questCardRight}><ReadingProgressIndicator kind="quest" id={item.id} editable />{item.hasAudio ? <Text accessibilityLabel={english ? 'Voiced' : '有配音'} style={styles.questAudioGlyph}>♪</Text> : null}<Text style={styles.questVersion}>v{item.version}</Text></View></View>
        <Text style={styles.questTitle}>{localizedValue(item.title, locale) || `${english ? 'Quest' : '任务'} #${item.id}`}</Text>
         {questSeriesLabel(item, english ? 'en' : language, voiceLanguage, Boolean(query.trim())) ? <Text style={styles.questSeries} numberOfLines={1}>{questSeriesLabel(item, english ? 'en' : language, voiceLanguage, Boolean(query.trim()))}</Text> : null}
        <Text style={styles.questDescription} numberOfLines={2}>{localizedValue(item.description, locale) || (english ? 'No description available' : '暂无任务说明')}</Text>
        {item.searchMatch ? <SearchMatchSnippet match={item.searchMatch} /> : null}
        {!!item.roleSummary?.length && <QuestRoleSummary roles={item.roleSummary} />}
      </TouchableOpacity>}
      ListEmptyComponent={loading ? <View style={styles.emptyState}><ActivityIndicator color={colors.primary} /><Text style={styles.loadingText}>{english ? 'Loading quests…' : '加载任务目录…'}</Text></View> : <View style={styles.emptyState}><Text style={styles.emptyText}>{error || (english ? 'No matching quests' : '没有找到匹配的任务')}</Text></View>}
      ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.footerLoader} color={colors.primary} /> : null}
      onEndReached={() => { if (!readerView && !loading && !loadingMore && page < totalPages) void loadCatalog(page + 1, true); }}
      onEndReachedThreshold={0.35}
      showsVerticalScrollIndicator={false}
    />}
    </View>
    <Modal visible={versionOpen} transparent animationType="slide" onRequestClose={() => setVersionOpen(false)}>
      <ContentDirectorySheet
        contentMode={contentMode}
        version={version}
        versions={versionDirectory.versions}
        loading={versionDirectory.loading}
        error={versionDirectory.error}
        onRetry={versionDirectory.retry}
        archiveAccess={archiveAccess === true}
        onSelectSettings={() => { stopQuestAudio(); setDetail(null); setContentMode('settings'); setSettingsCategory(null); setCatalogQuery(''); setDirectoryRevision((current) => current + 1); setVersionOpen(false); }}
        onSelectVersion={(nextVersion) => { stopQuestAudio(); setContentMode('quests'); setSettingsCategory(null); setCatalogQuery(''); setSeriesFilters([]); setVersion(nextVersion); setDirectoryRevision((current) => current + 1); setVersionOpen(false); }}
        onDismiss={() => setVersionOpen(false)}
      />
    </Modal>
    {filterOpen ? <Modal visible transparent animationType="slide" onRequestClose={() => setFilterOpen(false)}>
      <QuestFilterSheet
        insetsBottom={insets.bottom}
        filters={catalogFilters}
        taskType={taskTypeFilter}
        seriesKeys={seriesFilters}
        onApply={(nextType, nextSeries) => { setTaskTypeFilter(nextType); setSeriesFilters(nextSeries); setFilterOpen(false); }}
        onDismiss={() => setFilterOpen(false)}
      />
    </Modal> : null}
    <AppBottomNav active="quests" />
    </View> : null}
    {readerView ? <Animated.View style={[
      StyleSheet.absoluteFill,
      {
        opacity: readerTransition,
        transform: [{ translateY: readerTransition.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
      },
    ]}>{readerView}</Animated.View> : null}
  </View>;
}

function QuestAudioPlayer({
  versionPlayback,
  questTitle,
  language,
  dialogueIndex,
  dialogueCount,
  playbackRate,
  isPlaying,
  loading,
  previousDisabled,
  nextDisabled,
  onPrevious,
  onToggle,
  onNext,
  onSpeed,
  onClose,
}: {
  versionPlayback: VersionPlaybackState | null;
  questTitle: QuestLocalizedText;
  language: LanguageMode;
  dialogueIndex: number;
  dialogueCount: number;
  playbackRate: number;
  isPlaying: boolean;
  loading: boolean;
  previousDisabled: boolean;
  nextDisabled: boolean;
  onPrevious: () => void;
  onToggle: () => void;
  onNext: () => void;
  onSpeed: () => void;
  onClose: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const { locale } = useAppPreferences();
  const english = locale === 'en';
  const queuedQuest = versionPlayback?.quests[versionPlayback.questIndex];
  const title = queuedQuest?.title ?? questTitle;
  const progress = versionPlayback
    ? getVersionPlaybackProgress(versionPlayback.questIndex, versionPlayback.quests.length, dialogueIndex, dialogueCount)
    : dialogueCount > 0 ? Math.min(1, (dialogueIndex + 1) / dialogueCount) : 0;
  const lineNumber = dialogueCount ? Math.min(dialogueIndex + 1, dialogueCount) : 0;
  const playbackMeta = versionPlayback
    ? (english
      ? `Version ${versionPlayback.version} · Quest ${versionPlayback.questIndex + 1}/${versionPlayback.quests.length} · ${lineNumber}/${dialogueCount}`
      : `版本 ${versionPlayback.version} · 任务 ${versionPlayback.questIndex + 1}/${versionPlayback.quests.length} · 配音 ${lineNumber}/${dialogueCount}`)
    : (english ? `Current quest · Line ${lineNumber}/${dialogueCount}` : `当前任务 · 配音 ${lineNumber}/${dialogueCount}`);
  return <View style={styles.versionPlayer}>
    <View style={styles.versionPlayerProgressTrack}><View style={[styles.versionPlayerProgress, { width: `${progress * 100}%` }]} /></View>
    <View style={styles.versionPlayerBody}>
      <View style={styles.versionPlayerText}>
        <Text maxFontSizeMultiplier={1.15} style={styles.versionPlayerTitle} numberOfLines={1}>{localizedValue(title, language)}</Text>
        <Text maxFontSizeMultiplier={1.15} numberOfLines={1} style={styles.versionPlayerMeta}>{playbackMeta}</Text>
      </View>
      <View style={styles.versionPlayerControls}>
        <TouchableOpacity accessibilityLabel={english ? 'Previous' : '上一个播放项'} disabled={previousDisabled} onPress={onPrevious} style={[styles.versionPlayerSkip, previousDisabled && styles.versionPlayerDisabled]}><PlaybackIcon state="previous" size={10} color={colors.foreground} /></TouchableOpacity>
        <TouchableOpacity accessibilityLabel={english ? 'Playback speed' : '播放速度'} onPress={onSpeed} style={styles.versionPlayerRate}><Text style={styles.versionPlayerRateText}>{playbackRate}×</Text></TouchableOpacity>
        <TouchableOpacity accessibilityLabel={english ? (isPlaying ? 'Pause' : 'Resume') : isPlaying ? '暂停' : '继续'} disabled={loading} onPress={onToggle} style={styles.versionPlayerToggle}>{loading ? <ActivityIndicator size="small" color="#fff" /> : <PlaybackIcon state={isPlaying ? 'pause' : 'play'} size={13} color="#fff" />}</TouchableOpacity>
        <TouchableOpacity accessibilityLabel={english ? 'Next' : '下一个播放项'} disabled={nextDisabled} onPress={onNext} style={[styles.versionPlayerSkip, nextDisabled && styles.versionPlayerDisabled]}><PlaybackIcon state="next" size={10} color={colors.foreground} /></TouchableOpacity>
        <TouchableOpacity accessibilityLabel={english ? 'Close player' : '关闭播放器'} onPress={onClose} style={styles.versionPlayerClose}><PlaybackIcon state="close" size={12} color={colors.mutedForeground} /></TouchableOpacity>
      </View>
    </View>
  </View>;
}

function QuestFilterSheet({
  insetsBottom,
  filters,
  taskType,
  seriesKeys,
  onApply,
  onDismiss,
}: {
  insetsBottom: number;
  filters: NonNullable<QuestCatalogResponse['filters']>;
  taskType: QuestTaskType | 'all';
  seriesKeys: string[];
  onApply: (taskType: QuestTaskType | 'all', seriesKeys: string[]) => void;
  onDismiss: () => void;
}) {
  const styles = useThemeStyles(createStyles);

  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';
  const [draftType, setDraftType] = useState<QuestTaskType | 'all'>(taskType);
  const [draftSeries, setDraftSeries] = useState<string[]>(seriesKeys);
  const visibleSeries = filters.series.filter((item) => draftType === 'all' || item.type === draftType);
  const typeOptions: Array<QuestTaskType | 'all'> = ['all', ...filters.types.map((item) => item.type)];

  const chooseType = (nextType: QuestTaskType | 'all') => {
    setDraftType(nextType);
    if (nextType !== 'all') {
      const allowed = new Set(filters.series.filter((item) => item.type === nextType).map((item) => item.key));
      setDraftSeries((current) => current.filter((key) => allowed.has(key)));
    }
  };

  const toggleSeries = (key: string) => {
    setDraftSeries((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  };

  return <View style={styles.modalBackdrop}>
    <TouchableOpacity style={styles.modalDismiss} onPress={onDismiss} />
    <View style={[styles.filterSheet, { paddingBottom: Math.max(insetsBottom, spacing.lg) }]}>
      <View style={styles.sheetHandle} />
      <View style={styles.sheetHeader}>
        <View><Text style={styles.sheetTitle}>{english ? 'Filter quests' : '筛选任务'}</Text><Text style={styles.sheetSubtitle}>{english ? 'For this version only' : '仅影响当前版本'}</Text></View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close filters' : '关闭筛选任务'} onPress={onDismiss} style={styles.closeButton}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity>
      </View>
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={styles.filterSectionTitle}>{english ? 'Quest type' : '任务类型'}</Text>
        <View style={styles.filterChipRow}>{typeOptions.map((type) => {
          const count = type === 'all' ? filters.types.reduce((sum, item) => sum + item.count, 0) : filters.types.find((item) => item.type === type)?.count ?? 0;
          const active = draftType === type;
          return <TouchableOpacity key={type} onPress={() => chooseType(type)} style={[styles.filterChip, active && styles.filterChipActive]}><Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>{questTypeLabels[type][locale]} · {count}</Text></TouchableOpacity>;
        })}</View>
        {visibleSeries.length ? <>
        <Text style={styles.filterSectionTitle}>{english ? 'Series' : '所属系列'}</Text>
        {visibleSeries.map((item) => {
          const active = draftSeries.includes(item.key);
          const label = [localizedValue(item.chapterNumber, locale), localizedValue(item.title, locale)].filter(Boolean).join(' · ') || item.key;
          return <TouchableOpacity key={item.key} onPress={() => toggleSeries(item.key)} style={[styles.seriesFilterRow, active && styles.seriesFilterRowActive]}>
            <View style={styles.seriesFilterText}><Text style={[styles.seriesFilterTitle, active && styles.seriesFilterTitleActive]} numberOfLines={2}>{label}</Text><Text style={styles.seriesFilterMeta}>{questTypeLabels[item.type][locale]} · {item.count}</Text></View>
            <Text style={[styles.seriesFilterCheck, active && styles.seriesFilterCheckActive]}>{active ? '✓' : ''}</Text>
          </TouchableOpacity>;
        })}
        </> : draftType === 'WQ' ? <Text style={styles.noSeriesText}>{english ? 'World quests have no series. All world quests will be shown.' : '世界任务暂无系列分类，应用筛选后将显示全部世界任务'}</Text> : null}
      </ScrollView>
      <View style={styles.filterActions}>
        <TouchableOpacity onPress={() => { setDraftType('all'); setDraftSeries([]); }} style={styles.filterClearButton}><Text style={styles.filterClearText}>{english ? 'Clear' : '清除'}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => onApply(draftType, draftSeries)} style={styles.filterApplyButton}><Text style={styles.filterApplyText}>{english ? 'Apply' : '应用筛选'}</Text></TouchableOpacity>
      </View>
    </View>
  </View>;
}

function ContentDirectorySheet({
  contentMode,
  version,
  versions,
  loading,
  error,
  onRetry,
  archiveAccess,
  onSelectSettings,
  onSelectVersion,
  onDismiss,
}: {
  contentMode: ContentMode;
  version: string | null;
  versions: Array<{ version: string; questCount: number }>;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  archiveAccess: boolean;
  onSelectSettings: () => void;
  onSelectVersion: (version: string) => void;
  onDismiss: () => void;
}) {
  const styles = useThemeStyles(createStyles);

  const english = useAppPreferences().locale === 'en';
  const availableVersions = archiveAccess ? versions : versions.slice(0, 1);
  return <SelectionSheet title={english ? 'Browse' : '内容目录'} onClose={onDismiss}>
    <SelectionOption title={english ? 'Game archive' : '游戏设定'} detail={english ? 'Characters, scene text, books and documents' : '角色、场景文本、图书与文书等'} selected={contentMode === 'settings'} onPress={onSelectSettings} />
    <Text style={styles.versionSectionLabel}>{english ? 'Quest versions' : '任务版本'}</Text>
    {loading ? <View style={styles.versionStatus}><ActivityIndicator /><Text style={styles.versionStatusText}>{english ? 'Loading versions…' : '正在读取本地任务版本…'}</Text></View>
      : error ? <View style={styles.versionStatus}><Text style={styles.versionStatusText}>{error}</Text><TouchableOpacity accessibilityRole="button" onPress={onRetry} style={styles.versionRetry}><Text style={styles.versionRetryText}>{english ? 'Retry' : '重试'}</Text></TouchableOpacity></View>
      : <View style={styles.versionGrid}>
      {availableVersions.map((item, index) => <SelectionOption
        key={item.version}
        title={english ? `Version ${item.version}` : `版本 ${item.version}`}
        detail={english ? `${index === 0 ? 'Latest · ' : ''}${item.questCount} quests` : `${index === 0 ? '最新 · ' : ''}${item.questCount} 个任务`}
        selected={contentMode === 'quests' && version === item.version}
        onPress={() => onSelectVersion(item.version)}
        tile
        style={styles.versionTile}
      />)}
    </View>}
  </SelectionSheet>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  commonCatalogControls: { paddingHorizontal: spacing.md + spacing.xs, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  catalogContent: { padding: spacing.md, paddingBottom: spacing.xl, gap: layoutSpacing.card },
  tabletCatalogContent: { width: '100%', maxWidth: 1120, alignSelf: 'center', paddingHorizontal: spacing['3xl'], paddingTop: spacing.xl },
  catalogHeader: { gap: layoutSpacing.card },
  hero: { paddingHorizontal: spacing.xs, paddingTop: spacing.sm },
  searchFilterRow: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchBox: { flex: 1, height: 50, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchGlyph: { marginRight: spacing.sm, color: colors.mutedForeground, fontSize: 25 },
  searchInput: { flex: 1, height: '100%', color: colors.foreground, fontSize: typography.sizes.sm },
  searchClearButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  searchClearText: { marginTop: -1, color: colors.mutedForeground, fontSize: typography.sizes.lg },
  catalogFilterButton: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  catalogFilterButtonActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterGlyph: { width: 22, alignItems: 'center', gap: 4 },
  filterGlyphBar: { height: 2, borderRadius: borderRadius.full, backgroundColor: colors.mutedForeground },
  filterGlyphBarActive: { backgroundColor: colors.primaryDark },
  filterGlyphBarWide: { width: 20 },
  filterGlyphBarMiddle: { width: 14 },
  filterGlyphBarNarrow: { width: 7 },
  filterBadge: { position: 'absolute', right: -4, top: -5, minWidth: 18, height: 18, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primary },
  filterBadgeText: { color: '#fff', fontSize: 9, fontWeight: typography.weights.bold },
  filterRow: { paddingTop: spacing.md, flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm },
  readerToolLink: { width: 58, minHeight: 58, alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  readerToolLinkText: { color: colors.primaryDark, fontSize: 10, lineHeight: 12, fontWeight: typography.weights.bold },
  versionSelect: { flex: 1, minWidth: 0, minHeight: 58, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  filterLabel: { color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.medium },
  versionSelectText: { marginTop: 2, color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  selectChevron: { color: colors.mutedForeground, fontSize: typography.sizes.xl },
  resultHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xs },
  resultTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  resultHeaderTitle: { minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  resultCount: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  versionPlayButton: { minWidth: 104, height: 36, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: borderRadius.full, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  versionPlayButtonActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  versionPlayButtonText: { color: colors.mutedForeground, fontSize: 11, fontWeight: typography.weights.bold },
  versionPlayButtonTextActive: { color: colors.primaryDark },
  versionPlayLabel: { color: colors.mutedForeground, fontSize: 11, fontWeight: typography.weights.bold },
  catalogAudioError: { marginHorizontal: spacing.xs, padding: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft, color: colors.foreground, fontSize: typography.sizes.xs },
  questCard: { padding: spacing.lg, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  questCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  questBadgeRow: { flex: 1, flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  questType: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.sm, backgroundColor: colors.warningLight, color: colors.warning, fontSize: 10, fontWeight: typography.weights.bold },
  questDialogueMeta: { color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.semibold },
  questPart: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.sm, overflow: 'hidden', backgroundColor: colors.primarySoft, color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  questVersion: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  questCardRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  questAudioGlyph: { color: colors.primaryDark, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  questTitle: { marginTop: spacing.md, color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  questEnglish: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  questSeries: { marginTop: spacing.xs, color: colors.primaryDark, fontSize: 11, fontWeight: typography.weights.medium },
  questDescription: { marginTop: spacing.md, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  searchMatchBox: { marginTop: spacing.md, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.warningLight, borderWidth: 1, borderColor: colors.warning, gap: 3 },
  searchMatchLabel: { marginBottom: 2, color: colors.warning, fontSize: 10, fontWeight: typography.weights.bold },
  searchMatchEnglish: { color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 20 },
  searchMatchChinese: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  questRolesRow: { height: 22, marginTop: spacing.sm, flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden' },
  questRolesLabel: { flexShrink: 0, color: colors.primaryDark, fontSize: typography.sizes.xs, lineHeight: 20 },
  castLabel: { marginRight: spacing.sm, fontWeight: typography.weights.semibold },
  questRolesFlow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xs, overflow: 'hidden' },
  questRoleName: { flexShrink: 0, color: colors.primaryDark, fontSize: typography.sizes.xs, lineHeight: 20 },
  questFooter: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', justifyContent: 'space-between' },
  questMeta: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  questArrow: { color: colors.primary, fontSize: typography.sizes.xl },
  emptyState: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  emptyText: { padding: spacing.xl, color: colors.mutedForeground, textAlign: 'center' },
  loadingText: { color: colors.mutedForeground, fontSize: typography.sizes.sm },
  footerLoader: { padding: spacing.xl },
  filterSheet: { height: '78%', backgroundColor: colors.surface, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, padding: spacing.lg, ...shadows.lg },
  filterSectionTitle: { marginTop: spacing.md, marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.bold, letterSpacing: 1 },
  filterChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filterChip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  filterChipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterChipText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  filterChipTextActive: { color: colors.primaryDark },
  seriesFilterRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginBottom: spacing.xs, borderRadius: borderRadius.md, backgroundColor: colors.muted, borderWidth: 1, borderColor: 'transparent' },
  seriesFilterRowActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  seriesFilterText: { flex: 1, paddingRight: spacing.md },
  seriesFilterTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  seriesFilterTitleActive: { color: colors.primaryDark },
  seriesFilterMeta: { marginTop: 3, color: colors.mutedForeground, fontSize: 10 },
  seriesFilterCheck: { width: 24, height: 24, textAlign: 'center', lineHeight: 22, borderRadius: borderRadius.full, borderWidth: 1, borderColor: colors.border, color: 'transparent', fontSize: 12, fontWeight: typography.weights.bold },
  seriesFilterCheckActive: { color: '#fff', backgroundColor: colors.primary, borderColor: colors.primary },
  noSeriesText: { paddingVertical: spacing.xl, color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center' },
  filterActions: { flexDirection: 'row', gap: spacing.sm, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  filterClearButton: { minWidth: 88, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.muted },
  filterClearText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  filterApplyButton: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  filterApplyText: { color: '#fff', fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  versionStatus: { paddingVertical: spacing.lg, alignItems: 'center', gap: spacing.md },
  versionStatusText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center', lineHeight: 22 },
  versionRetry: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: borderRadius.lg, backgroundColor: colors.primarySoft },
  versionRetryText: { color: colors.primaryDark, fontWeight: typography.weights.semibold },
  versionGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  versionTile: { width: '48.5%' },
  versionSectionLabel: { paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.bold, letterSpacing: 1 },
  detailTopBar: { minHeight: 62, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  detailTopText: { flex: 1, minWidth: 0, paddingHorizontal: spacing.md },
  detailTopTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  detailTopMeta: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  readerBottomSurface: { flexShrink: 0, backgroundColor: colors.surface },
  versionPlayer: { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  versionPlayerProgressTrack: { height: 3, backgroundColor: colors.muted },
  versionPlayerProgress: { height: 3, backgroundColor: colors.primary },
  versionPlayerBody: { height: 64, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  versionPlayerText: { flex: 1, minWidth: 0 },
  versionPlayerTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  versionPlayerMeta: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  versionPlayerControls: { minWidth: 180, flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs },
  versionPlayerSkip: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  versionPlayerDisabled: { opacity: 0.32 },
  versionPlayerToggle: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primary },
  versionPlayerClose: { width: 26, height: 34, alignItems: 'center', justifyContent: 'center' },
  versionPlayerRate: { minWidth: 36, height: 34, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  versionPlayerRateText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  autoPlayControls: { flexShrink: 0, marginRight: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  detailPlayButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.primary },
  detailPlayButtonText: { color: '#fff', fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  readerContent: { padding: spacing.md, paddingBottom: spacing.xl },
  tabletReaderContent: { width: '100%', maxWidth: 1080, alignSelf: 'center', paddingHorizontal: spacing['3xl'], paddingTop: spacing.xl },
  detailHero: { marginBottom: layoutSpacing.group, padding: spacing.xl, borderRadius: surfaceRadius.emphasis, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  versionBadge: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.full, overflow: 'hidden', backgroundColor: colors.primary, color: '#fff', fontSize: 10, fontWeight: typography.weights.bold },
  typeBadge: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.full, overflow: 'hidden', backgroundColor: colors.muted, color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.bold },
  questId: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  detailTitle: { marginTop: spacing.lg, color: colors.foreground, fontSize: 28, lineHeight: 35, fontWeight: typography.weights.bold },
  descriptionText: { marginTop: spacing.md, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 23 },
  bilingualBlock: { gap: spacing.xs },
  translationText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  stepNavigatorWrap: { marginTop: spacing.md },
  stepNavigatorLabel: { marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.bold, letterSpacing: 1 },
  stepNavigator: { gap: spacing.sm, paddingRight: spacing.md },
  stepChip: { maxWidth: 210, minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  stepChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  stepChipIndex: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  stepChipText: { flexShrink: 1, color: colors.mutedForeground, fontSize: 11 },
  stepChipTextActive: { color: '#fff' },
  readerSearch: { height: 44, marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  readerSearchGlyph: { marginRight: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.lg },
  readerSearchInput: { flex: 1, height: '100%', color: colors.foreground, fontSize: typography.sizes.sm },
  segmentNavigator: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  segmentNavButton: { minWidth: 76, alignItems: 'center', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  segmentNavDisabled: { opacity: 0.35 },
  segmentNavText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  segmentNavCenter: { flex: 1, alignItems: 'center' },
  segmentNavTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  segmentNavMeta: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  searchResultHint: { marginTop: spacing.md, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  segmentGroup: { flexDirection: 'row', alignSelf: 'flex-start', padding: 3, borderRadius: borderRadius.md, backgroundColor: colors.muted },
  segmentButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.sm },
  segmentButtonActive: { backgroundColor: colors.surface, ...shadows.sm },
  segmentText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  segmentTextActive: { color: colors.foreground },
  dialogueRow: { padding: spacing.md, borderRadius: surfaceRadius.card },
  dialogueHighlighted: { backgroundColor: colors.warningLight },
  dialoguePlaying: { backgroundColor: colors.primarySoft },
  copyActions: { width: 42, alignItems: 'center', gap: spacing.xs },
  copyButton: { minWidth: 32, height: 28, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  copyButtonText: { color: colors.mutedForeground, fontSize: 9, fontWeight: typography.weights.bold },
  dialogueBody: { flex: 1, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  roleRow: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xs },
  roleText: { flex: 1, color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  roleActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  blindRevealButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.muted },
  blindRevealText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  playFromHereButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primary },
  playFromHereText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  audioError: { marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft, color: colors.foreground, fontSize: typography.sizes.xs },
  dialogueText: { color: colors.foreground, fontSize: 15, lineHeight: 24 },
  readerListSurface: { flex: 1 },
  readerSettlingOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  lineActions: { marginTop: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  lineAction: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.full, backgroundColor: colors.muted },
  lineActionText: { color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.semibold },
  lineActionTextActive: { color: colors.warning },
  lineStudyMessage: { color: colors.primaryDark, fontSize: 10 },
  highlight: { backgroundColor: colors.warningLight, color: colors.foreground },
  selectableWord: { textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: colors.primary },
  selectedSelectableWord: { backgroundColor: colors.primarySoft, color: colors.primaryDark, fontWeight: typography.weights.bold },
  webReaderStep: { marginTop: spacing.sm },
  readerDock: { minHeight: 58, flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  readerFollowBar: { alignItems: 'flex-end', paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  readerLanguage: { flexDirection: 'row', padding: 3, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  readerDockActions: { minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs },
  readerDockButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  readerDockButtonText: { color: colors.foreground, fontSize: 10, fontWeight: typography.weights.bold },
  wordSelectionBar: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  selectionCancel: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  selectionCancelText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  selectionHint: { flex: 1, color: colors.foreground, fontSize: typography.sizes.xs },
  selectionError: { color: colors.error },
  selectionAdd: { minWidth: 104, alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.lg, backgroundColor: colors.primary },
  selectionAddDisabled: { opacity: 0.42 },
  selectionAddText: { color: '#fff', fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0f172a66' },
  modalDismiss: { flex: 1 },
  speedSheet: { paddingHorizontal: spacing.lg, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface },
  speedOptions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.md },
  speedOption: { flexGrow: 0, flexBasis: '21%', minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  speedOptionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  speedOptionText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  speedOptionTextActive: { color: '#fff' },
  wordSheet: { height: '72%', paddingHorizontal: spacing.lg, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface },
  stepSheet: { height: '62%', paddingHorizontal: spacing.lg, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface },
  stepSheetList: { paddingBottom: spacing.lg, gap: spacing.sm },
  stepSheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  stepSheetRowActive: { backgroundColor: colors.ink },
  stepSheetNumber: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.surface },
  stepSheetNumberActive: { backgroundColor: colors.primary },
  stepSheetNumberText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  stepSheetText: { flex: 1, color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 20 },
  stepSheetTextActive: { color: '#fff', fontWeight: typography.weights.semibold },
  sheetHandle: { alignSelf: 'center', width: 42, height: 4, marginVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.border },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md },
  sheetTitle: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  sheetSubtitle: { marginTop: 2, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  closeButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  wordList: { paddingBottom: spacing.xl },
  wordFlatList: { flex: 1 },
  wordCard: { borderBottomWidth: 1, borderBottomColor: colors.border },
  wordRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.sm },
  wordSelectArea: { flex: 1, gap: spacing.xs },
  wordLabelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  wordRowActive: { backgroundColor: colors.warningLight },
  wordDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
  wordValue: { flex: 1, color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  wordCount: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  wordDefinitionRow: { marginLeft: 9 + spacing.md, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  wordPartOfSpeech: { marginTop: 1, paddingHorizontal: spacing.xs, paddingVertical: 2, overflow: 'hidden', borderRadius: borderRadius.sm, backgroundColor: colors.primarySoft, color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  wordDefinition: { flex: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  wordDefinitionMuted: { color: colors.border },
  addWordButton: { position: 'relative', width: 32, height: 32, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  addWordTooltip: { position: 'absolute', right: 0, bottom: 38, width: 132, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.sm, backgroundColor: colors.ink, ...shadows.md },
  addWordTooltipText: { color: '#fff', textAlign: 'center', fontSize: 10 },
  wordStatus: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: borderRadius.full, overflow: 'hidden', backgroundColor: colors.primarySoft, color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  wordActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.md },
  wordAction: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  wordActionPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
  wordActionText: { color: colors.foreground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  wordActionPrimaryText: { color: colors.primaryForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  wordStudyError: { marginBottom: spacing.sm, padding: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft, color: colors.foreground, fontSize: typography.sizes.xs },
  occurrenceList: { marginHorizontal: spacing.sm, marginBottom: spacing.md, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.muted, gap: spacing.sm },
  occurrenceTitle: { color: colors.foreground, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  occurrenceText: { color: colors.mutedForeground, fontSize: 11, lineHeight: 17 },
  studyNowButton: { marginVertical: spacing.sm, alignItems: 'center', paddingVertical: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.ink },
  studyNowText: { color: '#fff', fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
});
