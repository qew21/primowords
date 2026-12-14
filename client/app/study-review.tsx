import { useAppPreferences } from '../lib/app-preferences';
import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAudioPlayer } from 'expo-audio';
import * as Speech from '../lib/short-speech';
import { getLocalAudioUri } from '../lib/audio-cache';
import { deviceSpeechEnabled, hasWordRecording } from '../lib/recording-availability';
import { readTodayStudyHistory } from '../lib/study-cache';
import { createStudyWordAudio } from '../lib/study-word-audio';
import { recordAppLog } from '../lib/app-logger';
import { isLocalStudyCardEligible } from '../lib/study-word-content';
import { studyDateKey, studyDayEnd } from '../../shared/study-day';
import { shufflePracticeOptions, todayStudiedHistory } from '../lib/dialogue-cloze';
import type { TodayStudyResponse } from '../types/anki';
import {
  answerQuickReviewCard,
  createQuickReviewQueue,
  findNextQuickReviewIndex,
  type QuickReviewCard,
  type QuickReviewResult,
  type StudySessionHistoryCard,
} from '../../shared/study-session';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { useSafeBack } from '../hooks/useSafeBack';
import { StudyDefinition } from '../components/StudyDefinition';
import { lookupStudyDefinitions } from '../lib/study-definitions';

type StudyCard = TodayStudyResponse['cards'][number];
type HistoryCard = StudySessionHistoryCard<StudyCard>;
type MeaningQuestion = { card: StudyCard; answer: string; options: string[] };
type ReviewView = 'list' | 'detail' | 'quiz' | 'meaning' | 'complete';

