import { actionFailure } from '../lib/action-message';
import { useFollowPanel, type FollowTarget } from '../extensions/speech';
import { useAppPreferences } from '../lib/app-preferences';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { WebContentDataGate } from './WebContentDataGate';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { updateQuestWordStudy, updateSavedSentence } from '../lib/api';
import { useWordPronunciation } from '../hooks/useWordPronunciation';
import { useSentenceSwipe } from '../hooks/useSentenceSwipe';
import { useQuestReaderFontSize } from '../hooks/useQuestReaderFontSize';
import { getQuestReaderTextMetrics } from '../lib/quest-reader';
import { ReaderControlIcon } from './ReaderControlIcon';
import { lookupSentencePhrase, lookupSentenceWord, MAX_SELECTED_WORDS, saveSelectedWords, selectedSentencePhrase, sentenceParts } from '../lib/sentence-tools';
import { borderRadius, spacing, surfaceRadius, type ThemePalette } from '../theme';
import { useFavorites } from '../hooks/useFavorites';
import { favoriteValue } from '../lib/favorite-state';
import { WordKnowledge } from './WordKnowledge';
import { lookupWordKnowledge } from '../lib/word-knowledge';
import { canonicalKnowledgeWord } from '../../shared/ghosun-knowledge';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { savedSentenceSourceKey } from '../../shared/saved-sentences';
import { useSavedSentences } from '../hooks/useSavedSentences';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import { FavoriteIcon } from './FavoriteIcon';
import { readOneHandedMode } from '../lib/one-handed-mode';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';
import { lookupLocalGenshinTerm, type LocalGenshinTerm } from '../lib/quest-content-store';
import { canExportSentencePoster } from '../lib/export-sentence-poster';
import { SHARED_SENTENCE_PATH, sharedSentenceParams, sharedSentenceReaderHref } from '../lib/shared-sentence';
import { DEFAULT_SENTENCE_PRESENTATION, presentSentence, type SentencePresentation } from '../lib/sentence-presentation';
import { SavedVoiceAudioButton } from './SavedVoiceAudioButton';
import type { SentencePlayback } from '../lib/sentence-playback';
import { SentencePosterPreview } from './SentencePosterPreview';

export type SentenceContext = {
  en: string;
  zh: string;
  ja?: string;
  ko?: string;
  presentation?: SentencePresentation;
  playback?: SentencePlayback;
  quest?: { questId: number; version: string; questTitle: string; section: 'dialogue' | 'steps'; itemId: string; dialogId?: number | null } | null;
  savedSource?: SavedSentenceSource | null;
  studyCard?: { id: string; word: string };
  excerptLabel?: string;
  follow?: FollowTarget;
  initialWordOffset?: number;
};

type SentencePanelProps = {
  sentence: SentenceContext;
  navigation?: { previous?: () => void; next?: () => void };
  title?: string;
  favorites?: Record<string, boolean>;
  definitions?: Record<string, string | null | undefined>;
  onFavoriteChange?: (word: string, favorite: boolean) => void;
  onClose: () => void;
};

function useSentenceLayout() {
  const { locale } = useAppPreferences();
  const font = useQuestReaderFontSize(locale === 'en');
  const [oneHanded, setOneHanded] = useState<boolean | null>(null);
  const [layoutError, setLayoutError] = useState('');
  const [layoutReadAttempt, setLayoutReadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void readOneHandedMode().then((enabled) => {
      if (!active) return;
      setOneHanded(enabled);
      setLayoutError('');
    }).catch((caught) => {
      if (!active) return;
      setOneHanded(null);
      setLayoutError(actionFailure(caught, locale === 'en' ? 'Could not load one-handed mode. Try again or change it in Me.' : '无法读取单手模式，请重试或到「我的」重新选择。'));
    });
    return () => { active = false; };
  }, [locale, layoutReadAttempt]);
  const retry = () => {
    setLayoutError('');
    setLayoutReadAttempt(attempt => attempt + 1);
  };
  return { oneHanded, layoutError, font, retry };
}

