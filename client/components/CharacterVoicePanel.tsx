import { actionFailure } from '../lib/action-message';
import { useAppPreferences } from '../lib/app-preferences';
import { ReaderControlIcon } from './ReaderControlIcon';
import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { ActivityIndicator, FlatList, Modal, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions, type FlatListProps, type LayoutChangeEvent, type ListRenderItemInfo, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { getBattleVoiceAudioUrl, getCharacterVoiceAudioUrl } from '../lib/api';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { startAutoplaySleepTimer } from '../lib/autoplay-sleep-timer';
import { readLocalCharacterVoice } from '../lib/character-voice-store';
import { readLocalBattleVoice } from '../lib/battle-voice-store';
import { stripLocalizedQuestRuby } from '../lib/quest-text-format';
import { normalizeSentenceWord } from '../lib/sentence-tools';
import { voiceLanguageOption, type VoiceLanguagePreference } from '../lib/voice-preferences';
import { publicClientConfig } from '../lib/public-client-config';
import { addKoreanVoiceText, useBundledVoiceAudioIds, useKoreanReaderLocales } from '../lib/reader-locales';
import { readerAudioLanguage, voiceReaderLanguageOptions, voiceReaderDisplayLanguage, type ReaderLanguageMode } from '../lib/reader-language';
import { getReadingProgressSnapshot } from '../lib/reading-progress';
import { recordPlaybackHistory } from '../lib/playback-history';
import type { CharacterVoice } from '../types/genshin';
import { SentenceWordPanel, type SentenceContext } from './SentenceWordPanel';
import { readerSentencePresentation, sentenceVoiceLanguage } from '../lib/sentence-presentation';
import { PlaybackIcon } from './PlaybackIcon';
import { PlaybackFollowButton } from './PlaybackFollowButton';
import { playbackFollowOffset, PLAYBACK_FOLLOW_POSITION, PLAYBACK_FOLLOW_TOLERANCE } from '../lib/playback-follow';
import { borderRadius, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

type LanguageMode = ReaderLanguageMode;
type PendingLanguageRestore = { lineId: string; language: LanguageMode; request: number };
type CharacterVoiceLayout = {
  key: string;
  cells: Map<number, View>;
  measured: Set<number>;
  revision: number;
  changedAt: number;
  contentHeight: number;
  viewportHeight: number;
  scrollOffset: number;
};
function createCharacterVoiceLayout(key: string, viewportHeight = 0): CharacterVoiceLayout {
  return {
    key,
    cells: new Map(),
    measured: new Set(),
    revision: 0,
    changedAt: 0,
    contentHeight: 0,
    viewportHeight,
    scrollOffset: 0,
  };
}
const PLAYBACK_RATE_KEY = 'genshinCharacterVoicePlaybackRate:v1';
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

type CharacterVoiceLine = CharacterVoice['lines'][number];

function text(line: CharacterVoiceLine, mode: LanguageMode, voiceLanguage: VoiceLanguagePreference) {
  if (mode === 'none') return '';
  const primary = mode === 'both' ? voiceLanguageOption(voiceLanguage).text : mode;
  const value = primary === 'ko' ? line.ko || '韩文文本缺失'
    : primary === 'ja' ? line.ja || '日文文本缺失' : line[primary] || (primary === 'en' ? '英文文本缺失' : '中文文本缺失');
  return mode === 'both' ? [value, line.zh].filter(Boolean).join('\n') : value;
}

const hasVoiceAudio = (line: CharacterVoiceLine | undefined) => Boolean(line?.audioAvailable ?? line?.audio);

const getVoiceLineKey = (line: CharacterVoiceLine) => line.id;

function localizedCharacterName(character: CharacterVoice, language: LanguageMode, voiceLanguage: VoiceLanguagePreference) {
  const foreign = voiceLanguageOption(voiceLanguage).text;
  const primary = language === 'both' || language === 'none' ? foreign : language;
  const name = character.name[primary] || character.name.zh || character.name.en;
  return language === 'both' && character.name.zh && name !== character.name.zh ? `${name} · ${character.name.zh}` : name;
}

function localizedSectionName(line: CharacterVoiceLine, language: LanguageMode, voiceLanguage: VoiceLanguagePreference) {
  if (language === 'none') return '语音';
  const primary = language === 'both' ? voiceLanguageOption(voiceLanguage).text : language;
  const name = { en: line.sectionEn, zh: line.sectionZh, ja: line.sectionJa, ko: line.sectionKo }[primary];
  return language === 'both' && name && line.sectionZh !== name ? `${name} · ${line.sectionZh}` : name || line.sectionZh || line.sectionEn;
}

const CharacterVoiceRow = memo(function CharacterVoiceRow({
  item,
  index,
  layoutRef,
  layoutKey,
  language,
  foreignVoiceLanguage,
  blindTextRevealed,
  isTarget,
  isActive,
  isPlaying,
  initialWord,
  styles,
  onPlay,
  onOpenSentence,
  onToggleBlindText,
}: {
  item: CharacterVoiceLine;
  index: number;
  layoutRef: MutableRefObject<CharacterVoiceLayout | null>;
  layoutKey: string;
  language: LanguageMode;
  foreignVoiceLanguage: VoiceLanguagePreference;
  blindTextRevealed: boolean;
  isTarget: boolean;
  isActive: boolean;
  isPlaying: boolean;
  initialWord?: string;
  styles: ReturnType<typeof createStyles>;
  onPlay: (index: number) => void;
  onOpenSentence: (line: CharacterVoiceLine) => void;
  onToggleBlindText: (lineId: string) => void;
}) {
  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';
  const cellRef = useRef<View | null>(null);
  const setCell = useCallback((node: View | null) => {
    cellRef.current = node;
    if (layoutRef.current?.key !== layoutKey) return;
    if (node) layoutRef.current.cells.set(index, node);
    else { layoutRef.current.cells.delete(index); layoutRef.current.measured.delete(index); }
  }, [index, layoutKey, layoutRef]);
  const markMeasured = useCallback(() => {
    if (layoutRef.current?.key !== layoutKey) return;
    if (cellRef.current) layoutRef.current.cells.set(index, cellRef.current);
    layoutRef.current.measured.add(index);
    layoutRef.current.revision += 1;
    layoutRef.current.changedAt = Date.now();
  }, [index, layoutKey, layoutRef]);
  useEffect(() => {
    let mounted = true;
    const node = cellRef.current;
    const layout = layoutRef.current;
    if (!node || layout?.key !== layoutKey) return;
    node.measureInWindow((_x, _y, width, height) => {
      if (!mounted || width <= 0 || height <= 0 || layoutRef.current !== layout) return;
      layout.cells.set(index, node);
      layout.measured.add(index);
      layout.revision += 1;
      layout.changedAt = Date.now();
    });
    return () => {
      mounted = false;
      layout.cells.delete(index);
      layout.measured.delete(index);
    };
  }, [index, layoutKey, layoutRef]);

  return <View
    ref={setCell}
    collapsable={false}
    onLayout={markMeasured}
    style={[styles.card, isTarget && styles.cardTarget, isActive && styles.cardActive]}
  >
    <View style={styles.cardTop}>
      {language === 'none'
        ? <View style={styles.lineHeading}>
          <Text style={styles.key}>{english ? `Line ${index + 1}` : `第 ${index + 1} 句`}</Text>
          {hasVoiceAudio(item) ? <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={english ? (blindTextRevealed ? 'Hide text' : 'Show text') : blindTextRevealed ? '隐藏本句语音文本' : `显示${voiceLanguageOption(foreignVoiceLanguage).chineseLabel}语音文本`}
            accessibilityState={{ expanded: blindTextRevealed }}
            onPress={() => onToggleBlindText(item.id)}
            style={styles.blindRevealButton}
          ><Text style={styles.blindRevealText}>{english ? (blindTextRevealed ? 'Hide' : 'Show text') : blindTextRevealed ? '收起文本' : `显示${voiceLanguageOption(foreignVoiceLanguage).chineseLabel}`}</Text></TouchableOpacity> : null}
        </View>
        : <Text style={styles.key}>{localizedSectionName(item, language, foreignVoiceLanguage)}</Text>}
      {hasVoiceAudio(item)
        ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? (isActive && isPlaying ? 'Pause' : 'Play') : isActive && isPlaying ? '暂停语音' : '播放语音'} onPress={() => onPlay(index)} style={styles.play}>
          <PlaybackIcon state={isActive && isPlaying ? 'pause' : 'play'} size={13} color={colors.primaryForeground} />
        </TouchableOpacity>
        : <Text style={styles.audioUnavailable}>{english ? 'No audio' : '音频未收录'}</Text>}
    </View>
    {language === 'none'
      ? blindTextRevealed ? <Text style={styles.line}>{text(item, voiceLanguageOption(foreignVoiceLanguage).text, foreignVoiceLanguage)}</Text> : null
      : <TouchableOpacity onPress={() => onOpenSentence(item)}>
      <Text style={styles.line}>
        {initialWord && isTarget && (language === 'en' || (language === 'both' && foreignVoiceLanguage === 'en-US'))
          ? <>{(item.en || item.zh).split(/([A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*)/g).map((part, partIndex) => normalizeSentenceWord(part) === normalizeSentenceWord(initialWord)
            ? <Text key={`${part}-${partIndex}`} style={styles.lineHighlight}>{part}</Text>
            : part)}{language === 'both' ? `\n${item.zh || item.en}` : ''}</>
          : text(item, language, foreignVoiceLanguage)}
      </Text>
    </TouchableOpacity>}
  </View>;
});

export function CharacterVoicePanel({ characterId, header, onBack, language: preferredLanguage, languageReady, foreignVoiceLanguage, onLanguageChange, initialIndex, initialLineId, initialWord, voiceKind = 'character' }: { characterId: string; header: React.ReactElement; onBack: () => void; language: LanguageMode; languageReady: boolean; foreignVoiceLanguage: VoiceLanguagePreference; onLanguageChange: (language: LanguageMode) => void; initialIndex?: number; initialLineId?: string; initialWord?: string; voiceKind?: 'character' | 'battle' }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';

  const englishRef = useRef(english);
  englishRef.current = english;
  const audioFocusOwnerRef = useRef(Symbol('character-voice-audio'));
  const audioRequestIdRef = useRef(0);
  const audioFocusedRef = useRef(false);
  const stopAudioRef = useRef<() => void>(() => {});
  // Stop before the player's release cleanup runs, both when the route blurs
  // and when this nested panel unmounts while its route is still focused.
  useFocusEffect(useCallback(() => {
    audioFocusedRef.current = true;
    return () => {
      audioFocusedRef.current = false;
      stopAudioRef.current();
      releaseAudioFocus(audioFocusOwnerRef.current);
    };
  }, []));
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [sourceCharacter, setCharacter] = useState<CharacterVoice | null>(null);
  const korean = useKoreanReaderLocales(voiceKind, sourceCharacter?.id, foreignVoiceLanguage === 'ko-KR');
  const audioLanguage = readerAudioLanguage(preferredLanguage, foreignVoiceLanguage);
  const usesRemoteVoice = !publicClientConfig.localMode || Boolean(publicClientConfig.gameVoiceOrigin);
  const indexedVoice = useBundledVoiceAudioIds(voiceKind, audioLanguage, usesRemoteVoice);
  const character = useMemo(() => {
    if (!sourceCharacter) return null;
    const localized = korean.data ? addKoreanVoiceText(sourceCharacter, korean.data) : sourceCharacter;
    if (!usesRemoteVoice) return localized;
    return { ...localized, lines: localized.lines.map((line) => ({ ...line, audioAvailable: indexedVoice.ids?.has(line.id) ?? false })) };
  }, [sourceCharacter, korean.data, usesRemoteVoice, indexedVoice.ids]);
  const hasAudio = Boolean(character?.lines.some(hasVoiceAudio));
  const language = voiceReaderDisplayLanguage(preferredLanguage, foreignVoiceLanguage, hasAudio);
  const [pendingLanguageRestore, setPendingLanguageRestore] = useState<PendingLanguageRestore | null>(null);
  const [languageRestoreFailed, setLanguageRestoreFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [savedIndex, setSavedIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentence, setSentence] = useState<SentenceContext | null>(null);
  const [revealedBlindLineId, setRevealedBlindLineId] = useState<string | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [rateOpen, setRateOpen] = useState(false);
  const [voiceFollowPaused, setVoiceFollowPaused] = useState(false);
  const voiceUserScrollRef = useRef(false);
  const activeIndexRef = useRef<number | null>(null);
  const autoPlayRef = useRef(false);
  const languageAnchorLineIdRef = useRef<string | null>(null);
  const languageRestoreRequestRef = useRef(0);
  const languageRestoreInProgressRef = useRef(false);
  const voiceTargetRequestRef = useRef(0);
  const voiceTargetIndexRef = useRef<number | null>(null);
  const voiceTargetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visibleVoiceIndexRef = useRef<number | null>(null);
  const voiceViewportRef = useRef<View>(null);
  const voiceListRef = useRef<FlatList<CharacterVoice['lines'][number]>>(null);
  const { width, fontScale } = useWindowDimensions();
  const voiceGeometry = `${voiceKind}:${characterId}:${language}:${width}:${fontScale}`;
  const voiceLayoutRef = useRef<CharacterVoiceLayout | null>(null);
  if (voiceLayoutRef.current === null) voiceLayoutRef.current = createCharacterVoiceLayout(voiceGeometry);
  const appliedVoiceGeometryRef = useRef(voiceGeometry);
  const onViewableItemsChanged = useCallback<NonNullable<FlatListProps<CharacterVoice['lines'][number]>['onViewableItemsChanged']>>(({ viewableItems }) => {
    if (voiceLayoutRef.current?.key !== voiceGeometry || languageRestoreInProgressRef.current) return;
    const firstVisible = viewableItems.find((item) => item.isViewable !== false && item.index !== null);
    if (firstVisible?.index !== null && firstVisible?.index !== undefined) {
      visibleVoiceIndexRef.current = firstVisible.index;
      languageAnchorLineIdRef.current = firstVisible.item.id;
    }
  }, [voiceGeometry]);

  const scrollToVoice = useCallback((index: number, animated = true) => {
    if (languageRestoreInProgressRef.current) return;
    if (index < 0 || index >= (character?.lines.length ?? 0)) return;
    languageAnchorLineIdRef.current = character?.lines[index]?.id ?? null;
    visibleVoiceIndexRef.current = index;
    const request = ++voiceTargetRequestRef.current;
    voiceTargetIndexRef.current = index;
    setLanguageRestoreFailed(false);
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    const layout = voiceLayoutRef.current;
    if (!layout || layout.key !== voiceGeometry) return;
    const startedAt = Date.now();
    let expectedOffset: number | null = null;
    let corrections = 0;
    const current = () => request === voiceTargetRequestRef.current
      && voiceTargetIndexRef.current === index && layout === voiceLayoutRef.current
      && !languageRestoreInProgressRef.current;
    const finish = () => {
      voiceTargetIndexRef.current = null;
      if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
      voiceTargetTimerRef.current = null;
    };
    const fail = () => {
      if (!current()) return;
      finish();
      setLanguageRestoreFailed(true);
      console.warn(`[perf][character-voice] target:incomplete character=${characterId} index=${index} layout=${layout.key} elapsed=${Date.now() - startedAt}ms`);
    };
    const advance = () => {
      if (!current()) return;
      if (Date.now() - startedAt >= 30000) { fail(); return; }
      // Keep a bounded retry even if a native measurement callback never arrives.
      if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
      voiceTargetTimerRef.current = setTimeout(advance, 120);
      const cell = layout.cells.get(index);
      const viewport = voiceViewportRef.current;
      if (!cell || !layout.measured.has(index) || !viewport) {
        voiceListRef.current?.scrollToIndex({ index, animated: false, viewPosition: PLAYBACK_FOLLOW_POSITION });
        return;
      }
      const revision = layout.revision;
      const offset = layout.scrollOffset;
      viewport.measureInWindow((_x, top, _width, height) => {
        if (!current()) return;
        cell.measureInWindow((_cellX, cellTop, _cellWidth, cellHeight) => {
          if (!current() || layout.cells.get(index) !== cell || revision !== layout.revision || Math.abs(offset - layout.scrollOffset) > 1) return;
          const desired = playbackFollowOffset({ offset, rowTop: cellTop - top, rowHeight: cellHeight, viewportHeight: height, contentHeight: layout.contentHeight });
          if (desired === null) return;
          if (expectedOffset !== null && Math.abs(offset - Math.min(Math.max(0, layout.contentHeight - height), expectedOffset)) > 2) return;
          expectedOffset = null;
          if (Math.abs(desired - offset) <= PLAYBACK_FOLLOW_TOLERANCE) {
            finish();
            return;
          }
          if (corrections >= 3) { fail(); return; }
          corrections += 1;
          expectedOffset = desired;
          voiceListRef.current?.scrollToOffset({ offset: desired, animated });
        });
      });
    };
    advance();
  }, [character, characterId, voiceGeometry]);

  const resumeVoiceFollowing = useCallback((index: number | null = activeIndexRef.current) => {
    voiceUserScrollRef.current = false;
    setVoiceFollowPaused(false);
    voiceTargetRequestRef.current += 1;
    voiceTargetIndexRef.current = null;
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    if (index !== null) scrollToVoice(index);
  }, [scrollToVoice]);

  const beginLanguageRestore = useCallback((lineId: string, targetLanguage: LanguageMode) => {
    const request = ++languageRestoreRequestRef.current;
    voiceTargetRequestRef.current += 1;
    voiceTargetIndexRef.current = null;
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    languageAnchorLineIdRef.current = lineId;
    languageRestoreInProgressRef.current = true;
    console.info(`[perf][character-voice] language-switch:start character=${characterId} lineId=${lineId} to=${targetLanguage} request=${request}`);
    setLanguageRestoreFailed(false);
    setPendingLanguageRestore({ lineId, language: targetLanguage, request });
  }, [characterId]);

  useLayoutEffect(() => {
    if (appliedVoiceGeometryRef.current === voiceGeometry) return;
    const previous = voiceLayoutRef.current;
    voiceLayoutRef.current = createCharacterVoiceLayout(voiceGeometry, previous?.viewportHeight ?? 0);
    appliedVoiceGeometryRef.current = voiceGeometry;
    const anchorLineId = pendingLanguageRestore?.lineId ?? languageAnchorLineIdRef.current;
    if (!anchorLineId) return;
    if (pendingLanguageRestore?.language === language) {
      languageRestoreInProgressRef.current = true;
      return;
    }
    languageRestoreInProgressRef.current = true;
    const restoreTimer = setTimeout(() => beginLanguageRestore(anchorLineId, language), 0);
    return () => clearTimeout(restoreTimer);
  }, [beginLanguageRestore, language, pendingLanguageRestore, voiceGeometry]);

  useEffect(() => () => {
    languageRestoreRequestRef.current += 1;
    voiceTargetRequestRef.current += 1;
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    languageRestoreInProgressRef.current = false;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const requestedIndex = initialIndex;
    const requestedLineId = initialLineId;
    const loadVoice = voiceKind === 'battle' ? readLocalBattleVoice : readLocalCharacterVoice;
    void loadVoice(characterId).then((local) => {
      if (cancelled) return;
      if (local) {
        setCharacter({ ...local, lines: local.lines.map(stripLocalizedQuestRuby) });
        const lineIndex = requestedLineId ? local.lines.findIndex((line) => line.id === requestedLineId) : -1;
        const targetIndex = lineIndex >= 0 ? lineIndex : requestedIndex;
        if (typeof targetIndex === 'number' && Number.isSafeInteger(targetIndex) && targetIndex >= 0) setSavedIndex(Math.min(targetIndex, Math.max(0, local.lines.length - 1)));
        return;
      }
      setError(voiceKind === 'battle' ? (englishRef.current ? 'Battle voices are missing from the content package.' : '战斗语音数据未内置') : (englishRef.current ? 'Character voices are missing from the content package.' : '角色语音数据未内置'));
    }).catch((caught) => {
      if (!cancelled) setError(actionFailure(caught, (voiceKind === 'battle' ? (englishRef.current ? 'Could not load battle voices.' : '战斗语音加载失败') : (englishRef.current ? 'Could not load character voices.' : '角色语音加载失败'))));
    });
    return () => { cancelled = true; };
  }, [characterId, initialIndex, initialLineId, voiceKind]);
  useEffect(() => {
    void AsyncStorage.getItem(PLAYBACK_RATE_KEY).then((raw) => {
      const rate = Number(raw);
      if (PLAYBACK_RATES.includes(rate as typeof PLAYBACK_RATES[number])) setPlaybackRate(rate);
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    setRevealedBlindLineId(null);
    stopAudioRef.current();
  }, [audioLanguage]);
  useEffect(() => { autoPlayRef.current = autoPlay; }, [autoPlay]);
  const initialTargetIndex = useMemo(() => {
    if (!character) return -1;
    const lineIndex = initialLineId ? character.lines.findIndex((line) => line.id === initialLineId) : -1;
    if (lineIndex >= 0) return lineIndex;
    return Number.isSafeInteger(initialIndex) && (initialIndex ?? -1) >= 0
      ? Math.min(initialIndex!, Math.max(0, character.lines.length - 1))
      : -1;
  }, [character, initialIndex, initialLineId]);
  useEffect(() => {
    if (!languageReady || initialTargetIndex < 0) return;
    const timer = setTimeout(() => scrollToVoice(initialTargetIndex, false), 0);
    return () => clearTimeout(timer);
  }, [initialTargetIndex, languageReady, scrollToVoice]);
  useEffect(() => {
    if (!pendingLanguageRestore || pendingLanguageRestore.language !== language) return;
    const request = pendingLanguageRestore.request;
    const layout = voiceLayoutRef.current;
    if (!layout || layout.key !== voiceGeometry) return;
    const startedAt = Date.now();
    const deadline = startedAt + 30000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let corrections = 0;
    let expectedOffset: number | null = null;
    let sample: { top: number; offset: number; revision: number; height: number } | null = null;
    let finished = false;
    const isCurrent = () => languageRestoreRequestRef.current === request && voiceLayoutRef.current === layout;
    const finish = (success: boolean) => {
      if (!isCurrent()) return;
      if (finished) return;
      finished = true;
      console.info(`[perf][character-voice] language-switch:${success ? 'settled' : 'incomplete'} character=${characterId} lineId=${pendingLanguageRestore.lineId} elapsed=${Date.now() - startedAt}ms corrections=${corrections} offset=${Math.round(layout.scrollOffset)}`);
      languageRestoreRequestRef.current += 1;
      languageRestoreInProgressRef.current = false;
      setLanguageRestoreFailed(!success);
      setPendingLanguageRestore((current) => current?.request === request ? null : current);
      if (success && !voiceUserScrollRef.current && activeIndexRef.current !== null) scrollToVoice(activeIndexRef.current);
    };
    const watchdog = setTimeout(() => finish(false), 30000);
    let correct: () => void = () => undefined;
    const later = (delay = 120) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(correct, delay);
    };
    correct = () => {
      if (!isCurrent() || finished) return;
      if (Date.now() >= deadline) { finish(false); return; }
      const anchorIndex = character?.lines.findIndex((line) => line.id === pendingLanguageRestore.lineId) ?? -1;
      if (anchorIndex < 0) { finish(false); return; }
      const cell = layout.cells.get(anchorIndex);
      const viewport = voiceViewportRef.current;
      if (!cell || !layout.measured.has(anchorIndex) || !viewport || layout.viewportHeight <= 0 || layout.contentHeight <= 0) {
        voiceListRef.current?.scrollToIndex({ index: anchorIndex, animated: false, viewPosition: 0.35 });
        later();
        return;
      }
      const quietTimeRemaining = 120 - (Date.now() - layout.changedAt);
      if (quietTimeRemaining > 0) { later(quietTimeRemaining); return; }
      const revision = layout.revision;
      const offset = layout.scrollOffset;
      viewport.measureInWindow((_x, top, _width, height) => {
        if (!isCurrent() || finished) return;
        cell.measureInWindow((_cellX, cellTop, _cellWidth, cellHeight) => {
          if (!isCurrent() || finished) return;
          if (height <= 0 || cellHeight <= 0 || layout.contentHeight <= 0 || revision !== layout.revision
            || Math.abs(offset - layout.scrollOffset) > 1) {
            sample = null;
            later();
            return;
          }
          const relativeTop = cellTop - top;
          const maximum = Math.max(0, layout.contentHeight - height);
          const desired = Math.min(maximum, Math.max(0, offset + relativeTop - height * 0.35));
          if (expectedOffset !== null && Math.abs(offset - Math.min(maximum, expectedOffset)) > 2) {
            later();
            return;
          }
          expectedOffset = null;
          const stable = sample && sample.revision === revision
            && Math.abs(sample.top - relativeTop) <= 1
            && Math.abs(sample.offset - offset) <= 1
            && Math.abs(sample.height - height) <= 1;
          sample = { top: relativeTop, offset, revision, height };
          if (!stable) { later(); return; }
          if (Math.abs(desired - offset) <= 3) {
            finish(relativeTop < height && relativeTop + cellHeight > 0);
            return;
          }
          if (corrections >= 3) { finish(false); return; }
          corrections += 1;
          expectedOffset = desired;
          sample = null;
          voiceListRef.current?.scrollToOffset({ offset: desired, animated: false });
          later();
        });
      });
    };
    // Keep the list covered until the new geometry has produced a stable,
    // visible measurement of the semantic line anchor.
    timer = setTimeout(correct, 0);
    return () => {
      if (timer) clearTimeout(timer);
      clearTimeout(watchdog);
    };
  }, [character, characterId, language, pendingLanguageRestore, scrollToVoice, voiceGeometry]);

  const beginVoiceUserScroll = useCallback(() => {
    voiceUserScrollRef.current = true;
    setVoiceFollowPaused(true);
    voiceTargetRequestRef.current += 1;
    voiceTargetIndexRef.current = null;
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    setLanguageRestoreFailed(false);
    if (!languageRestoreInProgressRef.current) return;
    languageRestoreRequestRef.current += 1;
    languageRestoreInProgressRef.current = false;
    setPendingLanguageRestore(null);
    setLanguageRestoreFailed(false);
  }, []);

  const retryLanguageRestore = useCallback(() => {
    const lineId = languageAnchorLineIdRef.current;
    if (lineId) beginLanguageRestore(lineId, language);
  }, [beginLanguageRestore, language]);

  const chooseLanguage = useCallback((next: LanguageMode) => {
    if (next === language) return;
    const fallbackIndex = activeIndex !== null
      ? activeIndex
      : initialTargetIndex >= 0 ? initialTargetIndex : savedIndex;
    const priorAnchorIndex = languageAnchorLineIdRef.current
      ? character?.lines.findIndex((line) => line.id === languageAnchorLineIdRef.current) ?? -1
      : -1;
    const pendingAnchorIndex = pendingLanguageRestore
      ? character?.lines.findIndex((line) => line.id === pendingLanguageRestore.lineId) ?? -1
      : -1;
    const anchorIndex = pendingAnchorIndex >= 0
      ? pendingAnchorIndex
      : priorAnchorIndex >= 0 ? priorAnchorIndex : (visibleVoiceIndexRef.current ?? fallbackIndex);
    const anchorLineId = character?.lines[anchorIndex]?.id;
    if (anchorLineId) {
      beginLanguageRestore(anchorLineId, next);
    }
    if (next === 'none') setSentence(null);
    onLanguageChange(next);
  }, [activeIndex, beginLanguageRestore, character, initialTargetIndex, language, onLanguageChange, pendingLanguageRestore, savedIndex]);
  const findPlayableIndex = useCallback((start: number, direction: -1 | 1 = 1) => {
    if (!character) return null;
    for (let index = start; index >= 0 && index < character.lines.length; index += direction) {
      if (hasVoiceAudio(character.lines[index])) return index;
    }
    return null;
  }, [character]);
  const play = useCallback(async (index: number, automatic = false, newAutoplaySession = false) => {
    if (!audioFocusedRef.current || !character) return;
    if (automatic) {
      try {
        if (!await startAutoplaySleepTimer(newAutoplaySession)) return;
      } catch (caught) {
        setError(actionFailure(caught, (englishRef.current ? 'Could not load the sleep timer. Try again from Me.' : '读取自动播放定时设置失败，请到“我的 → 设置”重试。')));
        return;
      }
    }
    const line = character.lines[index];
    if (!line || !hasVoiceAudio(line)) {
      setError(englishRef.current ? 'This line has text only. Audio is unavailable.' : '这条语音目前只有游戏文本，尚无可播放音频。');
      setActiveIndex(null);
      activeIndexRef.current = null;
      return;
    }
    activeIndexRef.current = index;
    setActiveIndex(index);
    setSavedIndex(index);
    setError(null);
    claimAudioFocus(audioFocusOwnerRef.current);
    const requestId = ++audioRequestIdRef.current;
    if (!audioFocusedRef.current || requestId !== audioRequestIdRef.current) return;
    try {
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      if (!audioFocusedRef.current || requestId !== audioRequestIdRef.current) return;
      player.replace(voiceKind === 'battle'
        ? getBattleVoiceAudioUrl(characterId, line.id, audioLanguage)
        : getCharacterVoiceAudioUrl(characterId, line.id, audioLanguage));
      player.setPlaybackRate(playbackRate, 'high');
      player.play();
      if (!voiceUserScrollRef.current) scrollToVoice(index);
      void recordPlaybackHistory({
        accountId: getReadingProgressSnapshot().account ?? undefined,
        id: `${voiceKind === 'battle' ? 'battle' : 'character'}:${characterId}`,
        kind: 'character',
        title: localizedCharacterName(character, language, foreignVoiceLanguage),
        subtitle: `${localizedSectionName(line, language, foreignVoiceLanguage)} · ${index + 1}`,
        playedAt: Date.now(),
        characterId,
        voiceIndex: index,
        voiceKind,
      });
    } catch (caught) { setError(actionFailure(caught, (englishRef.current ? 'Could not play audio.' : '语音播放失败'))); setActiveIndex(null); }
  }, [character, foreignVoiceLanguage, language, playbackRate, player, characterId, audioLanguage, scrollToVoice, voiceKind]);

  const stopAudio = useCallback(() => {
    audioRequestIdRef.current += 1;
    voiceTargetRequestRef.current += 1;
    voiceTargetIndexRef.current = null;
    if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
    voiceTargetTimerRef.current = null;
    try { player.pause(); } catch {}
    setActiveIndex(null);
    activeIndexRef.current = null;
    setAutoPlay(false);
  }, [player]);
  stopAudioRef.current = stopAudio;

  useEffect(() => {
    const owner = audioFocusOwnerRef.current;
    const unregister = registerAudioFocus(owner, (reason) => {
      stopAudio();
      if (reason === 'sleep-timer-expired') setError(englishRef.current ? 'Playback paused when the timer ended.' : '自动播放定时结束，已暂停播放。');
    });
    return () => {
      audioRequestIdRef.current += 1;
      releaseAudioFocus(owner);
      unregister();
    };
  }, [stopAudio]);

  const choosePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    setRateOpen(false);
    player.setPlaybackRate(rate, 'high');
    void AsyncStorage.setItem(PLAYBACK_RATE_KEY, String(rate));
  }, [player]);

  const togglePlayback = useCallback(() => {
    if (activeIndexRef.current === null) {
      const index = findPlayableIndex(savedIndex) ?? findPlayableIndex(0);
      if (index === null) { setError(englishRef.current ? 'No audio available for this character.' : '该角色目前只有语音文本，暂无可播放音频。'); return; }
      resumeVoiceFollowing(null);
      setAutoPlay(true);
      void play(index, true, true);
      return;
    }
    if (status.playing) player.pause();
    else { resumeVoiceFollowing(); player.play(); }
  }, [findPlayableIndex, player, play, resumeVoiceFollowing, savedIndex, status.playing]);

  const handleLinePlayback = useCallback((index: number) => {
    if (activeIndexRef.current === index) togglePlayback();
    else { resumeVoiceFollowing(null); setAutoPlay(false); void play(index); }
  }, [play, resumeVoiceFollowing, togglePlayback]);

  const sentenceSource = sentence?.savedSource;
  const sentenceLine = sentenceSource?.kind === 'characterVoice' || sentenceSource?.kind === 'battleVoice'
    ? character?.lines.find((line) => line.id === sentenceSource.lineId) : undefined;
  const sentencePlayback = sentence?.presentation && sentenceLine && sentenceVoiceLanguage(sentence.presentation) === audioLanguage
    && hasVoiceAudio(sentenceLine)
    ? { uri: voiceKind === 'battle'
      ? getBattleVoiceAudioUrl(characterId, sentenceLine.id, audioLanguage)
      : getCharacterVoiceAudioUrl(characterId, sentenceLine.id, audioLanguage) }
    : undefined;

  const openSentence = useCallback((line: CharacterVoiceLine) => {
    setSentence({
      en: line.en, zh: line.zh, ja: line.ja, ko: line.ko,
      presentation: readerSentencePresentation(language, foreignVoiceLanguage),
      savedSource: voiceKind === 'battle'
        ? { kind: 'battleVoice', characterId, lineId: line.id }
        : { kind: 'characterVoice', characterId, lineId: line.id },
    });
  }, [characterId, foreignVoiceLanguage, language, voiceKind]);
  const toggleBlindText = useCallback((lineId: string) => {
    setRevealedBlindLineId((current) => current === lineId ? null : lineId);
  }, []);

  const movePlayback = useCallback((direction: -1 | 1) => {
    if (!character || activeIndex === null) return;
    const next = findPlayableIndex(activeIndex + direction, direction);
    if (next !== null) { resumeVoiceFollowing(null); setAutoPlay(true); void play(next, true, true); }
    else setError(direction > 0 ? (englishRef.current ? 'No more playable lines.' : '后面没有可播放的语音。') : (englishRef.current ? 'No earlier playable lines.' : '前面没有可播放的语音。'));
  }, [activeIndex, character, findPlayableIndex, play, resumeVoiceFollowing]);

  useEffect(() => {
    if (!status.didJustFinish || activeIndexRef.current === null || !character) return;
    const completedIndex = activeIndexRef.current;
    const next = findPlayableIndex(completedIndex + 1);
    const resumeIndex = next ?? completedIndex;
    if (autoPlayRef.current && next !== null) void play(next, true);
    else {
      setSavedIndex(resumeIndex);
      setActiveIndex(null);
      setAutoPlay(false);
      activeIndexRef.current = null;
    }
  }, [status.didJustFinish, character, findPlayableIndex, play]);

  const playerIndex = character?.lines.length ? Math.min(activeIndex ?? savedIndex, character.lines.length - 1) : null;
  const renderVoiceLine = useCallback(({ item, index }: ListRenderItemInfo<CharacterVoiceLine>) => (
    <CharacterVoiceRow
      item={item}
      index={index}
      layoutRef={voiceLayoutRef}
      layoutKey={voiceGeometry}
      language={language}
      foreignVoiceLanguage={foreignVoiceLanguage}
      blindTextRevealed={revealedBlindLineId === item.id}
      isTarget={index === initialTargetIndex}
      isActive={activeIndex === index}
      isPlaying={activeIndex === index && status.playing}
      initialWord={initialWord}
      styles={styles}
      onPlay={handleLinePlayback}
      onOpenSentence={openSentence}
      onToggleBlindText={toggleBlindText}
    />
  ), [activeIndex, handleLinePlayback, initialTargetIndex, initialWord, foreignVoiceLanguage, language, openSentence, revealedBlindLineId, status.playing, styles, toggleBlindText, voiceGeometry]);
  const lineCount = useMemo(() => {
    if (!character) return null;
    const missing = voiceKind === 'battle' ? character.lines.filter(line => !hasVoiceAudio(line)).length : 0;
    const count = character.lines.length;
    if (english) return `${count} lines${missing ? ` · ${missing} text only` : ''}`;
    return `${count} ${voiceKind === 'battle' ? '条战斗语音' : '条语音'}${missing ? ` · ${missing}条无音频` : ''}`;
  }, [character, english, voiceKind]);
  const listHeader = useMemo(() => <>
    {header}
    <View style={styles.heading}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Back' : '返回'} onPress={onBack} style={styles.back}><ReaderControlIcon kind="back" size={22} color={colors.foreground} /></TouchableOpacity>
      <View style={styles.headingText}>
        {indexedVoice.error ? <TouchableOpacity accessibilityRole="button" onPress={indexedVoice.retry}><Text style={styles.muted}>{indexedVoice.error} {english ? 'Retry' : '点击重试'}</Text></TouchableOpacity> : null}
      {korean.error ? <TouchableOpacity accessibilityRole="button" onPress={korean.retry}><Text style={styles.muted}>{korean.error}</Text></TouchableOpacity> : null}
      <Text style={styles.title} numberOfLines={1}>{character ? localizedCharacterName(character, language, foreignVoiceLanguage) : english ? (voiceKind === 'battle' ? 'Battle voices' : 'Character voices') : (voiceKind === 'battle' ? '战斗语音' : '角色语音')}</Text>
        <Text style={styles.subtitle} numberOfLines={1}>{[foreignVoiceLanguage !== 'en-US' && language === 'both' ? null : character?.name.en, lineCount].filter(Boolean).join(' · ')}</Text>
      </View>
      <TouchableOpacity onPress={togglePlayback} style={styles.playAll}><Text style={styles.playAllText}>{activeIndex !== null && status.playing ? (english ? 'Pause' : '暂停播放') : activeIndex !== null || savedIndex > 0 ? (english ? 'Resume' : '继续播放') : (english ? 'Play all' : '播放全部')}</Text></TouchableOpacity>
    </View>
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </>, [activeIndex, character, colors.foreground, english, error, header, lineCount, foreignVoiceLanguage, indexedVoice.error, indexedVoice.retry, korean.error, korean.retry, language, onBack, savedIndex, status.playing, styles, togglePlayback, voiceKind]);
  const listEmpty = useMemo(() => <View style={styles.center}><Text style={styles.muted}>{english ? 'No voice lines available' : voiceKind === 'battle' ? '暂无已收录的战斗台词' : '暂无角色语音'}</Text></View>, [english, styles, voiceKind]);
  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    if (voiceLayoutRef.current?.key !== voiceGeometry) return;
    voiceLayoutRef.current.viewportHeight = event.nativeEvent.layout.height;
    voiceLayoutRef.current.revision += 1;
    voiceLayoutRef.current.changedAt = Date.now();
  }, [voiceGeometry]);
  const onVoiceScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (voiceLayoutRef.current?.key === voiceGeometry) voiceLayoutRef.current.scrollOffset = event.nativeEvent.contentOffset.y;
  }, [voiceGeometry]);
  const onVoiceContentSizeChange = useCallback((_width: number, height: number) => {
    if (voiceLayoutRef.current?.key !== voiceGeometry) return;
    voiceLayoutRef.current.contentHeight = height;
    voiceLayoutRef.current.revision += 1;
    voiceLayoutRef.current.changedAt = Date.now();
  }, [voiceGeometry]);
  const onVoiceScrollBeginDrag = useCallback(() => {
    if (voiceLayoutRef.current?.key === voiceGeometry) beginVoiceUserScroll();
  }, [beginVoiceUserScroll, voiceGeometry]);
  const onVoiceScrollToIndexFailed = useCallback<NonNullable<FlatListProps<CharacterVoiceLine>['onScrollToIndexFailed']>>(({ index, highestMeasuredFrameIndex }) => {
    if (voiceLayoutRef.current?.key !== voiceGeometry) return;
    const pendingIndex = pendingLanguageRestore && character
      ? character.lines.findIndex((line) => line.id === pendingLanguageRestore.lineId)
      : -1;
    const isLanguageRestoreTarget = index === pendingIndex && pendingLanguageRestore !== null;
    if (!isLanguageRestoreTarget && index !== voiceTargetIndexRef.current) return;
    // Match the task reader's measured-row traversal for every target. Do not
    // estimate from average row height; language rows have variable wrapping.
    if (highestMeasuredFrameIndex >= 0 && highestMeasuredFrameIndex !== index) {
      voiceListRef.current?.scrollToIndex({ index: highestMeasuredFrameIndex, animated: false, viewPosition: 0 });
    }
  }, [character, pendingLanguageRestore, voiceGeometry]);

  if (!character || !languageReady) return <FlatList data={[]} renderItem={() => null} ListHeaderComponent={<>{header}<View style={styles.center}><ActivityIndicator color={colors.primary} /><Text style={styles.muted}>{error || (english ? 'Loading voice lines…' : !character ? '正在加载角色完整语音…' : '正在读取阅读语言设置…')}</Text></View></>} />;
  return <View style={styles.root}>
  <View
    ref={voiceViewportRef}
    collapsable={false}
    style={styles.listViewport}
    onLayout={onViewportLayout}
  >
  <FlatList
    ref={voiceListRef}
    key={voiceGeometry}
    style={styles.voiceList}
    data={character.lines}
    keyExtractor={getVoiceLineKey}
    contentContainerStyle={styles.content}
    ListHeaderComponent={listHeader}
    renderItem={renderVoiceLine}
    ListEmptyComponent={listEmpty}
    onScrollToIndexFailed={onVoiceScrollToIndexFailed}
    onViewableItemsChanged={onViewableItemsChanged}
    onScrollBeginDrag={onVoiceScrollBeginDrag}
    onScroll={onVoiceScroll}
    onScrollEndDrag={onVoiceScroll}
    onMomentumScrollEnd={onVoiceScroll}
    onContentSizeChange={onVoiceContentSizeChange}
    initialNumToRender={8}
    maxToRenderPerBatch={pendingLanguageRestore ? 24 : 8}
    updateCellsBatchingPeriod={40}
    windowSize={11}
    removeClippedSubviews={false}
    scrollEventThrottle={16}
    showsVerticalScrollIndicator={false}
  />
  </View>
  {languageRestoreFailed ? <View style={styles.restoreFailedBanner}><Text style={styles.restoreFailedText}>{english ? 'Could not locate the line' : '定位未完成'}</Text><TouchableOpacity onPress={retryLanguageRestore}><Text style={styles.restoreRetryText}>{english ? 'Retry' : '重试'}</Text></TouchableOpacity></View> : null}
  {playerIndex !== null ? <View style={styles.player}>
    <View style={styles.playerProgressTrack}><View style={[styles.playerProgress, { width: `${status.duration ? Math.min(1, status.currentTime / status.duration) * 100 : 0}%` }]} /></View>
    <View style={styles.playerTools}><View style={styles.playerLanguage}>
      {voiceReaderLanguageOptions(foreignVoiceLanguage, hasAudio, locale).map(({ mode, label }) => (
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: language === mode }} key={mode} onPress={() => chooseLanguage(mode)} style={[styles.playerLanguageButton, language === mode && styles.playerLanguageButtonActive]}>
          <Text style={[styles.playerLanguageText, language === mode && styles.playerLanguageTextActive]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
    {voiceFollowPaused && activeIndex !== null ? <PlaybackFollowButton label={english ? 'Back to line' : '回到当前播放'} onPress={() => resumeVoiceFollowing()} /> : null}</View>
    <View style={styles.playerBody}><View style={styles.playerText}><Text style={styles.playerTitle} numberOfLines={1}>{localizedSectionName(character.lines[playerIndex]!, language, foreignVoiceLanguage)}</Text><Text style={styles.playerMeta}>{activeIndex === null ? (english ? 'Ready' : '准备播放') : `${playerIndex + 1} / ${character.lines.length}`}</Text></View>
      <View style={styles.playerControls}><TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Previous' : '上一句'} onPress={() => movePlayback(-1)} style={styles.playerSkip}><ReaderControlIcon kind="back" size={18} color={colors.foreground} /></TouchableOpacity><TouchableOpacity accessibilityLabel={english ? 'Playback speed' : '播放速度'} onPress={() => setRateOpen(true)} style={styles.playerRate}><Text style={styles.playerRateText}>{playbackRate}×</Text></TouchableOpacity><TouchableOpacity onPress={togglePlayback} style={styles.playerToggle}><PlaybackIcon state={status.playing ? 'pause' : 'play'} size={15} color={colors.primaryForeground} /></TouchableOpacity><TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Next' : '下一句'} onPress={() => movePlayback(1)} style={styles.playerSkip}><ReaderControlIcon kind="forward" size={18} color={colors.foreground} /></TouchableOpacity><TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close player' : '关闭播放器'} onPress={stopAudio} style={styles.playerClose}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity></View>
    </View>
  </View> : null}
  <Modal visible={rateOpen} transparent animationType="fade" onRequestClose={() => setRateOpen(false)}>
    <TouchableOpacity style={styles.rateBackdrop} activeOpacity={1} onPress={() => setRateOpen(false)}>
      <View style={styles.rateSheet}><Text style={styles.rateTitle}>{english ? 'Playback speed' : '播放速度'}</Text>{PLAYBACK_RATES.map((rate) => <TouchableOpacity key={rate} onPress={() => choosePlaybackRate(rate)} style={[styles.rateOption, playbackRate === rate && styles.rateOptionActive]}><Text style={[styles.rateOptionText, playbackRate === rate && styles.rateOptionTextActive]}>{rate}×</Text></TouchableOpacity>)}</View>
    </TouchableOpacity>
  </Modal>
  {sentence ? <SentenceWordPanel sentence={{ ...sentence, playback: sentencePlayback }} onClose={() => setSentence(null)} /> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  root: { flex: 1, minHeight: 0, backgroundColor: colors.background },
  listViewport: { flex: 1, minHeight: 0 }, voiceList: { flex: 1 },
  restoreFailedBanner: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: 106, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.sm, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  restoreFailedText: { color: colors.mutedForeground, fontSize: typography.sizes.xs }, restoreRetryText: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  content: { padding: spacing.md, gap: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  back: { width: 38, height: 38, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.muted },
  headingText: { flex: 1, minWidth: 0 }, title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold }, subtitle: { color: colors.mutedForeground, marginTop: 2 },
  playAll: { flexShrink: 0, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: 9, backgroundColor: colors.primarySoft }, playAllText: { color: colors.primaryDark, fontWeight: typography.weights.semibold, fontSize: typography.sizes.xs },
  card: { padding: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, cardTarget: { borderColor: colors.accent, backgroundColor: colors.primarySoft }, cardActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, lineHeading: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, key: { flex: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs, textTransform: 'capitalize' }, blindRevealButton: { minHeight: 28, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.muted }, blindRevealText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold }, play: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.primary }, audioUnavailable: { color: colors.mutedForeground, fontSize: typography.sizes.xs }, line: { marginTop: spacing.sm, color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 }, lineHighlight: { backgroundColor: colors.accent, color: colors.primaryForeground, fontWeight: typography.weights.bold },
  center: { minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: spacing.md }, muted: { color: colors.mutedForeground }, error: { color: colors.mutedForeground, marginBottom: spacing.sm },
  player: { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, playerProgressTrack: { height: 3, backgroundColor: colors.muted }, playerProgress: { height: 3, backgroundColor: colors.primary }, playerTools: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.xs }, playerLanguage: { flexDirection: 'row', alignSelf: 'flex-start', padding: 3, borderRadius: surfaceRadius.card, backgroundColor: colors.muted }, playerLanguageButton: { minWidth: 38, paddingHorizontal: spacing.sm, paddingVertical: 5, alignItems: 'center', borderRadius: borderRadius.md }, playerLanguageButtonActive: { backgroundColor: colors.surface, ...shadows.sm }, playerLanguageText: { color: colors.mutedForeground, fontSize: 10, fontWeight: typography.weights.semibold }, playerLanguageTextActive: { color: colors.foreground }, playerBody: { height: 64, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, playerText: { flex: 1, minWidth: 0 }, playerTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold }, playerMeta: { color: colors.mutedForeground, fontSize: 10, marginTop: 2 }, playerControls: { minWidth: 180, flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs }, playerSkip: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.muted }, playerToggle: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: colors.primary }, playerRate: { minWidth: 36, height: 34, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.muted }, playerRateText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold }, playerClose: { width: 26, height: 34, alignItems: 'center', justifyContent: 'center' }, rateBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.28)' }, rateSheet: { padding: spacing.lg, backgroundColor: colors.surface, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet }, rateTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold, marginBottom: spacing.sm }, rateOption: { paddingVertical: spacing.md, borderRadius: 10, alignItems: 'center' }, rateOptionActive: { backgroundColor: colors.primarySoft }, rateOptionText: { color: colors.foreground, fontSize: typography.sizes.sm }, rateOptionTextActive: { color: colors.primaryDark, fontWeight: typography.weights.bold },
});