function cleanField(value: string | undefined | null) {
  return (value || '')
    .replace(/\[sound:[^\]]+]/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cardWord(card: StudyCard) {
  return cleanField(card.fields?.[0] || card.front);
}

function cardPhonetic(card: StudyCard) {
  return cleanField(card.fields?.[1]);
}

function cardDefinition(card: StudyCard) {
  if (card.study.kind !== 'phrase') return lookupStudyDefinitions(cardWord(card))?.brief ?? '';
  return cleanField(card.fields?.[3] || card.back);
}

const reviewLabels = {
  zh: {
    list: '今日学习单', detail: '学习回顾', quiz: '翻卡自测', complete: '自测完成', meaning: '词义选择',
    choice: '语境选词', typing: '台词填空', retry: '重试', back: '返回', returnToList: '返回今日词单',
    new: '今日新学', review: '今日复习', pronunciation: '发音', play: '播放发音', definition: '释义',
    noDefinition: '暂无释义', example: '例句', showAnswer: '显示答案',
    forgot: '忘记', fuzzy: '模糊', remembered: '记得', afterThree: '隔 3 个词', afterEight: '隔 8 个词', done: '本轮完成',
    correct: '答对了', answer: '正确答案', results: '查看本轮结果', next: '下一题',
  },
  en: {
    list: 'Today’s list', detail: 'Review', quiz: 'Flashcards', complete: 'Quiz complete', meaning: 'Word meanings',
    choice: 'Words in context', typing: 'Fill in the blank', retry: 'Retry', back: 'Back', returnToList: 'Back to today’s list',
    new: 'New today', review: 'Reviewed today', pronunciation: 'Listen', play: 'Listen', definition: 'Meaning',
    noDefinition: 'No definition available', example: 'Example', showAnswer: 'Show answer',
    forgot: 'Forgot', fuzzy: 'Unsure', remembered: 'Got it', afterThree: 'After 3 cards', afterEight: 'After 8 cards', done: 'Done for now',
    correct: 'Correct', answer: 'Correct answer', results: 'See results', next: 'Next',
  },
};

export default function StudyReviewScreen() {
  const { locale } = useAppPreferences();
  const zh = locale === 'zh';
  const labels = reviewLabels[locale];
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const navigation = useNavigation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { deckId } = useLocalSearchParams<{ deckId?: string }>();
  const listRef = useRef<FlatList<HistoryCard>>(null);
  const listOffset = useRef(0);
  const [history, setHistory] = useState<HistoryCard[]>([]);
  const [quizHistory, setQuizHistory] = useState<HistoryCard[]>([]);
  const [meaningRound, setMeaningRound] = useState<MeaningQuestion[]>([]);
  const [meaningAnswers, setMeaningAnswers] = useState<string[]>([]);
  const [meaningIndex, setMeaningIndex] = useState(0);
  const [view, setView] = useState<ReviewView>('list');
  const [selected, setSelected] = useState<HistoryCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [quizCards, setQuizCards] = useState<Array<QuickReviewCard<StudyCard>>>([]);
  const [quizAnsweredCount, setQuizAnsweredCount] = useState(0);
  const [quizRememberedCount, setQuizRememberedCount] = useState(0);
  const [answerVisible, setAnswerVisible] = useState(false);
  const [dateKey, setDateKey] = useState(() => studyDateKey(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [pronunciationError, setPronunciationError] = useState<string | null>(null);
  const [missingWordRecording, setMissingWordRecording] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pronunciationPlayer = useAudioPlayer(null, { downloadFirst: false });
  const stopPronunciationPlayer = useCallback(() => {
    try { pronunciationPlayer.pause(); } catch {}
  }, [pronunciationPlayer]);
  const stopAudio = useCallback(() => {
    stopPronunciationPlayer();
    return Speech.stop();
  }, [stopPronunciationPlayer]);
  const wordAudio = useMemo(() => createStudyWordAudio({
    load: async ({ filename, word }) => {
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      return getLocalAudioUri(filename, word);
    },
    recording: (uri, callbacks) => {
      let started = false;
      const listener = pronunciationPlayer.addListener('playbackStatusUpdate', status => {
        if (status.playing && !started) { started = true; callbacks.onStart(); }
        if (status.didJustFinish && started) callbacks.onDone();
      });
      try {
        pronunciationPlayer.replace({ uri });
        pronunciationPlayer.play();
      } catch (caught) { listener.remove(); throw caught; }
      return () => listener.remove();
    },
    speech: deviceSpeechEnabled ? (word, callbacks) => Speech.speak(word, {
      language: 'en-US', rate: 0.9, onStart: callbacks.onStart, onDone: callbacks.onDone,
      onStopped: callbacks.onCancel, onError: callbacks.onError,
    }) : undefined,
    stop: stopAudio,
    report: ({ word }, event) => {
      if (event.phase === 'loading' || event.phase === 'recording' || event.phase === 'speech') setPronunciationError(null);
      if (event.phase === 'failed') {
        if (!deviceSpeechEnabled && event.reason === 'no-recording') setMissingWordRecording(word);
        else setPronunciationError(event.error instanceof Error ? event.error.message : (zh ? '发音失败，请重试。' : 'Could not play the pronunciation. Try again.'));
      }
    },
  }), [pronunciationPlayer, stopAudio, zh]);
  const retryLoad = useCallback(() => {
    setLoading(true); setError(null);
    setAttempt(value => value + 1);
  }, []);

  const expireDay = useCallback(() => {
    setView('list'); setSelected(null); setAnswerVisible(false);
    setHistory([]);
    setQuizHistory([]);
    setMeaningRound([]); setMeaningAnswers([]); setMeaningIndex(0);
    setDateKey(studyDateKey(new Date()));
    retryLoad();
  }, [retryLoad]);

  useFocusEffect(useCallback(() => {
    const checkDay = () => { if (studyDateKey(new Date()) !== dateKey) expireDay(); };
    checkDay();
    const timer = setTimeout(checkDay, Math.max(1, studyDayEnd(studyDateKey()) + 50 - Date.now()));
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') checkDay(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [dateKey, expireDay]));

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!deckId) throw new Error(zh ? '未指定学习词库，请返回学习页重新打开今日词单。' : 'No deck selected. Reopen today’s list from Study.');
      const items = todayStudiedHistory(await readTodayStudyHistory(deckId), dateKey);
      const eligible = items.filter(item => isLocalStudyCardEligible(item.card));
      if (!active) return;
      setHistory(items);
      setQuizHistory(eligible);
    })().catch(caught => {
      if (active) { setHistory([]); setError(caught instanceof Error ? caught.message : (zh ? '今日学习记录读取失败，请重试。' : 'Could not load today’s activity. Try again.')); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [deckId, dateKey, attempt, zh]);

  useEffect(() => () => wordAudio.cancel(), [wordAudio]);

  useFocusEffect(useCallback(() => () => {
    void wordAudio.stop().catch(caught => recordAppLog('warn', ['[study-review-audio] stop failed', caught]));
  }, [wordAudio]));

  const orderedHistory = useMemo(
    () => createQuickReviewQueue(history).map((item) => ({
      card: item.card,
      source: item.source,
      latestDifficulty: item.latestDifficulty,
      answeredAt: item.answeredAt,
    })),
    [history],
  );
  const newCount = orderedHistory.filter((item) => item.source === 'new').length;
  const oldCount = orderedHistory.length - newCount;
  const quizEligibleCount = quizHistory.length;
  const meaningCards = useMemo(() => quizHistory.flatMap(({ card }) => {
    if (card.study.kind === 'phrase') return [];
    const answer = cardDefinition(card).trim();
    return answer ? [{ card, answer }] : [];
  }), [quizHistory]);
  const meaningPool = useMemo(() => [...new Set(meaningCards.map(item => item.answer))], [meaningCards]);
  const meaningQuestion = meaningRound[meaningIndex];
  const meaningAnswer = meaningAnswers[meaningIndex];
  const quizIndex = findNextQuickReviewIndex(quizCards, quizAnsweredCount);
  const quizItem = quizIndex >= 0 ? quizCards[quizIndex] : null;

  const returnToList = useCallback(() => {
    void wordAudio.stop().catch(caught => recordAppLog('warn', ['[study-review-audio] stop failed', caught]));
    setView('list');
    setSelected(null);
    setAnswerVisible(false);
    requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: listOffset.current, animated: false }));
  }, [wordAudio]);

  const goBack = useSafeBack(useCallback(() => {
    if (view === 'list') return false;
    returnToList();
    return true;
  }, [returnToList, view]));

  useFocusEffect(useCallback(() => navigation.addListener('beforeRemove', (event) => {
    if (view === 'list' || !['GO_BACK', 'POP', 'POP_TO_TOP'].includes(event.data.action.type)) return;
    event.preventDefault();
    returnToList();
  }), [navigation, returnToList, view]));

  const openDetail = (item: HistoryCard) => {
    setSelected(item);
    setView('detail');
  };

  const startQuiz = () => {
    if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
    setQuizCards(createQuickReviewQueue(quizHistory));
    setQuizAnsweredCount(0);
    setQuizRememberedCount(0);
    setAnswerVisible(false);
    setView('quiz');
  };

  const startMeaningReview = () => {
    if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
    if (meaningPool.length < 2) return;
    setMeaningRound(shufflePracticeOptions(meaningCards).slice(0, 10).map(item => {
      const distractors = shufflePracticeOptions(meaningPool.filter(answer => answer !== item.answer)).slice(0, 3);
      return { ...item, options: shufflePracticeOptions([item.answer, ...distractors]) };
    }));
    setMeaningAnswers([]);
    setMeaningIndex(0);
    setView('meaning');
  };

  const openDialoguePractice = (mode: 'choice' | 'typing') => {
    if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
    if (deckId) router.push({ pathname: '/study-cloze', params: { deckId, mode } });
  };

  const answerQuiz = (result: QuickReviewResult) => {
    if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
    if (!quizItem || quizIndex < 0) return;
    const update = answerQuickReviewCard(quizCards, quizIndex, quizAnsweredCount, result);
    setQuizCards(update.cards);
    setQuizAnsweredCount(update.answeredCount);
    if (result === 'remembered') setQuizRememberedCount((current) => current + 1);
    setAnswerVisible(false);
    if (update.cards.length === 0) setView('complete');
  };

  const canPlayWord = (card: StudyCard) => card.study.kind !== 'phrase'
    && cardWord(card) !== missingWordRecording && hasWordRecording(cardWord(card), card.audio?.[0]);

  const speak = (card: StudyCard) => {
    if (!canPlayWord(card)) return;
    const word = cardWord(card);
    if (word) void wordAudio.play({ word, filename: card.audio?.[0] || '' });
  };

  const meaningScore = meaningAnswers.filter((answer, index) => answer === meaningRound[index]?.answer).length;

  return <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={labels.back} onPress={goBack} style={styles.backButton}><Text style={styles.backText}>‹</Text></TouchableOpacity>
      <View style={styles.headerCopy}><Text style={styles.title}>{labels[view]}</Text><Text style={styles.subtitle}>{zh ? '新学' : 'New'} {newCount} · {zh ? '复习' : 'Review'} {oldCount}</Text></View>
    </View>

    {loading ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : null}
    {!loading && error ? <View style={styles.errorBox}><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text><TouchableOpacity accessibilityRole="button" onPress={retryLoad} style={styles.quizButton}><Text style={styles.quizButtonText}>{labels.retry}</Text></TouchableOpacity></View> : null}
    {pronunciationError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.audioError}>{pronunciationError}</Text> : null}

    {!loading && !error && view === 'list' ? <>
      <View style={styles.introCard}>
        <Text style={styles.introTitle}>{zh ? `今天学习了 ${orderedHistory.length} 个条目` : `${orderedHistory.length} ${orderedHistory.length === 1 ? 'item' : 'items'} studied today`}</Text>
        <Text style={styles.introText}>{zh ? '以下练习只记录本轮结果。熟练度和下次复习时间保持不变。' : 'Practice scores apply to this round only. Your mastery and review schedule stay the same.'}</Text>
        {quizEligibleCount > 0 ? <View style={styles.practiceActions}>
          <TouchableOpacity accessibilityRole="button" onPress={startQuiz} style={styles.quizButton}><Text style={styles.quizButtonText}>{labels.quiz}</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: meaningPool.length < 2 }} disabled={meaningPool.length < 2} onPress={startMeaningReview} style={[styles.quizButton, meaningPool.length < 2 && styles.disabled]}><Text style={styles.quizButtonText}>{labels.meaning}</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" onPress={() => openDialoguePractice('choice')} style={styles.quizButton}><Text style={styles.quizButtonText}>{labels.choice}</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" onPress={() => openDialoguePractice('typing')} style={styles.quizButton}><Text style={styles.quizButtonText}>{labels.typing}</Text></TouchableOpacity>
        </View> : null}
        {quizEligibleCount > 0 && meaningPool.length < 2 ? <Text style={styles.introText}>{zh ? '词义选择至少需要两个不同释义。' : 'You need at least two different meanings for this quiz.'}</Text> : null}
      </View>
      <FlatList
        ref={listRef}
        style={styles.flex}
        data={orderedHistory}
        keyExtractor={(item) => String(item.card.id)}
        onScroll={(event) => { listOffset.current = event.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={80}
        contentContainerStyle={styles.list}
        renderItem={({ item, index }) => {
          const previous = orderedHistory[index - 1];
          const showSection = index === 0 || previous?.source !== item.source;
          return <View>
            {showSection ? <Text style={styles.sectionTitle}>{item.source === 'new' ? `${labels.new} · ${newCount}` : `${labels.review} · ${oldCount}`}</Text> : null}
            <TouchableOpacity onPress={() => openDetail(item)} activeOpacity={0.8} style={styles.wordCard}>
              <View style={styles.wordCopy}><Text style={styles.word}>{cardWord(item.card)}</Text>{cardPhonetic(item.card) ? <Text style={styles.phonetic}>{cardPhonetic(item.card)}</Text> : null}</View>
              {item.card.study.kind !== 'phrase' ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${zh ? '播放' : 'Play'} ${cardWord(item.card)}`} onPress={(event) => { event.stopPropagation(); speak(item.card); }} style={styles.speakButton}><Text style={styles.speakText}>{labels.pronunciation}</Text></TouchableOpacity> : null}
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          </View>;
        }}
        ListEmptyComponent={<Text style={styles.empty}>{zh ? '今天还没有可回顾的单词。' : 'No words to review yet today.'}</Text>}
      />
    </> : null}

    {!loading && view === 'detail' && selected ? <ScrollView style={styles.flex} contentContainerStyle={styles.detailContent}>
      <View style={styles.detailCard}>
        <View style={styles.detailWordRow}><View style={styles.detailWordCopy}><Text style={styles.detailWord}>{cardWord(selected.card)}</Text>{cardPhonetic(selected.card) ? <Text style={styles.detailPhonetic}>{cardPhonetic(selected.card)}</Text> : null}</View>{canPlayWord(selected.card) ? <TouchableOpacity onPress={() => speak(selected.card)} style={styles.detailSpeak}><Text style={styles.detailSpeakText}>{labels.play}</Text></TouchableOpacity> : null}</View>
        {cardDefinition(selected.card) ? <View style={styles.definitionCard}><Text style={styles.blockLabel}>{labels.definition}</Text>{selected.card.study.kind === 'phrase' ? <Text style={styles.definition}>{cardDefinition(selected.card)}</Text> : <StudyDefinition key={selected.card.id} word={cardWord(selected.card)} textStyle={styles.definition} />}</View> : null}
        {cleanField(selected.card.fields[4]) ? <View style={styles.exampleCard}><Text style={styles.blockLabel}>{labels.example}</Text><Text style={styles.exampleEn}>{cleanField(selected.card.fields[4])}</Text>{cleanField(selected.card.fields[5]) ? <Text style={styles.exampleZh}>{cleanField(selected.card.fields[5])}</Text> : null}</View> : null}
      </View>
      <TouchableOpacity onPress={returnToList} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>{labels.returnToList}</Text></TouchableOpacity>
    </ScrollView> : null}

    {!loading && view === 'quiz' && quizItem ? <ScrollView style={styles.flex} contentContainerStyle={styles.quizShell}>
      <View style={styles.quizMetaRow}><Text style={styles.quizMeta}>{zh ? '已记得' : 'Recalled'} {quizRememberedCount}/{quizEligibleCount}</Text><Text style={styles.quizMeta}>{zh ? '本轮作答' : 'Attempts'} {quizAnsweredCount}</Text></View>
      <View style={styles.quizCard}>
        <Text style={styles.quizSource}>{quizItem.source === 'new' ? labels.new : labels.review}</Text>
        <Text style={styles.quizWord}>{cardWord(quizItem.card)}</Text>
        {cardPhonetic(quizItem.card) ? <Text style={styles.quizPhonetic}>{cardPhonetic(quizItem.card)}</Text> : null}
        {canPlayWord(quizItem.card) ? <TouchableOpacity onPress={() => speak(quizItem.card)} style={styles.inlineSpeak}><Text style={styles.inlineSpeakText}>{labels.play}</Text></TouchableOpacity> : null}
        {answerVisible ? <View style={styles.quizAnswer}><Text style={styles.blockLabel}>{labels.definition}</Text>{quizItem.card.study.kind === 'phrase' ? <Text style={styles.definition}>{cardDefinition(quizItem.card) || labels.noDefinition}</Text> : <StudyDefinition key={`${quizItem.card.id}-${quizAnsweredCount}`} word={cardWord(quizItem.card)} textStyle={styles.definition} />}</View> : <TouchableOpacity onPress={() => setAnswerVisible(true)} style={styles.revealButton}><Text style={styles.revealButtonText}>{labels.showAnswer}</Text></TouchableOpacity>}
      </View>
      {answerVisible ? <View style={styles.ratingRow}>
        <TouchableOpacity onPress={() => answerQuiz('forgot')} style={[styles.ratingButton, styles.forgotButton]}><Text style={styles.ratingLabel}>{labels.forgot}</Text><Text style={styles.ratingHint}>{labels.afterThree}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => answerQuiz('fuzzy')} style={[styles.ratingButton, styles.fuzzyButton]}><Text style={styles.ratingLabel}>{labels.fuzzy}</Text><Text style={styles.ratingHint}>{labels.afterEight}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => answerQuiz('remembered')} style={[styles.ratingButton, styles.rememberButton]}><Text style={styles.ratingLabel}>{labels.remembered}</Text><Text style={styles.ratingHint}>{labels.done}</Text></TouchableOpacity>
      </View> : null}
      <Text style={styles.quizNotice}>{zh ? '本轮反馈只调整翻卡顺序，熟练度和复习计划保持不变。' : 'Ratings only change the card order in this round.'}</Text>
    </ScrollView> : null}

    {!loading && view === 'meaning' ? <ScrollView style={styles.flex} contentContainerStyle={styles.detailContent}>
      {meaningQuestion ? <>
        <Text style={styles.quizMeta}>{zh ? `第 ${meaningIndex + 1} / ${meaningRound.length} 题` : `Question ${meaningIndex + 1} of ${meaningRound.length}`}</Text>
        <View style={styles.quizCard}>
          <Text style={styles.blockLabel}>{zh ? '选出这个词最接近的意思' : 'Choose the closest meaning'}</Text>
          <Text style={styles.quizWord}>{cardWord(meaningQuestion.card)}</Text>
          {canPlayWord(meaningQuestion.card) ? <TouchableOpacity accessibilityRole="button" onPress={() => speak(meaningQuestion.card)} style={styles.inlineSpeak}><Text style={styles.inlineSpeakText}>{labels.play}</Text></TouchableOpacity> : null}
        </View>
        {meaningQuestion.options.map(option => <TouchableOpacity key={option} accessibilityRole="button"
          disabled={meaningAnswer !== undefined} accessibilityState={{ disabled: meaningAnswer !== undefined, selected: meaningAnswer === option }}
          onPress={() => {
            if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
            setMeaningAnswers(previous => previous.length === meaningIndex ? [...previous, option] : previous);
          }} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>{option}</Text></TouchableOpacity>)}
        {meaningAnswer !== undefined ? <View accessibilityLiveRegion="polite">
          <Text style={styles.definition}>{meaningAnswer === meaningQuestion.answer ? labels.correct : labels.answer} · {meaningQuestion.answer}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => {
            if (studyDateKey(new Date()) !== dateKey) { expireDay(); return; }
            void wordAudio.stop().catch(caught => recordAppLog('warn', ['[study-review-audio] stop failed', caught]));
            setMeaningIndex(meaningIndex + 1);
          }} style={styles.revealButton}><Text style={styles.revealButtonText}>{meaningIndex + 1 === meaningRound.length ? labels.results : labels.next}</Text></TouchableOpacity>
        </View> : null}
      </> : <View style={styles.completeCard}>
        <Text style={styles.completeTitle}>{zh ? '词义练习完成' : 'Word meanings complete'}</Text>
        <Text style={styles.completeText}>{zh ? `答对 ${meaningScore} / ${meaningRound.length} 题` : `${meaningScore} of ${meaningRound.length} correct`}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={returnToList} style={styles.revealButton}><Text style={styles.revealButtonText}>{labels.returnToList}</Text></TouchableOpacity>
      </View>}
    </ScrollView> : null}

    {!loading && view === 'complete' ? <View style={styles.completeCard}><Text style={styles.completeTitle}>{zh ? '这一轮都记住了' : 'You recalled every card'}</Text><Text style={styles.completeText}>{zh ? `本次共作答 ${quizAnsweredCount} 次，长期复习计划没有被修改。` : `${quizAnsweredCount} ${quizAnsweredCount === 1 ? 'attempt' : 'attempts'}. Your review schedule stays the same.`}</Text><TouchableOpacity onPress={returnToList} style={styles.revealButton}><Text style={styles.revealButtonText}>{labels.returnToList}</Text></TouchableOpacity></View> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  backText: { marginTop: -3, color: colors.foreground, fontSize: 34, lineHeight: 38 },
  headerCopy: { flex: 1, marginLeft: spacing.md },
  title: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  subtitle: { marginTop: 2, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  introCard: { margin: spacing.md, marginBottom: 0, padding: spacing.md, gap: spacing.xs, borderRadius: borderRadius.lg, backgroundColor: colors.primarySoft },
  practiceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  introTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  introText: { marginTop: 3, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  quizButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primary },
  quizButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  disabled: { opacity: 0.5 },
  errorBox: { padding: spacing.lg, gap: spacing.md },
  errorText: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 21 },
  audioError: { marginHorizontal: spacing.md, marginTop: spacing.sm, color: colors.error, fontSize: typography.sizes.xs, lineHeight: 18 },
  list: { padding: spacing.md, paddingBottom: spacing['2xl'] },
  sectionTitle: { marginTop: spacing.sm, marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  wordCard: { minHeight: 66, marginBottom: spacing.sm, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: borderRadius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, ...shadows.sm },
  wordCopy: { flex: 1 },
  word: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  phonetic: { marginTop: 2, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  speakButton: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: borderRadius.full, backgroundColor: colors.muted },
  speakText: { color: colors.primaryDark, fontSize: 11, fontWeight: typography.weights.semibold },
  chevron: { color: colors.mutedForeground, fontSize: 25 },
  empty: { padding: spacing.xl, textAlign: 'center', color: colors.mutedForeground },
  detailContent: { padding: spacing.md, gap: spacing.md },
  detailCard: { padding: spacing.lg, gap: spacing.md, borderRadius: borderRadius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  detailWordRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  detailWordCopy: { flex: 1 },
  detailWord: { color: colors.foreground, fontSize: 34, lineHeight: 42, fontWeight: typography.weights.bold },
  detailPhonetic: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  detailSpeak: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  detailSpeakText: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  definitionCard: { padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  exampleCard: { padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.muted },
  blockLabel: { marginBottom: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  definition: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 },
  exampleEn: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 },
  exampleZh: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  secondaryButton: { paddingVertical: spacing.md, alignItems: 'center', borderRadius: borderRadius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  secondaryButtonText: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  quizShell: { flexGrow: 1, padding: spacing.md },
  quizMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, justifyContent: 'space-between', marginBottom: spacing.sm },
  quizMeta: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  quizCard: { flex: 1, minHeight: 340, padding: spacing.xl, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.md },
  quizSource: { marginBottom: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: borderRadius.full, overflow: 'hidden', backgroundColor: colors.primarySoft, color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  quizWord: { color: colors.foreground, fontSize: 40, lineHeight: 48, textAlign: 'center', fontWeight: typography.weights.bold },
  quizPhonetic: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  inlineSpeak: { marginTop: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  inlineSpeakText: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  quizAnswer: { alignSelf: 'stretch', marginTop: spacing.xl, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  revealButton: { alignSelf: 'stretch', marginTop: spacing.xl, paddingVertical: spacing.md, alignItems: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  revealButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  ratingRow: { marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm },
  ratingButton: { flex: 1, minHeight: 58, paddingVertical: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md },
  forgotButton: { backgroundColor: colors.error },
  fuzzyButton: { backgroundColor: colors.hard },
  rememberButton: { backgroundColor: colors.good },
  ratingLabel: { color: '#fff', fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  ratingHint: { marginTop: 2, color: '#fff', fontSize: 10 },
  quizNotice: { marginTop: spacing.sm, color: colors.mutedForeground, textAlign: 'center', fontSize: 11 },
  completeCard: { margin: spacing.md, padding: spacing.xl, alignItems: 'center', borderRadius: borderRadius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  completeTitle: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  completeText: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21, textAlign: 'center' },
});