export function SentenceWordPanel(props: SentencePanelProps) {
  const { sentence, navigation, onClose } = props;
  const { wordStudyEnabled } = useAppPreferences();
  const requestClose = useRef(onClose);
  const [hidden, setHidden] = useState(false);
  const layout = useSentenceLayout();
  // Keep the native modal open, but dispose of the old selection, scroll position
  // and audio player together whenever the reader changes lines.
  const lineKey = navigation && sentence.quest ? sentence.quest.questId + ':' + sentence.quest.itemId : undefined;
  const panel = <Modal visible={!hidden} transparent animationType="none" onRequestClose={() => requestClose.current()}>
    <SentenceWordPanelContent key={lineKey} {...props} layout={layout} requestClose={requestClose} setHidden={setHidden} />
  </Modal>;
  return presentSentence(sentence, sentence.presentation).language === 'en'
    ? <WebContentDataGate scope={wordStudyEnabled ? 'word-knowledge' : 'lexical'}>{panel}</WebContentDataGate> : panel;
}

function SentenceWordPanelContent({ sentence, navigation, title, favorites = {}, definitions = {}, onFavoriteChange, onClose, requestClose, setHidden, layout }:
  SentencePanelProps & { requestClose: { current: () => void }; setHidden: (hidden: boolean) => void; layout: ReturnType<typeof useSentenceLayout> }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const insets = useSafeAreaInsets();
  const { wordStudyEnabled, locale } = useAppPreferences();
  const english = locale === 'en';
  const favoriteSnapshot = useFavorites(wordStudyEnabled);
  const savedSentenceSnapshot = useSavedSentences();
  const presentation = sentence.presentation ?? DEFAULT_SENTENCE_PRESENTATION;
  const display = presentSentence(sentence, presentation);
  const englishSelection = display.language === 'en' && Boolean(display.primary);
  const englishText = englishSelection ? display.primary : '';
  const parts = useMemo(() => sentenceParts(englishText), [englishText]);
  const initialWordPartIndex = useMemo(() => {
    const offset = sentence.initialWordOffset;
    if (offset === undefined || !Number.isSafeInteger(offset) || offset < 0) return -1;
    let cursor = 0;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      const end = cursor + part.text.length;
      if (offset >= cursor && offset < end && part.word) return index;
      cursor = end;
    }
    return -1;
  }, [parts, sentence.initialWordOffset]);
  const [selected, setSelected] = useState<number[]>(() => initialWordPartIndex >= 0 ? [initialWordPartIndex] : []);
  const [word, setWord] = useState<string | null>(() => initialWordPartIndex >= 0 ? parts[initialWordPartIndex]?.word ?? null : null);
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { oneHanded, font } = layout;
  const layoutError = font.error || (englishSelection && layout.layoutError);
  const layoutLoading = !layoutError && (font.fontSize === null || (englishSelection && oneHanded === null));
  const [genshinTerm, setGenshinTerm] = useState<LocalGenshinTerm | null>(null);
  const [genshinTermLoading, setGenshinTermLoading] = useState(false);
  const [genshinTermError, setGenshinTermError] = useState('');
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (messageTimer.current) clearTimeout(messageTimer.current);
    };
  }, []);

  const feedback = (text: string) => {
    setMessage(text);
    if (messageTimer.current) clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(''), 1400);
  };
  const copy = async (text: string) => {
    try { await Clipboard.setStringAsync(text); feedback(english ? 'Copied' : '已复制'); }
    catch { setError(english ? 'Copy failed. Try again.' : '复制失败，请重试'); }
  };
  const selectedWords = selected.flatMap((index) => parts[index]?.word ? [parts[index].word!] : []);
  const savedSentenceSource = useMemo(() => sentence.savedSource ?? (sentence.quest ? {
    kind: 'quest' as const,
    questId: sentence.quest.questId,
    version: sentence.quest.version,
    section: sentence.quest.section,
    itemId: sentence.quest.itemId,
  } : null), [sentence.quest, sentence.savedSource]);
  const savedSentenceKey = savedSentenceSource ? savedSentenceSourceKey(savedSentenceSource) : null;
  const savedContentNoun = savedSentenceSource?.kind === 'gameText'
    ? (english ? 'passage' : '片段') : (english ? 'sentence' : '句子');
  const isSentenceSaved = savedSentenceKey ? Boolean(savedSentenceSnapshot.sentences[savedSentenceKey]) : false;
  const phrase = selectedSentencePhrase(parts, selected);
  const phraseEntry = phrase ? lookupSentencePhrase(phrase) : null;
  const canonicalWord = word ? canonicalKnowledgeWord(word) : null;
  const termLookupQuery = phrase && !phraseEntry ? phrase : canonicalWord;
  const pronunciationText = phraseEntry?.phrase || canonicalWord;
  const allowBrowserSpeech = Boolean(selectedWords.length === 1 && canonicalWord && !phraseEntry
    && !isStandardVocabularyWord(canonicalWord)
    && /^[a-z]+(?:[-'][a-z]+)*$/i.test(canonicalWord));
  const pronunciation = useWordPronunciation(pronunciationText, setError, { allowBrowserSpeech });
  const moveLine = (direction: 'previous' | 'next') => {
    const move = navigation?.[direction];
    if (busyRef.current || !move) return;
    pronunciation.stop();
    move();
  };
  const canNavigate = Boolean(navigation?.previous || navigation?.next);
  const swipe = useSentenceSwipe(canNavigate, moveLine);
  const selectWord = (partIndex: number, nextWord: string) => {
    if (busyRef.current || swipe.dragged.current) return;
    pronunciation.stop();
    setWord(nextWord);
    setGenshinTerm(null);
    setGenshinTermError('');
    setGenshinTermLoading(false);
    setError('');
    setSelected((current) => current.includes(partIndex)
      ? current.filter((item) => item !== partIndex)
      : current.length < MAX_SELECTED_WORDS ? [...current, partIndex] : current);
  };
  const favoriteFor = (target: string) => {
    const canonical = canonicalKnowledgeWord(target);
    return favoriteValue(favoriteSnapshot, canonical, changes[canonical] ?? favorites[canonical] ?? false);
  };
  const collectableSelectedWords = !wordStudyEnabled ? [] : [...new Set(selectedWords.map(canonicalKnowledgeWord))].filter((item) =>
    isStandardVocabularyWord(item) && !(genshinTerm && item === canonicalWord));
  const pendingSelectedWords = collectableSelectedWords.filter((item) => !favoriteFor(item));
  const save = async (target: string, favorite: boolean) => {
    const canonical = canonicalKnowledgeWord(target);
    const context = { word: canonical, contextEn: sentence.en, contextZh: sentence.zh };
    await updateQuestWordStudy(!favorite ? { action: 'remove', word: canonical }
      : sentence.studyCard && canonicalKnowledgeWord(sentence.studyCard.word) === canonical
        ? { action: 'add', word: canonical, studyCardId: sentence.studyCard.id }
        : sentence.quest ? { action: 'add', ...context, ...sentence.quest, questVersion: sentence.quest.version }
          : { action: 'add', source: 'sentence', ...context });
    setChanges((current) => ({ ...current, [canonical]: favorite }));
    onFavoriteChange?.(canonical, favorite);
  };
  const toggleFavorite = async () => {
    if (!wordStudyEnabled || !word || genshinTerm || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const favorite = !favoriteFor(word);
      await save(word, favorite);
      feedback(english ? (favorite ? 'Word saved' : 'Word removed') : (favorite ? '已收藏' : '已取消收藏'));
    } catch (caught) { console.warn('[favorites]', caught); setError(english ? 'Could not save. Try again.' : '收藏失败，请重试'); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const favoriteSelected = async () => {
    if (!wordStudyEnabled || busyRef.current || !pendingSelectedWords.length) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const failed = await saveSelectedWords(pendingSelectedWords, (item) => save(item, true));
    setSelected((current) => current.filter((index) => {
      const word = canonicalKnowledgeWord(parts[index]?.word || '');
      return !isStandardVocabularyWord(word) || failed.includes(word);
    }));
    if (failed.length) {
      setWord(failed[0]);
      setError(english ? `Could not save ${failed.length} words. Tap again to retry.` : `${failed.length} 个词收藏失败，保留选中以便重试`);
    }
    else feedback(english ? `Saved ${pendingSelectedWords.length} words` : `已收藏 ${pendingSelectedWords.length} 个标准词`);
    busyRef.current = false;
    setBusy(false);
  };
  const toggleSavedSentence = async () => {
    if (!savedSentenceSource || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await updateSavedSentence(isSentenceSaved ? 'remove' : 'add', savedSentenceSource);
      feedback(english ? (isSentenceSaved ? 'Removed from favorites' : 'Saved to favorites') : isSentenceSaved ? `已取消收藏${savedContentNoun}` : `已收藏${savedContentNoun}`);
    } catch (caught) {
      console.warn('[favorites]', caught); setError(english ? 'Could not save. Try again.' : `收藏${savedContentNoun}失败，请重试`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const entry = canonicalWord ? lookupSentenceWord(canonicalWord) : null;
  const localKnowledge = wordStudyEnabled && canonicalWord ? lookupWordKnowledge(canonicalWord) : null;
  const definition = localKnowledge?.definition || entry?.definition || (canonicalWord ? definitions[canonicalWord] : null);
  const termDisplay = phraseEntry?.phrase || (genshinTerm ? termLookupQuery : null) || canonicalWord;
  useEffect(() => {
    setGenshinTerm(null);
    setGenshinTermError('');
    if (!termLookupQuery || (definition?.trim() && termLookupQuery === canonicalWord)) {
      setGenshinTermLoading(false);
      return;
    }
    let active = true;
    setGenshinTermLoading(true);
    void lookupLocalGenshinTerm(termLookupQuery).then((term) => {
      if (active) setGenshinTerm(term);
    }).catch((caught) => {
      if (active) setGenshinTermError(actionFailure(caught, english ? 'Could not read game terms. Update local content and retry.' : '暂时无法查询专有名词，请重试。'));
    }).finally(() => {
      if (active) setGenshinTermLoading(false);
    });
    return () => { active = false; };
  }, [canonicalWord, definition, english, termLookupQuery]);
  const bilingualText = display.primary ? [display.primary, display.translation].filter(Boolean).join('\n') : '';
  const close = () => { if (!busyRef.current) { pronunciation.stop(); onClose(); } };

  const metrics = font.fontSize !== null ? getQuestReaderTextMetrics(font.fontSize) : null;
  const primaryStyle = [styles.sentence, metrics && font.fontSize !== null && { fontSize: font.fontSize, lineHeight: metrics.primaryLineHeight }];
  const sentenceView = metrics && <View key="sentence" testID="sentence-panel-sentence" {...swipe.handlers}
    style={[styles.sentenceArea, englishSelection && (oneHanded ? styles.reachableSentence : { maxHeight: word ? '46%' : '75%' })]}>
    <Animated.ScrollView style={[styles.sentenceTextScroll, swipe.style]} contentContainerStyle={styles.sentenceTextContent} nestedScrollEnabled>
      {englishSelection ? <Text testID="sentence-primary" style={primaryStyle}>{parts.map((part, index) => <Text key={index}
        onPress={part.word ? () => selectWord(index, part.word!) : undefined}
        style={part.word
          ? [styles.word, selected.includes(index) && styles.selected, part.word === word && styles.current]
          : styles.punctuation}
      >{part.text}</Text>)}</Text> : display.primary
        ? <Text selectable testID="sentence-primary" style={primaryStyle}>{display.primary}</Text>
        : <Text accessibilityRole="alert" style={styles.error}>{english ? 'This line is unavailable in the selected language.' : `本地未收录这句的${display.label}文本。`}</Text>}
      {!!display.translation && <Text selectable testID="sentence-translation" style={[styles.translation, {
        fontSize: metrics.translationFontSize, lineHeight: metrics.translationLineHeight,
      }]}>{display.translation}</Text>}
    </Animated.ScrollView>
  </View>;
  const wordDetail = word ? <View key="definition" testID="sentence-panel-definition" style={styles.wordCard}>
    <View style={styles.wordHeader}>
      <View style={styles.wordHeading}>
        <Text selectable style={styles.title}>{termDisplay}</Text>
        {phraseEntry ? <Text style={styles.phraseBadge}>{english ? 'Phrase' : '短语'}</Text> : null}
      </View>
      <View style={styles.actions}>
        {pronunciation.available && <DialoguePlaybackButton source={pronunciation.source} isPlaying={pronunciation.playing} loading={pronunciation.loading} accessibilityLabel={english ? `${pronunciation.playing ? 'Stop' : 'Play'} pronunciation of ${pronunciationText}` : `${pronunciation.playing ? '停止' : '播放'} ${pronunciationText} 的${pronunciation.source === 'speech' ? '系统发音' : '发音'}`} onPress={() => void pronunciation.toggle()} />}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? `Copy ${termDisplay}` : `复制${phraseEntry || (genshinTerm && termLookupQuery !== canonicalWord) ? '短语' : '单词'} ${termDisplay}`} onPress={() => void copy(termDisplay || '')} style={styles.iconButton}><Ionicons name="copy-outline" size={20} color={colors.primary} /></TouchableOpacity>
        {wordStudyEnabled && !phraseEntry && !genshinTerm && canonicalWord && isStandardVocabularyWord(canonicalWord) ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? `${favoriteFor(word) ? 'Remove' : 'Save'} ${canonicalWord}` : `${favoriteFor(word) ? '取消收藏' : '收藏'} ${canonicalWord}`} accessibilityState={{ selected: favoriteFor(word), disabled: busy }} disabled={busy} onPress={() => void toggleFavorite()} style={[styles.iconButton, busy && styles.disabled]}><FavoriteIcon selected={favoriteFor(word)} /></TouchableOpacity> : null}
      </View>
    </View>
    <ScrollView key={phraseEntry?.phrase || canonicalWord} style={styles.definitionScroll} contentContainerStyle={styles.definitionContent} nestedScrollEnabled keyboardShouldPersistTaps="handled">
      <WordKnowledge
        compact
        showMissingPhonetic={!phraseEntry && !genshinTerm}
        phonetic={phraseEntry?.phonetic || localKnowledge?.phonetic || entry?.phonetic}
        partOfSpeech={phraseEntry?.partOfSpeech || localKnowledge?.partOfSpeech || entry?.partOfSpeech}
        definition={phraseEntry?.definition || (genshinTerm && termLookupQuery !== canonicalWord ? genshinTerm.zh : null) || definition || genshinTerm?.zh || (english
          ? genshinTermLoading ? 'Looking up a Genshin term…' : pronunciation.available ? 'No local definition. You can still play or copy this word.' : 'No local definition.'
          : genshinTermLoading ? '正在查询原神专有名词…' : pronunciation.available ? '本地词典暂未收录，仍可发音和复制' : '本地词典暂未收录')}
        learningNotes={phraseEntry ? [] : localKnowledge?.learningNotes}
        frequency={phraseEntry ? undefined : localKnowledge?.frequency}
      />
      {genshinTerm ? <View style={styles.genshinTermAttribution}><Text style={styles.genshinTermBadge}>{english ? 'Genshin term' : '原神专有名词'}</Text>{wordStudyEnabled ? <Text style={styles.hint}>{english ? 'This term is for reference only.' : '此术语仅供查阅，不支持收藏和学习'}</Text> : null}{genshinTerm.notesZh ? <Text style={styles.hint}>{genshinTerm.notesZh}</Text> : null}</View> : null}
      {!!genshinTermError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{genshinTermError}</Text> : null}
      {wordStudyEnabled && !phraseEntry && !genshinTerm && canonicalWord && !isStandardVocabularyWord(canonicalWord) ? <Text style={styles.hint}>{english ? 'This word is for reference only.' : '扩展词仅供查词，不支持收藏和学习'}</Text> : null}
    </ScrollView>
  </View> : <View key="definition" testID="sentence-panel-definition" style={styles.emptyDetail}><Text style={styles.hint}>{english ? 'Select a word to see its definition.' : oneHanded ? '点下方句子中的单词，在这里查看释义' : '选中单词后，释义将显示在这里'}</Text></View>;

  const follow = useFollowPanel(sentence.en, sentence.follow, close, pronunciation.stop);
  useLayoutEffect(() => { setHidden(Boolean(follow.hideModal)); }, [setHidden, follow.hideModal]);
  const closePanel = useMemo(() => posterOpen ? () => setPosterOpen(false) : follow.back, [posterOpen, follow.back]);
  useLayoutEffect(() => {
    requestClose.current = closePanel;
    return () => { requestClose.current = onClose; };
  }, [requestClose, closePanel, onClose]);
  function lineButton(direction: 'previous' | 'next') {
    const previous = direction === 'previous';
    const disabled = busy || !navigation?.[direction];
    const label = english ? (previous ? 'Previous sentence' : 'Next sentence') : previous ? '上一句' : '下一句';
    return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled }} disabled={disabled} style={[styles.iconButton, disabled && styles.disabled]}
      onPress={() => moveLine(direction)}>
      <ReaderControlIcon kind={previous ? 'back' : 'forward'} color={disabled ? colors.mutedForeground : colors.primary} />
    </TouchableOpacity>;
  }
  return <View style={styles.backdrop}>
      <Pressable accessibilityLabel={english ? (posterOpen ? 'Close preview' : 'Close word lookup') : posterOpen ? '关闭分享预览' : '关闭选词面板'} style={StyleSheet.absoluteFill} onPress={closePanel} />
      <View testID="sentence-word-panel" accessibilityViewIsModal style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        {posterOpen ? <SentencePosterPreview sentence={sentence} source={savedSentenceSource} onBack={closePanel} /> : follow.view ?? <>
        <View style={styles.row}>
          <Text style={[styles.title, !title && styles.panelTitle]}>{title ?? (english ? (englishSelection ? 'Lookup' : 'Text') : englishSelection ? '例句选词' : '原句')}</Text>
          <View style={styles.headerActions}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Copy text' : display.translation ? '复制双语句子' : `复制${display.label}原文`} disabled={!bilingualText} onPress={() => void copy(bilingualText)} style={[styles.iconButton, styles.headerIcon, !bilingualText && styles.disabled]}>
              <Ionicons name="copy-outline" size={20} color={colors.primary} />
            </TouchableOpacity>
            {savedSentenceSource ? <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={english ? `${isSentenceSaved ? 'Remove' : 'Save'} ${savedContentNoun}` : isSentenceSaved ? `取消收藏${savedContentNoun}` : `收藏${savedContentNoun}`}
              accessibilityState={{ selected: isSentenceSaved, disabled: busy }}
              disabled={busy}
              onPress={() => void toggleSavedSentence()}
              style={[styles.iconButton, styles.headerIcon, busy && styles.disabled]}
            ><FavoriteIcon selected={isSentenceSaved} /></TouchableOpacity> : null}
            {canExportSentencePoster && bilingualText ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Share sentence image' : '分享句子图片'} disabled={busy}
              onPress={() => setPosterOpen(true)} style={[styles.iconButton, styles.headerIcon, busy && styles.disabled]}>
              <Ionicons name="share-social-outline" size={21} color={colors.primary} />
            </TouchableOpacity> : null}
            {Platform.OS === 'web' && savedSentenceSource?.kind === 'quest' ? <TouchableOpacity
              accessibilityRole="button" accessibilityLabel={english ? 'Copy link to this sentence' : '复制原句链接'} disabled={busy || !display.primary}
              onPress={() => {
                const href = presentation === DEFAULT_SENTENCE_PRESENTATION
                  ? sharedSentenceReaderHref(savedSentenceSource)
                  : `${SHARED_SENTENCE_PATH}?${new URLSearchParams(sharedSentenceParams(savedSentenceSource, presentation))}`;
                void copy(new URL(href, window.location.origin).href);
              }}
              style={[styles.iconButton, styles.headerIcon, busy && styles.disabled]}
            ><Ionicons name="link-outline" size={21} color={colors.primary} /></TouchableOpacity> : null}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close word lookup' : '关闭选词面板'} onPress={close} disabled={busy} style={[styles.iconButton, styles.headerIcon, busy && styles.disabled]}><Ionicons name="close" size={24} color={colors.mutedForeground} /></TouchableOpacity>
          </View>
        </View>
        {englishSelection || canNavigate ? <Text style={[styles.hint, styles.lookupHint]}>
          {englishSelection && (english ? 'Tap a word or select adjacent words for a phrase.' : '点词查义，连续选词识别短语')}
          {englishSelection && canNavigate && ' · '}
          {canNavigate && (english ? 'Swipe the sentence to change lines.' : '左右滑动切句')}
        </Text> : null}
        <View style={styles.content}>
          {layoutLoading ? <View style={styles.emptyDetail}><ActivityIndicator color={colors.primary} accessibilityLabel={english ? 'Loading reading preferences' : '正在读取阅读设置'} /></View>
            : layoutError ? null : !englishSelection ? sentenceView : oneHanded ? [wordDetail, sentenceView] : [sentenceView, wordDetail]}
        </View>
        {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
        {!!layoutError && <View style={styles.layoutError}>
          <Text accessibilityLiveRegion="polite" style={[styles.error, { flex: 1 }]}>{layoutError}</Text>
          <TouchableOpacity accessibilityRole="button" disabled={layoutLoading} onPress={font.error ? font.retry : layout.retry} style={styles.iconButton}><Text style={styles.saveText}>{english ? 'Retry' : '重试'}</Text></TouchableOpacity>
        </View>}
        <View testID="sentence-panel-footer" style={styles.footer}>
          {(canNavigate || sentence.playback) && <View style={[styles.actions, canNavigate && styles.lineControls]}>
            {canNavigate && lineButton('previous')}
            {sentence.playback && <View style={styles.voiceButton}>
              <SavedVoiceAudioButton {...sentence.playback} locale={locale} onErrorChange={(message) => setError(message ?? '')} />
            </View>}
            {canNavigate && lineButton('next')}
          </View>}
          {follow.open ? <TouchableOpacity accessibilityRole="button" disabled={busy} style={[styles.batchSave, busy && styles.disabled]} onPress={follow.open}>
            <Text style={styles.saveText}>{english ? 'Speaking score' : '跟读评分'}</Text>
          </TouchableOpacity> : null}
          {wordStudyEnabled && !genshinTerm && collectableSelectedWords.length > 1 && <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? (busy ? 'Saving words…' : pendingSelectedWords.length ? `Save ${pendingSelectedWords.length} selected words` : 'All words saved') : busy ? '正在收藏所选单词' : pendingSelectedWords.length ? `收藏所选 ${pendingSelectedWords.length} 个未收藏的单词` : '所选单词已全部收藏'} accessibilityState={{ selected: !pendingSelectedWords.length, disabled: busy || !pendingSelectedWords.length }} disabled={busy || !pendingSelectedWords.length} onPress={() => void favoriteSelected()} style={[styles.batchSave, busy && styles.disabled]}>
            <FavoriteIcon selected={!pendingSelectedWords.length} loading={busy} size={20} />
            {pendingSelectedWords.length > 0 && <Text style={styles.saveText}>{pendingSelectedWords.length}</Text>}
          </TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Done' : '完成选词，关闭面板'} disabled={busy} onPress={close} style={[styles.doneButton, busy && styles.disabled]}><Text style={styles.saveText}>{english ? 'Done' : '完成'}</Text></TouchableOpacity>
        </View>
        {!!message && <View pointerEvents="none" style={[styles.feedbackToast, { bottom: Math.max(insets.bottom, spacing.md) + 52 + spacing.sm }]}><Text accessibilityLiveRegion="polite" style={styles.feedback}>{message}</Text></View>}
        </>}
      </View>
    </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0006', justifyContent: 'flex-end' },
  sheet: { height: '94%', backgroundColor: colors.surface, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexShrink: 1, fontSize: 20, fontWeight: '600', color: colors.foreground },
  panelTitle: { flexShrink: 0 },
  hint: { fontSize: 13, color: colors.mutedForeground },
  content: { flex: 1, minHeight: 0, gap: spacing.md },
  sentence: { color: colors.foreground },
  sentenceArea: { flexShrink: 1, minHeight: 0, overflow: 'hidden', paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  reachableSentence: { minHeight: '42%', maxHeight: '58%', flexShrink: 0, borderBottomWidth: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.sm },
  sentenceTextScroll: { minHeight: 0 },
  sentenceTextContent: { gap: spacing.sm },
  punctuation: { color: colors.foreground, fontWeight: '400' },
  word: { textDecorationLine: 'underline', textDecorationColor: colors.border },
  selected: { backgroundColor: colors.primarySoft, color: colors.foreground },
  current: { color: colors.foreground, fontWeight: '700' },
  translation: { color: colors.mutedForeground },
  lookupHint: { lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  headerActions: { flexDirection: 'row', flexGrow: 1, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  headerIcon: { flexBasis: 40, flexGrow: 1, maxWidth: 44 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // Keep the next button stationary when passing an unvoiced line.
  lineControls: { width: 44 + 46 + 44, justifyContent: 'space-between' },
  wordCard: { flex: 1, minHeight: 0, borderRadius: surfaceRadius.card, paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.sm, gap: spacing.xs, backgroundColor: colors.background },
  wordHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  wordHeading: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'flex-start', gap: spacing.xs },
  definitionScroll: { flex: 1, minHeight: 0 },
  definitionContent: { paddingBottom: spacing.sm },
  emptyDetail: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  phraseBadge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', color: colors.primaryDark, backgroundColor: colors.primarySoft, fontSize: 11, fontWeight: '600' },
  genshinTermBadge: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', color: colors.primaryDark, backgroundColor: colors.primarySoft, fontSize: 11, fontWeight: '600' },
  genshinTermAttribution: { gap: spacing.xs, paddingTop: spacing.xs },
  batchSave: { minWidth: 64, height: 44, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  saveText: { color: colors.primary, fontWeight: '600' },
  voiceButton: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.xs },
  doneButton: { marginLeft: 'auto', minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primarySoft, paddingHorizontal: spacing.lg },
  layoutError: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disabled: { opacity: 0.45 },
  feedbackToast: { position: 'absolute', alignSelf: 'center', maxWidth: '90%', borderRadius: borderRadius.full, backgroundColor: colors.foreground, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  feedback: { color: colors.background, textAlign: 'center', fontSize: 13 },
  error: { color: colors.mutedForeground, fontSize: 13 },
});
